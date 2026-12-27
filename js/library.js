// FreeChat library — the shelf of saved creations.
//
// Pure, DOM-free logic for the Library: a bounded, corrupt-tolerant collection
// of items saved from the Canvas (a document, code file, or single-file HTML
// app). The UI (overlay, buttons) lives in app.js; this module is the data
// layer so it unit-tests under plain node.
//
// An item is { id, title, kind, content, ts }. `kind` matches the Canvas kinds
// (html / code / markdown / text). Items are stored newest-first and capped.

export const MAX_LIBRARY = 50;

function clip(s, n = 60) {
  s = String(s == null ? "" : s);
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

// A short human title from the content itself, so saving never needs a prompt.
export function deriveTitle(content, kind) {
  const text = String(content == null ? "" : content).trim();
  if (!text) return "Untitled";
  if (kind === "html" || /^<!doctype\s+html>|^<html[\s>]/i.test(text)) {
    const m = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (m && m[1].trim()) return clip(m[1].trim());
    return "HTML page";
  }
  let first = "";
  for (const raw of text.split("\n")) {
    const ln = raw.trim();
    if (!ln || /^```/.test(ln)) continue; // skip blanks and code fences
    first = ln;
    break;
  }
  const title = first
    .replace(/^#+\s*/, "") // markdown heading
    .replace(/<[^>]+>/g, "") // stray html tags
    .trim();
  return clip(title || text.slice(0, 40).replace(/\s+/g, " ")) || "Untitled";
}

export function newItem(content, kind, title) {
  const text = String(content == null ? "" : content);
  const k = typeof kind === "string" && kind ? kind : "text";
  return {
    id: "lib-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
    title: typeof title === "string" && title.trim() ? clip(title.trim(), 80) : deriveTitle(text, k),
    kind: k,
    content: text,
    ts: Date.now(),
  };
}

// Accepts a raw store value (JSON string, array, or junk) and returns a clean,
// bounded, newest-first list. Never throws.
export function sanitizeLibrary(raw) {
  let arr = raw;
  if (typeof arr === "string") {
    try {
      arr = JSON.parse(arr);
    } catch {
      arr = [];
    }
  }
  if (!Array.isArray(arr)) arr = [];
  const out = [];
  for (const it of arr) {
    if (!it || typeof it.content !== "string" || !it.content.trim()) continue;
    out.push({
      id: typeof it.id === "string" && it.id ? it.id : "lib-" + Math.random().toString(36).slice(2, 10),
      title: typeof it.title === "string" && it.title.trim() ? clip(it.title.trim(), 80) : deriveTitle(it.content, it.kind),
      kind: typeof it.kind === "string" && it.kind ? it.kind : "text",
      content: it.content,
      ts: typeof it.ts === "number" && isFinite(it.ts) ? it.ts : Date.now(),
    });
  }
  out.sort((a, b) => b.ts - a.ts);
  return out.slice(0, MAX_LIBRARY);
}

export function addToLibrary(list, item) {
  if (!item || typeof item.content !== "string") return list;
  const next = [item, ...list.filter((x) => x && x.id !== item.id)];
  return next.slice(0, MAX_LIBRARY);
}

export function removeFromLibrary(list, id) {
  return list.filter((x) => x && x.id !== id);
}

export function searchLibrary(list, q) {
  const query = String(q == null ? "" : q).trim().toLowerCase();
  if (!query) return list;
  return list.filter(
    (x) =>
      (x.title || "").toLowerCase().includes(query) ||
      (x.content || "").toLowerCase().includes(query),
  );
}

export function findLibraryItem(list, id) {
  return list.find((x) => x && x.id === id) || null;
}