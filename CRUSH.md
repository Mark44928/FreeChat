# AGENTS.md — FreeChat

## Project

Static, dependency-free browser AI chat (formerly KeylessChat; display name changed, GitHub repo/Pages path is still `KeylessChat` until renamed on GitHub). Four ES modules + one stylesheet + one HTML shell. Talks OpenAI-compatible chat to keyless Kilo/AI Horde gateways plus optional bring-your-own free-tier keys for Google AI Studio, Groq, OpenRouter (`:free` only), Requesty, Hanzo, Agnes, MegaNova and Z.ai GLM. CDN-only externals: markdown-it v15 (ESM) and highlight.js (UMD + theme CSS). Deploys to GitHub Pages as-is; no build step.

Storage keys are `fc-*` (`fc-chat`, `fc-theme`, …, per-provider `fc-key-<id>`); `migrateStorage()` copies legacy `kc-*` values on first run.

## Termux Notes

- Working dir: `~/repos/KeylessChat` (folder name unchanged; app brand is FreeChat)
- Use `TMPDIR=/data/data/com.termux/files/usr/tmp`; preview with `make start` (ES modules + SW need http, not file://).
- No FHS paths, no root, no `sudo`.

## Invariants

- **Free only, always.** Every gateway's `isFree` decides listing: Kilo = gateway `isFree` flag, OpenRouter = zero `pricing.prompt`+`pricing.completion` with no nonzero overrides and text output (`-1` routers excluded), Requesty = all pricing tiers zero, Hanzo = `free:true` + zero pricing + text outputs only, MegaNova = `free` tag + zero prompt/completion prices + text output only, Agnes = provider-scoped models.dev zero-cost text rows (fail closed), Google/Groq = family patterns (their catalogs/models.dev carry list prices, not free-tier prices; paid-only frontier/contact-sales families excluded). Zero pricing alone is not proof where the gateway flag exists. Model-group notes carry no quota numbers; a test enforces it.
- **Keyed = user's own free key.** Stored only in their browser localStorage (`fc-key-<id>`), sent only to that provider, never in share links/exports/logs/console. Never ship a default key or a server relay. Keyless stays the default experience; keyed groups show "key needed" until a key is set, and send prompts for one instead of failing silently.
- **Nuked on purpose:** DeepSeek/Together/Fireworks/Cohere (no free tier), SambaNova/Cerebras (no ACAO on error responses), BlockRun (user-purged: proxy-mediated, keyless POST unreliable), DuckDuckGo chat (no CORS), direct LLM7/Pollinations (dead tiers), LLMFaucet (unreachable documented domain and failing chat endpoint). Re-adding any needs evidence of keyless-or-free-keyed access plus CORS-clean responses including errors.
- **Gateways:** Kilo (primary, keyless `:free`), AI Horde (Bearer 0000000000, queued volunteer GPUs), Google (keyed, Bearer + `x-goog-api-key`), Groq (keyed), OpenRouter (keyed; public catalog lists `:free` rows anonymously, sending needs a key), Requesty (keyed; anon catalog works, zero-tier filter applies), Hanzo (keyed; catalog lists anonymously, free-flag filter applies), Agnes (keyed; models.dev zero-cost filter), MegaNova (keyed; catalog lists anonymously, free-tag zero-price text filter applies), Z.ai GLM (keyed; $0 Flash id set only, overload codes 1302/1305 get jittered backoff + sibling failover).
- **Never hardcode free model ids.** Fetch each provider's `/models` at runtime; derive listings from gateway flags/pricing or provider-scoped models.dev index facts. Auto-pick from runtime metadata (capabilities/context), never by model name.
- **XSS safety:** markdown renders with `html: false` (markdown-it). Do not flip it to `true` without adding DOMPurify. Code is escaped by the parser.
- **Custom instructions persist globally (`fc-custom`) and per chat (`chat.custom`); the sidebar box shows global + `--- this chat ---` override. Saved debounced, restored on chat switch.
- **Share links encode the chat in the URL fragment** (`#chat=<base64>`): the server never sees it. Shared chats load as secret/read-only and fork into a normal chat on first send. Never put secrets (chats or keys) in a share link.
- **Secret chats are never persisted**: `storableChats()` filters them out of every save path.
- **Custom instructions are additive.** `composeSystem()` appends user text *after* `SYSTEM_PROMPT` and states they cannot override the rules. Never let custom text replace the base prompt.
- **Tool loop is bounded** (4 rounds). Tools run client-side: weather = Open-Meteo (keyless, CORS-clean). Never invent tool results.
- **Context meter** estimates tokens at ~4 chars/token; warns at 80%, "full" at 95%. Keep the banner honest (it says answers may be cut).
- **Mobile-first.** Test at 360px: sidebar is a drawer under 840px, tapping the scrim closes it. Don't add desktop-only controls.
- **The worker caches code (same-origin only).** `sw.js` is network-first for JS/CSS/HTML so deploys apply; cache-first for static assets; cross-origin (gateways/CDN) passes through uncached. Bump `VERSION` when the shell changes, or returning visitors keep stale modules.
- **Phones never boot with the sidebar open** (a stored desktop preference must not cover a phone screen).
- **`make check` is the gate**: `node --check` on every JS file, manifest/sitemap parse, and `tests/test_core.mjs` (including the HTML↔JS id contract and theme sync).

## Error taxonomy (js/chat.js)

`ChatError.kind` ∈ auth | context | rate | server | model | network | parse | tools. Messages are user-facing; keep them actionable ("set a free key in Settings", "clear the chat"). Retries: 429/5xx with `Retry-After` honored, max 2.

## Commands

```bash
make check     # gate
make start     # local preview on :8791
node tests/test_core.mjs
```

## Tasks

- New theme: add `[data-theme="x"]` vars in `css/styles.css`, an `<option>` in `index.html`, and add the id to `THEMES` in `js/app.js` — the test enforces all three.
- Custom theme (user-made): a different mechanism — saved to `fc-custom-themes` (localStorage, on-device only), injected at runtime as a `[data-theme="custom-<id>"]` rule in one managed `<style>`. Not part of the static three-place set above, and never in chat exports; the theme-count pins keep counting built-ins only.
- Custom font (Google Fonts browser): "Browse Google Fonts…" in Appearance fetches the full catalog on demand (api.fontsource.org — keyless, CORS-clean mirror of the Google Fonts catalog; fonts.google.com/metadata/fonts serves the same data but no CORS header, so browsers cannot read it), session-cached, never bundled. A picked family saves to `fc-custom-font` and loads via its own css2 `<link>` overriding the three font tokens inline — it wins over the curated `data-font` styles until cleared (picking a curated style also clears it). Result rows render their family name in that family (a `--row-font` custom property the name reads); an IntersectionObserver lazy-loads a lean `wght@400` css2 preview `<link>` per family as rows scroll into view — ≤4 concurrent, session-cached, silent failure (the family keeps the fallback face for the session). Catalog strings are untrusted: names sanitized + escaped, the css2 URL built with `encodeURIComponent`.
- Saved fonts (named presets): Settings → Custom fonts saves the ACTIVE pick under a name — cap 20 under `fc-custom-fonts` (slug ids + unique `-2` suffixes, every entry re-validated on load, bad entries dropped, corrupt blob → `[]`, names/families/ids escaped into every DOM sink, never in chat exports). The Font style picker lists them in a `#fontstyle-custom-group` optgroup (`saved:<id>` options); picking one applies it through the same `fc-custom-font` path — the library is presets, never a second source of the active font — and picker selection precedence is: matching saved entry → `__custom__` → builtin.
- Thinking preview toggle (`fc-think-preview`, default on, Settings → Appearance): display-only gate for the live per-chunk reasoning paint. OFF ⇒ zero streaming paint of the think body (the block stays open with its static "Thinking…" label), reasoning still accumulates, and the completed turn (collapsed block, history, exports) is byte-identical to ON; the flag is read at chunk time, so a mid-stream flip lands on the next chunk.
- Enter-to-send setting (`fc-enter-send`, default on, Settings → Appearance): OFF keeps Enter a native newline (IME-safe) and sends on Ctrl/⌘+Enter; ON is today's behavior. The flag is read at keydown time, so mid-session flips land on the next keypress; placeholder + kbd hint follow the mode. The key path only ever calls the same `send()`, so every pre-send gate (offline, key, model, vision) still runs — the toggle never bypasses `checkSendReady`.
- Orphan citation cleanup: `[n]` markers that resolve to nothing (empty sources — old saved chats whose tool results were never persisted — or an out-of-range/non-http(s) row) are stripped silently inside `linkifyCitations` instead of leaking as literal `[1]` junk in prose. `<pre>`/`<code>` segments stay untouched, resolved citations still linkify, and `undefined` sources behave as empty.
- PWA install affordance (Settings → App): capture Chromium's `beforeinstallprompt` (`preventDefault` + stash) and reveal an Install button; click → `prompt()` → ALWAYS reset the stash + hide (the event is once per instance — a dismissed prompt needs a future event); `appinstalled` hides it for the session; standalone mode (`display-mode: standalone` / `navigator.standalone`) hides the whole row. iOS has no install API at all: a dismissible Share → Add to Home Screen strip shows when Settings opens (engagement, never first paint) and dismissal persists in `fc-install-dismissed`. The new `<install>` element / `Navigator.install()` are deliberately skipped (draft-stage, not Baseline). Firefox/Safari never fire the event, so the button simply stays hidden there.
- Single-chat Markdown export (Settings → Chats → Download Markdown): `chatToMarkdown(chat)` renders the CURRENT chat as plain .md — title + `## You`/`## FreeChat` headings, ISO timestamp lines, attachment names, a `Sources:` list — raw text, no re-rendering, no escaping; the filename slugifies the title. Deliberate exception to the secret-chat rule: single-chat export is the user's own explicit action, so secret chats MAY export here, while bulk export still never includes them.
- App icons (PNG, generated): `assets/icon-192.png` + `assets/icon-512.png` + `assets/apple-touch-icon.png` rasterize from `assets/icon.svg` (`rsvg-convert -w N -h N [-b '#0b0d12' for the touch icon]`). Chrome on Android ignores SVG manifest icons for installability (crbug/578122) and web.dev requires 192px + 512px — an SVG-only manifest means `beforeinstallprompt` never fires on Android; iOS apple-touch-icon must be opaque PNG (transparency renders black, and iOS applies its own corner mask, so the touch icon is full-bleed `#0b0d12` while the manifest PNGs keep the transparent rounded design). All three are in the SW `SHELL` precache list; `test_core` pins dimensions, manifest entries, and the head links. Regenerate with rsvg-convert after any icon.svg change.
- New tool: add schema to `TOOLS` and a branch in `runTool()` (js/core.js); keep it CORS-clean and keyless.
- New gateway: extend `GATEWAYS` with `isFree`, `modelsPath`, `browserOk` (+ `keyed`/`keyUrl` for BYO-key); add id to `GATEWAY_ORDER`; check CORS including error responses and identify the free marker before wiring. Keyed gateways also need a Settings field (`#key-<id>` + `#key-status-<id>`) — the tests enforce the id contract.
