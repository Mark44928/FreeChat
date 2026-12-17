#!/usr/bin/env node
// Custom Google Font behavior tests: catalog fetch + normalization (hostile
// metadata), search filter + render cap, selection → fc-custom-font persist →
// css2 link injection contract (family encoded, weights present), boot
// restore, clear/custom-pick revert, per-row preview lazy-loading (observer
// wiring, concurrency cap, dedupe, silent failure, cleanup), hostile-storage
// degradation, escaping contract, catalog-failure toast + retry, the
// doc/version pins, and the saved-font library (save flow, cap, hostile
// storage, export isolation, boot precedence, and the selectedness-honest
// picker under a real-<select>-emulating stub) — run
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
  // No HTML parser: Load-more paging appends via string concat (beforeend).
  insertAdjacentHTML(pos, html) { if (String(pos) === "beforeend") this.innerHTML += String(html); },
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
// Node 20 has no native navigator (Node 21+ does) — suites driving send()/boot need it.
Object.defineProperty(globalThis, "navigator", { value: { onLine: true, language: "en-US", userAgent: "node-test", clipboard: { writeText: async () => {} } }, configurable: true });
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
  ["font-browse", "font-browser", "font-search", "font-browser-status", "font-retry", "font-cats", "font-results", "font-more", "font-preview", "font-custom-clear", "font-browser-close"].every((id) => html.includes(`id="${id}"`)));
check("browse + save are merged into one panel (heart-save rows, saved list inside #font-browser, no naming bar, no separate section)",
  !html.includes("set-custom-fonts") && !html.includes('id="cf-name"') && !html.includes('id="cf-save"') && !html.includes('id="cf-target"')
  && html.indexOf('id="custom-font-list"') > html.indexOf('id="font-browser"') && html.indexOf('id="custom-font-list"') < html.indexOf('id="font-browser-close"'));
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

// ---------- scenario J: saved-font library — heart-save flow ----------
reset();
fetchImpl = okFixtureFetch();
const modJ = await import(new URL("js/app.js?sfJ=1", root).href);
await new Promise((r) => setTimeout(r, 50));
await modJ.loadFontCatalog();
check("J/fresh: the saved-font list shows the empty-state hint",
  getEl("#custom-font-list").innerHTML.includes("No custom fonts yet."));
const jEntry = modJ.toggleSavedFont("Font 007");
check("J/heart: saving names the entry after the family with the catalog spec",
  !!jEntry && jEntry.id === "font-007" && jEntry.name === "Font 007" && jEntry.family === "Font 007"
  && jEntry.spec === "wght@400;500;600", JSON.stringify(jEntry));
check("J/heart: persists to fc-custom-fonts + the list row shows it with Delete",
  JSON.parse(store["fc-custom-fonts"] || "[]").some((f) => f.id === "font-007" && f.family === "Font 007")
  && getEl("#custom-font-list").innerHTML.includes("Font 007")
  && getEl("#custom-font-list").innerHTML.includes('data-cf-del="font-007"'),
  getEl("#custom-font-list").innerHTML.slice(0, 160));
getEl("#font-search").value = "Font 007";
modJ.renderFontResults("Font 007");
check("J/heart: the row's heart is filled and the picker optgroup lists the entry",
  rowHtml().includes('class="f-fav is-faved" data-fav="Font 007" aria-pressed="true"')
  && getEl("#fontstyle-custom-group").innerHTML.includes('value="saved:font-007"'),
  rowHtml().slice(0, 200));
const jOff = modJ.toggleSavedFont("Font 007");
check("J/heart: toggling a saved family removes it (no duplicates, heart empties)",
  jOff === null && modJ.loadSavedFonts().length === 0
  && rowHtml().includes('class="f-fav" data-fav="Font 007" aria-pressed="false"')
  && getEl("#custom-font-list").innerHTML.includes("No custom fonts yet."),
  String(jOff));
modJ.toggleSavedFont("Font 008");
modJ.toggleSavedFont("Font 009");
modJ.toggleSavedFont("A B");
const jSlug = modJ.toggleSavedFont("A-B");
check("J/heart: slug collisions still get unique ids",
  !!jSlug && jSlug.id === "a-b-2" && modJ.loadSavedFonts().length === 4, JSON.stringify(jSlug && jSlug.id));
