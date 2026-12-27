#!/usr/bin/env node
// Library tests: pure shelf logic (title derivation, sanitize, add/remove/
// search, cap) + the wiring contracts that keep the feature connected. Plain node.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  MAX_LIBRARY,
  deriveTitle,
  newItem,
  sanitizeLibrary,
  addToLibrary,
  removeFromLibrary,
  searchLibrary,
  findLibraryItem,
} from "../js/library.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

let passed = 0;
let failed = 0;
const check = (name, cond, detail = "") => {
  if (cond) {
    passed += 1;
    console.log(`ok ${name}`);
  } else {
    failed += 1;
    console.log(`NOT OK ${name}${detail ? ` — ${detail}` : ""}`);
  }
};

// ---- deriveTitle ----
check("title: html uses <title>", deriveTitle("<!doctype html><html><head><title>Ship It</title></head><body>x</body></html>", "html") === "Ship It");
check("title: html without <title>", deriveTitle("<html><body>hi</body></html>", "html") === "HTML page");
check("title: markdown heading strips #", deriveTitle("# My Doc\n\nbody", "markdown") === "My Doc");
check("title: code skips the fence", deriveTitle("```js\nconst x=1;\n```", "code") === "const x=1;");
check("title: text uses first line", deriveTitle("first line\nsecond", "text") === "first line");
check("title: empty → Untitled", deriveTitle("   ", "text") === "Untitled");
check("title: long titles are clipped", deriveTitle("x".repeat(200), "text").length <= 61);

// ---- newItem ----
check("newItem: derives title + kind + ts", (() => {
  const it = newItem("# Hi\n\nthere", "markdown");
  return it.title === "Hi" && it.kind === "markdown" && typeof it.ts === "number" && it.id.startsWith("lib-") && it.content === "# Hi\n\nthere";
})());
check("newItem: explicit title wins", newItem("body", "text", "My Note").title === "My Note");
check("newItem: ids are unique", newItem("a", "text").id !== newItem("a", "text").id);

// ---- sanitizeLibrary ----
check("sanitize: parses a JSON string", sanitizeLibrary(JSON.stringify([{ content: "x", kind: "text" }])).length === 1);
check("sanitize: corrupt JSON → []", JSON.stringify(sanitizeLibrary("{not json")) === "[]");
check("sanitize: non-array → []", JSON.stringify(sanitizeLibrary({ nope: 1 })) === "[]");
check("sanitize: drops empty/non-string content", sanitizeLibrary([{ content: "  " }, { nope: 1 }, { content: "ok" }]).length === 1);
check("sanitize: sorts newest first", (() => {
  const s = sanitizeLibrary([{ content: "a", ts: 100 }, { content: "b", ts: 900 }, { content: "c", ts: 500 }]);
  return s.map((x) => x.ts).join(",") === "900,500,100";
})());
check("sanitize: caps at MAX_LIBRARY", sanitizeLibrary(Array.from({ length: MAX_LIBRARY + 25 }, (_, i) => ({ content: "x" + i, ts: i }))).length === MAX_LIBRARY);
check("sanitize: regenerates a missing id", !!sanitizeLibrary([{ content: "x" }])[0].id);

// ---- add / remove / search / find ----
check("addToLibrary: prepends + caps", (() => {
  let list = [];
  for (let i = 0; i < MAX_LIBRARY + 5; i++) list = addToLibrary(list, newItem("c" + i, "text"));
  return list.length === MAX_LIBRARY && list[0].content === "c" + (MAX_LIBRARY + 4);
})());
check("addToLibrary: ignores junk", addToLibrary([], null).length === 0);
check("removeFromLibrary: drops by id", (() => {
  const it = newItem("x", "text");
  return removeFromLibrary([it, newItem("y", "text")], it.id).length === 1;
})());
check("searchLibrary: empty query returns all", (() => {
  const list = [newItem("alpha", "text"), newItem("beta", "text")];
  return searchLibrary(list, "").length === 2 && searchLibrary(list, "  ").length === 2;
})());
check("searchLibrary: matches title and content", (() => {
  const list = [newItem("zzz", "text", "alpha"), newItem("gamma here", "text", "beta")];
  // A: title="alpha" (content "zzz"); B: title="beta" (content "gamma here")
  return searchLibrary(list, "alpha")[0].title === "alpha" && searchLibrary(list, "gamma")[0].title === "beta";
})());
check("searchLibrary: no match → []", searchLibrary([newItem("alpha", "text")], "zzz").length === 0);
check("findLibraryItem: found + null", (() => {
  const it = newItem("x", "text");
  return findLibraryItem([it], it.id) === it && findLibraryItem([it], "nope") === null;
})());

// ---- wiring contracts ----
check("service worker precaches js/library.js", read("sw.js").includes("./js/library.js"));
check("service worker version bumped for library", Number((read("sw.js").match(/freechat-v(\d+)/) || [, "0"])[1]) >= 48);
check("library DOM ids exist in index.html",
  ["library-btn", "canvas-save-lib", "library-backdrop", "library-search", "library-close", "library-list"].every((id) => read("index.html").includes(`id="${id}"`)));
check("app.js imports + wires the library", (() => {
  const src = read("js/app.js");
  return src.includes("./library.js") && src.includes("function saveCurrentToLibrary") && src.includes("function renderLibrary") && src.includes('$("#library-btn")') && src.includes('$("#canvas-save-lib")');
})());
check("Makefile lints js/library.js", read("Makefile").includes("js/library.js"));
check("Makefile runs test_library", read("Makefile").includes("tests/test_library.mjs"));
check("styles.css styles the library", read("css/styles.css").includes(".library-modal") && read("css/styles.css").includes(".library-item"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);