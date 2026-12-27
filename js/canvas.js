// FreeChat Canvas — a Gemini/ChatGPT-Canvas-style side workspace.
//
// The chat holds the conversation; the canvas holds one substantial artifact
// (a document, a code file, an HTML app) that the user can read, edit, version
// and iterate on side-by-side. Content reaches the canvas three ways: an
// "Open in canvas" card on a long reply, Canvas mode (replies are captured),
// or the "Revise with AI" box (the model rewrites the current version).
//
// This module is dependency-free at the top level: rendering, streaming and
// storage are injected as callbacks, so the pure schedule/artifact logic below
// unit-tests under plain node (no DOM, no CDN markdown-it import).

export const MAX_VERSIONS = 24;

const KINDS = ["html", "code", "markdown", "text"];

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ---- pure artifact logic -------------------------------------------------

// Classify content so the preview + download pick the right treatment.
export function detectKind(content) {
  const s = String(content == null ? "" : content).trim();
  if (!s) return "text";
  if (/^<!doctype\s+html/i.test(s) || /^<html[\s>]/i.test(s)) return "html";
  if (/^```/.test(s)) {
    const lang = (s.match(/^```([\w+#-]*)/) || [, ""])[1].toLowerCase();
    if (lang === "html" || lang === "xml" || lang === "svg") return "html";
    return "code";
  }
  if (/^<(svg|html|head|body|div|section|article|table|form|h[1-6]|p|ul|ol)[\s>]/i.test(s)) return "html";
  return "markdown";
}

// The largest fenced code block in a message, as {lang, code, lines} | null.
export function extractLargestCodeBlock(content) {
  const s = String(content == null ? "" : content);
  const re = /```([\w+#-]*)\r?\n([\s\S]*?)```/g;
  let best = null;
  let m;
  while ((m = re.exec(s)) !== null) {
    const code = m[2].replace(/\n$/, ""); // drop the newline before the closing fence
    const lines = code.split("\n").length;
    if (!best || lines > best.lines) best = { lang: (m[1] || "").toLowerCase(), code, lines };
  }
  return best ? { lang: best.lang, code: best.code, lines: best.lines } : null;
}

// Decide whether (and what) an assistant message is worth putting in the
// canvas. A big code block wins; otherwise a long document. Returns
// {content, kind, title} or null when the reply is too small to matter.
export function artifactFromMessage(content, opts = {}) {
  const minCodeLines = opts.minCodeLines || 12;
  const minChars = opts.minChars || 1200;
  const s = String(content == null ? "" : content);
  const code = extractLargestCodeBlock(s);
  if (code && code.lines >= minCodeLines) {
    const kind = code.lang === "html" || code.lang === "xml" || code.lang === "svg" ? "html" : "code";
    return { content: code.code, kind, title: code.lang ? code.lang.toUpperCase() : "Code" };
  }
  const trimmed = s.trim();
  if (trimmed.length >= minChars) {
    return { content: trimmed, kind: detectKind(trimmed), title: "Document" };
  }
  return null;
}

// Coerce a persisted blob into a valid state shape (defensive: corrupt or
// partial stores degrade to an empty canvas rather than throwing).
export function sanitizeState(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  let versions = Array.isArray(src.versions)
    ? src.versions.filter((v) => v && typeof v.content === "string")
    : [];
  versions = versions.slice(-MAX_VERSIONS).map((v) => ({
    content: String(v.content),
    kind: KINDS.includes(v.kind) ? v.kind : "markdown",
    title: typeof v.title === "string" ? v.title.slice(0, 60) : "",
    ts: Number(v.ts) || Date.now(),
  }));
  let idx = Number.isInteger(src.idx) ? src.idx : versions.length - 1;
  idx = Math.max(0, Math.min(idx, Math.max(0, versions.length - 1)));
  return {
    open: src.open === true,
    mode: src.mode === "code" ? "code" : "preview",
    canvasMode: src.canvasMode === true,
    versions,
    idx: versions.length ? idx : 0,
  };
}

function isLightColor(c) {
  const s = String(c == null ? "" : c).trim();
  let r = 0, g = 0, b = 0;
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
  } else {
    const rgb = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if (rgb) { r = +rgb[1]; g = +rgb[2]; b = +rgb[3]; }
  }
  return 0.299 * r + 0.587 * g + 0.114 * b > 140;
}

// ---- controller ----------------------------------------------------------

export class Canvas {
  // opts: { renderMarkdown, highlightCode, revise, toast, readStore, writeStore, doc }
  constructor(opts = {}) {
    this.renderMarkdown = opts.renderMarkdown || ((s) => `<pre>${esc(s)}</pre>`);
    this.highlightCode = opts.highlightCode || null;
    this.revise = opts.revise || (async () => "");
    this.toast = opts.toast || (() => {});
    this.readStore = opts.readStore || (() => null);
    this.writeStore = opts.writeStore || (() => {});
    this.doc = opts.doc || (typeof document !== "undefined" ? document : null);
    this.state = this._load();
    this.el = {};
    this._editTimer = 0;
    this._mounted = false;
  }

  _load() {
    let raw = null;
    try {
      raw = this.readStore();
    } catch {
      raw = null;
    }
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        raw = null;
      }
    }
    return sanitizeState(raw);
  }

  _save() {
    try {
      this.writeStore(JSON.stringify(this.state));
    } catch {
      /* quota / private mode: keep the in-memory state */
    }
  }

  current() {
    return this.state.versions[this.state.idx] || null;
  }

  // Query the panel DOM + wire controls. Idempotent.
  mount() {
    if (this._mounted || !this.doc) return;
    const d = this.doc;
    const ids = [
      "canvas-panel", "canvas-ver", "canvas-ver-label", "canvas-prev", "canvas-next",
      "canvas-tabs", "canvas-copy", "canvas-download", "canvas-clear", "canvas-close",
      "canvas-body", "canvas-foot", "canvas-revise", "canvas-revise-go",
    ];
    for (const id of ids) this.el[id] = d.getElementById(id);
    if (!this.el["canvas-panel"]) return;
    this._mounted = true;

    this.el["canvas-close"].addEventListener("click", () => this.close());
    this.el["canvas-copy"].addEventListener("click", () => this.copy());
    this.el["canvas-download"].addEventListener("click", () => this.download());
    this.el["canvas-clear"].addEventListener("click", () => this.clear());
    this.el["canvas-prev"].addEventListener("click", () => this.step(-1));
    this.el["canvas-next"].addEventListener("click", () => this.step(1));
    for (const tab of this.el["canvas-tabs"].querySelectorAll("[data-canvas-mode]")) {
      tab.addEventListener("click", () => this.setMode(tab.getAttribute("data-canvas-mode")));
    }
    const go = () => this.reviseWithAI(this.el["canvas-revise"].value);
    this.el["canvas-revise-go"].addEventListener("click", go);
    this.el["canvas-revise"].addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        go();
      }
    });
    this.render();
  }

  // ---- open / close ----
  open() {
    this.state.open = true;
    this._save();
    this._applyOpen();
    this.render();
  }
  close() {
    this.state.open = false;
    this._save();
    this._applyOpen();
  }
  toggle() {
    if (this.state.open) this.close();
    else this.open();
  }
  _applyOpen() {
    const panel = this.el["canvas-panel"];
    const app = this.doc && this.doc.querySelector(".app");
    if (panel) panel.setAttribute("aria-hidden", this.state.open ? "false" : "true");
    if (app) app.classList.toggle("canvas-open", this.state.open);
  }

  setCanvasMode(on) {
    this.state.canvasMode = !!on;
    this._save();
  }

  // ---- content ----
  // Push a new version (AI capture / revise / explicit open-in-canvas).
  setContent(content, meta = {}) {
    const text = String(content == null ? "" : content);
    if (!text.trim()) return;
    const kind = meta.kind || detectKind(text);
    this.state.versions.push({
      content: text,
      kind,
      title: typeof meta.title === "string" ? meta.title.slice(0, 60) : "",
      ts: Date.now(),
    });
    if (this.state.versions.length > MAX_VERSIONS) this.state.versions.shift();
    this.state.idx = this.state.versions.length - 1;
    this._save();
    this.open();
    this.render();
  }

  // Capture a finished assistant reply (Canvas mode): use the artifact shape
  // when it qualifies, else the whole reply.
  captureAssistant(content) {
    const art = artifactFromMessage(content);
    if (art) this.setContent(art.content, { kind: art.kind, title: art.title });
    else if (String(content || "").trim()) this.setContent(content, { kind: detectKind(content) });
  }

  // Load a whole chat message into the canvas (the artifact card path).
  setContentFromMessage(content) {
    const art = artifactFromMessage(content);
    if (art) this.setContent(art.content, { kind: art.kind, title: art.title });
    else if (String(content || "").trim()) this.setContent(content, { kind: detectKind(content) });
  }

  // Manual edit of the current version (does not create a new version).
  updateCurrent(content) {
    const cur = this.current();
    if (!cur) return;
    cur.content = String(content == null ? "" : content);
    cur.kind = detectKind(cur.content);
    this._save();
  }

  // Ask the model to revise the current version; the result becomes v(n+1).
  async reviseWithAI(instruction) {
    const cur = this.current();
    const note = String(instruction == null ? "" : instruction).trim();
    if (!cur || !note) return;
    this.el["canvas-revise"] && (this.el["canvas-revise"].value = "");
    this.toast("Revising…", "info", 1500);
    try {
      const next = await this.revise(cur.content, note);
      if (String(next || "").trim()) this.setContent(next, { kind: detectKind(next), title: cur.title });
      else this.toast("The model returned nothing to revise.", "error", 3000);
    } catch (err) {
      this.toast("Revise failed: " + (err && err.message ? err.message : err), "error", 4000);
    }
  }

  step(delta) {
    const n = this.state.versions.length;
    if (!n) return;
    this.state.idx = Math.max(0, Math.min(n - 1, this.state.idx + delta));
    this._save();
    this.render();
  }

  setMode(mode) {
    this.state.mode = mode === "code" ? "code" : "preview";
    this._save();
    this.render();
  }

  copy() {
    const cur = this.current();
    if (!cur) return;
    const done = () => this.toast("Canvas copied", "info", 1200);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(cur.content).then(done, () => this.toast("Copy blocked", "error", 2000));
      } else {
        this.toast("Clipboard unavailable", "error", 2000);
      }
    } catch {
      this.toast("Copy blocked", "error", 2000);
    }
  }

  download() {
    const cur = this.current();
    if (!cur || !this.doc) return;
    const ext = cur.kind === "html" ? "html" : cur.kind === "markdown" ? "md" : cur.kind === "code" ? "txt" : "txt";
    const blob = new Blob([cur.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = this.doc.createElement("a");
    a.href = url;
    a.download = `canvas-${cur.idx + 1}.${ext}`;
    this.doc.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  clear() {
    this.state.versions = [];
    this.state.idx = 0;
    this._save();
    this.render();
  }

  // Bridge the host theme into HTML previews so mini-apps match FreeChat's colors.
  _themeVars() {
    if (!this.doc || !this.doc.defaultView) return "";
    let cs;
    try {
      cs = this.doc.defaultView.getComputedStyle(this.doc.documentElement);
    } catch {
      return "";
    }
    if (!cs) return "";
    const pick = (v, fb) => {
      const x = (cs.getPropertyValue(v) || "").trim();
      return x || fb;
    };
    const paper = pick("--paper", "#15171d");
    return [
      "--fc-bg:" + paper,
      "--fc-fg:" + pick("--ink", "#e8eaf0"),
      "--fc-surface:" + pick("--surface", "#262b36"),
      "--fc-surface-2:" + pick("--surface-2", "#323a4a"),
      "--fc-border:" + pick("--line", "#3a4150"),
      "--fc-accent:" + pick("--accent", "#5b5bd6"),
      "--fc-accent-ink:" + pick("--accent-ink", "#ffffff"),
      "--fc-muted:" + pick("--muted", "#99a1b3"),
      "--fc-err:" + pick("--err", "#f87171"),
      "color-scheme:" + (isLightColor(paper) ? "light" : "dark"),
    ].join(";");
  }

  _themed(html) {
    const vars = this._themeVars();
    if (!vars) return html;
    const tag = "<style>:root{" + vars + "}</style>";
    if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, tag + "</head>");
    if (/<body/i.test(html)) return html.replace(/<body/i, tag + "<body");
    return tag + html;
  }

  // ---- render ----
  render() {
    this._applyOpen();
    const cur = this.current();
    const body = this.el["canvas-body"];
    const tabs = this.el["canvas-tabs"];
    const ver = this.el["canvas-ver"];
    const foot = this.el["canvas-foot"];
    if (!body) return;

    const has = !!cur;
    if (tabs) tabs.hidden = !has;
    if (ver) {
      const n = this.state.versions.length;
      ver.hidden = n <= 1;
      const label = this.el["canvas-ver-label"];
      if (label) label.textContent = `v${this.state.idx + 1}/${n}`;
      if (this.el["canvas-prev"]) this.el["canvas-prev"].disabled = this.state.idx <= 0;
      if (this.el["canvas-next"]) this.el["canvas-next"].disabled = this.state.idx >= n - 1;
    }
    if (foot) foot.hidden = !has;
    for (const tab of tabs ? tabs.querySelectorAll("[data-canvas-mode]") : []) {
      tab.classList.toggle("is-active", tab.getAttribute("data-canvas-mode") === this.state.mode);
      tab.setAttribute("aria-selected", tab.getAttribute("data-canvas-mode") === this.state.mode ? "true" : "false");
    }

    if (!has) {
      body.innerHTML =
        `<div class="canvas-empty"><span class="canvas-empty-ico">▦</span>` +
        `<p><strong>Canvas is empty.</strong></p>` +
        `<p>Turn on <b>Canvas mode</b> and ask for a document, app or snippet — or tap “Open in canvas” on a long reply. Edit it here, then revise it with the AI.</p></div>`;
      return;
    }

    if (this.state.mode === "code") {
      body.innerHTML =
        `<textarea class="canvas-editor" id="canvas-editor" spellcheck="false" ` +
        `aria-label="Canvas source">${esc(cur.content)}</textarea>`;
      const ed = this.doc.getElementById("canvas-editor");
      if (ed) {
        ed.addEventListener("input", () => {
          clearTimeout(this._editTimer);
          this._editTimer = setTimeout(() => this.updateCurrent(ed.value), 400);
        });
        ed.addEventListener("blur", () => this.updateCurrent(ed.value));
      }
      return;
    }

    // Preview mode.
    if (cur.kind === "html") {
      body.innerHTML =
        `<iframe class="canvas-preview-frame" id="canvas-frame" sandbox="allow-scripts" ` +
        `referrerPolicy="no-referrer" title="Canvas preview"></iframe>`;
      const frame = this.doc.getElementById("canvas-frame");
      if (frame) frame.srcdoc = this._themed(cur.content);
      return;
    }
    if (cur.kind === "markdown") {
      body.innerHTML = `<div class="canvas-md md">${this.renderMarkdown(cur.content)}</div>`;
      return;
    }
    if (cur.kind === "code" && this.highlightCode) {
      body.innerHTML = `<pre class="canvas-pre"><code>${this.highlightCode(cur.content)}</code></pre>`;
      return;
    }
    body.innerHTML = `<pre class="canvas-pre"><code>${esc(cur.content)}</code></pre>`;
  }
}