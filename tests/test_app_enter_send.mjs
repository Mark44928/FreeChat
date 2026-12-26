#!/usr/bin/env node
// Enter-to-send setting tests: ON is today's behavior (Enter sends,
// Shift+Enter newline), OFF keeps Enter a native newline and sends on
// Ctrl/Cmd+Enter, IME composition never submits in either mode, the
// placeholder/kbd hint follow the mode, the toggle persists across reload,
// and the send gates (offline) still apply in OFF mode — run under DOM
// stubs like boot-smoke (markdown-it is stubbed via tests/loader.mjs).
// Sends are driven through the real composer keydown listener with a
// controllable SSE fetch stub + a seeded fc-gatecat cache (no network).
// Discrimination: every toggle/hint/boot-read/gate check FAILS against
// pre-feature code (no toggle, no OFF branch, placeholder hardcoded).
// Run:
//   node --loader ./tests/loader.mjs tests/test_app_enter_send.mjs
import { readFileSync } from "node:fs";

const created = [];
const els = new Map(); // selector -> element (per-selector, like a real DOM)
const mkEl = (tag) => ({
  tag: tag || "",
  classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
  style: { setProperty(){}, removeProperty(){}, getPropertyValue: () => "" },
  dataset: {}, children: [], childNodes: [],
  setAttribute(k, v) { (this.attrs ||= {})[k] = String(v); },
  getAttribute(k) { return this.attrs?.[k] ?? null; },
  removeAttribute(k) { if (this.attrs) delete this.attrs[k]; },
  listeners: {}, // recorded so scenarios can fire change/keydown events
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
  fire(t, ev) { for (const fn of this.listeners[t] || []) fn(ev || {}); },
  appendChild(c){ c.parentElement = this; this.children.push(c); return c; },
  prepend(){}, remove(){ this.removed = true; if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((x) => x !== this); },
  querySelector(selStr) {
    // paintStreamBubble looks up the stream-tail node it appended; the stub
    // must find it by class or the tail text never lands.
    if (selStr === ".stream-tail") return this.children.find((c) => c.className === "stream-tail") || null;
    return this._kids?.[selStr] || null;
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
  // child stubs so send()'s streaming paint never dereferences null.
  createElement: (tag) => {
    const el = mkEl(tag);
    created.push(el);
    if (tag === "details") {
      el._kids = { ".think-body": mkEl("div"), ".think-label": mkEl("span") };
    }
    return el;
  },
  createTextNode: (t) => ({ textContent: String(t) }),
  addEventListener(){},
  documentElement: { setAttribute(){}, getAttribute: () => null, removeAttribute(){}, style: { setProperty(){}, getPropertyValue: () => "" }, classList: { add(){}, remove(){}, toggle(){}, contains: () => false } },
  body: mkEl(), activeElement: null, hidden: false,
}, configurable: true });
const store = {};
Object.defineProperty(globalThis, "localStorage", { value: { getItem(k){ return store[k] ?? null; }, setItem(k,v){ store[k]=String(v); }, removeItem(k){ delete store[k]; } }, configurable: true });
globalThis.matchMedia = () => ({ matches: false, addEventListener(){}, removeEventListener(){} }); // desktop (fine pointer)
// Controllable navigator: the offline-gate scenario flips onLine.
const nav = { onLine: true, language: "en-US", userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/126.0.0.0 Safari/537.36", standalone: false };
Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true });
globalThis.DOMParser = class { parseFromString() { return { querySelector: () => null }; } };
globalThis.XMLSerializer = class { serializeToString() { return ""; } };
globalThis.requestAnimationFrame = (cb) => cb();
globalThis.addEventListener = () => {};
globalThis.window = globalThis;
Object.defineProperty(globalThis, "location", { value: { href: "https://mark44928.github.io/FreeChat/", protocol: "https:", hash: "", pathname: "/FreeChat/" }, configurable: true });
globalThis.speechSynthesis = undefined;

