# KeylessChat

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**A polished AI chat with no login and no API key.** Switch between free **Kilo**, **FLM** and **AI Horde** models in one dropdown, attach images and text files, use the weather tool, pick reasoning effort, and choose from eight themes. Everything runs in your browser; chats stay on your device.

**Live:** https://mark44928.github.io/KeylessChat/

## Why

Every AI chat app wants an account and a key. KeylessChat speaks OpenAI-compatible chat to two anonymous free gateways:

- **Kilo** (`ai-gateway.kilo.ai`) — CORS-open, `:free` models, 200 req/h/IP.

No server of ours sits in the middle. Your prompts go straight to the gateway you picked.

## Features

- **One dropdown, every free model** — Kilo `:free` models, FLM's keyless auto-router, AI Horde's volunteer models and OVHcloud's EU endpoints, grouped by provider with context size and capability chips (vision, tools, reasoning). Providers are verified live before inclusion; dead free tiers (BlockRun, LLM7, Pollinations) and CORS-blocked ones (DuckDuckGo) were removed.
- **Reasoning effort** — a visible pill in the top bar. Levels come from the model's own catalog entry (`opencode.reasoning_options`: `effort` / `toggle`), with a safe fallback ladder for reasoning-capable models that don't publish levels. Models without reasoning show a disabled control instead of disappearing.
- **Streaming replies** with a stop button and regenerate.
- **Files** — images (vision models) and text/code files, drag & drop or picker, 12 MB / 4-file guards. Attachments render inside your bubble (thumbnail or file chip) and count against the context meter.
- **Weather tool** — your question → the model calls `get_weather(city)` → the app hits Open-Meteo (keyless, CORS-clean) → the model answers with the result.
- **Web search (keyless)** — the model calls `web_search(query)`; the app searches Wikipedia (opensearch + full extracts, `origin=*`, no key) with DuckDuckGo Instant Answers as a bonus, dedupes by URL, and the model answers with inline citations and last-edited dates. Honest limits: encyclopedic coverage, not the whole live web; DDG HTML/pages are bot-blocked from browsers, so snippets are Wikipedia extracts.
- **Custom instructions persist** — a global layer plus an optional per-chat layer (`--- this chat ---` in the same box), saved automatically and restored when you switch chats.
- **System instructions baked in** — tool-use rules ship with the app. Your **custom instructions** are appended and can never override them.
- **Context meter** — live estimate; warns at 80% and tells you plainly when the chat is **full** for the model's window, with one-click clear.
- **Fancy markdown** — [markdown-it](https://github.com/markdown-it/markdown-it) v15 (CommonMark + GFM tables, typographer) with [highlight.js](https://highlight.js) code highlighting and copy buttons. Raw HTML is escaped (`html: false`), so model output can't run scripts.
- **Eight themes** — default, midnight, solar, nord, dracula, gruvbox, mono, light.
- **Motion respects your OS** — `prefers-reduced-motion` calmly disables entrance animation.
- **Phone/tablet-first** — collapsible sidebar (drawer under 840px, rail on desktop), 100dvh layout, big touch targets, safe-area friendly.
- **Honest waits, no silent switching** — the model you picked stays picked (like ChatGPT/Claude): it runs until it answers, errors, or you press Stop (partial text is kept, marked stopped). Timeouts are silence-based (90s to first token, 180s between chunks), never a hard kill mid-thought, and the thinking header counts up live (`Thinking… 12s` → `Thought for 12s`). One exception, always announced: image asks go to a vision-capable model when yours can't see.
- **Real error handling** — typed `ChatError`s for auth, context-full, rate-limit (honors `Retry-After`), server, network, and timeout; same-model retries on 429/5xx before headers; if a model calls a tool and then goes silent, the app answers from the tool result instead of a blank bubble.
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
css/styles.css        themes, layout, components, motion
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