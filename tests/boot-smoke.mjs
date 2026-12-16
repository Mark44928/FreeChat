// Boot smoke: execute app.js module graph with stubbed browser globals.
// Catches ReferenceError / bad imports / top-level throws that syntax
// checks and string-matching tests miss. CDN markdown-it is stubbed via
// the loader hook (tests/loader.mjs).
const mkEl = () => ({
  classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
  style: { setProperty(){}, getPropertyValue: () => "" },
  dataset: {}, children: [], childNodes: [],
  setAttribute(){}, getAttribute: () => null, removeAttribute(){},
  addEventListener(){}, appendChild(c){ this.children.push(c); return c; }, prepend(){}, remove(){},
  querySelector: () => null, querySelectorAll: () => [], focus(){}, closest: () => null,
  innerHTML: "", textContent: "", hidden: false, value: "", checked: false, disabled: false,
  scrollHeight: 0, scrollTop: 0, clientHeight: 0, offsetParent: null, parentElement: null,
  lastElementChild: null, firstElementChild: null,
});
const fakeEl = mkEl();
Object.defineProperty(globalThis, "document", { value: {
  querySelector: () => fakeEl, querySelectorAll: () => [], getElementById: () => fakeEl,
  createElement: () => mkEl(), createTextNode: (t) => ({ textContent: String(t) }),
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
const root = new URL("..", import.meta.url).pathname;
await import(root + "js/app.js");
await new Promise((r) => setTimeout(r, 50));
console.log("boot smoke OK");
