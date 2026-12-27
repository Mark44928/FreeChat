// FreeChat mini-apps — small, self-contained interactive tools.
//
// Each app is a standalone HTML document rendered inside the Canvas panel's
// sandboxed iframe (sandbox="allow-scripts", opaque origin). That means:
//   - no localStorage / cookies (opaque origin) — apps keep state in memory only
//   - no network calls, no parent-page access
//   - inline <style>/<script> only, no external resources
//
// IMPORTANT: body/script below are stored as template-literal strings and are
// embedded verbatim into each app's document. They must therefore contain no
// backticks and no "${" sequences (use string concatenation inside scripts),
// and no script may contain the literal "</script>".

function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Shared look + feel for every mini-app so the grid feels like one product.
function shell(title, body, script) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  html, body { margin: 0; }
  body {
    padding: 16px; min-height: 100vh;
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
    background: var(--fc-bg, #15171d); color: var(--fc-fg, #e8eaf0);
  }
  h1 { font-size: 15px; font-weight: 600; margin: 0 0 2px; }
  .sub { margin: 0 0 14px; color: var(--fc-muted, #99a1b3); font-size: 12.5px; }
  button {
    font: inherit; cursor: pointer; color: var(--fc-fg, #e8eaf0); background: var(--fc-surface, #262b36);
    border: 1px solid var(--fc-border, #3a4150); border-radius: 9px; padding: 9px 13px;
  }
  button:hover { background: var(--fc-surface-2, #323a4a); }
  button:disabled { opacity: .5; cursor: default; }
  button.primary { background: var(--fc-accent, #5b5bd6); border-color: var(--fc-accent, #5b5bd6); color: var(--fc-accent-ink, #fff); }
  button.primary:hover { filter: brightness(1.12); }
  input, select, textarea {
    font: inherit; color: var(--fc-fg, #e8eaf0); background: var(--fc-surface, #1d212a);
    border: 1px solid var(--fc-border, #343b48); border-radius: 9px; padding: 9px 11px; width: 100%;
  }
  input:focus, select:focus, textarea:focus { outline: none; border-color: var(--fc-accent, #5b5bd6); }
  textarea { resize: vertical; min-height: 96px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
  label { display: block; font-size: 12.5px; color: var(--fc-muted, #99a1b3); margin: 0 0 4px; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .row label { display: flex; align-items: center; gap: 6px; margin: 0; }
  .col { display: flex; flex-direction: column; gap: 10px; }
  .muted { color: var(--fc-muted, #99a1b3); }
  .small { font-size: 12px; }
  .out { background: var(--fc-surface, #1d212a); border: 1px solid var(--fc-border, #343b48); border-radius: 9px; padding: 12px; overflow-wrap: anywhere; }
  .big { font-size: 30px; font-weight: 600; text-align: center; font-variant-numeric: tabular-nums; letter-spacing: .5px; }
  .grid { display: grid; gap: 8px; }
  .g2 { grid-template-columns: repeat(2, 1fr); }
  .g3 { grid-template-columns: repeat(3, 1fr); }
  .g4 { grid-template-columns: repeat(4, 1fr); }
  .calc-btn { padding: 15px 0; font-size: 17px; }
  .calc-btn.op { background: var(--fc-surface-2, #2f3644); }
  .calc-btn.eq { background: var(--fc-accent, #5b5bd6); border-color: var(--fc-accent, #5b5bd6); color: var(--fc-accent-ink, #fff); }
  .list { display: flex; flex-direction: column; gap: 6px; }
  .list-item { display: flex; align-items: center; gap: 8px; background: var(--fc-surface, #1d212a); border: 1px solid var(--fc-border, #343b48); border-radius: 8px; padding: 8px 10px; }
  .chip { display: inline-block; padding: 3px 9px; border-radius: 99px; background: var(--fc-surface, #262b36); border: 1px solid var(--fc-border, #3a4150); font-size: 12px; }
  input[type="checkbox"] { width: auto; }
  input[type="color"] { padding: 2px; height: 42px; }
  input[type="range"] { padding: 0; }
  pre.out { white-space: pre-wrap; margin: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
</style>
</head>
<body>
${body}
<script>
${script}
</script>
</body>
</html>`;
}

function app(id, name, icon, desc, body, script) {
  return { id, name, icon, desc, html: shell(name, body, script) };
}

export const MINI_APPS = [
  app("calculator", "Calculator", "🧮", "Quick arithmetic", `
    <div class="col">
      <div class="out big" id="out">0</div>
      <div class="grid g4" id="keys"></div>
    </div>
  `, `
    (function () {
      var out = document.getElementById("out");
      var keys = document.getElementById("keys");
      var expr = "";
      var justEq = false;
      var layout = [
        ["C", "clear", "op"], ["⌫", "back", "op"], ["%", "pct", "op"], ["÷", "/", "op"],
        ["7", "7"], ["8", "8"], ["9", "9"], ["×", "*", "op"],
        ["4", "4"], ["5", "5"], ["6", "6"], ["−", "-", "op"],
        ["1", "1"], ["2", "2"], ["3", "3"], ["+", "+", "op"],
        ["0", "0", "zero"], [".", "."], ["=", "=", "eq"]
      ];
      function render() { out.textContent = expr || "0"; }
      function evaluate() {
        if (!/^[0-9+\\-*/.]+$/.test(expr)) return null;
        try {
          var v = Function('"use strict";return (' + expr + ")")();
          return typeof v === "number" && isFinite(v) ? Math.round(v * 1e10) / 1e10 : null;
        } catch (e) { return null; }
      }
      function press(val) {
        if (val === "clear") { expr = ""; justEq = false; }
        else if (val === "back") { expr = expr.slice(0, -1); justEq = false; }
        else if (val === "=") {
          var r = evaluate();
          if (r === null) { out.textContent = "Error"; expr = ""; justEq = true; return; }
          expr = String(r); justEq = true;
        }
        else if (val === "pct") { expr += "/100"; justEq = false; }
        else {
          if (justEq) { if (/[0-9.]/.test(val)) expr = ""; justEq = false; }
          expr += val;
        }
        render();
      }
      layout.forEach(function (item) {
        var b = document.createElement("button");
        b.type = "button";
        b.textContent = item[0];
        b.className = "calc-btn " + (item[2] || "");
        if (item[1] === "0") b.style.gridColumn = "span 2";
        b.addEventListener("click", function () { press(item[1]); });
        keys.appendChild(b);
      });
      render();
    })();
  `),

  app("timer", "Timer", "⏲️", "Countdown with presets", `
    <div class="col">
      <div class="out big" id="t">05:00</div>
      <div class="row" id="presets"></div>
      <div class="row">
        <button class="primary" id="go" style="flex:1">Start</button>
        <button id="reset">Reset</button>
      </div>
      <div class="row">
        <label style="flex:1">Minutes<input id="mins" type="number" min="0" max="180" value="5"></label>
        <label style="flex:1">Seconds<input id="secs" type="number" min="0" max="59" value="0"></label>
      </div>
    </div>
  `, `
    (function () {
      var disp = document.getElementById("t");
      var go = document.getElementById("go");
      var reset = document.getElementById("reset");
      var mins = document.getElementById("mins");
      var secs = document.getElementById("secs");
      var presets = document.getElementById("presets");
      var left = 300;
      var timer = null;
      function pad(n) { return n < 10 ? "0" + n : "" + n; }
      function fmt(s) { return pad(Math.floor(s / 60)) + ":" + pad(s % 60); }
      function render() { disp.textContent = fmt(left); }
      function stop() { if (timer) { clearInterval(timer); timer = null; } go.textContent = "Start"; }
      function input() {
        left = (parseInt(mins.value, 10) || 0) * 60 + (parseInt(secs.value, 10) || 0);
        stop(); render();
      }
      function tick() {
        left--;
        if (left <= 0) { left = 0; stop(); disp.textContent = "Done!"; return; }
        render();
      }
      go.addEventListener("click", function () {
        if (timer) { stop(); return; }
        if (left <= 0) input();
        if (left <= 0) return;
        go.textContent = "Pause";
        timer = setInterval(tick, 1000);
      });
      reset.addEventListener("click", input);
      mins.addEventListener("change", input);
      secs.addEventListener("change", input);
      [1, 3, 5, 10, 25].forEach(function (m) {
        var b = document.createElement("button");
        b.textContent = m + "m";
        b.addEventListener("click", function () { mins.value = m; secs.value = 0; input(); });
        presets.appendChild(b);
      });
      render();
    })();
  `),

  app("pomodoro", "Pomodoro", "🍅", "25/5 focus cycles", `
    <div class="col">
      <div class="row" style="justify-content:center"><span class="chip" id="phase">Work</span></div>
      <div class="out big" id="p">25:00</div>
      <div class="row">
        <button class="primary" id="go" style="flex:1">Start</button>
        <button id="reset">Reset</button>
      </div>
      <p class="sub" style="text-align:center;margin:0">25 min work · 5 min break · switches automatically</p>
    </div>
  `, `
    (function () {
      var disp = document.getElementById("p");
      var phase = document.getElementById("phase");
      var go = document.getElementById("go");
      var reset = document.getElementById("reset");
      var WORK = 25 * 60, BREAK = 5 * 60;
      var isWork = true;
      var left = WORK;
      var timer = null;
      function pad(n) { return n < 10 ? "0" + n : "" + n; }
      function fmt(s) { return pad(Math.floor(s / 60)) + ":" + pad(s % 60); }
      function render() { disp.textContent = fmt(left); phase.textContent = isWork ? "Work" : "Break"; }
      function stop() { if (timer) { clearInterval(timer); timer = null; } go.textContent = "Start"; }
      function tick() {
        left--;
        if (left <= 0) { isWork = !isWork; left = isWork ? WORK : BREAK; }
        render();
      }
      go.addEventListener("click", function () {
        if (timer) { stop(); return; }
        go.textContent = "Pause";
        timer = setInterval(tick, 1000);
      });
      reset.addEventListener("click", function () { stop(); isWork = true; left = WORK; render(); });
      render();
    })();
  `),

  app("stopwatch", "Stopwatch", "⏱️", "Timing with laps", `
    <div class="col">
      <div class="out big" id="s">00:00.00</div>
      <div class="row">
        <button class="primary" id="go" style="flex:1">Start</button>
        <button id="lap">Lap</button>
        <button id="reset">Reset</button>
      </div>
      <div class="list" id="laps"></div>
    </div>
  `, `
    (function () {
      var disp = document.getElementById("s");
      var go = document.getElementById("go");
      var laps = document.getElementById("laps");
      var startTs = 0, elapsed = 0, running = false, timer = null, lapCount = 0;
      function pad(n) { return n < 10 ? "0" + n : "" + n; }
      function fmt(ms) {
        var total = Math.floor(ms / 10);
        return pad(Math.floor(total / 3600)) + ":" + pad(Math.floor(total / 60) % 60) + "." + pad(total % 100);
      }
      function current() { return elapsed + (running ? Date.now() - startTs : 0); }
      function render() { disp.textContent = fmt(current()); }
      go.addEventListener("click", function () {
        if (running) {
          elapsed = current(); running = false; clearInterval(timer); timer = null; go.textContent = "Start";
        } else {
          startTs = Date.now(); running = true; timer = setInterval(render, 33); go.textContent = "Pause";
        }
        render();
      });
      document.getElementById("lap").addEventListener("click", function () {
        lapCount++;
        var li = document.createElement("div");
        li.className = "list-item";
        li.textContent = "Lap " + lapCount + " — " + fmt(current());
        laps.insertBefore(li, laps.firstChild);
      });
      document.getElementById("reset").addEventListener("click", function () {
        running = false; if (timer) clearInterval(timer); timer = null;
        elapsed = 0; lapCount = 0; laps.innerHTML = ""; go.textContent = "Start"; render();
      });
      render();
    })();
  `),

  app("converter", "Unit converter", "📏", "Length, mass, temperature", `
    <div class="col">
      <select id="cat">
        <option value="length">Length</option>
        <option value="mass">Mass</option>
        <option value="temp">Temperature</option>
      </select>
      <input id="val" type="number" value="1">
      <div class="row">
        <select id="from" style="flex:1"></select>
        <span class="muted">→</span>
        <select id="to" style="flex:1"></select>
      </div>
      <div class="out big" id="out">—</div>
    </div>
  `, `
    (function () {
      var cat = document.getElementById("cat");
      var from = document.getElementById("from");
      var to = document.getElementById("to");
      var val = document.getElementById("val");
      var out = document.getElementById("out");
      var UNITS = {
        length: { m: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, ft: 0.3048, in: 0.0254 },
        mass: { kg: 1, g: 0.001, lb: 0.45359237, oz: 0.028349523125 }
      };
      function unitsFor(c) { return c === "temp" ? ["C", "F", "K"] : Object.keys(UNITS[c]); }
      function fillUnits() {
        var c = cat.value;
        from.innerHTML = ""; to.innerHTML = "";
        unitsFor(c).forEach(function (u) {
          var o1 = document.createElement("option"); o1.value = u; o1.textContent = u; from.appendChild(o1);
          var o2 = document.createElement("option"); o2.value = u; o2.textContent = u; to.appendChild(o2);
        });
        if (from.options.length > 1) from.selectedIndex = 1;
        convert();
      }
      function toBase(u, v, c) {
        if (c === "temp") {
          if (u === "C") return v;
          if (u === "F") return (v - 32) * 5 / 9;
          return v - 273.15;
        }
        return v * UNITS[c][u];
      }
      function fromBase(base, u, c) {
        if (c === "temp") {
          if (u === "C") return base;
          if (u === "F") return base * 9 / 5 + 32;
          return base + 273.15;
        }
        return base / UNITS[c][u];
      }
      function convert() {
        var v = parseFloat(val.value);
        if (isNaN(v)) { out.textContent = "—"; return; }
        var base = toBase(from.value, v, cat.value);
        var r = fromBase(base, to.value, cat.value);
        out.textContent = (Math.round(r * 1e6) / 1e6) + " " + to.value;
      }
      cat.addEventListener("change", fillUnits);
      from.addEventListener("change", convert);
      to.addEventListener("change", convert);
      val.addEventListener("input", convert);
      fillUnits();
    })();
  `),

  app("color", "Color picker", "🎨", "Hex, RGB and HSL", `
    <div class="col">
      <div class="out" id="swatch" style="height:70px"></div>
      <input id="pick" type="color" value="#5b5bd6">
      <div class="list">
        <div class="list-item"><strong id="hex">#5B5BD6</strong></div>
        <div class="list-item muted" id="rgb"></div>
        <div class="list-item muted" id="hsl"></div>
      </div>
      <button id="copy" class="primary">Copy hex</button>
    </div>
  `, `
    (function () {
      var pick = document.getElementById("pick");
      var hex = document.getElementById("hex");
      var rgb = document.getElementById("rgb");
      var hsl = document.getElementById("hsl");
      var swatch = document.getElementById("swatch");
      function toHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        var max = Math.max(r, g, b), min = Math.min(r, g, b), h = 0, s = 0, l = (max + min) / 2;
        if (max !== min) {
          var d = max - min;
          s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
          if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
          else if (max === g) h = (b - r) / d + 2;
          else h = (r - g) / d + 4;
          h /= 6;
        }
        return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
      }
      function update() {
        var h = pick.value;
        var r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
        hex.textContent = h.toUpperCase();
        rgb.textContent = "rgb(" + r + ", " + g + ", " + b + ")";
        var hl = toHsl(r, g, b);
        hsl.textContent = "hsl(" + hl[0] + ", " + hl[1] + "%, " + hl[2] + "%)";
        swatch.style.background = h;
      }
      pick.addEventListener("input", update);
      document.getElementById("copy").addEventListener("click", function () {
        try { if (navigator.clipboard) navigator.clipboard.writeText(hex.textContent); } catch (e) {}
      });
      update();
    })();
  `),

  app("password", "Password generator", "🔑", "Strong random passwords", `
    <div class="col">
      <div class="out" id="pw" style="font-family:ui-monospace,monospace;word-break:break-all">—</div>
      <div class="row">
        <label style="flex:1">Length: <span id="lenval">16</span></label>
        <input id="len" type="range" min="6" max="40" value="16" style="flex:2">
      </div>
      <div class="row">
        <label><input id="u" type="checkbox" checked> A-Z</label>
        <label><input id="l" type="checkbox" checked> a-z</label>
        <label><input id="d" type="checkbox" checked> 0-9</label>
        <label><input id="s" type="checkbox"> !@#</label>
      </div>
      <button id="regen" class="primary">Regenerate</button>
    </div>
  `, `
    (function () {
      var len = document.getElementById("len");
      var lenVal = document.getElementById("lenval");
      var out = document.getElementById("pw");
      var sets = [
        ["u", "ABCDEFGHJKLMNPQRSTUVWXYZ"],
        ["l", "abcdefghijkmnopqrstuvwxyz"],
        ["d", "23456789"],
        ["s", "!@#$%^&*()-_=+[]{}"]
      ];
      function gen() {
        var pool = "";
        sets.forEach(function (pair) { if (document.getElementById(pair[0]).checked) pool += pair[1]; });
        if (!pool) { out.textContent = "Pick a character set"; return; }
        var n = parseInt(len.value, 10);
        var rnd = new Uint32Array(n);
        (window.crypto || window.msCrypto).getRandomValues(rnd);
        var pw = "";
        for (var i = 0; i < n; i++) pw += pool[rnd[i] % pool.length];
        out.textContent = pw;
      }
      len.addEventListener("input", function () { lenVal.textContent = len.value; gen(); });
      sets.forEach(function (pair) { document.getElementById(pair[0]).addEventListener("change", gen); });
      document.getElementById("regen").addEventListener("click", gen);
      gen();
    })();
  `),

  app("json", "JSON formatter", "🧾", "Format, minify, validate", `
    <div class="col">
      <textarea id="in" placeholder='Paste JSON, e.g. {"a": 1}'></textarea>
      <div class="row">
        <button id="fmt" class="primary">Format</button>
        <button id="min">Minify</button>
        <button id="copy">Copy</button>
      </div>
      <div class="out" id="err" style="color:var(--fc-err,#f87171)" hidden></div>
      <pre class="out" id="out" hidden></pre>
    </div>
  `, `
    (function () {
      var inp = document.getElementById("in");
      var out = document.getElementById("out");
      var err = document.getElementById("err");
      function format(indent) {
        err.textContent = ""; err.hidden = true; out.hidden = true;
        try {
          out.textContent = JSON.stringify(JSON.parse(inp.value), null, indent);
          out.hidden = false;
        } catch (e) {
          err.textContent = String(e.message || e);
          err.hidden = false;
        }
      }
      document.getElementById("fmt").addEventListener("click", function () { format(2); });
      document.getElementById("min").addEventListener("click", function () { format(0); });
      document.getElementById("copy").addEventListener("click", function () {
        try { if (navigator.clipboard && out.textContent) navigator.clipboard.writeText(out.textContent); } catch (e) {}
      });
    })();
  `),

  app("wordcount", "Word counter", "📝", "Live text statistics", `
    <div class="col">
      <textarea id="in" placeholder="Type or paste text…"></textarea>
      <div class="grid" id="stats" style="grid-template-columns:repeat(auto-fit,minmax(90px,1fr))"></div>
    </div>
  `, `
    (function () {
      var inp = document.getElementById("in");
      var stats = document.getElementById("stats");
      var fields = [
        ["words", "words"], ["chars", "chars"], ["nospace", "no spaces"],
        ["lines", "lines"], ["sentences", "sentences"]
      ];
      fields.forEach(function (f) {
        var cell = document.createElement("div");
        cell.className = "out";
        cell.style.textAlign = "center";
        var num = document.createElement("div");
        num.className = "big"; num.id = f[0]; num.style.fontSize = "22px"; num.textContent = "0";
        var lab = document.createElement("div");
        lab.className = "muted small"; lab.textContent = f[1];
        cell.appendChild(num); cell.appendChild(lab);
        stats.appendChild(cell);
      });
      function count() {
        var t = inp.value;
        var words = t.trim() ? t.trim().split(/\\s+/).length : 0;
        var sentences = t.trim() ? (t.match(/[.!?]+(\\s|$)/g) || []).length : 0;
        document.getElementById("words").textContent = words;
        document.getElementById("chars").textContent = t.length;
        document.getElementById("nospace").textContent = t.replace(/\\s/g, "").length;
        document.getElementById("lines").textContent = t ? t.split("\\n").length : 0;
        document.getElementById("sentences").textContent = sentences;
      }
      inp.addEventListener("input", count);
      count();
    })();
  `),

  app("chance", "Coin & dice", "🎲", "Flip and roll", `
    <div class="col">
      <div class="out" style="text-align:center">
        <div class="big" id="coin">🪙</div>
        <button id="flip" class="primary">Flip coin</button>
      </div>
      <div class="out" style="text-align:center">
        <div class="big" id="dice" style="font-size:24px">🎲</div>
        <div class="muted small" id="dice-sum">Roll the dice</div>
        <div class="row" style="justify-content:center">
          <input id="count" type="number" min="1" max="10" value="1" style="width:70px">
          <button id="roll" class="primary">Roll</button>
        </div>
      </div>
    </div>
  `, `
    (function () {
      var coinOut = document.getElementById("coin");
      var diceOut = document.getElementById("dice");
      var diceSum = document.getElementById("dice-sum");
      var faces = ["Heads", "Tails"];
      document.getElementById("flip").addEventListener("click", function () {
        coinOut.textContent = faces[Math.floor(Math.random() * faces.length)];
      });
      var count = document.getElementById("count");
      document.getElementById("roll").addEventListener("click", function () {
        var n = Math.min(10, Math.max(1, parseInt(count.value, 10) || 1));
        count.value = n;
        var rolls = [], sum = 0;
        for (var i = 0; i < n; i++) { var r = 1 + Math.floor(Math.random() * 6); rolls.push(r); sum += r; }
        diceOut.textContent = rolls.join(" · ");
        diceSum.textContent = "Sum: " + sum;
      });
    })();
  `),

  app("base64", "Base64", "🔐", "Encode and decode", `
    <div class="col">
      <textarea id="in" placeholder="Text to encode, or Base64 to decode…"></textarea>
      <div class="row">
        <button id="enc" class="primary">Encode</button>
        <button id="dec">Decode</button>
        <button id="copy">Copy</button>
      </div>
      <div class="out" id="err" style="color:var(--fc-err,#f87171)" hidden></div>
      <pre class="out" id="out" hidden style="word-break:break-all"></pre>
    </div>
  `, `
    (function () {
      var inp = document.getElementById("in");
      var out = document.getElementById("out");
      var err = document.getElementById("err");
      function encode(str) {
        var bytes = new TextEncoder().encode(str);
        var bin = "";
        for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return btoa(bin);
      }
      function decode(b64) {
        var bin = atob(b64);
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new TextDecoder().decode(bytes);
      }
      function show(text) { err.hidden = true; out.textContent = text; out.hidden = false; }
      function fail(msg) { out.hidden = true; err.textContent = msg; err.hidden = false; }
      document.getElementById("enc").addEventListener("click", function () {
        try { show(encode(inp.value)); } catch (e) { fail("Cannot encode this text."); }
      });
      document.getElementById("dec").addEventListener("click", function () {
        try { show(decode(inp.value.trim())); } catch (e) { fail("Invalid Base64."); }
      });
      document.getElementById("copy").addEventListener("click", function () {
        try { if (navigator.clipboard && out.textContent) navigator.clipboard.writeText(out.textContent); } catch (e) {}
      });
    })();
  `),

  app("tip", "Tip calculator", "💸", "Split bill and tip", `
    <div class="col">
      <div>
        <label>Bill amount ($)</label>
        <input id="bill" type="number" min="0" step="0.01" value="0">
      </div>
      <div>
        <label>Tip: <span id="tipval">18%</span></label>
        <input id="tip" type="range" min="0" max="50" value="18">
      </div>
      <div>
        <label>People</label>
        <input id="people" type="number" min="1" value="1">
      </div>
      <div class="grid g3">
        <div class="out" style="text-align:center"><div class="muted small">Tip</div><div class="big" id="tipamt" style="font-size:20px">$0.00</div></div>
        <div class="out" style="text-align:center"><div class="muted small">Total</div><div class="big" id="total" style="font-size:20px">$0.00</div></div>
        <div class="out" style="text-align:center"><div class="muted small">Each</div><div class="big" id="each" style="font-size:20px">$0.00</div></div>
      </div>
    </div>
  `, `
    (function () {
      var bill = document.getElementById("bill");
      var tip = document.getElementById("tip");
      var tipVal = document.getElementById("tipval");
      var people = document.getElementById("people");
      function calc() {
        var b = parseFloat(bill.value) || 0;
        var p = Math.max(1, parseInt(people.value, 10) || 1);
        var t = parseFloat(tip.value) || 0;
        var tipAmt = b * t / 100;
        var total = b + tipAmt;
        document.getElementById("tipamt").textContent = "$" + tipAmt.toFixed(2);
        document.getElementById("total").textContent = "$" + total.toFixed(2);
        document.getElementById("each").textContent = "$" + (total / p).toFixed(2);
        tipVal.textContent = t + "%";
      }
      bill.addEventListener("input", calc);
      tip.addEventListener("input", calc);
      people.addEventListener("input", calc);
      calc();
    })();
  `),
];

export function findMiniApp(id) {
  return MINI_APPS.find((a) => a.id === id) || null;
}