modJ.applyCustomFont("Lora", "wght@400");
modJ.toggleSavedFont("Font 010");
check("J/heart: saving never changes the ACTIVE font (apply stays a separate tap)",
  JSON.parse(store["fc-custom-font"]).family === "Lora" && modJ.loadSavedFonts().length === 5,
  String(store["fc-custom-font"]));

// ---------- scenario K: cap + hostile-storage degradation ----------
reset();
fetchImpl = okFixtureFetch();
const modK = await import(new URL("js/app.js?sfK=1", root).href);
await new Promise((r) => setTimeout(r, 50));
await modK.loadFontCatalog();
for (let i = 0; i < 20; i++) {
  if (!modK.toggleSavedFont(`Font ${String(i).padStart(3, "0")}`)) break;
}
check("K/cap fills to 20", modK.loadSavedFonts().length === 20 && JSON.parse(store["fc-custom-fonts"]).length === 20);
let beforeK = created.length;
check("K/21st saved font refused with an honest toast",
  modK.toggleSavedFont("Font 020") === null && textsSince(beforeK).some((e) => /capped at 20/.test(e.textContent)),
  textsSince(beforeK).map((e) => e.textContent).join("|"));
check("K/refused save leaves storage untouched", JSON.parse(store["fc-custom-fonts"]).length === 20);
const hostileK = [
  { id: "good", name: "Good entry", family: "Lora", spec: "wght@400" },
  { id: "Bad Id", name: "Uppercase slug", family: "Lora", spec: "wght@400" },            // slug regex rejects
  { id: 'x"][data-theme="evil', name: "Injection id", family: "Lora", spec: "wght@400" }, // attribute-injection slug
  { id: "bad-spec", name: "Bad spec", family: "Lora", spec: "wght@400; url(evil)" },      // spec regex rejects
  { id: "no-family", name: "No family", family: "   ", spec: "wght@400" },                // empty family drops
  { id: 42, name: "Numeric id", family: "Lora", spec: "wght@400" },                       // wrong type
  { id: "arr", name: "Array entry", family: [], spec: {} },                               // wrong types
  { id: "dup", name: "First dup", family: "Lora", spec: "wght@400" },
  { id: "dup", name: "Second dup", family: "Noto Sans", spec: "wght@500" },               // duplicate id
  { id: "longname", name: "N".repeat(200), family: "Lora", spec: "wght@400" },            // name cap
  { id: "longfam", name: "Long family", family: "F".repeat(500), spec: "wght@400" },      // family cap
  { id: "quoted", name: 'Quote "Name', family: 'Bad "Name <b>x</b>', spec: "wght@400" },  // hostile strings
  null, 42, "junk", [],
];
reset({ "fc-custom-fonts": JSON.stringify(hostileK) });
const warnsK = [];
const realWarnK = console.warn;
console.warn = (...a) => warnsK.push(a.map(String).join(" "));
const modK2 = await import(new URL("js/app.js?sfK2=1", root).href);
console.warn = realWarnK;
await new Promise((r) => setTimeout(r, 50));
const loadedK = modK2.loadSavedFonts();
check("K/hostile entries degrade: only valid ones survive",
  loadedK.map((f) => f.id).join(",") === "good,dup,longname,longfam,quoted",
  loadedK.map((f) => f.id).join(","));
check("K/hostile oversized name is capped, not rejected",
  loadedK.find((f) => f.id === "longname")?.name.length === 40);
check("K/hostile oversized family is capped",
  loadedK.find((f) => f.id === "longfam")?.family.length === 80);
check("K/quoted family never keeps quotes (css2 + CSS-stack safe)",
  loadedK.find((f) => f.id === "quoted")?.family === "Bad Name <b>x</b>",
  loadedK.find((f) => f.id === "quoted")?.family);
check("K/injection-style ids never survive", !loadedK.some((f) => /[^a-z0-9-]/.test(f.id)));
check("K/hostile name/family are escaped into the list + optgroup, never raw",
  getEl("#custom-font-list").innerHTML.includes("Quote &quot;Name")
  && getEl("#custom-font-list").innerHTML.includes("Bad Name &lt;b&gt;x&lt;/b&gt;")
  && !getEl("#custom-font-list").innerHTML.includes("<b>")
  && !getEl("#fontstyle-custom-group").innerHTML.includes("<b>"),
  getEl("#custom-font-list").innerHTML.slice(0, 200));
