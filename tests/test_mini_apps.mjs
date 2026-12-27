#!/usr/bin/env node
// Mini-apps tests: catalog integrity, per-app script validity (the embedded
// scripts are strings, so a bad escape would only surface in the browser),
// and the wiring contracts that keep the feature connected. Plain node.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { MINI_APPS, findMiniApp } from "../js/mini-apps.js";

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

// ---- catalog shape ----
check("MINI_APPS is a non-trivial array", Array.isArray(MINI_APPS) && MINI_APPS.length >= 10, `len=${MINI_APPS && MINI_APPS.length}`);
check("ids are unique", new Set(MINI_APPS.map((a) => a.id)).size === MINI_APPS.length);
check("every app has id/name/icon/desc/html", MINI_APPS.every((a) => a.id && a.name && a.icon && a.desc && a.html));
check("core tools present", ["calculator", "timer", "pomodoro", "stopwatch", "converter", "color", "password", "json", "wordcount", "chance", "base64", "tip"].every((id) => !!findMiniApp(id)));
check("findMiniApp returns null for unknown", findMiniApp("no-such-app") === null);

// ---- each app is a complete, sandbox-safe document ----
for (const a of MINI_APPS) {
  check(`[${a.id}] is a full html document`, a.html.startsWith("<!doctype html>") && a.html.trimEnd().endsWith("</html>"));
  check(`[${a.id}] has inline style + script`, a.html.includes("<style>") && a.html.includes("<script>"));
  check(`[${a.id}] has exactly one script block`, (a.html.match(/<script>/g) || []).length === 1 && (a.html.match(/<\/script>/g) || []).length === 1);
  check(`[${a.id}] avoids localStorage (opaque-origin iframe)`, !a.html.includes("localStorage"));
  const code = a.html.split("<script>")[1].split("</script>")[0];
  let parses = true;
  try {
    // eslint-disable-next-line no-new-func
    new Function(code);
  } catch {
    parses = false;
  }
  check(`[${a.id}] embedded script parses`, parses);
  check(`[${a.id}] script has no stray template literals`, !code.includes("${") && !code.includes("`"));
}

// ---- wiring contracts ----
check("service worker precaches js/mini-apps.js", read("sw.js").includes("./js/mini-apps.js"));
check("service worker version bumped for mini-apps", Number((read("sw.js").match(/freechat-v(\d+)/) || [, "0"])[1]) >= 47);
check("mini-apps DOM ids exist in index.html",
  ["miniapps-toggle", "miniapps-backdrop", "miniapps-close", "miniapps-grid"].every((id) => read("index.html").includes(`id="${id}"`)));
check("app.js imports + wires the mini-apps", (() => {
  const src = read("js/app.js");
  return src.includes("./mini-apps.js") && src.includes("function launchMiniApp") && src.includes("function renderMiniAppsGrid") && src.includes('$("#miniapps-toggle")');
})());
check("Makefile lints js/mini-apps.js", read("Makefile").includes("js/mini-apps.js"));
check("Makefile runs test_mini_apps", read("Makefile").includes("tests/test_mini_apps.mjs"));
check("styles.css styles the mini-apps launcher", read("css/styles.css").includes(".miniapps-modal") && read("css/styles.css").includes(".miniapp-card"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);