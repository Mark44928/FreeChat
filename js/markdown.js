// Markdown rendering via markdown-it v15 (CommonMark + GFM tables).
// html:false means raw HTML in model output is escaped, not executed —
// that is why we can render straight into innerHTML without a sanitizer.
// Code fences are highlighted with highlight.js (global hljs from CDN).

// jsDelivr bundles markdown-it + its deps (mdurl, entities) as one ESM
// module. The raw dist/*.mjs imports the bare specifier "mdurl", which
// browsers cannot resolve.
import MarkdownIt from "https://cdn.jsdelivr.net/npm/markdown-it@15.0.3/+esm";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: true,
  breaks: false,
  highlight(code, lang) {
    const hljs = globalThis.hljs;
    if (!hljs) return "";
    try {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
      }
      return hljs.highlightAuto(code).value;
    } catch {
      return "";
    }
  },
});

// markdown-it emits <pre><code class="language-x">…</code></pre> when a
// highlighter is configured. Wrap each block with chrome (label + copy).
function chrome(html) {
  return html
    .replace(
      /<pre><code class="language-([\w+-]+)">/g,
      '<div class="code-block"><div class="code-head"><span>$1</span>' +
        '<button class="copy-btn" type="button">Copy</button></div>' +
        '<pre><code class="hljs language-$1">'
    )
    .replace(
      /<pre><code(?! class="language-)[^>]*>/g,
      '<div class="code-block"><div class="code-head"><span>code</span>' +
        '<button class="copy-btn" type="button">Copy</button></div>' +
        '<pre><code class="hljs">'
    )
    .replace(/<\/code><\/pre>/g, "</code></pre></div>");
}

export function renderMarkdown(src) {
  return chrome(md.render(String(src || "")));
}

// Rendered markdown contains copy buttons; delegate clicks once per container.
export function wireCopyButtons(root) {
  root.addEventListener("click", async (e) => {
    const btn = e.target.closest(".copy-btn");
    if (!btn) return;
    const code = btn.closest(".code-block")?.querySelector("code");
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.textContent || "");
      btn.textContent = "Copied";
    } catch {
      btn.textContent = "Blocked";
    }
    setTimeout(() => (btn.textContent = "Copy"), 1200);
  });
}