reset({ "fc-custom-fonts": "{corrupt: not json" });
const warnsK2 = [];
console.warn = (...a) => warnsK2.push(a.map(String).join(" "));
const modK3 = await import(new URL("js/app.js?sfK3=1", root).href);
console.warn = realWarnK;
await new Promise((r) => setTimeout(r, 50));
check("K/corrupt saved-font blob warns and degrades to none",
  warnsK2.some((w) => /saved font/i.test(w)) && modK3.loadSavedFonts().length === 0
  && store["fc-custom-fonts"] === undefined,
  warnsK2.join("|") + " / " + String(store["fc-custom-fonts"]));
reset({ "fc-custom-fonts": JSON.stringify(Array.from({ length: 30 }, (_, i) => ({ id: `f${i}`, name: `F${i}`, family: "Lora", spec: "wght@400" }))) });
const modK4 = await import(new URL("js/app.js?sfK4=1", root).href);
await new Promise((r) => setTimeout(r, 50));
check("K/oversized blob is capped at 20 on load", modK4.loadSavedFonts().length === 20);

// ---------- scenario L: the library never enters chat exports ----------
reset({
  "fc-chats": JSON.stringify([{ id: "cx1", title: "Export probe", messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }], secret: false, updated: 1 }]),
  "fc-custom-fonts": JSON.stringify([{ id: "lib-only", name: "Library secret", family: "Lora", spec: "wght@400" }]),
});
const modL = await import(new URL("js/app.js?sfL=1", root).href);
await new Promise((r) => setTimeout(r, 50));
const expL = modL.buildAllChatsExport();
check("L/export keeps chats but excludes the saved-font library entirely",
  expL.count === 1 && expL.json.includes("Export probe")
  && !expL.json.includes("Library secret") && !expL.json.includes("Lora") && !expL.json.includes("lib-only"),
  expL.json.slice(0, 140));

// ---------- scenario M: boot restore + picker precedence + applying a preset ----------
reset({
  "fc-font": "book",
  "fc-custom-fonts": JSON.stringify([
    { id: "lora-one", name: "Lora one", family: "Lora", spec: "wght@400" },
    { id: "lora-two", name: "Lora two", family: "Lora", spec: "wght@400" },
    { id: "noto", name: "Noto", family: "Noto Sans", spec: "wght@500" },
  ]),
  "fc-custom-font": JSON.stringify({ family: "Lora", spec: "wght@400" }),
});
const modM = await import(new URL("js/app.js?sfM=1", root).href);
await new Promise((r) => setTimeout(r, 50));
check("M/boot: the active font still loads its css2 link (restore behavior unchanged)",
  linkEls().at(-1)?.href === "https://fonts.googleapis.com/css2?family=Lora:wght@400&display=swap",
  linkEls().at(-1)?.href);
check("M/boot: picker selects the FIRST matching saved entry (documented precedence)",
  getEl("#fontstyle").value === "saved:lora-one" && getEl("#fontstyle-custom-group").innerHTML.includes('value="saved:lora-one"'),
  getEl("#fontstyle").value);
check("M/boot: the library is listed in the manage list",
  getEl("#custom-font-list").innerHTML.includes("Lora one") && getEl("#custom-font-list").innerHTML.includes("Noto Sans"));
reset({
  "fc-font": "book",
  "fc-custom-fonts": JSON.stringify([{ id: "noto", name: "Noto", family: "Noto Sans", spec: "wght@500" }]),
  "fc-custom-font": JSON.stringify({ family: "Lora", spec: "wght@400" }),
});
const modM2 = await import(new URL("js/app.js?sfM2=1", root).href);
await new Promise((r) => setTimeout(r, 50));
check("M/active font matching no entry keeps the honest __custom__ selection",
  getEl("#fontstyle").value === "__custom__" && docAttrs["data-font"] === "default",
  getEl("#fontstyle").value);
