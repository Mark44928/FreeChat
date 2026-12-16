#!/usr/bin/env node
// Custom Google Font behavior tests: catalog fetch + normalization (hostile
// metadata), search filter + render cap, selection → fc-custom-font persist →
// css2 link injection contract (family encoded, weights present), boot
// restore, clear/custom-pick revert, per-row preview lazy-loading (observer
// wiring, concurrency cap, dedupe, silent failure, cleanup), hostile-storage
// degradation, escaping contract, catalog-failure toast + retry, and the
// doc/version pins — run
// under DOM stubs like boot-smoke (markdown-it is stubbed via
// tests/loader.mjs). Each scenario gets its own module instance (cache-busted
// query import) seeded through localStorage before the app loads, following
// the custom-themes tests' seeding pattern. Never touches the network (fetch
// stub is set per scenario).
// Run:
//   node --loader ./tests/loader.mjs tests/test_app_custom_fonts.mjs
import { readFileSync } from "node:fs";

const created = [];
const els = new Map(); // selector -> element (per-selector, like a real DOM)
const docAttrs = {}; // documentElement attributes, recorded for assertions
const rootStyles = {}; // inline custom properties on <html>, recorded
const ioInstances = []; // IntersectionObserver stubs, newest last
const decodeAttr = (s) => String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const mkEl = (tag) => ({
  tag: tag || "",
  classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
  style: { setProperty(){}, removeProperty(){}, getPropertyValue: () => "" },
  dataset: {}, children: [], childNodes: [],
  setAttribute(k, v) { (this.attrs ||= {})[k] = String(v); },
  getAttribute(k) { return this.attrs?.[k] ?? null; },
  removeAttribute(k) { if (this.attrs) delete this.attrs[k]; },
  listeners: {}, // recorded so scenarios can fire load/error/click events
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
  fire(t, ev) { for (const fn of this.listeners[t] || []) fn(ev || {}); },
  appendChild(c){ c.parentElement = this; this.children.push(c); return c; }, prepend(){}, remove(){ this.removed = true; if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((x) => x !== this); },
  // Enough of querySelector for the picker's dynamic "Custom" option lookup.
  querySelector(selStr) {
    const m = /^option\[value='([^']+)'\]$/.exec(String(selStr));
    if (m) return this.children.find((c) => c.tag === "option" && c.value === m[1]) || null;
    return null;
  },
  // No HTML parser in the stub: materialize synthetic rows from innerHTML so
  // the font-browser's IntersectionObserver wiring is exercisable end-to-end.
  querySelectorAll(sel) {
    if (sel === ".font-row") {
      return [...this.innerHTML.matchAll(/data-font-family="([^"]*)"/g)].map((m) => {
        const el = mkEl("button");
        el.className = "font-row";
        el.dataset.fontFamily = decodeAttr(m[1]);
        return el;
      });
    }
    return [];
  },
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
  documentElement: {
    setAttribute(k, v) { docAttrs[k] = String(v); },
    getAttribute: (k) => docAttrs[k] ?? null,
    removeAttribute(k) { delete docAttrs[k]; },
    style: {
      setProperty(k, v) { rootStyles[k] = String(v); },
      removeProperty(k) { delete rootStyles[k]; },
      getPropertyValue: (k) => rootStyles[k] ?? "",
    },
  },
  body: mkEl(), activeElement: null, hidden: false,
}, configurable: true });
const store = {};
Object.defineProperty(globalThis, "localStorage", { value: { getItem(k){ return store[k] ?? null; }, setItem(k,v){ store[k]=String(v); }, removeItem(k){ delete store[k]; } }, configurable: true });
globalThis.matchMedia = () => ({ matches: false, addEventListener(){} });
let fetchImpl = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
globalThis.fetch = (...a) => fetchImpl(...a);
globalThis.DOMParser = class { parseFromString() { return { querySelector: () => null }; } };
globalThis.XMLSerializer = class { serializeToString() { return ""; } };
globalThis.requestAnimationFrame = (cb) => cb();
globalThis.addEventListener = () => {};
globalThis.window = globalThis;
Object.defineProperty(globalThis, "location", { value: { href: "https://mark44928.github.io/KeylessChat/", protocol: "https:", hash: "", pathname: "/KeylessChat/" }, configurable: true });
globalThis.speechSynthesis = undefined;
// IntersectionObserver stub (the app feature-detects the constructor; harnesses
// without it simply never observe rows). Scenarios fire intersections and
// inspect the observed rows through the registry below.
globalThis.IntersectionObserver = class {
  constructor(cb) { this.cb = cb; this.observed = []; this.disconnected = false; ioInstances.push(this); }
  observe(el) { this.observed.push(el); }
  unobserve(el) { this.observed = this.observed.filter((x) => x !== el); }
  disconnect() { this.disconnected = true; this.observed = []; }
  intersect(el) { this.cb([{ target: el, isIntersecting: true }], this); }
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
const reset = (seed = {}) => {
  for (const k of Object.keys(store)) delete store[k];
  for (const k of Object.keys(docAttrs)) delete docAttrs[k];
  for (const k of Object.keys(rootStyles)) delete rootStyles[k];
  els.clear();
  created.length = 0;
  ioInstances.length = 0;
  Object.assign(store, seed);
};
const linkEls = () => created.filter((e) => e.tag === "link");
const toastEls = () => created.filter((e) => String(e.className || "").startsWith("toast "));
const textsSince = (n) => created.slice(n).filter((e) => e.textContent);
const rowHtml = () => getEl("#font-results").innerHTML;
const rowCount = (html) => (html.match(/class="font-row/g) || []).length;

// Realistic fontsource-shaped fixture: 250 generated google families plus
// hostile/edge entries. Weights, categories, and the type split mirror the
// live api.fontsource.org/v1/fonts shape (verified keyless).
const FIXTURE = [
  ...Array.from({ length: 250 }, (_, i) => ({
    id: `font-${i}`, family: `Font ${String(i).padStart(3, "0")}`, category: "sans-serif",
    weights: i % 2 ? [400, 500, 600, 700] : [400], variable: true, type: "google",
  })),
  { id: "weird", family: 'Bad "Name <b>x</b>', category: "display", weights: [400, 700], type: "google" },
  { id: "ctrl", family: "Evil\u0000Name\nHere", category: "serif", weights: [400], type: "google" },
  { id: "extra", family: "Not Google", type: "other" },                       // non-google: filtered out
  { id: "icon", family: "Material Icons", category: "icons", weights: [400], type: "google" }, // icon font: filtered out
  { id: "nofam", type: "google" },                                            // missing family: dropped
  { id: "numfam", family: 42, type: "google" },                               // wrong type: dropped
  { id: "huge", family: "X".repeat(500), category: "display", weights: "not-an-array", type: "google" },
  { id: "strw", family: "String Weights", category: "serif", weights: ["400", 700, 1000, -5], type: "google" },
  null, 42, "junk", [],
];
const okFixtureFetch = () => async () => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => FIXTURE, text: async () => "" });

// ---------- scenario A: fresh start — no custom font interferes ----------
reset();
const modA = await import(new URL("js/app.js?cfA=1", root).href);
await new Promise((r) => setTimeout(r, 50));
check("fresh boot creates no custom-font link", linkEls().length === 0);
check("fresh boot: loadCustomFont is null", modA.loadCustomFont() === null);
check("fresh boot keeps the curated default font", docAttrs["data-font"] === "default" && getEl("#fontstyle").value === "default", `${docAttrs["data-font"]} / ${getEl("#fontstyle").value}`);
check("fresh boot: no custom-font inline tokens", Object.keys(rootStyles).length === 0, Object.keys(rootStyles).join(","));

// ---------- scenario B: boot restores a saved custom font ----------
reset({ "fc-font": "typewriter", "fc-custom-font": JSON.stringify({ family: "Roboto", spec: "wght@400;500;600" }) });
const modB = await import(new URL("js/app.js?cfB=1", root).href);
await new Promise((r) => setTimeout(r, 50));
const linkB = linkEls().at(-1);
check("boot re-injects the css2 link for the saved family",
  !!linkB && linkB.href === "https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;600&display=swap" && linkB.rel === "stylesheet" && linkB.id === "fc-custom-font",
  linkB ? linkB.href : "no link");
check("boot sets all three font tokens inline with a system tail",
  rootStyles["--font-display"] === '"Roboto", system-ui, sans-serif'
  && rootStyles["--font-ui"] === '"Roboto", system-ui, sans-serif'
  && rootStyles["--font-mono"] === '"Roboto", system-ui, sans-serif',
  JSON.stringify(rootStyles));
check("boot: custom wins — curated quirks dropped, curated pick kept underneath",
  docAttrs["data-font"] === "default" && store["fc-font"] === "typewriter", `${docAttrs["data-font"]} / ${store["fc-font"]}`);
check("boot: picker shows an honest Custom state",
  getEl("#fontstyle").value === "__custom__"
  && getEl("#fontstyle").children.some((c) => c.tag === "option" && c.textContent === "Custom: Roboto"),
  getEl("#fontstyle").value);
check("boot: preview shows the saved family", !getEl("#font-preview").hidden && getEl("#font-preview").innerHTML.includes("Roboto") && getEl("#font-preview").innerHTML.includes("quick brown fox"));
check("boot: clear affordance visible", getEl("#font-custom-clear").hidden === false);
check("boot restore is silent (no toast)", !toastEls().some((e) => /applied/i.test(e.textContent)), toastEls().map((e) => e.textContent).join("|"));

// ---------- scenario C: selection → persist → link contract; clear reverts ----------
reset({ "fc-font": "book" });
const modC = await import(new URL("js/app.js?cfC=1", root).href);
await new Promise((r) => setTimeout(r, 50));
const applied = modC.applyCustomFont("Fira Code", "wght@400;500;600");
check("apply returns the stored pair", applied && applied.family === "Fira Code" && applied.spec === "wght@400;500;600", JSON.stringify(applied));
check("selection persists to fc-custom-font", JSON.parse(store["fc-custom-font"] || "null")?.family === "Fira Code", String(store["fc-custom-font"]));
const linkC = linkEls().at(-1);
check("css2 link encodes the family and carries the weights",
  !!linkC && linkC.href.includes("family=Fira%20Code:wght@400;500;600") && linkC.href.startsWith("https://fonts.googleapis.com/css2?"),
  linkC ? linkC.href : "no link");
check("apply toasts the family name", toastEls().some((e) => /Fira Code/.test(e.textContent) && /applied/i.test(e.textContent)));
modC.applyCustomFont("Bad Spec", "wght@400;evil()");
check("a hostile spec is replaced by the safe wght@400 fallback",
  JSON.parse(store["fc-custom-font"]).spec === "wght@400" && linkEls().at(-1).href.includes("Bad%20Spec:wght@400&"),
  String(store["fc-custom-font"]) + " / " + (linkEls().at(-1) || {}).href);
const beforeClear = created.length;
modC.clearCustomFont();
check("clear removes storage, link, inline tokens",
  store["fc-custom-font"] === undefined && linkEls().at(-1)?.removed === true
  && !("--font-display" in rootStyles) && !("--font-ui" in rootStyles) && !("--font-mono" in rootStyles),
  JSON.stringify({ key: store["fc-custom-font"], styles: rootStyles }));
check("clear reverts the picker + attribute to the curated style underneath",
  getEl("#fontstyle").value === "book" && docAttrs["data-font"] === "book"
  && !getEl("#fontstyle").children.some((c) => c.tag === "option" && c.value === "__custom__"),
  `${getEl("#fontstyle").value} / ${docAttrs["data-font"]}`);
check("clear hides the affordance + preview and toasts the revert",
  getEl("#font-custom-clear").hidden === true && getEl("#font-preview").hidden === true
  && textsSince(beforeClear).some((e) => /cleared/i.test(e.textContent)));
const beforeSecondClear = created.length;
modC.clearCustomFont();
check("clearing with nothing active is a no-op", !textsSince(beforeSecondClear).some((e) => /cleared/i.test(e.textContent)));

// ---------- scenario D: picking a curated style ends the custom override ----------
reset({ "fc-font": "book", "fc-custom-font": JSON.stringify({ family: "Lora", spec: "wght@400" }) });
const modD = await import(new URL("js/app.js?cfD=1", root).href);
await new Promise((r) => setTimeout(r, 50));
check("scenario D starts with the custom font active", docAttrs["data-font"] === "default" && !!store["fc-custom-font"]);
modD.applyFont("pixel");
check("picking a curated style drops the custom font everywhere",
  store["fc-custom-font"] === undefined && linkEls().at(-1)?.removed === true
  && !("--font-ui" in rootStyles) && docAttrs["data-font"] === "pixel" && getEl("#fontstyle").value === "pixel",
  `${docAttrs["data-font"]} / ${getEl("#fontstyle").value} / ${String(store["fc-custom-font"])}`);

// ---------- scenario E: catalog parse, search, cap, escaping, dedupe ----------
reset();
let fetchCalls = 0;
fetchImpl = async () => { fetchCalls += 1; return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => FIXTURE, text: async () => "" }; };
const modE = await import(new URL("js/app.js?cfE=1", root).href);
await new Promise((r) => setTimeout(r, 50));
const rows = await modE.loadFontCatalog();
check("catalog keeps only usable google families", rows.length === 254, String(rows.length));
check("non-google and icon-font entries are filtered out",
  !rows.some((r) => r.family === "Not Google") && !rows.some((r) => r.category === "icons"));
