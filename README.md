# FreeChat

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Browser AI chat with no login.** Switch between free **Kilo**, **AI Horde** and **BlockRun Free** models in one dropdown, or paste your own free-tier key for **Google AI Studio**, **OpenRouter** (`:free` only), **Requesty**, **Hanzo**, **Agnes**, **MegaNova**, **SandBase** (via public CORS relay) and **Z.ai GLM** and use their free-ranked models too. Attach images and text files, use the weather and Wolfram tools, pick reasoning effort, jump around with a command palette (Ctrl+/) and find-in-chat (Ctrl+F), and choose from 46 themes and 19 font styles. Everything runs in your browser, so chats and keys stay on your device.

**Live:** https://mark44928.github.io/FreeChat/

![FreeChat (live site)](docs/screenshot-web.png)

> Renamed from KeylessChat: the GitHub repo, Pages URL and working dir are now `FreeChat`. Existing chats/settings migrate automatically (`kc-*` → `fc-*` localStorage keys).

## Why

FreeChat speaks OpenAI-compatible chat straight from your browser, with no account of ours:

- **Keyless, zero setup:** Kilo (`ai-gateway.kilo.ai`, `:free` models) and AI Horde volunteer GPUs.
- **Bring your own free key (optional):** Google AI Studio (free Flash tier + Gemini Helium), OpenRouter (`:free`/zero-pricing models only), Requesty (zero-price tiers only), Hanzo (free-flagged text models), Agnes (models.dev zero-cost rows), MegaNova (free-tagged zero-price rows), SandBase (free catalog from its public daily snapshot; sending needs your key and rides public CORS relays because SandBase blocks browser origins), Z.ai GLM Flash ($0 ids). **BlockRun Free** is keyless: `billing_mode: free` + `available: true` chat models from its live catalog, auto-routed around busy models. Keys live in `localStorage` on your device only, never in share links, exports or logs. Without a key those keyed groups show "key needed" and stay empty.

Prompts go straight to the gateway you picked, except SandBase, which rides the public CORS relays listed above.

## Features

