#!/usr/bin/env node
// Composer-drafts tests: unsent text is saved per chat as you type (memory
// instantly, localStorage debounced 500 ms, flushed on pagehide), restored
// when a chat is opened, cleared on send or when the input empties; secret
// chats' drafts never touch storage; malformed blobs read as none; the
// sidebar marks drafts without reordering — driven under DOM stubs like the
// think-preview suite (send() end-to-end via the composer submit handler
// with a controllable SSE stream; offline model list from a seeded
// fc-gatecat cache). Each scenario gets its own module instance
// (cache-busted query import). Discrimination: every check fails against
// pre-feature code — no fc-drafts was ever written, no pill ever rendered,
// and switching chats blanked the composer.
// Run:
//   node --loader ./tests/loader.mjs tests/test_app_drafts.mjs

const created = [];
const els = new Map(); // selector -> element (per-selector, like a real DOM)
const docAttrs = {}; // documentElement attributes, recorded for assertions
const detailsEls = []; // every <details> the app creates
const winL = {}; // window-level listeners (the pagehide-flush test fires these)

const mkEl = (tag) => ({
  tag: tag || "",
  classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
  style: { setProperty(){}, removeProperty(){}, getPropertyValue: () => "" },
  dataset: {}, children: [], childNodes: [],
  setAttribute(k, v) { (this.attrs ||= {})[k] = String(v); },
  getAttribute(k) { return this.attrs?.[k] ?? null; },
  removeAttribute(k) { if (this.attrs) delete this.attrs[k]; },
  listeners: {}, // recorded so scenarios can fire input/submit/click events
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
  fire(t, ev) { for (const fn of this.listeners[t] || []) fn(ev || {}); },
  appendChild(c){ c.parentElement = this; this.children.push(c); return c; },
  prepend(){}, remove(){ this.removed = true; if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((x) => x !== this); },
  querySelector(selStr) {
    const m = /^option\[value='([^']+)'\]$/.exec(String(selStr));
    if (m) return this.children.find((c) => c.tag === "option" && c.value === m[1]) || null;
    // paintStreamBubble looks up the stream-tail node it appended; the stub
    // must find it by class or the tail text never lands.
    if (selStr === ".stream-tail") return this.children.find((c) => c.className === "stream-tail") || null;
    // paintDraftIndicator looks up the ✎ pill inside a chat row.
    if (selStr === ".c-draft") return this.children.find((c) => c.className === "c-draft") || null;
    return null;
  },
  querySelectorAll: () => [],
  focus(){}, closest: () => null,
  click(){ this.clicks = (this.clicks || 0) + 1; },
  innerHTML: "", textContent: "", hidden: false, value: "", checked: false, disabled: false,
  scrollHeight: 0, scrollTop: 0, clientHeight: 0, offsetParent: null, parentElement: null,
  lastElementChild: null, firstElementChild: null,
});
const getEl = (sel) => { if (!els.has(sel)) els.set(sel, mkEl()); return els.get(sel); };
Object.defineProperty(globalThis, "document", { value: {
  querySelector: (sel) => getEl(sel), querySelectorAll: () => [], getElementById: () => null,
  // The live think block is a <details> whose children the app reaches via
  // querySelector(".think-body"/".think-label") — materialize persistent
  // child stubs so paint effects are observable.
  createElement: (tag) => {
    const el = mkEl(tag);
    created.push(el);
    if (tag === "details") {
      const body = mkEl("div");
      const label = mkEl("span");
      el._kids = { ".think-body": body, ".think-label": label };
      el.querySelector = (sel) => el._kids[sel] || null;
      detailsEls.push(el);
    }
    return el;
  },
  createTextNode: (t) => ({ textContent: String(t) }),
  addEventListener(){},
  documentElement: {
    setAttribute(k, v) { docAttrs[k] = String(v); },
    getAttribute: (k) => docAttrs[k] ?? null,
    removeAttribute(k) { delete docAttrs[k]; },
    classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
    style: { setProperty(){}, removeProperty(){}, getPropertyValue: () => "" },
  },
  body: mkEl(), activeElement: null, hidden: false,
}, configurable: true });
const store = {};
Object.defineProperty(globalThis, "localStorage", { value: { getItem(k){ return store[k] ?? null; }, setItem(k,v){ store[k]=String(v); }, removeItem(k){ delete store[k]; } }, configurable: true });
// Node 20 has no native navigator (Node 21+ does) — suites driving send()/boot need it.
Object.defineProperty(globalThis, "navigator", { value: { onLine: true, language: "en-US", userAgent: "node-test", clipboard: { writeText: async () => {} } }, configurable: true });
// paintDraftIndicator escapes row selectors with CSS.escape.
globalThis.CSS = { escape: (s) => String(s) };
globalThis.matchMedia = () => ({ matches: false, addEventListener(){} });
globalThis.DOMParser = class { parseFromString() { return { querySelector: () => null }; } };
globalThis.XMLSerializer = class { serializeToString() { return ""; } };
globalThis.requestAnimationFrame = (cb) => cb(); // synchronous: paints are deterministic
// Recording window listeners: the pagehide-flush check fires what wire() registered.
globalThis.addEventListener = (t, fn) => { (winL[t] ||= []).push(fn); };
globalThis.window = globalThis;
Object.defineProperty(globalThis, "location", { value: { href: "https://mark44928.github.io/FreeChat/", protocol: "https:", hash: "", search: "", pathname: "/FreeChat/", replaceState() {}, assign() {} }, configurable: true });
globalThis.speechSynthesis = undefined;

