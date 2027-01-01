#!/usr/bin/env node
// Citation rendering behavior tests: linkifyCitations + sourcesRowHtml from
// app.js, executed under the same DOM stubs as boot-smoke (markdown-it is
// stubbed via tests/loader.mjs). Covers the orphan-marker cleanup too:
// unresolved [n] markers are stripped from prose, code/pre stay untouched.
// Run:
//   node --loader ./tests/loader.mjs tests/test_app_citations.mjs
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
// Node 20 has no native navigator (Node 21+ does) — suites driving send()/boot need it.
Object.defineProperty(globalThis, "navigator", { value: { onLine: true, language: "en-US", userAgent: "node-test", clipboard: { writeText: async () => {} } }, configurable: true });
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
const { linkifyCitations, sourcesRowHtml } = await import(root + "js/app.js");
await new Promise((r) => setTimeout(r, 50));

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

const SRC = [
  { n: 1, title: "Termux", url: "https://termux.dev/" },
  { n: 2, title: "Termux Wiki", url: "https://wiki.termux.dev/" },
];
const cites = (html) => (html.match(/class="cite"/g) || []).length;

// ---------- linkifyCitations ----------
{
  const html = linkifyCitations("Termux runs [1] on Android [2].", SRC);
  check("citation [n] linkifies within sources", cites(html) === 2 && html.includes('<a class="cite" href="https://termux.dev/"') && html.includes('<a class="cite" href="https://wiki.termux.dev/"') && html.includes(">[1]</a>") && html.includes(">[2]</a>") && html.startsWith("Termux runs ") && html.includes(" on Android "), html);
}
// Orphan-citation cleanup: markers that resolve to nothing (or to a
// non-http(s) url) are stripped from prose, never leaked as literal [n].
// Pins updated deliberately with the cleanup: the old suite pinned literal
// passthrough for out-of-range indices, empty sources, and bad urls.
check("citation beyond sources is stripped (orphan marker)", linkifyCitations("See [9] and [0].", SRC) === "See  and .");
{
  const html = linkifyCitations("Use <code>[1]</code> then [1].", SRC);
  check("citation inside <code> untouched", html.includes("<code>[1]</code>") && cites(html) === 1, html);
  const pre = linkifyCitations("<pre>[1]</pre> and [1]", SRC);
  check("citation inside <pre> untouched", pre.includes("<pre>[1]</pre>") && cites(pre) === 1, pre);
}
check("empty sources strip every marker (no literal junk in prose)", linkifyCitations("See [1] and [2][3].", []) === "See  and .");
check("non-http citation url is stripped too (unresolvable)", linkifyCitations("Bad [1]", [{ n: 1, title: "x", url: "javascript:alert(1)" }]) === "Bad ");
check("citation title escaped in attributes", linkifyCitations("[1]", [{ n: 1, title: 'q"uote <b>', url: "https://x.example/" }]).includes('title="q&quot;uote &lt;b&gt;"'));
{
  const html = linkifyCitations("Use <code>[1]</code> then [1].", []);
  check("code segment survives even with empty sources", html.includes("<code>[1]</code>") && html === "Use <code>[1]</code> then .", html);
  const pre = linkifyCitations("<pre>[1]</pre> and [1]", []);
  check("pre segment survives even with empty sources", pre === "<pre>[1]</pre> and ", pre);
}
check("unresolvable index stripped while resolvable ones still linkify", (() => {
  const h = linkifyCitations("A [1] B [2] C [3]", SRC);
  return cites(h) === 2 && !h.includes("[3]") && h.includes('<a class="cite" href="https://termux.dev/"') && h.includes('<a class="cite" href="https://wiki.termux.dev/"');
})());
check("undefined sources treated as empty (no crash, markers stripped)", linkifyCitations("x [1]", undefined) === "x ");
{
  const grouped = linkifyCitations("Claims [1, 2] and range [1-2] and unicode [1–2].", SRC);
  check("grouped/range citations expand into links", cites(grouped) === 6 && !/\[\d/.test(grouped.replace(/<a\b[\s\S]*?<\/a>/g, "")), grouped);
  const partial = linkifyCitations("Mixed [9, 1] and [1, 9].", SRC);
  check("grouped citations drop invalid members and keep valid ones", cites(partial) === 2 && !partial.includes("[9]") && partial.includes("https://termux.dev/"), partial);
  const anchored = linkifyCitations('<a href="https://x.example/">[1]</a> then [1]', SRC);
  check("existing anchor text is not nested or stripped", anchored.startsWith('<a href="https://x.example/">[1]</a> then ') && cites(anchored) === 1, anchored);
}

// ---------- sourcesRowHtml ----------
{
  const html = sourcesRowHtml([
    { n: 1, title: "Termux", url: "https://termux.dev/" },
    { n: 2, title: "WWW Example", url: "https://www.example.com/page" },
  ]);
  check("sources row renders numbered cards with title + stripped domain", html.startsWith('<div class="sources-row"') && html.includes('class="src-card" href="https://termux.dev/"') && html.includes('<span class="src-n">1</span>') && html.includes('<span class="src-t">Termux</span>') && html.includes('<span class="src-d">termux.dev</span>') && html.includes('<span class="src-d">example.com</span>') && html.includes('rel="noopener noreferrer"'), html);
}
check("empty sources render no row", sourcesRowHtml([]) === "");
{
  const many = Array.from({ length: 10 }, (_, i) => ({ n: i + 1, title: "T" + i, url: "https://e" + i + ".example/" }));
  check("sources row caps at 8 cards", (sourcesRowHtml(many).match(/class="src-card"/g) || []).length === 8);
}
{
  const html = sourcesRowHtml([{ n: 1, title: '<img src=x onerror="alert(1)">', url: 'https://x.example/"onmouseover="alert(1)' }]);
  check("source title/url escaped in row (no injected markup, no attribute escape)", !html.includes("<img src=x") && html.includes("&lt;img src=x") && html.includes("&quot;onmouseover=&quot;") && !html.includes('"onmouseover="'), html);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);