const huge = rows.find((r) => r.family.startsWith("XXXX"));
check("oversized family is capped, bad weights field guarded",
  !!huge && huge.family.length === 80 && Array.isArray(huge.weights) && huge.weights.length === 0,
  huge ? `${huge.family.length}/${JSON.stringify(huge.weights)}` : "missing");
check("string/out-of-range weights are dropped",
  JSON.stringify(rows.find((r) => r.family === "String Weights")?.weights) === "[700]",
  JSON.stringify(rows.find((r) => r.family === "String Weights")?.weights));
check("control characters never survive sanitization",
  rows.every((r) => !/[\u0000-\u001f\u007f]/.test(r.family)) && rows.some((r) => r.family === "EvilNameHere"),
  rows.filter((r) => /[\u0000-\u001f]/.test(r.family)).length + " dirty");
const callsAfterFirst = fetchCalls;
const [r1, r2] = await Promise.all([modE.loadFontCatalog(), modE.loadFontCatalog()]);
check("concurrent loads dedupe to one fetch; result is session-cached",
  fetchCalls === callsAfterFirst && r1 === r2 && r1 === rows, `${fetchCalls} calls`);
modE.renderFontResults("");
check("render is capped at 200 rows with an honest count hint",
  rowCount(rowHtml()) === 200 && /Showing 200 of 254 families/.test(getEl("#font-browser-status").textContent),
  `${rowCount(rowHtml())} rows / ${getEl("#font-browser-status").textContent}`);