// Controllable SSE stream: the test pushes chunks; each read() delivers one
// queued chunk and parks until the next arrives. Everything that is not the
// kilo chat endpoint 503s (the seeded gate cache keeps the model list offline).
const enc = new TextEncoder();
let sseQueue = [];
let sseWaiters = [];
let sseClosed = false;
const ssePush = (s) => { sseQueue.push(enc.encode(s)); const w = sseWaiters.shift(); if (w) w(); };
const sseClose = () => { sseClosed = true; const w = sseWaiters.shift(); if (w) w(); };
const sseReset = () => { sseQueue = []; sseWaiters = []; sseClosed = false; };
globalThis.fetch = async (url) => {
  const u = String(url || "");
  if (u.includes("kilo.ai") && u.includes("/chat/completions")) {
    return {
      ok: true, status: 200,
      headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "text/event-stream" : null) },
      body: { getReader() { return {
        read: async () => {
          for (;;) {
            if (sseQueue.length) return { done: false, value: sseQueue.shift() };
            if (sseClosed) return { done: true, value: undefined };
            await new Promise((r) => sseWaiters.push(r));
          }
        },
        cancel: async () => sseClose(),
      }; } },
    };
  }
  return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};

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

const root = new URL("..", import.meta.url);
const reset = () => {
  for (const k of Object.keys(store)) delete store[k];
  for (const k of Object.keys(docAttrs)) delete docAttrs[k];
  // Stale module listeners must never fire again: a previous instance's
  // flushDrafts would persist ITS draftMem into the current store.
  for (const k of Object.keys(winL)) delete winL[k];
  els.clear();
  created.length = 0;
  detailsEls.length = 0;
  sseReset();
};
const seedGate = () => { store["fc-gatecat"] = JSON.stringify({ kilo: { at: Date.now(), rows: [{ id: "test-model", isFree: true }] } }); store["fc-auto-route-model"] = "on"; };
// cb (Beta) has messages + newer timestamp; ca (Alpha) is empty → boot's
// blankChat() lands on ca. The seeded fc-drafts gives cb a draft and a
// "ghost" key for a chat id that does not exist (orphan-filter probe).
const seedChats = () => {
  store["fc-chats"] = JSON.stringify([
    { id: "cb", title: "Beta", messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "yo" }], updated: 2000 },
    { id: "ca", title: "Alpha", messages: [], updated: 1000 },
  ]);
  store["fc-active"] = "ca";
};
const waitFor = async (pred, ms = 4000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 5));
  }
  return !!pred();
};
const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const tChunk = (t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t }, finish_reason: "stop" }] })}\n\n`;
const lastAssistant = () => {
  try { return JSON.parse(store["fc-chats"] || "[]").flatMap((c) => c.messages).filter((m) => m.role === "assistant").at(-1); }
  catch { return null; }
};
const typeIn = (text) => { const inp = getEl("#input"); inp.value = text; inp.fire("input", { target: inp }); };
const draftsLS = () => { try { return JSON.parse(store["fc-drafts"] || "{}"); } catch { return null; } };
const firePagehide = () => { for (const fn of winL.pagehide || []) fn({}); };

// ---------- scenario A: save-as-typed, restore on switch, empty clears ----------
reset();
seedGate();
seedChats();
store["fc-drafts"] = JSON.stringify({ cb: "hello B", ghost: "orphan" });
const modA = await import(new URL("js/app.js?drA=1", root).href);
await new Promise((r) => setTimeout(r, 50));
const listA = getEl("#chat-list").innerHTML;
check("A/boot: the seeded draft renders its ✎ pill in the sidebar",
  listA.includes("✎ Draft"), listA.slice(0, 300));
check("A/order: drafts do not reorder the list (updated-desc sort intact)",
  listA.indexOf('data-id="cb"') >= 0 && listA.indexOf('data-id="cb"') < listA.indexOf('data-id="ca"'),
  listA.slice(0, 160));
typeIn("text A");
await settle(600);
check("A/type: typing persists the draft (debounced), and the orphan chat id is filtered out",
  draftsLS()?.ca === "text A" && draftsLS()?.cb === "hello B" && !("ghost" in (draftsLS() || {})),
  store["fc-drafts"] || "none");
modA.switchToChat("cb");
check("A/switch: opening a chat restores its own draft into the composer",
  getEl("#input").value === "hello B", getEl("#input").value);
modA.switchToChat("ca");
check("A/switch: coming back restores the typed draft",
  getEl("#input").value === "text A", getEl("#input").value);
typeIn("   ");
await settle(600);
check("A/empty: whitespace-only input clears that chat's draft (others survive)",
  !("ca" in (draftsLS() || {})) && draftsLS()?.cb === "hello B",
  store["fc-drafts"] || "none");

// ---------- scenario B: send clears the sender's draft only ----------
reset();
seedGate();
seedChats();
store["fc-drafts"] = JSON.stringify({ cb: "hello B" });
const modB = await import(new URL("js/app.js?drB=1", root).href);
await new Promise((r) => setTimeout(r, 50));
modB.switchToChat("ca");
typeIn("send me");
await settle(600);
getEl("#composer").fire("submit", { preventDefault() {} });
await settle(50); // let send() reach the stream reader
ssePush(tChunk("Done."));
sseClose();
const doneB = await waitFor(() => lastAssistant()?.content === "Done.");
check("B/send: the sent chat's draft is cleared at once; the other chat's draft survives",
  doneB && !("ca" in (draftsLS() || {})) && draftsLS()?.cb === "hello B",
  store["fc-drafts"] || "none");
check("B/send: the composer is empty after send (existing behavior untouched)",
  getEl("#input").value === "", JSON.stringify(getEl("#input").value));

// ---------- scenario C: malformed blob + pagehide flush ----------
reset();
seedGate();
seedChats();
store["fc-drafts"] = "{oops"; // malformed: reads as no drafts, never throws
const modC = await import(new URL("js/app.js?drC=1", root).href);
await new Promise((r) => setTimeout(r, 50));
check("C/boot: a malformed drafts blob degrades to none without crashing or pill-ing",
  !getEl("#chat-list").innerHTML.includes("✎ Draft"),
  getEl("#chat-list").innerHTML.slice(0, 200));
modC.switchToChat("ca");
typeIn("flush me");
firePagehide();
check("C/pagehide: the flush writes storage immediately (no debounce wait)",
  draftsLS()?.ca === "flush me", store["fc-drafts"] || "none");

// ---------- scenario D: secret-chat drafts never touch storage ----------
reset();
seedGate();
const modD = await import(new URL("js/app.js?drD=1", root).href);
await new Promise((r) => setTimeout(r, 50));
getEl("#temp-toggle").fire("click"); // startChat(true) on the blank boot chat
typeIn("secret text");
firePagehide();
check("D/secret: a secret chat's draft stays in memory — storage never sees it",
  !(store["fc-drafts"] || "").includes("secret text"),
  store["fc-drafts"] || "none");
check("D/secret: the secret chat is not listed, so it carries no pill",
  !getEl("#chat-list").innerHTML.includes("✎ Draft"),
  getEl("#chat-list").innerHTML.slice(0, 200));

// ---------- scenario E: switching chats during a live stream keeps it running ----------
reset();
seedGate();
seedChats();
const modE = await import(new URL("js/app.js?drE=1", root).href);
await new Promise((r) => setTimeout(r, 50));
modE.switchToChat("ca");
typeIn("stream stays here");
getEl("#composer").fire("submit", { preventDefault() {} });
await settle(50);
modE.switchToChat("cb");
check("E/switch: chats can be switched while a reply streams",
  store["fc-active"] === "cb", store["fc-active"]);
ssePush(tChunk("Finished."));
sseClose();
check("E/stream: the reply finishes in its original chat while another is open",
  await waitFor(() => lastAssistant()?.content === "Finished."), JSON.stringify(lastAssistant()));
modE.switchToChat("ca");
check("E/return: the streaming chat shows the completed reply",
  store["fc-active"] === "ca" && getEl("#messages").innerHTML.includes("Finished."),
  getEl("#messages").innerHTML.slice(-200));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);