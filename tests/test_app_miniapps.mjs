#!/usr/bin/env node
// Mini Apps tests: HTML fences get a Run button, app HTML is normalized with
// an injected CSP, the preview runs in a sandboxed iframe (no same-origin),
// saved apps validate/persist/version, and the library escapes user content.
// Run:
//   node --loader ./tests/loader.mjs tests/test_app_miniapps.mjs

import { readFileSync } from "node:fs";

const created = [];
const els = new Map();
const mkEl = (tag) => {
  const classes = new Set();
  return {
    tag: tag || "",
    classList: {
      add(...c) { c.forEach((x) => classes.add(x)); },
      remove(...c) { c.forEach((x) => classes.delete(x)); },
      toggle(c, f) { const on = f === undefined ? !classes.has(c) : !!f; if (on) classes.add(c); else classes.delete(c); return on; },
      contains: (c) => classes.has(c),
    },
    style: { setProperty(){}, removeProperty(){}, getPropertyValue: () => "", height: "" },
    dataset: {}, children: [], childNodes: [],
    setAttribute(k, v) { (this.attrs ||= {})[k] = String(v); },
    getAttribute(k) { return this.attrs?.[k] ?? null; },
    removeAttribute(k) { if (this.attrs) delete this.attrs[k]; },
    listeners: {},
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
    fire(t, ev) { for (const fn of this.listeners[t] || []) fn(ev || {}); },
    appendChild(c){ c.parentElement = this; this.children.push(c); return c; },
    prepend(){}, remove(){ this.removed = true; },
    querySelector: () => null, querySelectorAll: () => [],
    focus(){}, closest: () => null, click(){},
    scrollIntoView(){}, setSelectionRange(){},
    innerHTML: "", textContent: "", hidden: false, value: "", checked: false, disabled: false,
    scrollHeight: 0, scrollTop: 0, clientHeight: 0, offsetParent: null, parentElement: null,
    lastElementChild: null, firstElementChild: null,
  };
};
const getEl = (sel) => { if (!els.has(sel)) els.set(sel, mkEl()); return els.get(sel); };
Object.defineProperty(globalThis, "document", { value: {
  querySelector: (sel) => getEl(sel),
  querySelectorAll: () => [],
  getElementById: () => null,
  createElement: (tag) => { const el = mkEl(tag); created.push(el); return el; },
  createTextNode: (t) => ({ textContent: String(t) }),
  addEventListener(){},
  documentElement: {
    setAttribute(){}, getAttribute: () => null, removeAttribute(){},
    classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
    style: { setProperty(){}, removeProperty(){}, getPropertyValue: () => "" },
  },
  body: mkEl(), activeElement: null, hidden: false,
}, configurable: true });
const store = {};
Object.defineProperty(globalThis, "localStorage", { value: { getItem(k){ return store[k] ?? null; }, setItem(k,v){ store[k]=String(v); }, removeItem(k){ delete store[k]; } }, configurable: true });
Object.defineProperty(globalThis, "navigator", { value: { onLine: true, language: "en-US", userAgent: "node-test", clipboard: { writeText: async () => {} } }, configurable: true });
globalThis.CSS = { escape: (s) => String(s) };
globalThis.matchMedia = () => ({ matches: false, addEventListener(){} });
globalThis.DOMParser = class { parseFromString() { return { querySelector: () => null }; } };
globalThis.XMLSerializer = class { serializeToString() { return ""; } };
globalThis.requestAnimationFrame = (cb) => cb();
globalThis.addEventListener = () => {};
globalThis.window = globalThis;
Object.defineProperty(globalThis, "location", { value: { href: "https://mark44928.github.io/FreeChat/", protocol: "https:", search: "", pathname: "/FreeChat/", hash: "", replaceState() {}, assign() {} }, configurable: true });
globalThis.speechSynthesis = undefined;
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });

let passed = 0;
let failed = 0;
const check = (name, cond, detail = "") => {
  if (cond) { passed += 1; console.log(`ok ${name}`); }
  else { failed += 1; console.log(`FAIL ${name} ${detail}`); }
};

