#!/usr/bin/env node
// Export-all behavior tests: buildAllChatsExport + exportAllChats from
// app.js, executed under the same DOM stubs as boot-smoke (markdown-it is
// stubbed via tests/loader.mjs). Downloads are mocked (URL.createObjectURL
// stub + anchor-click capture on created elements); toasts are read back
// from the elements toast() creates. state.chats is seeded through
// localStorage before each app instance loads. The empty and oversized
// scenarios get their own module instances (cache-busted query imports).
// Run:
//   node --loader ./tests/loader.mjs tests/test_app_export.mjs
const created = [];
const mkEl = () => ({
  classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
  style: { setProperty(){}, getPropertyValue: () => "" },
  dataset: {}, children: [], childNodes: [],
  setAttribute(){}, getAttribute: () => null, removeAttribute(){},
  addEventListener(){}, appendChild(c){ this.children.push(c); return c; }, prepend(){}, remove(){},
  querySelector: () => null, querySelectorAll: () => [], focus(){}, closest: () => null,
  click(){ this.clicks = (this.clicks || 0) + 1; },
  innerHTML: "", textContent: "", hidden: false, value: "", checked: false, disabled: false,
  scrollHeight: 0, scrollTop: 0, clientHeight: 0, offsetParent: null, parentElement: null,
  lastElementChild: null, firstElementChild: null,
});
const fakeEl = mkEl();
Object.defineProperty(globalThis, "document", { value: {
  querySelector: () => fakeEl, querySelectorAll: () => [], getElementById: () => fakeEl,
  createElement: (tag) => { const el = mkEl(); el.tag = tag; created.push(el); return el; },
  createTextNode: (t) => ({ textContent: String(t) }),
  addEventListener(){}, documentElement: { setAttribute(){}, getAttribute: () => null, style: { setProperty(){}, getPropertyValue: () => "" } },
  body: mkEl(), activeElement: null, hidden: false,
}, configurable: true });
const store = {};
Object.defineProperty(globalThis, "localStorage", { value: { getItem(k){ return store[k] ?? null; }, setItem(k,v){ store[k]=String(v); }, removeItem(k){ delete store[k]; } }, configurable: true });
globalThis.matchMedia = () => ({ matches: false, addEventListener(){} });
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
globalThis.DOMParser = class { parseFromString() { return { querySelector: () => null }; } };
globalThis.XMLSerializer = class { serializeToString() { return ""; } };
globalThis.requestAnimationFrame = (cb) => cb();
globalThis.addEventListener = () => {};
globalThis.window = globalThis;
Object.defineProperty(globalThis, "location", { value: { href: "https://mark44928.github.io/KeylessChat/", protocol: "https:", hash: "", pathname: "/KeylessChat/" }, configurable: true });
globalThis.speechSynthesis = undefined;
// Download mocks: deterministic blob URL, anchor clicks captured on created.
Object.defineProperty(globalThis.URL, "createObjectURL", { value: () => "blob:mock-freechat", configurable: true });
Object.defineProperty(globalThis.URL, "revokeObjectURL", { value: () => {}, configurable: true });

import * as core from "../js/core.js";

let passed = 0;
let failed = 0;
const check = (name, cond, detail = "") => {
  if (cond) {
    passed += 1;
    console.log(`ok ${name}`);
  } else {
    failed += 1;
    console.log(`FAIL ${name} ${detail}`);
  }
};

const toastsSince = (n) => created.slice(n).filter((e) => e.textContent);
const anchorsSince = (n) => created.slice(n).filter((e) => e.download !== undefined);

const root = new URL("..", import.meta.url);

// ---------- scenario 1: mixed saved set (the default instance) ----------
// state.chats is built from localStorage["fc-chats"] at module init.
const IMG = "data:image/png;base64," + "A".repeat(64);
const chatA = {
  id: "c1", title: "Trip ideas",
  messages: [
    { role: "user", content: "Plan a trip", attachments: [
      { name: "map.png", kind: "image", dataUrl: "data:image/png;base64," + "B".repeat(200), thumbDataUrl: IMG },
      { name: "notes.txt", kind: "text", text: "x".repeat(9000) },
    ] },
    { role: "assistant", content: "Sure — where?", sources: [{ n: 1, title: "Guide", url: "https://guide.example/", snippet: "s" }] },
  ],
  model: "m1", custom: "be brief", secret: false, updated: 111, pinned: true,
  apiKey: "sk-must-not-round-trip",
};
const chatB = { id: "c2", title: "Recipes", messages: [{ role: "user", content: "Pancakes?" }, { role: "assistant", content: "Fluff them." }], model: "", custom: "", secret: false, updated: 222 };
const secretChat = { id: "c3", title: "Secret plan", messages: [{ role: "user", content: "top secret" }], secret: true, updated: 333 };
const sharedChat = { id: "shared-1", title: "Shared chat", messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }], secret: true, shared: true, updated: 444 };
const emptyChat = { id: "c4", title: "New chat", messages: [], secret: false, updated: 555 };
store["fc-chats"] = JSON.stringify([chatA, chatB, secretChat, sharedChat, emptyChat]);

const app = await import(new URL("js/app.js", root).href);
await new Promise((r) => setTimeout(r, 50));

