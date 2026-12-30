#!/usr/bin/env node
// Prompt library tests: saved prompts are validated + persisted in fc-prompts
// (deduped, capped, bad rows dropped), starter prompts are built in and never
// stored, rendering escapes injected markup, inserting fills the composer, and
// typing `//` on an empty composer opens the sheet. Driven under DOM stubs like
// the drafts suite; HTML/JS contract checks cover the buttons and palette.
// Run:
//   node --loader ./tests/loader.mjs tests/test_app_prompts.mjs

import { readFileSync } from "node:fs";

const created = [];
const els = new Map();
const mkEl = (tag) => {
  const classes = new Set();
  return {
    tag: tag || "",
    classList: {
      add(...c) { c.forEach((x) => classes.add(x)); },
      remove(...c) { c.forEach((x) => classes.delete(x)); },
      toggle(c, f) { const on = f === undefined ? !classes.has(c) : !!f; if (on) classes.add(c); else classes.delete(c); return on; },
      contains: (c) => classes.has(c),
    },
    style: { setProperty(){}, removeProperty(){}, getPropertyValue: () => "", height: "" },
    dataset: {}, children: [], childNodes: [],
    setAttribute(k, v) { (this.attrs ||= {})[k] = String(v); },
    getAttribute(k) { return this.attrs?.[k] ?? null; },
    removeAttribute(k) { if (this.attrs) delete this.attrs[k]; },
    listeners: {},
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
    fire(t, ev) { for (const fn of this.listeners[t] || []) fn(ev || {}); },
    appendChild(c){ c.parentElement = this; this.children.push(c); return c; },
    prepend(){}, remove(){ this.removed = true; },
    querySelector: () => null, querySelectorAll: () => [],
    focus(){}, closest: () => null, click(){},
    scrollIntoView(){}, setSelectionRange(){},
    innerHTML: "", textContent: "", hidden: false, value: "", checked: false, disabled: false,
    scrollHeight: 0, scrollTop: 0, clientHeight: 0, offsetParent: null, parentElement: null,
    lastElementChild: null, firstElementChild: null,
  };
};
const getEl = (sel) => { if (!els.has(sel)) els.set(sel, mkEl()); return els.get(sel); };
Object.defineProperty(globalThis, "document", { value: {
  querySelector: (sel) => getEl(sel),
  querySelectorAll: () => [],
  getElementById: () => null,
  createElement: (tag) => { const el = mkEl(tag); created.push(el); return el; },
  createTextNode: (t) => ({ textContent: String(t) }),
  addEventListener(){},
  documentElement: {
    setAttribute(){}, getAttribute: () => null, removeAttribute(){},
    classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
    style: { setProperty(){}, removeProperty(){}, getPropertyValue: () => "" },
  },
  body: mkEl(), activeElement: null, hidden: false,
}, configurable: true });
const store = {};
Object.defineProperty(globalThis, "localStorage", { value: { getItem(k){ return store[k] ?? null; }, setItem(k,v){ store[k]=String(v); }, removeItem(k){ delete store[k]; } }, configurable: true });
Object.defineProperty(globalThis, "navigator", { value: { onLine: true, language: "en-US", userAgent: "node-test", clipboard: { writeText: async () => {} } }, configurable: true });
globalThis.CSS = { escape: (s) => String(s) };
globalThis.matchMedia = () => ({ matches: false, addEventListener(){} });
globalThis.DOMParser = class { parseFromString() { return { querySelector: () => null }; } };
globalThis.XMLSerializer = class { serializeToString() { return ""; } };
globalThis.requestAnimationFrame = (cb) => cb();
globalThis.addEventListener = () => {};
globalThis.window = globalThis;
Object.defineProperty(globalThis, "location", { value: { href: "https://mark44928.github.io/FreeChat/", protocol: "https:", search: "", pathname: "/FreeChat/", hash: "", replaceState() {}, assign() {} }, configurable: true });
globalThis.speechSynthesis = undefined;
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });

let passed = 0;
let failed = 0;
const check = (name, cond, detail = "") => {
  if (cond) { passed += 1; console.log(`ok ${name}`); }
  else { failed += 1; console.log(`FAIL ${name} ${detail}`); }
};

const root = new URL("..", import.meta.url);
const app = await import(root.href + "js/app.js");
await new Promise((r) => setTimeout(r, 30));

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const appSrc = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");

