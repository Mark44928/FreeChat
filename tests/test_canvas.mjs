#!/usr/bin/env node
// Canvas tests: pure artifact logic + the wiring contracts that keep the
// feature connected (SW precache, settings DOM, lint, styles). Plain node.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  Canvas,
  MAX_VERSIONS,
  artifactFromMessage,
  detectKind,
  extractLargestCodeBlock,
  sanitizeState,
} from "../js/canvas.js";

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

// ---- detectKind ----
check("detectKind: doctype/html → html", detectKind("<!doctype html>\n<html></html>") === "html");
check("detectKind: bare <html> → html", detectKind("<html><body>hi</body></html>") === "html");
check("detectKind: html fence → html", detectKind("```html\n<b>hi</b>\n```") === "html");
check("detectKind: js fence → code", detectKind("```js\nconst a = 1;\n```") === "code");
check("detectKind: prose → markdown", detectKind("# Title\n\nSome prose here.") === "markdown");
check("detectKind: empty → text", detectKind("") === "text" && detectKind(null) === "text");

// ---- extractLargestCodeBlock ----
check("extract: no fence → null", extractLargestCodeBlock("just prose") === null);
check("extract: picks the largest fence", (() => {
  const msg = "Here:\n```js\nshort\n```\nand:\n```python\n" + "line\n".repeat(20) + "```\n";
  const b = extractLargestCodeBlock(msg);
  return b.lang === "python" && b.lines >= 20;
})());
check("extract: returns lang + code", (() => {
  const b = extractLargestCodeBlock("```ts\nconst x = 1;\n```");
  return b.lang === "ts" && b.code === "const x = 1;";
})());

// ---- artifactFromMessage ----
const bigCode = "```html\n" + "<div>x</div>\n".repeat(15) + "```";
check("artifact: big code block → html artifact", (() => {
  const a = artifactFromMessage("Sure!\n" + bigCode);
  return a && a.kind === "html" && a.content.includes("<div>");
})());
check("artifact: big js block → code artifact", (() => {
  const a = artifactFromMessage("```js\n" + "let a = 1;\n".repeat(15) + "```");
  return a && a.kind === "code";
})());
check("artifact: long prose → markdown document", (() => {
  const a = artifactFromMessage("word ".repeat(400));
  return a && a.kind === "markdown" && a.title === "Document";
})());
check("artifact: short reply → null", artifactFromMessage("Sure, here you go!") === null);
check("artifact: small code block (<12 lines) → null", artifactFromMessage("```js\na\nb\n```") === null);

// ---- sanitizeState ----
check("sanitize: corrupt/empty → empty canvas", (() => {
  const s = sanitizeState(null);
  return s.versions.length === 0 && s.idx === 0 && s.open === false && s.mode === "preview";
})());
check("sanitize: caps versions at MAX_VERSIONS", (() => {
  const versions = Array.from({ length: MAX_VERSIONS + 10 }, (_, i) => ({ content: `v${i}`, kind: "code", ts: i }));
  const s = sanitizeState({ versions, idx: 999 });
  return s.versions.length === MAX_VERSIONS && s.idx === MAX_VERSIONS - 1;
})());
check("sanitize: drops non-string-content versions", (() => {
  const s = sanitizeState({ versions: [{ content: "ok" }, { nope: 1 }, { content: "also" }] });
  return s.versions.length === 2;
})());
check("sanitize: clamps idx into range", sanitizeState({ versions: [{ content: "a" }, { content: "b" }], idx: 5 }).idx === 1);
check("sanitize: bad mode/kind fall back", (() => {
  const s = sanitizeState({ mode: "bogus", versions: [{ content: "x", kind: "bogus" }] });
  return s.mode === "preview" && s.versions[0].kind === "markdown";
})());

// ---- controller wiring (no DOM needed for construction) ----
check("Canvas: constructs with injected callbacks + empty store", (() => {
  const c = new Canvas({ readStore: () => null, writeStore: () => {} });
  return c.state.versions.length === 0 && typeof c.current === "function";
})());
check("Canvas: setContent pushes a version + opens", (() => {
  let written = null;
  const c = new Canvas({ readStore: () => null, writeStore: (v) => { written = v; } });
  c.setContent("<!doctype html><p>hi</p>", { kind: "html", title: "Page" });
  return c.state.versions.length === 1 && c.state.open === true && c.current().kind === "html" && written !== null;
})());
check("Canvas: captureAssistant uses the artifact shape", (() => {
  const c = new Canvas({ readStore: () => null, writeStore: () => {} });
  c.captureAssistant("```python\n" + "print(1)\n".repeat(15) + "```");
  return c.current() && c.current().kind === "code";
})());

// ---- wiring contracts ----
check("service worker precaches canvas.js", read("sw.js").includes("./js/canvas.js"));
check("canvas panel DOM ids exist in index.html",
  ["canvas-panel", "canvas-body", "canvas-toggle", "canvas-revise", "canvas-close"].every((id) => read("index.html").includes(`id="${id}"`)));
check("app.js imports + builds the Canvas", read("js/app.js").includes('./canvas.js') && read("js/app.js").includes("new Canvas({"));
check("Makefile lints canvas.js", read("Makefile").includes("js/canvas.js"));
check("styles.css styles the canvas panel", read("css/styles.css").includes(".canvas-panel"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);