modE.renderFontResults("font 24");
check("search is case-insensitive substring", rowCount(rowHtml()) === 10 && /10 families match/.test(getEl("#font-browser-status").textContent), String(rowCount(rowHtml())));
modE.renderFontResults("zzz");
check("no-match query renders zero rows and says so", rowCount(rowHtml()) === 0 && /No families match/.test(getEl("#font-browser-status").textContent));
modE.renderFontResults("Bad");
check("hostile family name is escaped into the DOM, never raw",
  rowHtml().includes("Bad Name &lt;b&gt;x&lt;/b&gt;") && !rowHtml().includes("<b>"), rowHtml().slice(0, 160));
modE.applyCustomFont("Font 007", modE.customFontSpecFor({ weights: [400, 500, 600, 700] }));
modE.renderFontResults("Font 007");
check("the active family's row is marked", rowHtml().includes('class="font-row is-active" data-font-family="Font 007"'), rowHtml().slice(0, 120));
modE.applyCustomFont('Bad "Name <b>x</b>', "wght@400");
check("preview + picker option escape/avoid HTML from catalog data",
  getEl("#font-preview").innerHTML.includes("Bad Name &lt;b&gt;x&lt;/b&gt;") && !getEl("#font-preview").innerHTML.includes("<b>")
  && getEl("#fontstyle").children.some((c) => c.tag === "option" && c.textContent === "Custom: Bad Name <b>x</b>")
  && !created.some((e) => e.tag === "option" && /<b>/.test(e.innerHTML || "")),
  getEl("#font-preview").innerHTML.slice(0, 120));