- **One dropdown, free models only.** Grouped by provider with context size and capability chips (vision, tools, reasoning). Listings derive from each gateway's free marker at runtime; Agnes uses provider-scoped models.dev zero-cost rows, Google uses family patterns, since its catalog exposes list prices rather than free-tier prices. Dead tiers, no-free-tier providers and browser-inaccessible endpoints are left out.
- **Reasoning effort.** A visible control in the composer toolbar next to the model picker. Levels come from the model's own catalog entry (`opencode.reasoning_options`: `effort` / `toggle`), with a safe fallback ladder for reasoning-capable models that don't publish levels. Models without reasoning show a disabled control instead of disappearing.
- **Streaming replies** with a stop button and regenerate.
- **Image studio.** Toggle the picture button in the composer: the rounded prompt box switches to an image prompt with **model** (Pollinations keyless or Cloudflare Workers AI free models: FLUX.1 schnell, FLUX.2 klein 4B/9B, FLUX.2 dev, Leonardo Phoenix/Lucid Origin) and **aspect ratio** (1:1, 16:9, 9:16) controls, plus image starter suggestions and a generating placeholder shaped to the requested ratio. Click any result to open the viewer; Download, Reuse prompt, Regenerate (variants) and Delete live on the image card. Cloudflare uses your existing `account_id:token` key and 10,000 free Neurons/day through the same relay as Cloudflare chat. **AI Horde** is a keyless free queue-backed provider (it fetches the live worker model list instead of hardcoding a model; aborting cancels the remote job too), and **OVHcloud AI Endpoints Stable Diffusion XL** is keyless and free with an anonymous quota (~2 images/min, CORS-clean; square only). Stop or Esc aborts any provider; a failed or aborted Regenerate restores the previous image, and dimensions/model labels are normalized per provider (including AI Horde's 64px-rounded sizes). Generated image turns survive JSON export/import (URL/size checked), appear in Markdown/text/share exports and search, and travel to chat models as compact text placeholders rather than empty assistant messages. Deprecated Cloudflare SDXL/DreamShaper models are excluded after Cloudflare retired them with HTTP 410.
- **Prompt library.** Save the composer text as a reusable prompt (the book button in the composer toolbar, the command palette, or `//` typed on an empty message) — or use **Save prompt** on any message you sent — and insert it later with one click. Built-in starter prompts (including **Build a Mini App**) ship with the app; yours stay on-device in `fc-prompts`, never in chats, exports or share links, and can be deleted at any time.
- **Mini Apps.** Ask the model for an interactive app, game, calculator or widget and it answers with one self-contained HTML document; any `html` code block gets a **Run app** button. Apps open from chat in a sandboxed preview (iframe without same-origin access plus a strict CSP: no fetches, frames or forms; inline CSS/JS, Google Fonts and cdnjs/jsDelivr only), with Code view, Reload, Copy and Download. Long apps scroll inside the preview and code view (the sheet constrains its body and injects scrollable html/body rules so apps that lock height/overflow still scroll). Same-title updates bump a version, the library lives on-device in `fc-miniapps`, and the sidebar **Mini Apps** button lists every saved app for one-click reopening or deletion. It also ships a starter library of ready-to-run apps (Tip Splitter, Pomodoro Timer, Dice Roller, Quick Todo, Unit Converter) you can open and remix.
- **Drafts.** Unsent composer text is saved per chat as you type (Telegram-style): switch away and back, or reload, and it is still there. The sidebar marks those chats with a ✎ Draft pill (no reordering). Sending or emptying the input clears it; a secret chat's draft never leaves memory.
- **Full-text sidebar search.** Search matches message bodies as well as titles (case-insensitive); matching chats show a one-line snippet around the first hit, and the count covers title and body matches.
- **Fork from any message.** A **Fork** button on user and assistant messages branches a new chat from that point, deep-copying everything through that message. Secret chats fork secret (never persisted); shared-link copies fork into a normal chat.
- **Hands-free voice.** Settings → Appearance → Hands-free voice: each finished reply is read aloud (the existing Listen/TTS path), then the mic reopens for your next question and sends it when you stop speaking. Tap the mic/Stop or turn the setting off to end the loop; needs Web Speech dictation + speechSynthesis.
- **Screen stays awake.** Screen Wake Lock holds while a reply streams or is read aloud (feature-detected, re-acquired when the tab comes back), so phones don't lock mid-answer.
- **Message actions.** Copy on every turn, Edit & resend on your messages, Regenerate/Retry on answers, and Delete (turn-aware, with undo) on any turn. Each bubble carries a small `~N tok` size estimate that agrees with the context meter.
- **Export and import.** Every chat downloads as Markdown, JSON or plain text. The bulk controls live in **Settings → Chats**: "Export all chats" saves every saved chat as one JSON file (secret chats are never included there); "Download Markdown" saves just the current chat as a readable .md file with the title, turns, timestamps, attachment names and sources (a deliberate single-chat export: secret chats included, at your request); "Import chats" loads one back through a validated, field-whitelisted parser that refuses tool turns and oversized payloads, drops unknown fields, and uploads nothing anywhere.
- **Files.** Images (vision models), text/code files and **PDFs**. PDF text is extracted locally in the browser with pdf.js (pinned CDN build, loaded on first use; the file never leaves the device) and attached as text like any other file, capped at 200 KB. Scanned PDFs with no text layer report that OCR isn't available. Drag & drop or picker, up to 10 files per message, 12 MB per-file guard. Attachments render inside your bubble (thumbnail or file chip) and count against the context meter.
- **GitHub MCP (optional).** Paste a GitHub personal access token under Settings → GitHub MCP and the model gets live GitHub tools (repos, issues, pull requests) through GitHub's official remote MCP server at `api.githubcopilot.com`. Tools are discovered at runtime from the server (`tools/list`), never bundled; a read-only toggle (on by default) restricts the model to reading. The token stays in this browser, is sent only to GitHub, and never enters chats, exports or share links.
- **Wolfram tools (keyless).** The model gets Wolfram|Alpha, a Wolfram Language evaluator and Wolfram context search through Wolfram's free hosted MCP server at `agenttools.wolfram.com`, with no account and no key, discovered at runtime (`tools/list`), never bundled. Only the tool queries the model sends leave the browser, and only to Wolfram.
- **Full-fidelity local storage.** localStorage keeps a compact synchronous mirror (boot stays instant; generated image data URLs use their JPEG thumbnail there, with the full data URL in IndexedDB and JSON exports); IndexedDB holds a full-fidelity backup (original image attachments, wider saved set). If localStorage fills up, saving spills to IndexedDB instead of dropping chats; secret and shared chats never reach either store.
- **Weather tool.** Your question → the model calls `get_weather(city)` → the app hits Open-Meteo (keyless, CORS-clean) → the model answers with the result.
- **Web search (keyless).** The model calls `web_search(query)`; the app searches Wikipedia (opensearch + full extracts, `origin=*`, no key) with DuckDuckGo Instant Answers as a bonus, dedupes by URL, and the model answers with inline citations and last-edited dates. Limits: encyclopedic coverage, not the live web; DDG HTML/pages are bot-blocked from browsers, so snippets are Wikipedia extracts.
- **Custom instructions persist.** A global layer plus an optional per-chat layer (`--- this chat ---` in the same box), saved automatically and restored when you switch chats.
- **System instructions baked in.** Tool-use rules ship with the app. Your **custom instructions** are appended and can never override them.
- **Context meter.** A live estimate; warns at 80% and says plainly when the chat is **full** for the model's window, with one-click clear.
- **Markdown rendering.** [markdown-it](https://github.com/markdown-it/markdown-it) v15 (CommonMark + GFM tables, typographer) with [highlight.js](https://highlight.js) code highlighting and copy buttons. Raw HTML is escaped (`html: false`), so model output can't run scripts.
- **46 themes and 19 font styles.** Default, midnight, solar + Solarized Dark, nord, dracula, gruvbox + Gruvbox Light (official light palette), mono + Mono Light, light, Catppuccin (Mocha, Latte, Frappé), Rosé Pine (Default, Dawn, Moon), Tokyo Night + Day, Ayu (Dark, Light, Mirage), Night Owl + Night Owl Light (Light Owl), Kanagawa, Everforest, GitHub Light, Palenight, One Dark + One Light, OLED, Old Computer (phosphor CRT), Flat + Flat Dark (solid, no blur/shadow), Material Design + Dark (M3 baseline), Material You + Dark (vivid teal, dynamic-color style), Glossy Glass + Dark (light/dark frost over an aurora), Liquid Glass + Light (dark adaptive glass and its daylight version; every glass family ships both polarities). On top of those you can **create custom themes**: name one, start from any built-in, tune its colors, and apply it from the same Theme picker, saved on-device only and never part of chat exports. Fonts: Default, Typewriter (Special Elite), Pixel (VT323), Terminal (Share Tech, propo), Book (Merriweather), Rounded (Nunito), Condensed (Oswald), Handwritten (Caveat), Slab (Zilla Slab), Fira Sans (propo), Grotesk (Space Grotesk), Humanist (Manrope), Elegant (Cormorant), Novel (Lora), Workspace (Work Sans), Display (Archivo), Google Sans (open-licensed successor of the Product-Sans-based brand face), Google Sans Flex (variable), Silly (Comic Sans, for laughs). Beyond the curated set, **Browse Google Fonts…** opens the full Google Fonts catalog (~2,000 families) with live per-row previews: every result renders in its own face, lazy-loaded as rows scroll into view. Search it, filter by category, or Load more through the list, then pick any family and FreeChat loads just that one on the fly. It is saved on-device, and one tap clears it back to the curated styles. Saving follows the Google Fonts convention: each family card shows its name and a live sample in the family's own face, and tapping the **♡** on it saves the font instantly (up to 20, on-device only, never in chat exports), listing it in the panel and in the picker's Custom fonts group; **♥** removes it.
- **Timed themes.** Settings → Appearance → **Auto themes (timed)** makes the palette follow the clock: dark at night, light in the morning. Build a schedule of time bands (each a start hour plus any theme, including your custom ones), or start from a preset (Day & night, Classic, Detailed) and edit from there. Pick a 12-hour or 24-hour time layout. It switches on its own as the day turns; a manual pick holds until the next band.
- **Motion follows your OS setting.** `prefers-reduced-motion` disables entrance animation. **Low graphics** (Settings → Appearance) does the same manually and goes further: no blur, no motion, and the glass themes flatten to solid panels with the same colors and no effects, for slow devices.
- **Phone/tablet-first.** Collapsible sidebar (drawer under 840px, rail on desktop), 100dvh layout, big touch targets, safe-area friendly.
- **First-run onboarding.** The empty state explains the three steps (pick a model, ask, go further) once; dismissible, and never shown again after your first send.
- **Stable model selection.** The model you picked stays picked until it answers, errors, or you press Stop (partial text is kept, marked stopped). Timeouts are silence-based (90s to first token, 180s between chunks), so a reply is never killed mid-thought, and the thinking header counts up live (`Thinking… 12s` → `Thought for 12s`). Turn the **Thinking preview** off in Settings → Appearance and the live per-chunk thinking text stays hidden behind a static `Thinking…` label: reasoning still accumulates and the collapsed `Thought for…` block after the reply is identical, and only the mid-stream preview is suppressed. One exception, always announced: image asks go to a vision-capable model when yours can't see.
- **Error handling.** Typed `ChatError`s for auth, context-full, rate-limit (honors `Retry-After`), server, network, and timeout; same-model retries on 429/5xx before headers; a turn that fails completely stays on screen as an error bubble with a Retry button and a kind-specific hint (auth → set a key, rate → wait, network → reconnect) instead of vanishing; if a model calls a tool and then goes silent, the app answers from the tool result instead of a blank bubble. While you're offline, sending is blocked with a visible banner instead of failing silently.
- **Deploy-safe caching.** The offline worker is same-origin only and fetches code from the network first, so fixes reach returning visitors; static assets stay cached for offline use.
- **Offline shell.** Service worker caches the app; a clear offline page explains that models need a network. **Settings → App** adds FreeChat to your home screen: one-tap install on Chromium browsers (Chrome/Edge/Android/Samsung Internet), guided Share → Add to Home Screen steps on iPhone/iPad. Home-screen icons are real PNGs, since Chrome on Android ignores SVG manifest icons, so 192/512 PNGs are listed for installability, and iPhone/iPad get an opaque 180px apple-touch-icon.
- **Accessible.** Labels, `aria-live` toasts, keyboard: `Enter` send, `Shift+Enter` newline, `Ctrl/⌘+K` models, `Ctrl/⌘+/` (or `Ctrl+Shift+P`) command palette, `Ctrl/⌘+F` find in chat, `Ctrl/⌘+O` new chat, `Esc` closes. Command palette jumps to chats, opens settings/models, toggles sidebar/theme, refreshes catalogs and exports. Find in chat highlights matching messages with prev/next jumps. The **Send with Enter** setting (Settings → Appearance) flips the composer to `Ctrl/⌘+Enter` sending when you'd rather keep Enter for newlines; the placeholder and key hints follow the mode.

## Run it

```bash
make start     # http://127.0.0.1:8791  (needs a server: ES modules + service worker)
make check     # syntax + JSON + the test suite
```

Deploy by pushing `main`; it's a static site.

> **No build step, no dependencies.** Six ES modules, one stylesheet, one HTML file. CDN only for markdown-it, highlight.js, and pdf.js (loaded on the first PDF attachment). GitHub MCP talks straight to `api.githubcopilot.com` with your own token, no proxy and no key bundled.

## Layout

```
index.html            app shell (semantic, inline-free; styles in css/)
css/styles.css        themes, layout, components, motion
js/core.js            gateways, free-model filters, models.dev effort, tools, tokens
js/chat.js            streaming SSE, tool loop, retries, error taxonomy
js/idb.js             optional IndexedDB full-fidelity chat backup (localStorage stays the compact mirror)
js/github-mcp.js      GitHub MCP client (remote server, runtime tool discovery, gh_ tools)
js/mcp.js             shared MCP helpers (JSON-RPC/SSE parsing, tool-text extraction)
js/wolfram-mcp.js     Wolfram Cloud MCP client (keyless remote server, runtime discovery, wf_ tools)
js/markdown.js        markdown-it + highlight.js wrapper (html:false)
js/app.js             UI: sidebar, composer, model sheet, themes, files, image mode, meter, keys
tests/test_core.mjs   logic + HTML/JS/CSS contract tests
sw.js, offline.html   offline shell
```

## Privacy

Chats live on your device: a compact mirror in `localStorage` plus a full-fidelity copy in IndexedDB (never uploaded). Attached PDFs are parsed locally with pdf.js: the file bytes stay in the browser. The GitHub MCP token (Settings → GitHub MCP, optional) stays in this browser and is sent only to `api.githubcopilot.com`; it never enters chats, exports, share links or console output. Prompts go to the gateway/model you chose, and free tiers may log prompts, so **don't send secrets**. The weather tool sends only the city name to Open-Meteo. Wolfram tool queries go only to `agenttools.wolfram.com` (keyless, free). Optional API keys you paste (Google/OpenRouter/Requesty/Hanzo/Agnes/MegaNova/Z.ai/SandBase) are stored only in this browser's `localStorage` and never appear in share links or exports. SandBase sends its key through the public CORS relay because it blocks browser origins; all other keys go only to their provider. BlockRun Free is keyless.

## Related Mark44928 projects

- [OneShotAITux](https://github.com/Mark44928/OneShotAITux): one-shot CLI chat on the same free gateway
- [OhMyTux](https://github.com/Mark44928/OhMyTux): pipe anything to Tux, get roasted
- [M3UonWeb](https://github.com/Mark44928/M3UonWeb): browser playlist player
- Full hub: [Mark44928](https://mark44928.github.io/Mark44928/)

MIT © Mark44928
