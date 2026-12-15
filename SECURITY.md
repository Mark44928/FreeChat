# Security policy

FreeChat is a static browser app. There is no server of ours and no account; prompts go straight from your browser to the free gateway and model you choose.

## What we protect

- **Your chats** stay in `localStorage` on your device. We never upload them anywhere except to the model you explicitly send to.
- **Optional API keys.** If you paste a free-tier key (Google AI Studio, Groq, OpenRouter, Requesty, Hanzo, Agnes, MegaNova, NVIDIA NIM via public proxy — see note), it is stored only in this browser's `localStorage`, sent only to that provider, and never written into share links, exports, or logs. Use a free-tier, revocable key — never a billing key with spend attached. Clearing site data removes it.
- **XSS.** Markdown is rendered with `html: false`, so model output and any pasted text is escaped, never executed. Links are `rel="noopener noreferrer"`.

## Risks you should know

- Free tiers may log or train on prompts (Google's free tier may use prompts to improve its products). **Do not send secrets, tokens, private logs, or personal data.**
- Gates and their model lists can change without notice.

## Reporting a vulnerability

- Preferred: open a private [GitHub Security Advisory](https://github.com/Mark44928/KeylessChat/security/advisories/new).
- Include: browser/version, steps to reproduce, and impact (e.g. a markdown string that bypasses escaping).

Do not disclose publicly until a fix ships.