reset({ "fc-custom-fonts": JSON.stringify([{ id: "noto", name: "Noto", family: "Noto Sans", spec: "wght@500;600" }]) });
const modM3 = await import(new URL("js/app.js?sfM3=1", root).href);
await new Promise((r) => setTimeout(r, 50));
modM3.applyFont("saved:noto");
check("M/applying a saved entry goes through the custom-font path (persist + link + tokens + picker)",
  JSON.parse(store["fc-custom-font"]).family === "Noto Sans" && JSON.parse(store["fc-custom-font"]).spec === "wght@500;600"
  && linkEls().at(-1)?.href.includes("family=Noto%20Sans:wght@500;600")
  && rootStyles["--font-ui"] === '"Noto Sans", system-ui, sans-serif'
  && getEl("#fontstyle").value === "saved:noto",
  `${String(store["fc-custom-font"])} / ${getEl("#fontstyle").value}`);
modM3.applyFont("saved:ghost");
check("M/a stale saved id applies nothing",
  JSON.parse(store["fc-custom-font"]).family === "Noto Sans" && getEl("#fontstyle").value === "saved:noto");

// ---------- scenario N: real-browser selectedness (rebuild fallback) ----------
// The plain stubs above don't model <select> semantics, so they can't see the
// classic innerHTML-rebuild defect (the theme-picker bug this mirrors):
// recreating <option> nodes destroys their selectedness, and a real <select>
// whose selected option was destroyed falls back to its FIRST option in tree
// order. This scenario swaps in a #fontstyle stub that emulates those
// semantics (option parse on innerHTML set, first-option reset when the
// selected option is destroyed), an optgroup stub with remove/re-insert, and
// asserts the picker stays honest across all save/delete/apply combos.
reset({
  "fc-font": "book",
  "fc-custom-fonts": JSON.stringify([
    { id: "alpha", name: "Alpha", family: "Lora", spec: "wght@400" },
    { id: "beta", name: "Beta", family: "Noto Sans", spec: "wght@500" },
  ]),
  "fc-custom-font": JSON.stringify({ family: "Lora", spec: "wght@400" }),
});
const htmlN = readFileSync(new URL("index.html", root), "utf8");
const fontBlockN = (htmlN.match(/<select id="fontstyle">([\s\S]*?)<\/select>/) || ["", ""])[1];
const builtinOptsN = [...fontBlockN.matchAll(/<option value="([\w-]+)">/g)]
  .map((m) => ({ tag: "option", value: m[1], textContent: m[1], selected: m[1] === "book" }));