// Controllable SSE stream (think-preview pattern): one queued stop chunk per
// send keeps streaming deterministic and fast; everything else 503s.
const enc = new TextEncoder();
let sseQueue = [];
let sseWaiters = [];
let sseClosed = false;
const ssePush = (s) => { sseQueue.push(enc.encode(s)); const w = sseWaiters.shift(); if (w) w(); };
const sseClose = () => { sseClosed = true; const w = sseWaiters.shift(); if (w) w(); };
const sseReset = () => { sseQueue = []; sseWaiters = []; sseClosed = false; };
const tChunk = (t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t }, finish_reason: "stop" }] })}\n\n`;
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
  els.clear();
  created.length = 0;
  sseReset();
  nav.onLine = true;
};
// One free kilo model in the gateway cache: send() passes its model guard.
const seedGate = () => { store["fc-gatecat"] = JSON.stringify({ kilo: { at: Date.now(), rows: [{ id: "test-model", isFree: true }] } }); store["fc-auto-route-model"] = "on"; };
const waitFor = async (pred, ms = 4000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 5));
  }
  return !!pred();
};
const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const PH_ON = "Message FreeChat… (Enter to send, Shift+Enter for newline)";
const PH_OFF = "Message FreeChat… (Ctrl+Enter to send)";
const key = (o = {}) => getEl("#input").fire("keydown", {
  key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, isComposing: false,
  preventDefault() { this.prevented = true; }, ...o,
});
const userMessages = () => {
  try { return JSON.parse(store["fc-chats"] || "[]").flatMap((c) => c.messages).filter((m) => m.role === "user"); } catch { return []; }
};
const lastAssistant = () => {
  try { return JSON.parse(store["fc-chats"] || "[]").flatMap((c) => c.messages).filter((m) => m.role === "assistant").at(-1); } catch { return null; }
};
// A full gated send: queue one stop chunk, press the keys, wait for the
// completed turn (streaming back to false, ready for the next send).
const sendWith = async (press) => {
  sseReset();
  ssePush(tChunk("ok"));
  sseClose();
  getEl("#input").value = "test prompt";
  press();
  return waitFor(() => lastAssistant()?.content === "ok");
};
// A no-send probe: press and settle — nothing may reach the wire/storage.
const pressAndSettle = async (press) => {
  getEl("#input").value = "test prompt";
  press();
  await settle(150);
};

// ---------- scenario A: boot default, toggle persistence, placeholder swap ----------
reset();
seedGate();
await import(new URL("js/app.js?esA=1", root).href);
await settle();
check("A/boot: default is On and the default is persisted",
  getEl("#enter-send-toggle").value === "on" && store["fc-enter-send"] === "on",
  `${getEl("#enter-send-toggle").value} / ${String(store["fc-enter-send"])}`);
check("A/boot: the placeholder + hint show the Enter-to-send mode",
  getEl("#input").placeholder === PH_ON && /<kbd>Enter<\/kbd> send/.test(getEl("#composer-hint").innerHTML),
  `${getEl("#input").placeholder} / ${getEl("#composer-hint").innerHTML}`);
getEl("#enter-send-toggle").fire("change", { target: { value: "off" } });
check("A/change: Off persists and the placeholder + hint swap to Ctrl+Enter",
  store["fc-enter-send"] === "off" && getEl("#enter-send-toggle").value === "off"
  && getEl("#input").placeholder === PH_OFF && /<kbd>Ctrl<\/kbd>\+<kbd>Enter<\/kbd> send/.test(getEl("#composer-hint").innerHTML),
  `${getEl("#input").placeholder} / ${getEl("#composer-hint").innerHTML}`);
// "Reload": same store, fresh element stubs, fresh module instance — the
// boot read must land.
els.clear();
created.length = 0;
await import(new URL("js/app.js?esA2=1", root).href);
await settle();
check("A/reload: a stored Off is read at boot (toggle + placeholder)",
  getEl("#enter-send-toggle").value === "off" && getEl("#input").placeholder === PH_OFF,
  `${getEl("#enter-send-toggle").value} / ${getEl("#input").placeholder}`);
getEl("#enter-send-toggle").fire("change", { target: { value: "on" } });
check("A/change: flipping back persists On too", store["fc-enter-send"] === "on" && getEl("#input").placeholder === PH_ON);

// ---------- scenario B: ON is today's behavior ----------
reset();
seedGate();
await import(new URL("js/app.js?esB=1", root).href);
await settle();
const doneB = await sendWith(() => key());
check("B/ON: plain Enter sends (today's behavior)", doneB && userMessages().length === 1 && userMessages()[0].content === "test prompt", `users=${userMessages().length}`);
await pressAndSettle(() => key({ shiftKey: true }));
check("B/ON: Shift+Enter does not send", userMessages().length === 1, `users=${userMessages().length}`);
await pressAndSettle(() => key({ isComposing: true }));
check("B/ON: composing Enter never sends (IME guard)", userMessages().length === 1, `users=${userMessages().length}`);

// ---------- scenario C: OFF — Enter is a newline, Ctrl/Cmd+Enter sends ----------
reset();
seedGate();
store["fc-enter-send"] = "off";
await import(new URL("js/app.js?esC=1", root).href);
await settle();
check("C/boot: a stored Off is read at boot", getEl("#enter-send-toggle").value === "off" && getEl("#input").placeholder === PH_OFF);
await pressAndSettle(() => key());
check("C/OFF: plain Enter does not submit (newline, no gate reached)", userMessages().length === 0, `users=${userMessages().length}`);
const doneC1 = await sendWith(() => key({ ctrlKey: true }));
check("C/OFF: Ctrl+Enter submits through the same gated send()", doneC1 && userMessages().length === 1, `users=${userMessages().length}`);
const doneC2 = await sendWith(() => key({ metaKey: true }));
check("C/OFF: Cmd+Enter submits too", doneC2 && userMessages().length === 2, `users=${userMessages().length}`);
await pressAndSettle(() => key({ ctrlKey: true, isComposing: true }));
check("C/OFF: composing Ctrl+Enter never sends (IME guard kept)", userMessages().length === 2, `users=${userMessages().length}`);
await pressAndSettle(() => key());
check("C/OFF: plain Enter still inert after a successful Ctrl+Enter send", userMessages().length === 2, `users=${userMessages().length}`);

// ---------- scenario D: the offline gate still applies in OFF mode ----------
reset();
seedGate();
store["fc-enter-send"] = "off";
nav.onLine = false;
await import(new URL("js/app.js?esD=1", root).href);
await settle();
await pressAndSettle(() => key({ ctrlKey: true }));
check("D/OFF+offline: Ctrl+Enter is blocked by the offline gate + toast",
  userMessages().length === 0 && getEl("#toasts").children.some((t) => /offline/i.test(t.textContent || "")),
  `users=${userMessages().length} toasts=${getEl("#toasts").children.map((t) => t.textContent).join("|")}`);
nav.onLine = true;
const doneD = await sendWith(() => key({ ctrlKey: true }));
check("D/OFF+online: back online, Ctrl+Enter sends again", doneD && userMessages().length === 1, `users=${userMessages().length}`);

// ---------- scenario E: docs + wiring contracts ----------
const appSrc = readFileSync(new URL("js/app.js", root), "utf8");
const html = readFileSync(new URL("index.html", root), "utf8");
const readme = readFileSync(new URL("README.md", root), "utf8");
check("E/pins: toggle sits in the Appearance group right after Thinking preview",
  html.includes('id="enter-send-toggle"') && html.includes(">Send with Enter</span>")
  && html.indexOf('id="think-preview-toggle"') < html.indexOf('id="enter-send-toggle"'));
check("E/pins: LS key + boot read + change wiring follow the think-preview pattern",
  appSrc.includes('enterSend: "fc-enter-send"')
  && appSrc.includes('applyEnterSend(store.get(LS.enterSend) || "on");')
  && appSrc.includes('$("#enter-send-toggle")?.addEventListener("change", (e) => applyEnterSend(e.target.value));'));
check("E/pins: keydown reads the flag at press time and keeps the IME guard",
  appSrc.includes("if (!enterSendOn) {") && appSrc.includes("!e.isComposing") && appSrc.includes("enterSendOn = v === \"on\";"));
check("E/pins: README documents the toggle", /Send with Enter/i.test(readme));
check("E/pins: gate runs this test file",
  readFileSync(new URL("Makefile", root), "utf8").includes("tests/test_app_enter_send.mjs"));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);