const root = new URL("..", import.meta.url);
const app = await import(root.href + "js/app.js");
await new Promise((r) => setTimeout(r, 30));

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const appSrc = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const mdSrc = readFileSync(new URL("../js/markdown.js", import.meta.url), "utf8");
const coreSrc = readFileSync(new URL("../js/core.js", import.meta.url), "utf8");

// Contract checks.
check("mini app sheet + library markup present", ["miniapp-sheet", "miniapp-frame", "miniapp-code", "miniapp-code-btn", "miniapp-save", "miniapp-reload", "miniapp-copy", "miniapp-download", "miniapp-close", "apps-open", "apps-sheet", "apps-list"].every((id) => html.includes(`id="${id}"`)));
const sandboxAttr = (html.match(/id="miniapp-frame"[^>]*sandbox="([^"]+)"/) || html.match(/sandbox="([^"]+)"[^>]*id="miniapp-frame"/) || [])[1] || "";
check("preview iframe is sandboxed without same-origin", sandboxAttr.includes("allow-scripts") && !sandboxAttr.includes("allow-same-origin") && !sandboxAttr.includes("allow-top-navigation"));
check("html fences get a Run app button", mdSrc.includes("app-run-btn") && mdSrc.includes('data-app-run') && mdSrc.includes('lower === "html"') && mdSrc.includes('lower === "mini-app"'));
check("system prompt teaches the Mini App fence", coreSrc.includes("Mini Apps:") && coreSrc.includes("single-file HTML document"));
check("system prompt states sandbox rules and catches",
  coreSrc.includes("viewport meta") && coreSrc.includes("no placeholders") &&
  coreSrc.includes("fetch/XHR/WebSockets") && coreSrc.includes("no localStorage") &&
  coreSrc.includes("use a plain ```text fence") && coreSrc.includes("complete updated app again") &&
  coreSrc.includes("closest offline-capable version"));
check("run button delegation + library palette actions wired", appSrc.includes('closest(".app-run-btn")') && appSrc.includes('label: "Mini Apps"') && appSrc.includes('label: "Build a Mini App"'));
check("starter app templates exist and follow sandbox rules",
  app.BUILTIN_MINI_APPS.length >= 4 &&
  new Set(app.BUILTIN_MINI_APPS.map((t) => t.id)).size === app.BUILTIN_MINI_APPS.length &&
  app.BUILTIN_MINI_APPS.every((t) => t.title && t.tagline && /<title>/.test(t.code) && /<script>/.test(t.code) &&
    !/fetch\s*\(|XMLHttpRequest|<script\s+src=|localStorage|https?:\/\//i.test(t.code)));
check("starter template titles come from their <title>", app.BUILTIN_MINI_APPS.every((t) => app.miniAppTitle(t.code) === t.title));

// normalizeMiniAppHtml: wrapping, CSP and full documents.
const frag = app.normalizeMiniAppHtml("<button onclick=\"x()\">Go</button>");
check("fragment is wrapped in a full document", frag.startsWith("<!doctype html>") && frag.includes("<body><button"));
check("CSP meta is injected and blocks network/forms/frames", frag.includes("Content-Security-Policy") && frag.includes("connect-src 'none'") && frag.includes("frame-src 'none'") && frag.includes("form-action 'none'"));
const fullDoc = "<!doctype html><html><head><title>T</title></head><body><h1>T</h1></body></html>";
const wrapped = app.normalizeMiniAppHtml(fullDoc);
check("full document keeps its head and gains CSP", wrapped.includes("<head><meta http-equiv=\"Content-Security-Policy\"") && wrapped.includes("<title>T</title>"));
const noHead = "<html><body><p>hi</p></body></html>";
check("html without head gets one injected", app.normalizeMiniAppHtml(noHead).includes("<head><meta http-equiv=\"Content-Security-Policy\""));
{
  const scrolled = app.normalizeMiniAppHtml('<!doctype html><html><head><title>T</title><style>html,body{height:100%;overflow:hidden}</style></head><body><main>long</main></body></html>');
  const scrollIdx = scrolled.indexOf('freechat-miniapp-scroll');
  check("scroll-safety style is appended after app CSS (long apps can scroll)",
    scrollIdx > scrolled.indexOf("overflow:hidden") && scrollIdx < scrolled.lastIndexOf("</head>") &&
    scrolled.includes("overflow-y:auto!important") && !scrolled.includes("height:auto!important"));
  check("storage shim is injected after CSP and before app scripts",
    scrolled.includes("freechat-miniapp-shim") && scrolled.indexOf("Content-Security-Policy") < scrolled.indexOf("freechat-miniapp-shim") && scrolled.includes("localStorage") && scrolled.includes("defineProperty"));
  check("clipped inner containers are unlocked for scrolling",
    scrolled.includes("freechat-miniapp-scrollfix") && scrolled.indexOf("freechat-miniapp-scrollfix") < scrolled.lastIndexOf("</body>") &&
    scrolled.includes("scrollHeight") && scrolled.includes("overflow-y") && scrolled.includes("important"));
  const noBodyClose = app.normalizeMiniAppHtml("<!doctype html><html><head><title>X</title></head><body><main>long</main>");
  check("scroll fix is appended when body has no closing tag", noBodyClose.includes("freechat-miniapp-scrollfix") && noBodyClose.endsWith("</script>"));
  const cssSrc = readFileSync(new URL("../css/styles.css", import.meta.url), "utf8");
  check("sheet body is constrained so code view/iframe scroll instead of truncating",
    /\.miniapp-body \{[^}]*flex: 1 1 0[^}]*min-height: 0[^}]*overflow: hidden/.test(cssSrc) &&
    /\.miniapp-code \{[^}]*min-height: 0[^}]*overflow: auto/.test(cssSrc) &&
    /\.miniapp-frame \{[^}]*min-height: 0/.test(cssSrc));
}