const fontSelN = {
  tag: "select",
  listeners: {}, children: [], // children = runtime option/optgroup nodes, tree order
  addEventListener(t, fn) { (fontSelN.listeners[t] ||= []).push(fn); },
  fire(t, ev) { for (const fn of fontSelN.listeners[t] || []) fn(ev || {}); },
  appendChild(c) { c.parentElement = fontSelN; fontSelN.children.push(c); if (c.tag === "optgroup") c._sel = fontSelN; return c; },
  insertBefore(c, ref) {
    c.parentElement = fontSelN;
    const i = fontSelN.children.indexOf(ref);
    if (i >= 0) fontSelN.children.splice(i, 0, c); else fontSelN.children.push(c);
    if (c.tag === "optgroup") c._sel = fontSelN;
    return c;
  },
  allOptions() {
    const out = [];
    for (const n of [...builtinOptsN, ...fontSelN.children]) {
      if (n.tag === "optgroup") out.push(...n.options);
      else out.push(n);
    }
    return out;
  },
  // Real select: when the selected option is destroyed, selection resets to
  // the first option in tree order.
  selectFirst() {
    for (const o of fontSelN.allOptions()) o.selected = false;
    const first = fontSelN.allOptions()[0];
    if (first) first.selected = true;
  },
  querySelector(selStr) {
    const m = /^option\[value='([^']+)'\]$/.exec(String(selStr));
    if (m) return fontSelN.allOptions().find((o) => o.value === m[1]) || null;
    return null;
  },
  querySelectorAll: () => [],
};
Object.defineProperty(fontSelN, "value", {
  get() { const s = fontSelN.allOptions().find((o) => o.selected); return s ? s.value : ""; },
  set(v) { for (const o of fontSelN.allOptions()) o.selected = o.value === v; },
});
// The optgroup stub: innerHTML parses options on set (selectedness does not
// survive a rebuild), remove() unregisters it from the select.
const mkFontGroupN = () => {
  const g = {
    tag: "optgroup", id: "fontstyle-custom-group", label: "", removed: false, options: [], _sel: null,
    addEventListener() {},
    set innerHTML(html) {
      const hadSelected = g.options.some((o) => o.selected);
      // Option nodes are destroyed and recreated: selectedness does not survive.
      g.options = [...html.matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)]
        .map(([, value, textContent]) => ({ tag: "option", value, textContent, selected: false }));
      if (hadSelected && g._sel) g._sel.selectFirst();
    },
    get innerHTML() { return g.options.map((o) => `<option value="${o.value}">${o.textContent}</option>`).join(""); },
    remove() {
      g.removed = true;
      if (g.options.some((o) => o.selected) && g._sel) g._sel.selectFirst();
      if (g._sel) g._sel.children = g._sel.children.filter((x) => x !== g);
    },
  };
  return g;
};
const groupN = mkFontGroupN();
groupN._sel = fontSelN;
fontSelN.children.push(groupN);
els.set("#fontstyle", fontSelN);
els.set("#fontstyle-custom-group", groupN);
// document.querySelector/createElement must respect the group's removal and
// re-creation (a removed <optgroup> is no longer findable by id).
const docN = globalThis.document;
const realQueryN = docN.querySelector;
const realCreateN = docN.createElement;
docN.querySelector = (sel) => {
  if (sel === "#fontstyle-custom-group") {
    return fontSelN.children.find((n) => n.tag === "optgroup" && n.id === "fontstyle-custom-group") || null;
  }
  return realQueryN(sel);
};
docN.createElement = (tag) => {
  if (tag === "optgroup") {
    const g = mkFontGroupN();
    created.push(g);
    return g;
  }
  return realCreateN(tag);
};
const modN = await import(new URL("js/app.js?sfN=1", root).href);
await new Promise((r) => setTimeout(r, 50));
check("N/boot: the saved custom font is selected in the picker at boot",
  fontSelN.value === "saved:alpha", fontSelN.value);
// The discriminating checks: with a saved entry selected, rebuilding the
// optgroup must not move the picker. Pre-fix these read "default".
modN.toggleSavedFont("Gamma");
check("N/active-saved + heart-save: the rebuild keeps the selected entry (no snap to first option)",
  fontSelN.value === "saved:alpha", fontSelN.value);
fontSelN.value = "saved:beta";
fontSelN.fire("change", { target: fontSelN });
check("N/apply: picking a saved entry applies it (fc-custom-font + picker + link)",
  JSON.parse(store["fc-custom-font"]).family === "Noto Sans" && JSON.parse(store["fc-custom-font"]).spec === "wght@500"
  && fontSelN.value === "saved:beta" && linkEls().at(-1)?.href.includes("family=Noto%20Sans:wght@500"),
  `${String(store["fc-custom-font"])} / ${fontSelN.value}`);
modN.deleteSavedFont("alpha");
check("N/delete-other: picker keeps the selected entry across the rebuild",
  fontSelN.value === "saved:beta", fontSelN.value);
modN.deleteSavedFont("beta");
check("N/delete-self: picker falls to __custom__ — deleting a preset never clears the ACTIVE font",
  fontSelN.value === "__custom__" && JSON.parse(store["fc-custom-font"]).family === "Noto Sans"
  && !fontSelN.allOptions().some((o) => o.value === "saved:beta"),
  `picker=${fontSelN.value} active=${String(store["fc-custom-font"])}`);
modN.applyFont("pixel");
check("N/builtin: picking a curated style drops the custom font + picker",
  fontSelN.value === "pixel" && store["fc-custom-font"] === undefined && docAttrs["data-font"] === "pixel",
  `${fontSelN.value} / ${docAttrs["data-font"]}`);
modN.deleteSavedFont("gamma");
check("N/builtin + delete-last: group removed, builtin selection untouched (no over-restore)",
  groupN.removed === true && fontSelN.value === "pixel" && getEl("#custom-font-list").innerHTML.includes("No custom fonts yet."),
  `picker=${fontSelN.value} removed=${groupN.removed}`);
