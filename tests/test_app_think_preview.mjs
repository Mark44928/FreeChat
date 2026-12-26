#!/usr/bin/env node
// Thinking-preview toggle tests: OFF must suppress ALL live per-chunk
// reasoning paint while reasoning still accumulates, ON keeps today's
// behavior, the completed turn is identical in both, the stored toggle
// survives reload, and a mid-stream flip is honored at chunk time — run
// under DOM stubs like boot-smoke (markdown-it is stubbed via
// tests/loader.mjs). send() is driven end-to-end through the composer
// submit handler with a fetch stub that serves a controllable SSE stream
// (one queued chunk per read()), and the model list comes from a seeded
// fc-gatecat cache so no network is touched. Each scenario gets its own
// module instance (cache-busted query import). Discrimination: every
// OFF/flip/boot-read check FAILS against pre-feature code (which always
// painted and never read a toggle); the identical-completion check is a
// non-regression pin (true before and after by contract).
// Run:
//   node --loader ./tests/loader.mjs tests/test_app_think_preview.mjs
import { readFileSync } from "node:fs";

const created = [];
const els = new Map(); // selector -> element (per-selector, like a real DOM)
const docAttrs = {}; // documentElement attributes, recorded for assertions
const detailsEls = []; // every <details> the app creates (the live think block)
const mkEl = (tag) => ({
  tag: tag || "",
  classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
  style: { setProperty(){}, removeProperty(){}, getPropertyValue: () => "" },
  dataset: {}, children: [], childNodes: [],
  setAttribute(k, v) { (this.attrs ||= {})[k] = String(v); },
  getAttribute(k) { return this.attrs?.[k] ?? null; },
  removeAttribute(k) { if (this.attrs) delete this.attrs[k]; },
  listeners: {}, // recorded so scenarios can fire change/submit events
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
  // child stubs so paint effects are observable (paintStreamBubble writes
  // innerHTML + a .stream-tail text node into the body stub).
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
globalThis.matchMedia = () => ({ matches: false, addEventListener(){} });
globalThis.DOMParser = class { parseFromString() { return { querySelector: () => null }; } };
globalThis.XMLSerializer = class { serializeToString() { return ""; } };
globalThis.requestAnimationFrame = (cb) => cb(); // synchronous: paints are deterministic
globalThis.addEventListener = () => {};
globalThis.window = globalThis;
Object.defineProperty(globalThis, "location", { value: { href: "https://mark44928.github.io/FreeChat/", protocol: "https:", hash: "", pathname: "/FreeChat/" }, configurable: true });
globalThis.speechSynthesis = undefined;

// Controllable SSE stream: the test pushes chunks; each read() delivers one
// queued chunk and parks until the next arrives, so mid-stream flips are
// deterministic. Everything that is not the kilo chat endpoint 503s (the
// seeded gate cache keeps the model list offline-complete).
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
  els.clear();
  created.length = 0;
  detailsEls.length = 0;
  sseReset();
};
// One free kilo model in the gateway cache: loadModels maps it offline and
// the auto-picker makes it the active model, so send() passes its guards.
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
const rChunk = (t) => `data: ${JSON.stringify({ choices: [{ delta: { reasoning: t } }] })}\n\n`;
const tChunk = (t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t }, finish_reason: "stop" }] })}\n\n`;
const bodyText = (el) => (el.innerHTML || "") + el.children.map((c) => c.textContent || "").join("");
const lastAssistant = () => {
  try { return JSON.parse(store["fc-chats"] || "[]").flatMap((c) => c.messages).filter((m) => m.role === "assistant").at(-1); } catch { return null; }
};
const startSend = async () => {
  getEl("#input").value = "test prompt";
  getEl("#composer").fire("submit", { preventDefault() {} });
  return waitFor(() => detailsEls.length > 0);
};
// Final-state identity normalizes the two wall-clock artifacts (the message
// time chip and the "Thought for Ns" label — a function of real elapsed
// time, not of the toggle).
const normFinal = (s) => String(s).replace(/<time[^>]*>[^<]*<\/time>/g, "<time/>").replace(/Thought for[^<]*/g, "Thought");

// ---------- scenario A: default ON + the toggle reads/writes like mascot/jump ----------
reset();
seedGate();
await import(new URL("js/app.js?tpA=1", root).href);
await new Promise((r) => setTimeout(r, 50));
check("A/boot: default is On and the default is persisted",
  getEl("#think-preview-toggle").value === "on" && store["fc-think-preview"] === "on",
  `${getEl("#think-preview-toggle").value} / ${String(store["fc-think-preview"])}`);
getEl("#think-preview-toggle").fire("change", { target: { value: "off" } });
check("A/change: the handler persists the new value (mascot/jump pattern)",
  store["fc-think-preview"] === "off" && getEl("#think-preview-toggle").value === "off");
getEl("#think-preview-toggle").fire("change", { target: { value: "on" } });
check("A/change: flipping back persists On too", store["fc-think-preview"] === "on");

// ---------- scenario B: OFF from the start — zero streaming paint, no data loss ----------
reset();
seedGate();
store["fc-think-preview"] = "off";
const modB = await import(new URL("js/app.js?tpB=1", root).href);
await new Promise((r) => setTimeout(r, 50));
check("B/boot: a stored Off is read at boot",
  getEl("#think-preview-toggle").value === "off" && store["fc-think-preview"] === "off",
  getEl("#think-preview-toggle").value);
sseReset();
await startSend();
const thinkB = detailsEls.at(-1);
const bodyB = thinkB.querySelector(".think-body");
const labelB = thinkB.querySelector(".think-label");
ssePush(rChunk("Step one. "));
await settle();
ssePush(rChunk("Step two."));
await settle();
check("B/OFF: the think body is never painted mid-stream",
  bodyText(bodyB) === "", JSON.stringify(bodyText(bodyB)));
check("B/OFF: the label stays the static indicator (block open, no counter)",
  labelB.textContent === "" && thinkB.open === true,
  `label=${JSON.stringify(labelB.textContent)} open=${thinkB.open}`);
ssePush(tChunk("Final answer ready."));
sseClose();
const doneB = await waitFor(() => lastAssistant()?.content === "Final answer ready.");
const msgB = lastAssistant();
check("B/OFF: reasoning still accumulated (no data loss)",
  doneB && !!msgB && msgB.reasoning === "Step one. Step two." && typeof msgB.reasoningMs === "number",
  JSON.stringify(msgB && { reasoning: msgB.reasoning, reasoningMs: msgB.reasoningMs }));
const htmlB = getEl("#messages").innerHTML;
check("B/OFF: the final collapsed think block renders the full reasoning",
  doneB && /<details class="think"/.test(htmlB) && htmlB.includes("Step one. Step two.") && htmlB.includes("think-label"),
  htmlB.slice(0, 200));

// ---------- scenario C: ON — today's behavior, painted per chunk ----------
reset();
seedGate();
store["fc-think-preview"] = "on";
const modC = await import(new URL("js/app.js?tpC=1", root).href);
await new Promise((r) => setTimeout(r, 50));
sseReset();
await startSend();
const thinkC = detailsEls.at(-1);
const bodyC = thinkC.querySelector(".think-body");
const labelC = thinkC.querySelector(".think-label");
ssePush(rChunk("Step one. "));
await waitFor(() => bodyText(bodyC).includes("Step one."), 1000);
check("C/ON: the first reasoning chunk paints (today's behavior)",
  bodyText(bodyC).includes("Step one.") && /^Thinking… \d+s$/.test(labelC.textContent),
  `${JSON.stringify(bodyText(bodyC))} / ${JSON.stringify(labelC.textContent)}`);
ssePush(rChunk("Step two."));
await waitFor(() => bodyText(bodyC).includes("Step two."), 1000);
check("C/ON: later chunks repaint the accumulation", bodyText(bodyC).includes("Step two."));
ssePush(tChunk("Final answer ready."));
sseClose();
const doneC = await waitFor(() => lastAssistant()?.content === "Final answer ready.");
const msgC = lastAssistant();
check("C/ON: completion stores the same reasoning", doneC && msgC?.reasoning === "Step one. Step two.", msgC && msgC.reasoning);
check("C/ON: the live think block collapses once the answer starts (a queued frame must not re-open it)",
  thinkC.open === false && !/^Thinking…/.test(labelC.textContent),
  `open=${thinkC.open} label=${JSON.stringify(labelC.textContent)}`);
const htmlC = getEl("#messages").innerHTML;

// ---------- scenario D: identical completion state in both modes ----------
check("D/identity: the final rendered turn is identical with the preview ON or OFF",
  normFinal(htmlB) === normFinal(htmlC),
  `OFF: ${normFinal(htmlB).slice(0, 160)}\nON:  ${normFinal(htmlC).slice(0, 160)}`);

// ---------- scenario E: mid-stream flip honored at chunk time ----------
reset();
seedGate();
store["fc-think-preview"] = "on";
const modE = await import(new URL("js/app.js?tpE=1", root).href);
await new Promise((r) => setTimeout(r, 50));
sseReset();
await startSend();
const thinkE = detailsEls.at(-1);
const bodyE = thinkE.querySelector(".think-body");
ssePush(rChunk("First thought. "));
await waitFor(() => bodyText(bodyE).includes("First thought."), 1000);
check("E/flip: chunk 1 painted while ON", bodyText(bodyE).includes("First thought."));
getEl("#think-preview-toggle").fire("change", { target: { value: "off" } });
check("E/flip: the toggle handler records the mid-stream flip", store["fc-think-preview"] === "off");
ssePush(rChunk("Second thought."));
await settle();
check("E/flip: chunks after an OFF flip are not painted (chunk-time check, not a boot snapshot)",
  !bodyText(bodyE).includes("Second thought."), bodyText(bodyE));
getEl("#think-preview-toggle").fire("change", { target: { value: "on" } });
ssePush(rChunk("Third thought."));
await waitFor(() => bodyText(bodyE).includes("Third thought."), 1000);
check("E/flip: flipping back ON resumes painting the full accumulation",
  bodyText(bodyE).includes("First thought.") && bodyText(bodyE).includes("Second thought.") && bodyText(bodyE).includes("Third thought."),
  bodyText(bodyE));
ssePush(tChunk("Final answer ready."));
sseClose();
const doneE = await waitFor(() => lastAssistant()?.content === "Final answer ready.");
const msgE = lastAssistant();
check("E/flip: every chunk accumulated despite the flips",
  doneE && msgE?.reasoning === "First thought. Second thought.Third thought.", msgE && msgE.reasoning);

// ---------- scenario F: docs, pins, and wiring contracts ----------
const appSrc = readFileSync(new URL("js/app.js", root), "utf8");
const html = readFileSync(new URL("index.html", root), "utf8");
const readme = readFileSync(new URL("README.md", root), "utf8");
check("F/toggle sits in the Appearance group right after Mascot/Jump",
  html.includes('id="think-preview-toggle"') && html.includes(">Thinking preview</span>")
  && html.indexOf('id="mascot-toggle"') < html.indexOf('id="jump-toggle"')
  && html.indexOf('id="jump-toggle"') < html.indexOf('id="think-preview-toggle"'));
check("F/persisted under an fc- key with the mascot/jump boot+change pattern",
  appSrc.includes('thinkPreview: "fc-think-preview"')
  && appSrc.includes('applyThinkPreview(store.get(LS.thinkPreview) || "on");')
  && appSrc.includes('$("#think-preview-toggle")?.addEventListener("change", (e) => applyThinkPreview(e.target.value));'));
check("F/paint gate is chunk-time (mid-stream flips honored)",
  appSrc.includes("if (thinkPreviewOn && assistant.reasoning)")
  && appSrc.includes("if (thinkPreviewOn) thinkLabel.textContent")
  && appSrc.includes("Chunk-time read"));
check("F/display-only: the accumulation + streaming protocol are untouched",
  appSrc.includes("assistant.reasoning += chunk;")
  && readFileSync(new URL("js/chat.js", root), "utf8").includes("if (onReasoning) onReasoning(chunk);"));
check("F/README documents the toggle", readme.includes("Thinking preview") && readme.includes("Settings → Appearance"));
check("F/AGENTS.md documents the key",
  readFileSync(new URL("AGENTS.md", root), "utf8").includes("fc-think-preview"));
check("F/gate runs the new test file", readFileSync(new URL("Makefile", root), "utf8").includes("tests/test_app_think_preview.mjs"));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);