{
  const exp = app.buildAllChatsExport();
  const arr = JSON.parse(exp.json);
  check("export all is a bare array of the saved chats", Array.isArray(arr) && arr.length === 2, String(arr && arr.length));
  check("export all preserves titles", arr[0].title === "Trip ideas" && arr[1].title === "Recipes");
  check("export all excludes secret chats (never persisted by design)", !arr.some((c) => c.title === "Secret plan" || c.id === "c3"));
  check("export all excludes shared-link copies (session-only)", !arr.some((c) => c.id === "shared-1" || c.shared === true));
  check("export all excludes empty chats", !arr.some((c) => c.id === "c4"));
  const a = arr.find((c) => c.title === "Trip ideas");
  const atts = a.messages[0].attachments;
  check("export all keeps image attachments as the stored thumbnail (both fields)", atts[0].kind === "image" && atts[0].dataUrl === IMG && atts[0].thumbDataUrl === IMG);
  check("export all caps text attachments like storage does", atts[1].kind === "text" && atts[1].text.length === 8000);
  check("export all keeps message content + citation sources", a.messages[1].content === "Sure — where?" && a.messages[1].sources[0].url === "https://guide.example/");
  check("export all reports count + honest byte size", exp.count === 2 && exp.bytes === new TextEncoder().encode(exp.json).length);
}

{
  // Round-trip through the hardened importer: export-all output must need
  // zero parser relaxation.
  const exp = app.buildAllChatsExport();
  const res = core.parseChatImport(exp.json);
  check("round-trip: parser accepts the export-all file as-is", res.error === "" && res.chats.length === 2, res.error);
  check("round-trip: titles + message content survive", res.chats.map((c) => c.title).join("|") === "Trip ideas|Recipes" && res.chats[0].messages[0].content === "Plan a trip" && res.chats[1].messages[1].content === "Fluff them.");
  check("round-trip: ids are regenerated, unique, not the originals", res.chats.every((c) => c.id.startsWith("ci") && c.id !== "c1" && c.id !== "c2") && new Set(res.chats.map((c) => c.id)).size === 2);
  check("round-trip: nothing smuggled in (unknown chat fields dropped, flags reset)", res.chats.every((c) => c.apiKey === undefined && c.pinned === undefined && c.secret === false && c.shared === false));
  check("round-trip: attachments survive (image data:image, text capped at 8000)", (() => { const atts = res.chats[0].messages[0].attachments || []; return atts.length === 2 && atts[0].dataUrl === IMG && atts[0].thumbDataUrl === IMG && atts[1].text.length === 8000; })());
  check("round-trip: citation sources survive the whitelist", res.chats[0].messages[1].sources?.[0]?.url === "https://guide.example/");
}

{
  const before = created.length;
  app.exportAllChats();
  const toasts = toastsSince(before);
  const anchors = anchorsSince(before);
  check("export all downloads one dated JSON file (mocked anchor clicked once)", anchors.length === 1 && /^freechat-chats-\d{4}-\d{2}-\d{2}\.json$/.test(anchors[0].download) && anchors[0].clicks === 1 && anchors[0].href === "blob:mock-freechat", anchors[0] && anchors[0].download);
  check("export all toast states count + secret exclusion, ok kind", toasts.length === 1 && toasts[0].textContent === "Exported 2 chats (secret chats are never included)." && toasts[0].className === "toast toast-ok", toasts[0] && toasts[0].textContent);
}

// ---------- scenario 2: only secret chats saved → nothing to export ----------
store["fc-chats"] = JSON.stringify([{ id: "cx", title: "Secret chat", messages: [{ role: "user", content: "hi" }], secret: true, updated: 1 }]);
const emptyMod = await import(new URL("js/app.js?empty=1", root).href);
await new Promise((r) => setTimeout(r, 50));
{
  const exp = emptyMod.buildAllChatsExport();
  check("empty export: zero saved chats serialize to []", exp.count === 0 && exp.json === "[]");
  const before = created.length;
  emptyMod.exportAllChats();
  const toasts = toastsSince(before);
  const anchors = anchorsSince(before);
  check("empty export: no download, informative toast keeps the secret note", anchors.length === 0 && toasts.length === 1 && /No saved chats to export/.test(toasts[0].textContent) && /secret chats are never included/.test(toasts[0].textContent), toasts[0] && toasts[0].textContent);
}

// ---------- scenario 3: oversized export → warned, never silently truncated ----------
const HUGE = "data:image/png;base64," + "A".repeat(21_000_000);
store["fc-chats"] = JSON.stringify([{ id: "cbig", title: "Huge image", messages: [{ role: "user", content: "", attachments: [{ name: "huge.png", kind: "image", dataUrl: HUGE }] }], secret: false, updated: 1 }]);
const bigMod = await import(new URL("js/app.js?big=1", root).href);
await new Promise((r) => setTimeout(r, 50));
{
  const exp = bigMod.buildAllChatsExport();
  check("oversized export: byte count is honest (> 20 MB import guard)", exp.bytes > 20 * 1024 * 1024, String(exp.bytes));
  check("oversized export: content is never silently truncated", exp.json.includes(HUGE));
  const before = created.length;
  bigMod.exportAllChats();
  const toasts = toastsSince(before);
  check("oversized export: toast warns it may not re-import", toasts.length === 1 && /Exported 1 chat\b/.test(toasts[0].textContent) && /secret chats are never included/.test(toasts[0].textContent) && /20 MB import limit/.test(toasts[0].textContent) && /may not re-import/.test(toasts[0].textContent), toasts[0] && toasts[0].textContent);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);