// Re-creation path: the group was removed; a fresh save re-inserts it AHEAD
// of the runtime "__custom__" option (tree-order contract).
modN.applyCustomFont("Lora", "wght@400");
const reN = modN.toggleSavedFont("Lora");
const groupIdxN = fontSelN.children.findIndex((n) => n.tag === "optgroup");
const customIdxN = fontSelN.children.findIndex((n) => n.value === "__custom__");
check("N/re-create: the fresh group lands after builtins and before __custom__",
  !!reN && reN.id === "lora" && groupIdxN >= 0 && customIdxN > groupIdxN,
  `group=${groupIdxN} custom=${customIdxN}`);
check("N/re-create: the group is labeled + lists the entry, picker selects it",
  fontSelN.children[groupIdxN]?.label === "Custom fonts"
  && fontSelN.children[groupIdxN]?.innerHTML.includes('value="saved:lora"')
  && fontSelN.value === "saved:lora",
  `label=${fontSelN.children[groupIdxN]?.label} picker=${fontSelN.value}`);
docN.querySelector = realQueryN;
docN.createElement = realCreateN;

// ---------- scenario P: catalog browsing — category chips + Load more ----------
reset();
fetchImpl = okFixtureFetch();
const modP = await import(new URL("js/app.js?cfP=1", root).href);
await new Promise((r) => setTimeout(r, 50));
await modP.loadFontCatalog();
modP.renderFontResults("");
const catsP = getEl("#font-cats");
check("P/chips: chips render from the loaded catalog — All first, honest counts, most-first order",
  catsP.hidden === false
  && catsP.innerHTML.startsWith('<button type="button" class="font-cat is-active" data-font-cat="" aria-pressed="true">All <span class="font-cat-n">254</span></button>')
  && catsP.innerHTML.includes('data-font-cat="sans-serif"')
  && /sans-serif <span class="font-cat-n">250<\/span>/.test(catsP.innerHTML)
  && /display <span class="font-cat-n">2<\/span>/.test(catsP.innerHTML)
  && /serif <span class="font-cat-n">2<\/span>/.test(catsP.innerHTML)
  && catsP.innerHTML.indexOf("sans-serif") < catsP.innerHTML.indexOf("display")
  && catsP.innerHTML.indexOf("display") < catsP.innerHTML.indexOf('data-font-cat="serif"'),
  catsP.innerHTML.slice(0, 240));
modP.chooseFontCategory("display");
check("P/chips: picking a category filters rows, moves the active chip, hides Load more",
  rowCount(rowHtml()) === 2
  && catsP.innerHTML.includes('class="font-cat is-active" data-font-cat="display"')
  && getEl("#font-browser-status").textContent === "2 families in display."
  && getEl("#font-more").hidden === true,
  `${rowCount(rowHtml())} rows / ${getEl("#font-browser-status").textContent}`);
modP.chooseFontCategory("");
const firstRowP = rowHtml().slice(0, 120);
check("P/load-more: All pages 200 at a time with an honest remaining count",
  rowCount(rowHtml()) === 200
  && getEl("#font-more").hidden === false && getEl("#font-more").textContent === "Load more (54)"
  && /Showing 200 of 254 families/.test(getEl("#font-browser-status").textContent),
  `${rowCount(rowHtml())} / ${getEl("#font-more").textContent}`);
modP.loadMoreFontRows();
check("P/load-more: appends the rest — earlier rows survive, button retires",
  rowCount(rowHtml()) === 254 && rowHtml().startsWith(firstRowP) && getEl("#font-more").hidden === true,
  `${rowCount(rowHtml())} rows`);
modP.renderFontResults("font 24");
check("P/reset: a fresh search restarts paging from page one",
  rowCount(rowHtml()) === 10 && getEl("#font-more").hidden === true, String(rowCount(rowHtml())));
modP.chooseFontCategory("serif");
check("P/reset: switching categories restarts paging too",
  rowCount(rowHtml()) === 2 && getEl("#font-more").hidden === true, String(rowCount(rowHtml())));

