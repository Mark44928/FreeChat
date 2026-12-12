# Security policy

KeylessChat is a static browser app. There is no server of ours and no account; prompts go straight from your browser to the free gateway and model you choose.

## What we protect

- **Your chats** stay in `localStorage` on your device. We never upload them anywhere except to the model you explicitly send to.
- **No credentials.** The app asks for no API key, wallet, or login. If a fork asks for one, it isn't this project.
- **XSS.** Markdown is rendered with `html: false`, so model output and any pasted text is escaped, never executed. Links are `rel="noopener noreferrer"`.

## Risks you should know

- Free tiers may log or train on prompts. **Do not send secrets, tokens, private logs, or personal data.**
- Gates and their model lists can change without notice.

## Reporting a vulnerability

- Preferred: open a private [GitHub Security Advisory](https://github.com/Mark44928/KeylessChat/security/advisories/new).
- Include: browser/version, steps to reproduce, and impact (e.g. a markdown string that bypasses escaping).

Do not disclose publicly until a fix ships.