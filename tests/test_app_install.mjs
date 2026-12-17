#!/usr/bin/env node
// PWA install affordance tests: the Chromium beforeinstallprompt capture →
// prompt() → reset flow, appinstalled permanence, standalone suppression,
// the iOS Share → Add to Home Screen strip (engagement-only, dismissal
// persisted), and the quiet non-iOS path — run under DOM stubs like
// boot-smoke (markdown-it is stubbed via tests/loader.mjs). Each scenario
// gets its own module instance (cache-busted query import) with its own
// navigator UA + matchMedia standalone flag. The install elements ship
// hidden in index.html; scenarios preset hidden=true to mirror that, or
// hidden=false where the app must ACTIVELY hide them (that is what makes
// every check fail against pre-feature code, which never touches them).
// Run:
//   node --loader ./tests/loader.mjs tests/test_app_install.mjs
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
  listeners: {}, // recorded so scenarios can fire click events
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
  fire(t, ev) { for (const fn of this.listeners[t] || []) fn(ev || {}); },
  appendChild(c){ c.parentElement = this; this.children.push(c); return c; },
  prepend(){}, remove(){ this.removed = true; if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((x) => x !== this); },
  querySelector: () => null,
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
  createElement: (tag) => { const el = mkEl(tag); created.push(el); return el; },
  createTextNode: (t) => ({ textContent: String(t) }),
  addEventListener(){},
  documentElement: { setAttribute(){}, getAttribute: () => null, removeAttribute(){}, style: { setProperty(){}, getPropertyValue: () => "" }, classList: { add(){}, remove(){}, toggle(){}, contains: () => false } },
  body: mkEl(), activeElement: null, hidden: false,
}, configurable: true });
const store = {};
Object.defineProperty(globalThis, "localStorage", { value: { getItem(k){ return store[k] ?? null; }, setItem(k,v){ store[k]=String(v); }, removeItem(k){ delete store[k]; } }, configurable: true });
// matchMedia is query-aware: only the standalone probe can match, per scenario.
let mmStandalone = false;
globalThis.matchMedia = (q) => ({ matches: String(q).includes("display-mode: standalone") ? mmStandalone : false, addEventListener(){}, removeEventListener(){} });
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
globalThis.DOMParser = class { parseFromString() { return { querySelector: () => null }; } };
globalThis.XMLSerializer = class { serializeToString() { return ""; } };
globalThis.requestAnimationFrame = (cb) => cb();
// Window-level listeners are captured (beforeinstallprompt/appinstalled are
// window events); resetting winListeners isolates module instances.
let winListeners = {};
globalThis.addEventListener = (t, fn) => { (winListeners[t] ||= []).push(fn); };
globalThis.window = globalThis;
Object.defineProperty(globalThis, "location", { value: { href: "https://mark44928.github.io/KeylessChat/", protocol: "https:", hash: "", pathname: "/KeylessChat/" }, configurable: true });
globalThis.speechSynthesis = undefined;
const DESKTOP_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
let navUA = DESKTOP_UA;
// No serviceWorker on the stub: boot skips SW registration; onLine stays true.
Object.defineProperty(globalThis, "navigator", { value: { get userAgent() { return navUA; }, onLine: true, language: "en-US", standalone: false }, configurable: true });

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
  winListeners = {};
  mmStandalone = false;
  navUA = DESKTOP_UA;
};
const INSTALL_IDS = ["#app-group", "#install-row", "#install-btn", "#ios-install"];
const presetHidden = (v) => { for (const id of INSTALL_IDS) getEl(id).hidden = v; };
const fireWin = (t, ev) => { for (const fn of winListeners[t] || []) fn(ev); };
const mkInstallEvt = () => ({
  defaultPrevented: false, prompts: 0,
  preventDefault() { this.defaultPrevented = true; },
  async prompt() { this.prompts += 1; return { outcome: "dismissed" }; },
});
const openSettings = () => getEl("#settings-open").fire("click");
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const boot = async (q) => { await import(new URL(`js/app.js?${q}`, root).href); await settle(60); };
const allHidden = () => INSTALL_IDS.every((id) => getEl(id).hidden === true);

// ---------- scenario A: Chromium capture → prompt once → reset → appinstalled ----------
reset();
presetHidden(true);
await boot("instA=1");
check("A/boot: nothing is revealed before any event fires",
  allHidden(), `btn=${getEl("#install-btn").hidden} row=${getEl("#install-row").hidden}`);
check("A/boot: the app booted cleanly (model pill painted)", getEl("#model-pill").textContent === "No models", getEl("#model-pill").textContent);
const evt1 = mkInstallEvt();
fireWin("beforeinstallprompt", evt1);
check("A/capture: beforeinstallprompt is preventDefault-ed and reveals button + row + group",
  evt1.defaultPrevented === true && getEl("#install-btn").hidden === false && getEl("#install-row").hidden === false && getEl("#app-group").hidden === false,
  `prevented=${evt1.defaultPrevented} btn=${getEl("#install-btn").hidden} row=${getEl("#install-row").hidden}`);
getEl("#install-btn").fire("click");
await settle();
check("A/prompt: the click calls prompt() exactly once, resets the stash, hides the row",
  evt1.prompts === 1 && getEl("#install-btn").hidden === true && getEl("#install-row").hidden === true && getEl("#app-group").hidden === true,
  `prompts=${evt1.prompts} btn=${getEl("#install-btn").hidden}`);