// ---------- scenario P2: hostile category strings stay escaped in chips ----------
reset();
const HOSTILE_CAT_FIXTURE = [
  { id: "a", family: "Alpha One", category: '<img src=x onerror="pwn()">', weights: [400], type: "google" },
  { id: "b", family: "Beta Two", category: 'serif"x', weights: [400], type: "google" },
];
fetchImpl = async () => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => HOSTILE_CAT_FIXTURE, text: async () => "" });
const modP2 = await import(new URL("js/app.js?cfP2=1", root).href);
await new Promise((r) => setTimeout(r, 50));
await modP2.loadFontCatalog();
modP2.renderFontResults("");
const catsP2 = getEl("#font-cats").innerHTML;
check("P2/chips: hostile categories are entity-escaped into label + attribute, never raw markup",
  !catsP2.includes("<img") && catsP2.includes("&lt;img")
  && !catsP2.includes('serif"x') && catsP2.includes('serif&quot;x'),
  catsP2.slice(0, 260));
modP2.chooseFontCategory('serif"x');
check("P2/chips: filtering by a hostile category still matches exactly",
  rowCount(rowHtml()) === 1 && rowHtml().includes("Beta Two"), String(rowCount(rowHtml())));

// ---------- scenario Q: heart-save rows (Google Fonts / Adobe convention) ----------
reset();
fetchImpl = okFixtureFetch();
const modQ = await import(new URL("js/app.js?cfQ=1", root).href);
await new Promise((r) => setTimeout(r, 50));
await modQ.loadFontCatalog();
getEl("#font-search").value = "Font 007";
modQ.renderFontResults("Font 007");
check("Q/heart: rows carry an unfilled heart with an honest accessible name",
  rowHtml().includes('class="f-fav" data-fav="Font 007" aria-pressed="false" aria-label="Save Font 007">♡</button>')
  && !rowHtml().includes("is-faved"),
  rowHtml().slice(0, 240));
check("Q/heart: every card shows a sample line in the family's own face",
  rowHtml().includes('<span class="f-sample">The quick brown fox') && rowHtml().includes('--row-font:&quot;Font 007&quot;'),
  rowHtml().slice(0, 240));
modQ.toggleSavedFont("Font 007");
check("Q/heart: saving fills the heart on the row (filter + paging preserved)",
  rowHtml().includes('class="f-fav is-faved" data-fav="Font 007" aria-pressed="true"')
  && rowHtml().includes("♥</button>") && rowCount(rowHtml()) === 1,
  rowHtml().slice(0, 240));
modQ.toggleSavedFont("Font 007");
check("Q/heart: unsaving empties it again",
  rowHtml().includes('class="f-fav" data-fav="Font 007" aria-pressed="false"') && !rowHtml().includes("♥"),
  rowHtml().slice(0, 240));

// ---------- scenario Q2: hearts survive a reload ----------
reset({ "fc-custom-fonts": JSON.stringify([{ id: "font-007", name: "Font 007", family: "Font 007", spec: "wght@400;500;600" }]) });
fetchImpl = okFixtureFetch();
const modQ2 = await import(new URL("js/app.js?cfQ2=1", root).href);
await new Promise((r) => setTimeout(r, 50));
await modQ2.loadFontCatalog();
getEl("#font-search").value = "Font 007";
modQ2.renderFontResults("Font 007");
check("Q2/heart: a boot-restored library fills the matching row's heart",
  rowHtml().includes('class="f-fav is-faved" data-fav="Font 007" aria-pressed="true"')
  && getEl("#custom-font-list").innerHTML.includes("Font 007"),
  rowHtml().slice(0, 200));

// ---------- scenario Q3: heart-save is apply-independent and escape-safe ----------
reset();
fetchImpl = okFixtureFetch();
const modQ3 = await import(new URL("js/app.js?cfQ3=1", root).href);
await new Promise((r) => setTimeout(r, 50));
await modQ3.loadFontCatalog();
modQ3.applyCustomFont("Lora", "wght@400");
const q3 = modQ3.toggleSavedFont('Bad "Name <b>x</b>');
check("Q3/heart: a hostile catalog family saves sanitized + escaped, never active",
  !!q3 && q3.family === "Bad Name <b>x</b>" && q3.name === "Bad Name <b>x</b>"
  && JSON.parse(store["fc-custom-font"]).family === "Lora"
  && getEl("#custom-font-list").innerHTML.includes("Bad Name &lt;b&gt;x&lt;/b&gt;")
  && !getEl("#custom-font-list").innerHTML.includes("<b>"),
  JSON.stringify(q3));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);