// Title extraction.
check("title prefers <title>, strips tags", app.miniAppTitle("<html><head><title>Tip Splitter</title></head><body></body></html>") === "Tip Splitter");
check("title falls back to <h1>, strips inline tags", app.miniAppTitle("<body><h1>Hello <em>World</em></h1></body>") === "Hello World");
check("title falls back to Mini App", app.miniAppTitle("<canvas></canvas>") === "Mini App");

// Save / version / persistence.
store["fc-miniapps"] = JSON.stringify([]);
const first = app.saveMiniApp("<h1>Calc</h1><script>1</script>");
check("first run saves v1", !!first && first.title === "Calc" && first.version === 1 && JSON.parse(store["fc-miniapps"]).length === 1);
check("re-running the same code does not bump the version", app.saveMiniApp("<h1>Calc</h1><script>1</script>").version === 1 && app.loadMiniApps().length === 1);
const second = app.saveMiniApp("<h1>Calc</h1><script>2</script>");
check("changed code under the same title bumps the version", second.version === 2 && second.id === first.id && app.loadMiniApps().length === 1);
const other = app.saveMiniApp("<title>Timer</title><p>tick</p>");
check("different title creates a separate app", other.version === 1 && other.id !== first.id && app.loadMiniApps().length === 2);

// Validation: malformed blobs and bad rows degrade safely.
store["fc-miniapps"] = "not json";
check("malformed app blob reads as empty", app.loadMiniApps().length === 0);
store["fc-miniapps"] = JSON.stringify([
  { id: "a", title: "A", code: "<h1>A</h1>", version: 2 },
  { id: "a", title: "dup", code: "<h1>dup</h1>" },
  { id: "", title: "No id", code: "x" },
  { id: "b", title: "", code: "x" },
  { id: "c", title: "Empty code", code: "   " },
  null, 7,
  { id: "d", title: "D", code: "<h1>D</h1>", version: 0 },
]);
const cleaned = app.loadMiniApps();
check("bad rows dropped, duplicate ids deduped, version normalized", cleaned.length === 2 && cleaned[0].id === "a" && cleaned[0].version === 2 && cleaned[1].version === 1);

