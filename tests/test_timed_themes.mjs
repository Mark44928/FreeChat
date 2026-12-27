#!/usr/bin/env node
// Timed-themes tests: pure schedule logic + the wiring contracts that keep the
// feature connected (SW precache, settings DOM, lint, styles). Plain node.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as timed from "../js/timed-themes.js";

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

const atHour = (h) => new Date(2000, 0, 1, h, 0, 0);
const SCHEDULE = [
  { hour: 5, theme: "dawn" },
  { hour: 12, theme: "noon" },
  { hour: 18, theme: "dusk" },
  { hour: 21, theme: "night" },
];
const onlyValid = (t) => ["dawn", "noon", "dusk", "night"].includes(t);

// ---- clampHour ----
check("clampHour wraps into 0-23", timed.clampHour(-1) === 23 && timed.clampHour(24) === 0 && timed.clampHour(25) === 1);
check("clampHour rounds and defaults", timed.clampHour(6.6) === 7 && timed.clampHour("abc") === 0);

// ---- normalizeBands ----
check("normalizeBands sorts by hour", JSON.stringify(timed.normalizeBands(SCHEDULE.slice().reverse())) === JSON.stringify(SCHEDULE));
check("normalizeBands drops invalid themes", timed.normalizeBands([{ hour: 1, theme: "ghost" }, { hour: 2, theme: "dawn" }], onlyValid).length === 1);
check("normalizeBands drops malformed bands", timed.normalizeBands([null, { hour: "x" }, { theme: "" }, { hour: 3, theme: "dawn" }]).length === 1);
check("normalizeBands clamps out-of-range hours", timed.normalizeBands([{ hour: 30, theme: "dawn" }])[0].hour === 6);
check(`normalizeBands caps at MAX_BANDS (${timed.MAX_BANDS})`, timed.normalizeBands(Array.from({ length: 30 }, (_, i) => ({ hour: i % 24, theme: "dawn" }))).length === timed.MAX_BANDS);

// ---- resolveBand / resolveTheme (wrap + boundaries) ----
check("resolve wraps before the first band", timed.resolveTheme(SCHEDULE, atHour(3)) === "night");
check("resolve wraps at midnight", timed.resolveTheme(SCHEDULE, atHour(0)) === "night");
check("resolve hits the exact start hour", timed.resolveTheme(SCHEDULE, atHour(5)) === "dawn" && timed.resolveTheme(SCHEDULE, atHour(12)) === "noon");
check("resolve picks the latest passed band", timed.resolveTheme(SCHEDULE, atHour(11)) === "dawn" && timed.resolveTheme(SCHEDULE, atHour(23)) === "night");
check("resolveTheme respects isTheme", timed.resolveTheme([{ hour: 1, theme: "ghost" }], atHour(2), onlyValid) === null);
check("resolveTheme on empty/null is null", timed.resolveTheme([], atHour(2)) === null && timed.resolveTheme(null, atHour(2)) === null);

// ---- activeBandKey (change detection) ----
check("activeBandKey stable within a band", timed.activeBandKey(SCHEDULE, atHour(13)) === timed.activeBandKey(SCHEDULE, atHour(15)));
check("activeBandKey changes across a boundary", timed.activeBandKey(SCHEDULE, atHour(17)) !== timed.activeBandKey(SCHEDULE, atHour(18)));

// ---- serialize / parse ----
const round = timed.parse(timed.serialize({ enabled: true, bands: SCHEDULE }), onlyValid);
check("serialize/parse round-trips", round.enabled === true && round.bands.length === 4 && round.bands[0].theme === "dawn");
check("parse degrades on garbage", timed.parse("not json").enabled === false && timed.parse(null).bands.length === 0 && timed.parse("{}").enabled === false);
check("parse filters invalid themes", timed.parse(JSON.stringify({ enabled: true, bands: [{ hour: 1, theme: "ghost" }] }), onlyValid).bands.length === 0);

// ---- presets / defaults ----
check("every preset band is well-formed", Object.values(timed.PRESETS).every((bands) => bands.length > 0 && bands.every((b) => Number.isFinite(b.hour) && b.hour >= 0 && b.hour <= 23 && typeof b.theme === "string" && b.theme)));
check("DEFAULT_BANDS is a non-empty classic schedule", Array.isArray(timed.DEFAULT_BANDS) && timed.DEFAULT_BANDS.length >= 2);
check("PRESET_NAMES matches PRESETS keys", JSON.stringify(timed.PRESET_NAMES) === JSON.stringify(Object.keys(timed.PRESETS)));
check("hourLabel 24h zero-pads", timed.hourLabel(6) === "06:00" && timed.hourLabel(21) === "21:00");
check("hourLabel 12h renders AM/PM", timed.hourLabel(0, true) === "12:00 AM" && timed.hourLabel(6, true) === "6:00 AM" && timed.hourLabel(12, true) === "12:00 PM" && timed.hourLabel(13, true) === "1:00 PM" && timed.hourLabel(21, true) === "9:00 PM");
check("normalizeClock defaults to 24h", timed.normalizeClock("12h") === "12h" && timed.normalizeClock("24h") === "24h" && timed.normalizeClock("x") === "24h");
check("serialize/parse preserves clock", timed.parse(timed.serialize({ enabled: true, bands: SCHEDULE, clock: "12h" })).clock === "12h" && timed.parse(null).clock === "24h");

// ---- wiring contracts (keep the feature connected) ----
check("service worker precaches timed-themes.js", read("sw.js").includes('./js/timed-themes.js'));
check("settings DOM has the timed-theme controls", ["timed-enabled", "timed-preset", "timed-clock", "timed-bands", "timed-add"].every((id) => read("index.html").includes(`id="${id}"`)));
check("app.js imports + initialises timed themes", read("js/app.js").includes('./timed-themes.js') && read("js/app.js").includes("initTimedThemes()"));
check("Makefile lints timed-themes.js", read("Makefile").includes("js/timed-themes.js"));
check("styles.css styles the band editor", read("css/styles.css").includes(".timed-band"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);