check("spec builder picks the UI weights the family ships",
  modE.customFontSpecFor({ weights: [400, 500, 600, 700] }) === "wght@400;500;600"
  && modE.customFontSpecFor({ weights: [400] }) === "wght@400"
  && modE.customFontSpecFor({ weights: [700] }) === "wght@400"
  && modE.customFontSpecFor({ weights: [] }) === "wght@400"
  && modE.customFontSpecFor(null) === "wght@400");

// ---------- scenario F: catalog failure → toast + retry, app unaffected ----------
reset();
fetchImpl = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
const modF = await import(new URL("js/app.js?cfF=1", root).href);
await new Promise((r) => setTimeout(r, 50));
const beforeOpen = created.length;
modF.openFontBrowser();
await new Promise((r) => setTimeout(r, 50));
check("failed catalog fetch toasts clearly and shows Retry",
  textsSince(beforeOpen).some((e) => /catalog failed to load \(HTTP 503\)/.test(e.textContent))
  && /Couldn't load/.test(getEl("#font-browser-status").textContent) && getEl("#font-retry").hidden === false,
  textsSince(beforeOpen).map((e) => e.textContent).join("|"));
check("app keeps working after a catalog failure", !!modF.applyCustomFont("Roboto", "wght@400") && docAttrs["data-font"] === "default");
modF.clearCustomFont();
fetchImpl = okFixtureFetch();
modF.openFontBrowser(); // reopen = retry
await new Promise((r) => setTimeout(r, 50));
check("retry after failure loads the catalog", rowCount(rowHtml()) === 200 && getEl("#font-retry").hidden === true, getEl("#font-browser-status").textContent);
reset();
fetchImpl = async () => { throw new TypeError("Failed to fetch"); };
const modF2 = await import(new URL("js/app.js?cfF2=1", root).href);
await new Promise((r) => setTimeout(r, 50));
const beforeThrow = created.length;
modF2.openFontBrowser();
await new Promise((r) => setTimeout(r, 50));
check("a thrown fetch error is caught and surfaced, not fatal",
  textsSince(beforeThrow).some((e) => /Failed to fetch/.test(e.textContent)) && getEl("#font-retry").hidden === false,
  textsSince(beforeThrow).map((e) => e.textContent).join("|"));

