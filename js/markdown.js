// Markdown rendering via markdown-it v15 (CommonMark + GFM tables).
// html:false escapes raw HTML in model output (no sanitizer needed).
// Fences use a custom renderer rule (chrome div + copy button) with
// highlight.js (global hljs from CDN) when present, escaped otherwise.

import MarkdownIt from "https://cdn.jsdelivr.net/npm/markdown-it@15.0.3/+esm";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: true,
  breaks: false,
});

function highlighted(code, lang) {
  const hljs = globalThis.hljs;
  if (hljs) {
    try {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
      }
      return hljs.highlightAuto(code).value;
    } catch {
      /* fall through to escaped */
    }
  }
  return md.utils.escapeHtml(code);
}

md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx];
  const info = (token.info || "").trim();
  const lang = info ? info.split(/\s+/)[0] : "";
  const lower = lang.toLowerCase();
  const isApp = lower === "html" || lower === "htm" || lower === "mini-app" || lower === "app";
  const label = md.utils.escapeHtml(lang || "code");
  const cls = lang ? `hljs language-${lang}` : "hljs";
  const inner = highlighted(token.content, lang);
  const run = isApp ? `<button class="app-run-btn" type="button" data-app-run title="Run this HTML in a sandboxed Mini App">Run app</button>` : "";
  return (
    `<div class="code-block"><div class="code-head"><span>${label}</span>` +
    `${run}<button class="copy-btn" type="button">Copy</button></div>` +
    `<pre><code class="${cls}">${inner}</code></pre></div>\n`
  );
};

export function renderMarkdown(src) {
  return md.render(String(src || ""));
}

// Highlight a code/text snippet for attachment previews (same hljs path
// as fences). Falls back to escaped plain text.
export function highlightCode(code, lang) {
  const clean = String(code || "");
  const escaped = md.utils.escapeHtml(clean);
  const hljs = globalThis.hljs;
  if (!hljs) return escaped;
  try {
    if (lang && hljs.getLanguage(lang)) return hljs.highlight(clean, { language: lang, ignoreIllegals: true }).value;
    return hljs.highlightAuto(clean).value;
  } catch {
    return escaped;
  }
}

// Rendered markdown contains copy buttons; delegate clicks once per container.
export function wireCopyButtons(root) {
  root.addEventListener("click", async (e) => {
    const btn = e.target.closest(".copy-btn");
    if (!btn) return;
    const code = btn.closest(".code-block")?.querySelector("code");
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.textContent || "");
      btn.textContent = "Copied";
    } catch {
      btn.textContent = "Blocked";
    }
    setTimeout(() => (btn.textContent = "Copy"), 1200);
  });
}