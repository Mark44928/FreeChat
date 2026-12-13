# AGENTS.md — KeylessChat

## Project

Static, dependency-free browser AI chat. Four ES modules + one stylesheet + one HTML shell. Talks OpenAI-compatible chat to the anonymous Kilo and FLM gateways and streams replies. CDN-only externals: markdown-it v15 (ESM) and highlight.js (UMD + theme CSS). Deploys to GitHub Pages as-is; no build step.

## Termux Notes

- Working dir: `~/repos/KeylessChat`
- Use `TMPDIR=/data/data/com.termux/files/usr/tmp`; preview with `make start` (ES modules + SW need http, not file://).
- No FHS paths, no root, no `sudo`.

## Invariants

- **Keyless.** No API key field, no account. Never add a default key or a server of ours between user and gateway.
- **Free only.** Use `GATEWAYS.kilo.isFree` to filter. Kilo = `:free` suffix / `isFree`. Zero pricing alone is not proof of free.
- **BlockRun was removed on purpose** (no module should re-add it without a CORS-capable, keyless route). Gateways: Kilo (primary), FLM (flm.stonech.at auto-router, keyless, reasoning+tools), AI Horde (oai.aihorde.net, Bearer 0000000000, queued volunteer GPUs) and OVHcloud (oai.endpoints.kepler.ai.cloud.ovh.net, keyless 2/min/IP+model, chat-only filtering, VL vision hints).
- **Never hardcode a free model id.** Catalog churns; always fetch `/models` and let the user pick (or auto-pick first free).
- **XSS safety:** markdown renders with `html: false` (markdown-it). Do not flip it to `true` without adding DOMPurify. Code is escaped by the parser.
- **Custom instructions persist globally (`kc-custom`) and per chat (`chat.custom`); the sidebar box shows global + `--- this chat ---` override. Saved debounced, restored on chat switch.
- **Share links encode the chat in the URL fragment** (`#chat=<base64>`): the server never sees it. Shared chats load as secret/read-only and fork into a normal chat on first send. Never put secrets in a share link.
- **Secret chats are never persisted**: `storableChats()` filters them out of every save path.
- **Custom instructions are additive.** `composeSystem()` appends user text *after* `SYSTEM_PROMPT` and states they cannot override the rules. Never let custom text replace the base prompt.
- **Tool loop is bounded** (4 rounds). Tools run client-side: weather = Open-Meteo (keyless, CORS-clean). Never invent tool results.
- **Context meter** estimates tokens at ~4 chars/token; warns at 80%, "full" at 95%. Keep the banner honest (it says answers may be cut).
- **Mobile-first.** Test at 360px: sidebar is a drawer under 840px, tapping the scrim closes it. Don't add desktop-only controls.
- **The worker caches code.** `sw.js` is network-first for JS/CSS/HTML so deploys apply; cache-first for static assets. Bump `VERSION` when the shell changes, or returning visitors keep stale modules.
- **Phones never boot with the sidebar open** (a stored desktop preference must not cover a phone screen).
- **`make check` is the gate**: `node --check` on every JS file, manifest/sitemap parse, and `tests/test_core.mjs` (including the HTML↔JS id contract and theme sync).

## Error taxonomy (js/chat.js)

`ChatError.kind` ∈ auth | context | rate | server | model | network | parse | tools. Messages are user-facing; keep them actionable ("switch to a Kilo model", "clear the chat"). Retries: 429/5xx with `Retry-After` honored, max 2.

## Commands

```bash
make check     # gate
make start     # local preview on :8791
node tests/test_core.mjs
```

## Tasks

- New theme: add `[data-theme="x"]` vars in `css/styles.css`, an `<option>` in `index.html`, and add the id to `THEMES` in `js/app.js` — the test enforces all three.
- New tool: add schema to `TOOLS` and a branch in `runTool()` (js/core.js); keep it CORS-clean and keyless.
- New gateway: extend `GATEWAYS` with `isFree`, `modelsPath`, `browserOk`; verify CORS and free filtering by probe before wiring.