// ---------- scenario G: hostile storage degrades to none ----------
for (const [label, raw] of [
  ["corrupt JSON", "{not json"],
  ["bad spec", JSON.stringify({ family: "OK Family", spec: "wght@400; url(evil)" })],
  ["empty family", JSON.stringify({ family: "   ", spec: "wght@400" })],
  ["wrong shape", JSON.stringify("Roboto")],
]) {
  reset({ "fc-custom-font": raw });
  await import(new URL(`js/app.js?cfG=${encodeURIComponent(label)}`, root).href);
  await new Promise((r) => setTimeout(r, 50));
  check(`hostile storage (${label}) resets to no custom font`,
    modG_resetOk(), `key=${String(store["fc-custom-font"])} links=${linkEls().length}`);
}
function modG_resetOk() {
  return store["fc-custom-font"] === undefined && linkEls().length === 0 && docAttrs["data-font"] === "default" && Object.keys(rootStyles).length === 0;
}
reset({ "fc-custom-font": JSON.stringify({ family: "  Spaced   Name  ", spec: "wght@500" }) });
const modG2 = await import(new URL("js/app.js?cfG2=1", root).href);
await new Promise((r) => setTimeout(r, 50));
check("stored names are sanitized (whitespace collapsed) on restore",
  linkEls().at(-1)?.href === "https://fonts.googleapis.com/css2?family=Spaced%20Name:wght@500&display=swap",
  linkEls().at(-1)?.href);