// Open sheet: frame srcdoc, code view toggle, close.
store["fc-miniapps"] = JSON.stringify([first]);
const opened = app.openMiniApp("<h1>Calc</h1><script>2</script>");
const sheet = getEl("#miniapp-sheet");
const frame = getEl("#miniapp-frame");
const pre = getEl("#miniapp-code");
const codeBody = getEl("#miniapp-code-body");
check("openMiniApp opens the sheet and loads srcdoc", opened === true && sheet.classList.contains("open") && frame.srcdoc.includes("<h1>Calc</h1><script>2</script>") && frame.srcdoc.includes("Content-Security-Policy"));
check("sheet header shows title + version", getEl("#miniapp-title").textContent === "Calc" && /v2/.test(getEl("#miniapp-meta").textContent));
check("code view starts hidden and body is populated", pre.hidden === true && codeBody.textContent === "<h1>Calc</h1><script>2</script>");
app.toggleMiniAppCode();
check("Code toggle shows source and hides preview", pre.hidden === false && frame.hidden === true && getEl("#miniapp-code-btn").textContent === "Preview");
app.toggleMiniAppCode();
check("Second toggle returns to preview", pre.hidden === true && frame.hidden === false && getEl("#miniapp-code-btn").textContent === "Code");
const savedFromSheet = app.saveMiniAppToLibrary();
check("Save to library button persists the active app", savedFromSheet === true && app.loadMiniApps().some((a) => a.title === "Calc") && appSrc.includes("saveMiniAppToLibrary") && appSrc.includes('$("#miniapp-save")'));
app.closeMiniApp();
check("closeMiniApp closes the sheet", !sheet.classList.contains("open"));

// Library rendering escapes injected markup + version badge.
store["fc-miniapps"] = JSON.stringify([
  { id: "x1", title: "<img src=x onerror=alert(1)>", code: "<script>alert(1)</script>", version: 3, ts: 1 },
]);
const listEl = getEl("#apps-list");
app.renderMiniAppsList();
check("library lists saved apps with version badge", listEl.innerHTML.includes("v3") && listEl.innerHTML.includes("data-app-open=\"x1\""));
check("library escapes title and code", !listEl.innerHTML.includes("<img src=x") && !listEl.innerHTML.includes("<script>alert(1)") && listEl.innerHTML.includes("&lt;img"));
store["fc-miniapps"] = JSON.stringify([]);
app.renderMiniAppsList();
check("empty library shows helpful copy", listEl.innerHTML.includes("No saved apps yet") && listEl.innerHTML.includes("Run app"));
check("library always lists starter templates", listEl.innerHTML.includes("Starter apps") && listEl.innerHTML.includes('data-app-template="t-tip"') && listEl.innerHTML.includes("Tip Splitter"));

// Delete removes the app and closes it if active.
store["fc-miniapps"] = JSON.stringify([first]);
check("deleteMiniApp removes the saved app", app.deleteMiniApp(first.id) === true && app.loadMiniApps().length === 0);
check("deleteMiniApp missing id is a no-op", app.deleteMiniApp("nope") === false);

// Streaming splitter: fences must render as blocks, not stay raw in the tail.
const streamClosed = app.splitStreamBlocks("Here:\n```js\nlet x = 1;\n```\nafter");
check("stream splitter keeps a closed code fence in the rendered stable block even without a blank line",
  streamClosed.stable.includes("```js") && streamClosed.stable.includes("let x = 1;") && streamClosed.tail === "after" && streamClosed.fence === false);
const streamOpen = app.splitStreamBlocks("Intro\n\n```js\nlet x = 1;");
check("stream splitter flags an open fence so the tail paints as a code block",
  streamOpen.stable.trim() === "Intro" && streamOpen.fence === true && streamOpen.tail.startsWith("```js"));
const streamTilde = app.splitStreamBlocks("~~~py\nprint(1)\n~~~\nno blank");
check("stream splitter handles tilde fences too",
  streamTilde.stable.includes("print(1)") && streamTilde.tail === "no blank" && streamTilde.fence === false);
check("stream tail has a rendered-markdown mode",
  appSrc.includes("stream-tail-md") && appSrc.includes("const streamOpts = { streaming: true };") && appSrc.includes("tailNode.innerHTML = linkifyCitations(renderMarkdown(tail, streamOpts), sources)"));
