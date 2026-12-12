# KeylessChat

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**A polished AI chat with no login and no API key.** Switch between free models from **Kilo** and **BlockRun** in one dropdown, attach images and text files, use weather and web-search tools, and pick from eight themes. Everything runs in your browser; chats stay on your device.

**Live:** https://mark44928.github.io/KeylessChat/

## Why

Every AI chat app wants an account and a key. KeylessChat speaks OpenAI-compatible chat to two anonymous free gateways:

- **Kilo** (`ai-gateway.kilo.ai`) — CORS-open, `:free` models, 200 req/h/IP.
- **BlockRun** (`blockrun.ai`) — 9 free models including vision and tool calling. ⚠️ Its free endpoint sends **no CORS headers**, so browsers usually block it. Marked with a `cors` chip; use Kilo in the browser, or call BlockRun server-side.

No server of ours sits in the middle. Your prompts go straight to the gateway you picked.

## Features

- **One dropdown, every free model** — Kilo + BlockRun merged, filtered to free, with context size and capability chips (vision, tools, reasoning).
- **Reasoning effort** — levels come from the live [models.dev](https://models.dev) catalog (`reasoning_options`: `effort`, `toggle`, `budget_tokens`), rendered only when the model supports them.
- **Streaming replies** with a stop button and regenerate.
- **Files** — images (vision models) and text/code files, drag & drop or picker, 12 MB / 4-file guards.
- **Weather tool** — your question → the model calls `get_weather(city)` → the app hits Open-Meteo (keyless, CORS-clean) → the model answers with the result.
- **System instructions baked in** — tool-use rules ship with the app. Your **custom instructions** are appended and can never override them.
- **Context meter** — live estimate; warns at 80% and tells you plainly when the chat is **full** for the model's window, with one-click clear.
- **Fancy markdown** — [markdown-it](https://github.com/markdown-it/markdown-it) v15 (CommonMark + GFM tables, typographer) with [highlight.js](https://highlight.js) code highlighting and copy buttons. Raw HTML is escaped (`html: false`), so model output can't run scripts.
- **Eight themes** — default, midnight, solar, nord, dracula, gruvbox, mono, light.
- **Lite graphics mode** — kills animations, blur and shadows for weak devices; also respects `prefers-reduced-motion`.
- **Phone/tablet-first** — collapsible sidebar (drawer under 840px, rail on desktop), 100dvh layout, big touch targets, safe-area friendly.
- **Real error handling** — typed `ChatError`s for auth, context-full, rate-limit (honors `Retry-After`), server, network blocked, and model missing; retries with backoff; if a model answers with nothing (router/reasoning-only), the app quietly falls back to another free model and tells you which one replied; if a model calls a tool and then goes silent, the app answers from the tool result instead of a blank bubble.
- **Deploy-safe caching** — the offline worker fetches code from the network first, so fixes reach returning visitors; static assets stay cached for offline use.
- **Offline shell** — service worker caches the app; a clear offline page explains that models need a network.
- **Accessible** — labels, `aria-live` toasts, keyboard: `Enter` send, `Shift+Enter` newline, `Ctrl/⌘+K` models, `Esc` closes.

## Run it

```bash
make start     # http://127.0.0.1:8791  (needs a server: ES modules + service worker)
make check     # syntax + JSON + the test suite
```

Deploy by pushing `main`; it's a static site.

> **No build step, no dependencies.** Four ES modules, one stylesheet, one HTML file. CDN only for markdown-it and highlight.js.

## Layout

```
index.html            app shell (semantic, inline-free; styles in css/)
css/styles.css        themes, layout, components, lite mode
js/core.js            gateways, free-model filter, models.dev effort, tools, tokens
js/chat.js            streaming SSE, tool loop, retries, error taxonomy
js/markdown.js        markdown-it + highlight.js wrapper (html:false)
js/app.js             UI: sidebar, composer, model sheet, themes, files, meter
tests/test_core.mjs   logic + HTML/JS/CSS contract tests
sw.js, offline.html   offline shell
```

## Privacy

Chats live in `localStorage` on your device. Prompts go to the gateway/model you chose, and free tiers may log prompts — **don't send secrets**. The weather tool sends only the city name to Open-Meteo.

## Related Mark44928 projects

- [OneShotAITux](https://github.com/Mark44928/OneShotAITux) — one-shot CLI chat on the same free gateway
- [OhMyTux](https://github.com/Mark44928/OhMyTux) — pipe anything to Tux, get roasted
- [M3UonWeb](https://github.com/Mark44928/M3UonWeb) — browser playlist player
- Full hub: [Mark44928](https://mark44928.github.io/Mark44928/)

MIT © Mark44928