// ---------- scenario H: docs, pins, and wiring contracts ----------
const read = (p) => readFileSync(new URL(p, root), "utf8");
const appSrc = read("js/app.js");
const html = read("index.html");
const cssSrc = read("css/styles.css");
const swSrc = read("sw.js");
const readme = read("README.md");
check("catalog is fetched on demand from the keyless CORS-clean mirror",
  appSrc.includes('const FONT_CATALOG_URL = "https://api.fontsource.org/v1/fonts";') && !html.includes("api.fontsource.org"));
check("render cap constant is 200", appSrc.includes("FONT_RESULT_CAP = 200"));
check("css2 link carries an error toast for rejected families", appSrc.includes('el.addEventListener("error"'));
check("family names go through encodeURIComponent + escapeAttr/escapeHtml",
  appSrc.includes("encodeURIComponent(family)") && appSrc.includes('data-font-family="${escapeAttr(r.family)}"') && appSrc.includes("<span class=\"f-name\">${escapeHtml(r.family)}</span>"));
check("row names render in their own family via the --row-font token",
  appSrc.includes('--row-font:&quot;${escapeAttr(r.family)}&quot;') && cssSrc.includes("font-family: var(--row-font, inherit);"));
check("per-row previews lazy-load under a concurrency cap with a lean wght@400 spec",
  appSrc.includes("FONT_PREVIEW_CONCURRENCY = 4") && appSrc.includes('customFontHref(family, "wght@400")') && appSrc.includes("new IntersectionObserver"));
check("picker + panel ids exist in the HTML shell",
  ["font-browse", "font-browser", "font-search", "font-browser-status", "font-retry", "font-results", "font-preview", "font-custom-clear", "font-browser-close"].every((id) => html.includes(`id="${id}"`)));
check("the browser affordance is labeled and obvious", html.includes("Browse Google Fonts…"));
check("font browser styles exist in the stylesheet", cssSrc.includes(".font-browser") && cssSrc.includes(".font-row") && cssSrc.includes(".font-preview"));
const swVer = Number((swSrc.match(/freechat-v(\d+)/) || [, "0"])[1]);
check("sw VERSION bumped past v19 (shell change)", swVer >= 20, `v${swVer}`);
const readmeFontCounts = [...readme.matchAll(/(\d+) font styles/g)].map((m) => Number(m[1]));
check("README font-style pins still read 19 everywhere", readmeFontCounts.length >= 2 && readmeFontCounts.every((n) => n === 19), readmeFontCounts.join(","));
check("README documents the full-catalog browser", readme.includes("Browse Google Fonts…"));
check("AGENTS.md and CRUSH.md stay byte-identical and document the mechanism",
  read("AGENTS.md") === read("CRUSH.md") && read("AGENTS.md").includes("fc-custom-font") && read("CRUSH.md").includes("fc-custom-font"));
check("gate runs the new test file", read("Makefile").includes("tests/test_app_custom_fonts.mjs"));

