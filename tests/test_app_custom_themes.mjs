#!/usr/bin/env node
// Custom themes behavior tests: storage round-trip + caps + collision slugs,
// hostile-storage degradation, style-injection contract, applyTheme with a
// custom id, picker optgroup wiring, name escaping, and boot restore — run
// under DOM stubs like boot-smoke (markdown-it is stubbed via
// tests/loader.mjs). Each scenario gets its own module instance (cache-busted
// query import) seeded through localStorage before the app loads, following
// the export tests' seeding pattern. Never touches the network (fetch stub).
// Run:
//   node --loader ./tests/loader.mjs tests/test_app_custom_themes.mjs
const created = [];
const els = new Map(); // selector -> element (per-selector, like a real DOM)
const docAttrs = {}; // documentElement attributes, recorded for assertions
const mkEl = (tag) => ({
  tag: tag || "",
  classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
  style: { setProperty(){}, getPropertyValue: () => "" },
  dataset: {}, children: [], childNodes: [],
  setAttribute(k, v) { (this.attrs ||= {})[k] = String(v); },
  getAttribute(k) { return this.attrs?.[k] ?? null; },
  removeAttribute(k) { if (this.attrs) delete this.attrs[k]; },
  addEventListener(){}, appendChild(c){ this.children.push(c); return c; }, prepend(){}, remove(){ this.removed = true; },
  querySelector: () => null, querySelectorAll: () => [], focus(){}, closest: () => null,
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
    style: { setProperty(){}, getPropertyValue: () => "" },
  },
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
const resetStore = () => { for (const k of Object.keys(store)) delete store[k]; };
const styleEls = () => created.filter((e) => e.tag === "style");
const textsSince = (n) => created.slice(n).filter((e) => e.textContent);

// A valid dark 13-token set for seeding/adding themes.
const TOKENS = {
  paper: "#101418", "paper-2": "#161b20", surface: "#1c2129", "surface-2": "#232a34",
  line: "#2c3440", "line-strong": "#3a4452", ink: "#e8e4d8", "ink-soft": "#c8c2b2",
  muted: "#8b93a3", accent: "#e0a458", "accent-ink": "#201409", "accent-tint": "#33291c",
  "user-card": "#242b35",
};

// ---------- scenario A: corrupt storage + dangling theme id ----------
resetStore();
store["fc-custom-themes"] = "{corrupt: not json";
store["fc-theme"] = "custom-ghost";
const warns = [];
const realWarn = console.warn;
console.warn = (...a) => warns.push(a.map(String).join(" "));
let modA;
try {
  modA = await import(new URL("js/app.js?ctA=1", root).href);
  await new Promise((r) => setTimeout(r, 50));
} finally { console.warn = realWarn; }
check("corrupt custom-theme JSON warns on load", warns.some((w) => /custom theme/i.test(w)), warns.join("|"));
check("corrupt storage degrades to an empty set (no throw)", modA.loadCustomThemes().length === 0);
check("corrupt storage key is reset", store["fc-custom-themes"] === undefined, String(store["fc-custom-themes"]));
check("boot reverts a theme id whose rules no longer exist", docAttrs["data-theme"] === "default" && store["fc-theme"] === "default", `${docAttrs["data-theme"]} / ${store["fc-theme"]}`);

// ---------- scenario B: hostile entries degrade, valid ones survive ----------
resetStore();
store["fc-custom-themes"] = JSON.stringify([
  { id: "sunset", name: "Sunset", tokens: TOKENS },
  { id: "Bad Id", name: "Uppercase slug", tokens: TOKENS },           // slug regex rejects
  { id: 'x"][data-theme="evil', name: "Injection", tokens: TOKENS },  // attribute-injection slug
  { id: "nohex", name: "Bad hex", tokens: { ...TOKENS, paper: "red" } },
  { id: "shorthex", name: "Short hex", tokens: { ...TOKENS, ink: "#abc" } },
  { id: "missing", name: "Missing token", tokens: { ...TOKENS, accent: undefined } },
  { id: "numhex", name: "Numeric hex", tokens: { ...TOKENS, line: 123456 } },
  { id: "dup", name: "First dup", tokens: TOKENS },
  { id: "dup", name: "Second dup", tokens: TOKENS },                  // duplicate id
  { id: "longname", name: "N".repeat(200), tokens: TOKENS },          // name cap
  { id: 42, name: "Numeric id", tokens: TOKENS },                     // wrong type
  { id: "arr", name: "Array tokens", tokens: [] },                    // wrong type
  null, 42, "junk", [],
]);
store["fc-theme"] = "custom-sunset";
const modB = await import(new URL("js/app.js?ctB=1", root).href);
await new Promise((r) => setTimeout(r, 50));
const loadedB = modB.loadCustomThemes();
check("hostile entries degrade: only valid ones survive",
  loadedB.map((t) => t.id).join(",") === "sunset,dup,longname", loadedB.map((t) => t.id).join(","));
check("hostile oversized name is capped, not rejected",
  loadedB.find((t) => t.id === "longname")?.name.length === 40);
check("injection-style ids never survive", !loadedB.some((t) => /[^a-z0-9-]/.test(t.id)));
check("boot applies a valid saved custom theme", docAttrs["data-theme"] === "custom-sunset", String(docAttrs["data-theme"]));
const styleB = styleEls().pop();
check("boot injects rules for every surviving theme",
  styleB && ["custom-sunset", "custom-dup", "custom-longname"].every((sel) => styleB.textContent.includes(`[data-theme="${sel}"]`)));
check("injected rules carry every token of every theme, never --ok/--warn/--err",
  !!styleB
  && loadedB.every((t) => Object.entries(t.tokens).every(([tok, v]) => styleB.textContent.includes(`--${tok}: ${v}`)))
  && !/--(ok|warn|err):/.test(styleB.textContent));

// ---------- scenario C: round-trip, caps, collisions, escaping, delete ----------
resetStore();
const modC = await import(new URL("js/app.js?ctC=1", root).href);
await new Promise((r) => setTimeout(r, 50));
check("fresh start: no custom themes, empty-state hint",
  modC.loadCustomThemes().length === 0 && getEl("#custom-theme-list").innerHTML.includes("No custom themes yet"));
const t1 = modC.addCustomTheme("Sunset", TOKENS);
check("save returns the theme with a slug id", t1?.id === "sunset" && t1.name === "Sunset", JSON.stringify(t1?.id));
check("save persists to fc-custom-themes",
  JSON.parse(store["fc-custom-themes"] || "[]").length === 1 && JSON.parse(store["fc-custom-themes"])[0].id === "sunset");
const t2 = modC.addCustomTheme("Sunset", { ...TOKENS, accent: "#123456" });
check("collision slugs append -2", t2?.id === "sunset-2", String(t2?.id));
const t3 = modC.addCustomTheme("  My   Theme  ", TOKENS);
check("names collapse whitespace and trim", t3?.name === "My Theme" && t3.id === "my-theme", JSON.stringify(t3?.name));
const t4 = modC.addCustomTheme("x".repeat(60), TOKENS);
check("names cap at 40 chars (slugs at 32)", t4?.name.length === 40 && t4?.id.length === 32, `${t4?.name.length}/${t4?.id.length}`);
const t5 = modC.addCustomTheme('<img src=x onerror="alert(1)">', TOKENS);
check("hostile name is kept as data but never rendered raw",
  t5 && getEl("#custom-theme-list").innerHTML.includes("&lt;img") && !getEl("#custom-theme-list").innerHTML.includes("<img"));
const t6 = modC.addCustomTheme("Case", { ...TOKENS, accent: "#E0A458" });
check("token values are stored lowercase", t6?.tokens.accent === "#e0a458", String(t6?.tokens.accent));
const beforeEmpty = created.length;
check("empty name refused", modC.addCustomTheme("   ", TOKENS) === null);
check("empty-name refusal toasts", textsSince(beforeEmpty).some((e) => /name first/i.test(e.textContent)));
const beforeBad = created.length;
check("bad hex refused", modC.addCustomTheme("Bad", { ...TOKENS, ink: "black" }) === null);
check("bad-hex refusal toasts", textsSince(beforeBad).some((e) => /#rrggbb/.test(e.textContent)));
check("storage round-trip matches the in-memory set",
  modC.loadCustomThemes().map((t) => t.id).join(",") === ["sunset", "sunset-2", "my-theme", t4.id, t5.id, "case"].join(","),
  modC.loadCustomThemes().map((t) => t.id).join(","));
const groupC = getEl("#theme-custom-group");
check("picker optgroup lists saved themes with escaped names",
  groupC.innerHTML.includes('value="custom-sunset"') && groupC.innerHTML.includes('value="custom-sunset-2"')
  && groupC.innerHTML.includes("&lt;img") && !groupC.innerHTML.includes("<img"), groupC.innerHTML.slice(0, 120));
while (modC.loadCustomThemes().length < 20) {
  const n = modC.loadCustomThemes().length;
  if (!modC.addCustomTheme(`Filler ${n}`, TOKENS)) break;
}
check("cap holds at 20 themes", modC.loadCustomThemes().length === 20);
const beforeOver = created.length;
const over = modC.addCustomTheme("One too many", TOKENS);
check("21st custom theme refused with an honest toast",
  over === null && textsSince(beforeOver).some((e) => /capped at 20/.test(e.textContent)));
check("refused add leaves storage untouched", JSON.parse(store["fc-custom-themes"]).length === 20);
modC.applyTheme("custom-sunset-2");
check("applyTheme custom id: data-theme + LS + select sync",
  docAttrs["data-theme"] === "custom-sunset-2" && store["fc-theme"] === "custom-sunset-2" && getEl("#theme").value === "custom-sunset-2",
  `${docAttrs["data-theme"]} / ${store["fc-theme"]} / ${getEl("#theme").value}`);
modC.deleteCustomTheme("sunset-2");
const styleC = styleEls().pop();
check("delete removes the storage entry and the injected rule",
  !JSON.parse(store["fc-custom-themes"]).some((t) => t.id === "sunset-2") && !!styleC && !styleC.textContent.includes("custom-sunset-2"));
check("deleting the active theme reverts to default",
  docAttrs["data-theme"] === "default" && store["fc-theme"] === "default", `${docAttrs["data-theme"]} / ${store["fc-theme"]}`);
modC.deleteCustomTheme("nope");
check("delete of an unknown id is a no-op",
  modC.loadCustomThemes().length === 19 && docAttrs["data-theme"] === "default");
check("delete updates the picker + manage list",
  !getEl("#theme-custom-group").innerHTML.includes("custom-sunset-2")
  && getEl("#custom-theme-list").innerHTML.includes(">Sunset<"));

// ---------- scenario D: boot restores a saved custom theme ----------
resetStore();
store["fc-custom-themes"] = JSON.stringify([{ id: "mine", name: "My saved theme", tokens: TOKENS }]);
store["fc-theme"] = "custom-mine";
const modD = await import(new URL("js/app.js?ctD=1", root).href);
await new Promise((r) => setTimeout(r, 50));
check("boot restores a saved custom theme (data-theme + LS + select)",
  docAttrs["data-theme"] === "custom-mine" && store["fc-theme"] === "custom-mine" && getEl("#theme").value === "custom-mine",
  `${docAttrs["data-theme"]} / ${store["fc-theme"]} / ${getEl("#theme").value}`);
const styleD = styleEls().pop();
check("boot injects the saved rules before applying the theme",
  styleD && styleD.textContent.includes('[data-theme="custom-mine"]') && styleD.textContent.includes("--accent: " + TOKENS.accent));
check("boot lists the theme in the picker + manage list",
  getEl("#theme-custom-group").innerHTML.includes('value="custom-mine"') && getEl("#custom-theme-list").innerHTML.includes("My saved theme"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);