check("prompt library hookup in HTML", ["prompts-btn", "prompt-sheet", "prompt-list", "prompt-name", "prompt-save-btn", "prompt-close"].every((id) => html.includes(`id="${id}"`)));
check("palette + double-slash trigger wired", appSrc.includes('label: "Prompt library"') && appSrc.includes('e.target.value === "//"') && appSrc.includes("openPromptSheet"));
check("user messages can be saved as prompts", appSrc.includes('data-save-prompt="${idx}"') && appSrc.includes('$$("[data-save-prompt]")'));
check("built-in starter pack is complete and unique", app.BUILTIN_PROMPTS.length >= 6 && new Set(app.BUILTIN_PROMPTS.map((p) => p.id)).size === app.BUILTIN_PROMPTS.length);

// Save: trims, persists to fc-prompts, survives reload, rejects duplicates.
const first = app.savePromptEntry("  My prompt  ", "  Hello world  ");
check("save stores trimmed prompt under fc-prompts", !!first && first.title === "My prompt" && first.text === "Hello world" && JSON.parse(store["fc-prompts"]).length === 1);
check("load returns the saved prompt", app.loadSavedPrompts().length === 1 && app.loadSavedPrompts()[0].text === "Hello world");
check("duplicate body is rejected", app.savePromptEntry("Other name", "Hello world") === null && app.loadSavedPrompts().length === 1);
check("blank text is rejected", app.savePromptEntry("Empty", "   ") === null);

// Untitled saves get a title from the body.
const untitled = app.savePromptEntry("", "Explain this paragraph in one line.");
check("untitled prompt derives its title from text", !!untitled && untitled.title === "Explain this paragraph in one line.");

// Validation: malformed JSON and bad rows degrade instead of throwing.
store["fc-prompts"] = "{not json";
check("malformed prompt blob reads as empty", app.loadSavedPrompts().length === 0);
store["fc-prompts"] = JSON.stringify([
  { id: "a", title: "A", text: "one" },
  { id: "a", title: "Dup", text: "two" },
  { id: "", title: "No id", text: "three" },
  { id: "b", title: "", text: "no title" },
  { id: "c", title: "Empty", text: "   " },
  null, 42, "junk",
  { id: "d", title: "D", text: "four" },
]);
const cleaned = app.loadSavedPrompts();
check("bad rows dropped and duplicate ids deduped", cleaned.length === 2 && cleaned[0].id === "a" && cleaned[1].id === "d");

// Delete removes only the requested id.
check("delete removes the prompt", app.deleteSavedPrompt("a") === true && app.loadSavedPrompts().map((p) => p.id).join() === "d");
check("delete of missing id is a no-op", app.deleteSavedPrompt("nope") === false);

// Rendering escapes user content and offers starter prompts.
store["fc-prompts"] = JSON.stringify([{ id: "x1", title: "<img src=x onerror=alert(1)>", text: "<script>alert(1)</script>" }]);
const listEl = getEl("#prompt-list");
app.renderPromptList();
check("render lists saved + starter prompts", listEl.innerHTML.includes("Your prompts") && listEl.innerHTML.includes("Starter prompts") && listEl.innerHTML.includes("Summarize &amp; extract"));
check("render escapes prompt title and text", !listEl.innerHTML.includes("<img src=x") && !listEl.innerHTML.includes("<script>alert(1)") && listEl.innerHTML.includes("&lt;img"));

// Insert fills the composer (plain value, never HTML) and clears the draft.
const inputEl = getEl("#input");
inputEl.value = "draft";
app.insertPromptIntoComposer("New prompt text");
check("insert sets the composer value", inputEl.value === "New prompt text");
check("insert clears the old draft immediately", (() => { try { return JSON.parse(store["fc-drafts"] || "{}")[""] === undefined; } catch { return true; } })());

// `//` on the composer opens the sheet and clears the slashes.
inputEl.value = "//";
inputEl.fire("input", { target: inputEl });
const sheet = getEl("#prompt-sheet");
check("`//` opens the prompt sheet and clears the composer", inputEl.value === "" && sheet.classList.contains("open"));
app.closePromptSheet();
check("closePromptSheet closes the sheet", !sheet.classList.contains("open"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