// ---------- scenario I: per-row previews lazy-load through the observer ----------
reset();
fetchImpl = okFixtureFetch();
const modI = await import(new URL("js/app.js?cfI=1", root).href);
await new Promise((r) => setTimeout(r, 50));
const previewLinks = () => linkEls().filter((e) => /:wght@400&display=swap$/.test(e.href || ""));
modI.openFontBrowser();
await new Promise((r) => setTimeout(r, 50));
const io1 = ioInstances.at(-1);
check("render wires one observer over the rendered rows",
  ioInstances.length === 1 && io1.observed.length === 200,
  `${ioInstances.length} observers / ${io1 ? io1.observed.length : "?"} rows`);
check("every row name carries its family in --row-font",
  (rowHtml().match(/--row-font:&quot;/g) || []).length === 200
  && rowHtml().includes('style="--row-font:&quot;Font 000&quot;, sans-serif"'),
  rowHtml().slice(0, 200));
const rows6 = io1.observed.slice(0, 6);
for (const row of rows6) io1.intersect(row);
check("intersecting rows load lean wght@400 previews, capped at 4 concurrent",
  previewLinks().length === 4
  && previewLinks()[0].href === "https://fonts.googleapis.com/css2?family=Font%20000:wght@400&display=swap",
  previewLinks().map((e) => e.href).join(" | "));
io1.intersect(rows6[0]); // duplicate notification while the family is still in flight
check("in-flight families dedupe to a single link", previewLinks().length === 4);
previewLinks()[0].fire("load"); // Font 000 done → the queue refills the free slot
io1.intersect(rows6[0]); // already-loaded family: never re-injected
check("a loaded family is session-cached — re-intersect adds no link",
  previewLinks().length === 5 && previewLinks()[4].href.includes("Font%20004"),
  `${previewLinks().length} links / ${previewLinks()[4] ? previewLinks()[4].href : "?"}`);
const toastsBeforeFail = toastEls().length;
previewLinks()[4].fire("error"); // Font 004 rejected by css2
check("preview failure is silent — no toast, and the queue keeps draining",
  toastEls().length === toastsBeforeFail && previewLinks().length === 6,
  `${toastEls().length - toastsBeforeFail} new toasts / ${previewLinks().length} links`);
modI.renderFontResults("Font 004");
const io2 = ioInstances.at(-1);
check("re-render swaps the observer — the old one is disconnected",
  ioInstances.length === 2 && io1.disconnected === true && io2.observed.length === 1,
  `${ioInstances.length} observers / io1 disconnected: ${io1.disconnected}`);
io2.intersect(io2.observed[0]);
check("a failed family stays on the fallback face — no retry link",
  previewLinks().length === 6 && io2.observed.length === 0,
  `${previewLinks().length} links / ${io2.observed.length} observed`);
for (const i of [1, 2, 3, 5]) previewLinks()[i].fire("load"); // settle the rest
modI.renderFontResults("");
const io3 = ioInstances.at(-1);
const linksBeforeReopen = previewLinks().length;
for (const row of io3.observed.slice(0, 12)) io3.intersect(row);
check("browsing again refills the cap and queues the overflow",
  previewLinks().length === linksBeforeReopen + 4 && io3.observed.length === 188,
  `${previewLinks().length - linksBeforeReopen} new links / ${io3.observed.length} observed`);
getEl("#font-browser-close").fire("click");
check("close hides the panel and disconnects the observer",
  getEl("#font-browser").hidden === true && io3.disconnected === true);
const linksAfterClose = previewLinks().length;
for (const el of previewLinks().slice(-4)) el.fire("load");
check("close drops the queue — completing in-flight loads starts nothing new",
  previewLinks().length === linksAfterClose,
  `${linksAfterClose} → ${previewLinks().length}`);
modI.renderFontResults("Bad");
check("the preview style attribute escapes hostile catalog names",
  rowHtml().includes('--row-font:&quot;Bad Name &lt;b&gt;x&lt;/b&gt;&quot;') && !rowHtml().includes("<b>"),
  rowHtml().slice(0, 200));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);