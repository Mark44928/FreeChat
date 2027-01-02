// Quota resilience: a full localStorage must never throw during boot or
// settings changes; cache eviction makes room when possible, and a totally
// full store degrades silently instead of crashing (the fc-effort bug).
import assert from "node:assert";

const els = new Map();
const mkEl = () => {
  const classes = new Set();
  const el = {
    classList: { add(){}, remove(){}, toggle(){}, contains: (c) => classes.has(c) },
    style: { setProperty(){}, removeProperty(){}, getPropertyValue: () => "" },
    dataset: {}, children: [], childNodes: [], listeners: {},
    setAttribute(){}, getAttribute: () => null, removeAttribute(){},
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
    appendChild(c){ this.children.push(c); return c; }, prepend(){}, remove(){},
    querySelector: () => null, querySelectorAll: () => [], focus(){}, closest: () => null,
    innerHTML: "", textContent: "", hidden: false, value: "", checked: false, disabled: false,
    scrollHeight: 0, scrollTop: 0, clientHeight: 0, offsetParent: null, parentElement: null,
    lastElementChild: null, firstElementChild: null,
  };
  return el;
};
const getEl = (sel) => { if (!els.has(sel)) els.set(sel, mkEl()); return els.get(sel); };
Object.defineProperty(globalThis, "document", { value: {
  querySelector: (sel) => getEl(sel), querySelectorAll: () => [], getElementById: () => null,
  createElement: () => mkEl(), createTextNode: (t) => ({ textContent: String(t) }),
  addEventListener(){},
  documentElement: { setAttribute(){}, getAttribute: () => null, removeAttribute(){}, classList: { add(){}, remove(){}, toggle(){}, contains: () => false }, style: { setProperty(){}, getPropertyValue: () => "" } },
  body: mkEl(), activeElement: null, hidden: false,
}, configurable: true });

const store = { "fc-gatecat": "{}", "fc-modeldx3": "{}" };
let mode = "evict";
function quotaError() {
  const e = new Error("The quota has been exceeded.");
  e.name = "QuotaExceededError";
  e.code = 22;
  return e;
}
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
  setItem(k, v) {
    if (mode === "full") throw quotaError();
    if (store["fc-gatecat"] !== undefined || store["fc-modeldx3"] !== undefined) throw quotaError();
    store[k] = String(v);
  },
  removeItem(k) { delete store[k]; },
}, configurable: true });

globalThis.matchMedia = () => ({ matches: false, addEventListener(){} });
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
globalThis.DOMParser = class { parseFromString() { return { querySelector: () => null }; } };
globalThis.XMLSerializer = class { serializeToString() { return ""; } };
globalThis.requestAnimationFrame = (cb) => cb();
globalThis.addEventListener = () => {};
globalThis.window = globalThis;
Object.defineProperty(globalThis, "location", { value: { href: "https://mark44928.github.io/FreeChat/", protocol: "https:", hash: "", pathname: "/FreeChat/" }, configurable: true });
globalThis.speechSynthesis = undefined;

const root = new URL("..", import.meta.url).pathname;
const app = await import(root + "js/app.js");
await new Promise((r) => setTimeout(r, 60));

// Boot's first guarded setting write (theme) hit quota, evicted the two
// rebuildable caches, and succeeded on retry.
assert.ok(store["fc-theme"], "theme write should succeed after evicting caches");
assert.ok(store["fc-gatecat"] === undefined && store["fc-modeldx3"] === undefined, "cache keys evicted on quota");

// A completely full store (no caches left) must swallow writes, not throw.
mode = "full";
const effort = getEl("#effort");
effort.value = "high";
for (const fn of effort.listeners.change || []) fn({ target: effort });
assert.strictEqual(store["fc-effort"], undefined, "failed quota write is not persisted");
assert.doesNotThrow(() => app.applyFont("default"), "applyFont survives quota error");
assert.strictEqual(document.documentElement.getAttribute?.("data-font") ?? null, null);

console.log("quota: OK (guarded writes, cache eviction retry, silent full-store fallback)");