getEl("#install-btn").fire("click"); // consumed event: no stash left to prompt
await settle();
check("A/consumed: a click without a stashed event never re-prompts", evt1.prompts === 1, `prompts=${evt1.prompts}`);
const evt2 = mkInstallEvt();
fireWin("beforeinstallprompt", evt2);
check("A/recapture: a future event can reveal the button again (dismissed prompts need a future event)",
  getEl("#install-btn").hidden === false && getEl("#install-row").hidden === false);
getEl("#install-btn").fire("click");
await settle();
check("A/recapture: the fresh event prompts once and hides again",
  evt2.prompts === 1 && getEl("#install-btn").hidden === true && getEl("#install-row").hidden === true,
  `prompts=${evt2.prompts}`);
fireWin("appinstalled", {});
const evt3 = mkInstallEvt();
fireWin("beforeinstallprompt", evt3);
check("A/appinstalled: hidden for good this session — later events stay suppressed",
  getEl("#install-btn").hidden === true && getEl("#install-row").hidden === true && getEl("#app-group").hidden === true && evt3.defaultPrevented === true,
  `btn=${getEl("#install-btn").hidden} prevented=${evt3.defaultPrevented}`);

// ---------- scenario B: standalone → every affordance hidden, events inert ----------
reset();
mmStandalone = true;
presetHidden(false); // must be ACTIVELY hidden, not merely default-hidden
await boot("instB=1");
check("B/standalone: the whole install row + group + iOS strip are hidden",
  allHidden(), INSTALL_IDS.map((id) => `${id}=${getEl(id).hidden}`).join(" "));
const evtB = mkInstallEvt();
fireWin("beforeinstallprompt", evtB);
openSettings();
await settle();
check("B/standalone: even a fired event + settings open reveal nothing",
  allHidden() && evtB.defaultPrevented === false,
  `prevented=${evtB.defaultPrevented} btn=${getEl("#install-btn").hidden}`);

// ---------- scenario C: iOS strip — engagement-only, dismissal persists ----------
reset();
navUA = IPHONE_UA;
presetHidden(true);
await boot("instC=1");
check("C/boot: the strip is not revealed on first paint",
  getEl("#ios-install").hidden === true && getEl("#app-group").hidden === true);
openSettings();
await settle();
check("C/open: opening Settings reveals the dismissible iOS instructions",
  getEl("#ios-install").hidden === false && getEl("#app-group").hidden === false,
  `strip=${getEl("#ios-install").hidden} group=${getEl("#app-group").hidden}`);
check("C/copy: the strip teaches Share → Add to Home Screen",
  readFileSync(new URL("index.html", root), "utf8").includes("Add to Home Screen"));
getEl("#ios-install-dismiss").fire("click");
check("C/dismiss: dismissal persists under fc-install-dismissed and hides the strip",
  store["fc-install-dismissed"] === "1" && getEl("#ios-install").hidden === true && getEl("#app-group").hidden === true,
  `ls=${String(store["fc-install-dismissed"])} strip=${getEl("#ios-install").hidden}`);
openSettings();
await settle();
check("C/dismiss: reopening Settings stays quiet",
  getEl("#ios-install").hidden === true && getEl("#app-group").hidden === true);
// "Reload": same store (dismissal survives), fresh module instance.
presetHidden(false);
await boot("instC2=1");
openSettings();
await settle();
check("C/reload: a dismissed strip is never shown again (new instance, same store)",
  getEl("#ios-install").hidden === true && getEl("#app-group").hidden === true);

// ---------- scenario C2: iOS already standalone (installed PWA) → never nagged ----------
reset();
navUA = IPHONE_UA;
mmStandalone = true;
presetHidden(false);
await boot("instC2s=1");
openSettings();
await settle();
check("C2/standalone-iOS: an installed iOS PWA is never nagged",
  getEl("#ios-install").hidden === true && getEl("#app-group").hidden === true);

// ---------- scenario D: non-iOS browser without the event → nothing shown, no crash ----------
reset(); // DESKTOP_UA, no events ever fired
presetHidden(false);
await boot("instD=1");
openSettings();
await settle();
check("D/quiet: a non-iOS browser without the event shows nothing (boot + settings open)",
  allHidden() && getEl("#model-pill").textContent === "No models",
  INSTALL_IDS.map((id) => `${id}=${getEl(id).hidden}`).join(" "));

// ---------- scenario E: docs + wiring contracts ----------
const appSrc = readFileSync(new URL("js/app.js", root), "utf8");
const agents = readFileSync(new URL("AGENTS.md", root), "utf8");
const crush = readFileSync(new URL("CRUSH.md", root), "utf8");
const readme = readFileSync(new URL("README.md", root), "utf8");
check("E/pins: LS key + capture pattern + prompt() reset in app.js",
  appSrc.includes('installDismissed: "fc-install-dismissed"')
  && appSrc.includes('window.addEventListener("beforeinstallprompt"')
  && appSrc.includes('window.addEventListener("appinstalled"')
  && appSrc.includes("evt.prompt()"));
check("E/pins: AGENTS.md ≡ CRUSH.md and document the key",
  agents === crush && agents.includes("fc-install-dismissed"));
check("E/pins: README mentions the home-screen install affordance", /home screen/i.test(readme));
check("E/pins: gate runs this test file",
  readFileSync(new URL("Makefile", root), "utf8").includes("tests/test_app_install.mjs"));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);