check("Run app stays out of live-streamed code blocks until the reply completes",
  mdSrc.includes("md.renderer.rules.fence = (tokens, idx, options, env)") &&
  mdSrc.includes("isApp && !(env && env.streaming)") &&
  mdSrc.includes("opts && opts.streaming ? { streaming: true } : {}") &&
  appSrc.includes("linkifyCitations(renderMarkdown(stable, streamOpts), sources)") &&
  !appSrc.includes("renderMarkdown(cleanBody) && streamOpts"));
check("wire history turns generated image turns into text placeholders (no empty assistant turns)",
  (() => {
    const rows = app.wireHistory({ messages: [
      { role: "assistant", content: "", image: true, imagePrompt: "a cat", imageModel: "pollinations" },
      { role: "assistant", content: "", failed: true, image: true },
    ] });
    return rows.length === 1 && rows[0].role === "assistant" && rows[0].content === "Generated image: a cat (pollinations)";
  })());

// Image generation abort: Stop must cancel the in-flight image and clear busy.
globalThis.Image = class {
  constructor() { this.onload = null; this.onerror = null; this._src = ""; }
  set src(v) { this._src = String(v); globalThis.__lastImage = this; }
  get src() { return this._src; }
};
const imageInput = getEl("#input");
const imageModel = getEl("#image-model");
const stopBtn = getEl("#stop");
const sendBtn = getEl("#send");
imageModel.value = "pollinations";
getEl("#image-mode").fire("click");
imageInput.value = "a cat";
getEl("#composer").fire("submit", { preventDefault() {} });
check("image generation shows Stop and disables Send while running", stopBtn.hidden === false && sendBtn.disabled === true);
const runningImg = globalThis.__lastImage;
check("image generation starts loading the Pollinations image", !!runningImg && runningImg.src.includes("image.pollinations.ai"));
stopBtn.fire("click");
check("Stop aborts image generation and clears the busy controls", stopBtn.hidden === true && sendBtn.disabled === false && runningImg.src === "");
const stoppedMsgs = JSON.parse(store["fc-chats"] || "[]").flatMap((c) => c.messages || []);
const stoppedImageMsg = stoppedMsgs[stoppedMsgs.length - 1];
check("aborted image message is marked stopped and retryable",
  stoppedImageMsg && stoppedImageMsg.failed === true && stoppedImageMsg.failMsg === "Image generation stopped." && stoppedImageMsg.failKind === "stop");

// Finish a Pollinations image, then abort a regeneration; the old image must survive.
imageInput.value = "a dog";
getEl("#composer").fire("submit", { preventDefault() {} });
const dogImg = globalThis.__lastImage;
dogImg.onload();
const dogChat = JSON.parse(store["fc-chats"] || "[]").find((c) => (c.messages || []).some((m) => m.imagePrompt === "a dog" && m.imageUrl));
const dogIdx = dogChat ? dogChat.messages.findIndex((m) => m.imagePrompt === "a dog" && m.imageUrl) : -1;
const oldUrl = dogIdx >= 0 ? dogChat.messages[dogIdx].imageUrl : "";
check("Pollinations load stores the generated image", !!oldUrl && oldUrl.includes("image.pollinations.ai/prompt/a%20dog"));
app.switchToChat(dogChat.id);
app.regenerateImage(dogIdx);
const regenImg = globalThis.__lastImage;
const liveRegen = JSON.parse(store["fc-chats"] || "[]").find((c) => c.id === dogChat.id).messages[dogIdx];
check("regenerate shows Stop and clears the old image while loading", regenImg !== dogImg && stopBtn.hidden === false && !liveRegen.imageUrl);
stopBtn.fire("click");
const restoredMsg = JSON.parse(store["fc-chats"] || "[]").find((c) => c.id === dogChat.id).messages[dogIdx];
check("aborted regeneration restores the previous image", restoredMsg.imageUrl === oldUrl && !restoredMsg.failed && stopBtn.hidden === true);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
