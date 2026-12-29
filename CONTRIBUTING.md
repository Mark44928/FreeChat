# Contributing to FreeChat

Thanks for helping! A few rules keep this app small, free and safe.

## Ground rules

1. **No dependencies you can't link from a CDN.** The app is static and buildless. Prefer the platform; if a library is truly needed, pin an exact CDN version and justify it.
2. **Free-only.** Keyless models need no account; keyed providers are bring-your-own-free-key only and must list free models derived from runtime catalog/index facts. Never add a server relay or a default/embedded key.
3. **Check before wiring.** A new gateway needs evidence for anonymous/keyed `/models` and chat access, browser CORS (including error responses), and a usable free marker. CORS-dead routes stay out.
4. **XSS safety first.** markdown-it runs with `html: false`. If you need raw HTML, add DOMPurify in the same change.
5. **Phone/tablet first.** Test at 360×640 and 768×1024 before desktop. The sidebar is a drawer under 840px.
6. **Custom instructions stay additive.** They can refine tone/format; they must never replace the system rules.

## Run and test

```bash
make start   # http://127.0.0.1:8791
make check   # syntax + JSON + tests (must pass)
```

`tests/test_core.mjs` enforces the HTML↔JS id contract and theme sync across CSS/HTML/JS, so if you add an element or theme, update all three.

## Pull requests

- One focused change per PR; describe the user-visible effect.
- Include a test for new pure logic (model filtering, effort mapping, context math, tool parsing).
- Keep user-facing errors actionable: say what happened and what to do next.

## Reporting issues

Include browser + version, the model id and gateway you picked, and any toast text. Never paste secrets, since free tiers may log prompts.