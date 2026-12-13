// DuckDuckGo AI Chat adapter (probed 2026-12-13).
// Flow: GET /status (x-vqd-accept: 1) returns x-vqd-hash-1, a base64
// obfuscated JS challenge. Solve it in a sandboxed iframe, then POST
// /chat with x-vqd-hash-1 (solved) + x-fe-signals + x-fe-version.
// Stream is NDJSON under data: lines with {message} chunks.
// Static model list mirrors the free tier; tools/vision are NOT claimed
// here (duck2api emulates them server-side; raw duck.ai has neither).

const DUCK_BASE = "https://duckduckgo.com/duckchat/v1";
const FE_VERSION_FALLBACK = "serp_20250401_100419_ET-19d438eb199b2bf7c300";

function b64decodeToText(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function b64encodeText(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

// Solve the JSA challenge the way duckai.ts / OmniRoute do: run it with a
// CSP-locked iframe document that exposes #jsa, globals __DDG_BE_VERSION__
// and __DDG_FE_CHAT_HASH__, then hash client_hashes with UA mixed in.
export async function solveDuckChallenge(hashHeader, userAgent) {
  const script = b64decodeToText(hashHeader);
  const iframe = document.createElement("iframe");
  iframe.style.display = "none";
  iframe.srcdoc = `<!doctype html><html><head></head><body><iframe id="jsa"></iframe></body></html>`;
  document.body.appendChild(iframe);
  try {
    const win = iframe.contentWindow;
    win.__DDG_BE_VERSION__ = 1;
    win.__DDG_FE_CHAT_HASH__ = 1;
    const doc = win.document;
    const meta = doc.createElement("meta");
    meta.setAttribute("http-equiv", "Content-Security-Policy");
    meta.setAttribute("content", "default-src 'none'; script-src 'unsafe-inline';");
    doc.head.appendChild(meta);
    // The challenge expects to run in this frame and return client_hashes.
    const result = win.eval(script);
    const solved = result && typeof result === "object" ? result : await result;
    if (!solved || !Array.isArray(solved.client_hashes)) {
      throw new Error("challenge returned no client_hashes");
    }
    solved.client_hashes[0] = userAgent;
    const enc = new TextEncoder().encode(userAgent);
    const digest = await crypto.subtle.digest("SHA-256", enc);
    const uaHash = btoa(String.fromCharCode(...new Uint8Array(digest)));
    solved.client_hashes[0] = uaHash;
    return b64encodeText(JSON.stringify(solved));
  } finally {
    iframe.remove();
  }
}

// Minimal fe-signals: the page's own send path mints interaction telemetry.
// Raw requests without it are exactly what ERR_CHALLENGE rejects, so we
// send a plausible-shaped payload (same fields OmniRoute synthesizes).
export function duckFeSignals() {
  const uuid = () =>
    ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, (c) =>
      (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & 15) >> (c / 4)).toString(16)
    );
  const sig = {
    journey_id: uuid().replaceAll("-", ""),
    session_id: uuid(),
    signals: [
      { name: "page_view", ts: Date.now() },
      { name: "chat_open", ts: Date.now() },
    ],
  };
  return b64encodeText(JSON.stringify(sig));
}

function flattenMessages(messages) {
  // Duck.ai has no system role: fold system text into the first user turn.
  let system = "";
  const out = [];
  for (const m of messages) {
    if (m.role === "system") {
      system += (typeof m.content === "string" ? m.content : "") + "\n\n";
      continue;
    }
    if (m.role === "tool") continue; // duck adapter text only; tools unsupported upstream raw
    let content = typeof m.content === "string" ? m.content : "";
    if (Array.isArray(m.content)) {
      content = m.content
        .map((p) => (p.type === "text" ? p.text : p.type === "image_url" ? "[image attached]" : ""))
        .join(" ");
    }
    out.push({ role: m.role === "assistant" ? "assistant" : "user", content });
  }
  if (system) {
    const firstUser = out.find((m) => m.role === "user");
    if (firstUser) firstUser.content = system.trim() + "\n\n" + firstUser.content;
    else out.unshift({ role: "user", content: system.trim() });
  }
  return out;
}

export async function duckChat({ model, messages, onToken, onReasoning, signal, effort, webSearch = true }) {
  const ua = navigator.userAgent || "Mozilla/5.0";
  // 1) status -> challenge hash
  const statusRes = await fetch(`${DUCK_BASE}/status`, {
    headers: { "x-vqd-accept": "1", "User-Agent": ua, Accept: "*/*" },
    signal,
  });
  if (!statusRes.ok) {
    throw new Error(`DuckDuckGo status ${statusRes.status} — try again in a moment`);
  }
  const hash1 = statusRes.headers.get("x-vqd-hash-1");
  const vqd4 = statusRes.headers.get("x-vqd-4");
  if (!hash1 && !vqd4) throw new Error("DuckDuckGo returned no challenge token");
  let solvedHash = null;
  if (hash1) {
    try {
      solvedHash = await solveDuckChallenge(hash1, ua);
    } catch (e) {
      throw new Error("DuckDuckGo challenge solve failed: " + (e.message || e));
    }
  }

  // 2) chat (NDJSON SSE). One retry with a fresh token on 418.
  const attempt = async (hash) => {
    const res = await fetch(`${DUCK_BASE}/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        "User-Agent": ua,
        "x-fe-version": FE_VERSION_FALLBACK,
        "x-fe-signals": duckFeSignals(),
        Origin: "https://duckduckgo.com",
        Referer: "https://duckduckgo.com/",
        ...(hash ? { "x-vqd-hash-1": hash } : {}),
        ...(vqd4 ? { "x-vqd-4": vqd4 } : {}),
      },
      body: JSON.stringify({
        model,
        messages: flattenMessages(messages),
        // Native Duck.ai search: let the upstream search when asked.
        ...(webSearch ? { metadata: { toolChoice: { NewsSearch: true, VideosSearch: false, LocalSearch: false, WeatherForecast: true } } } : {}),
        ...(effort && effort !== "off" ? { reasoningEffort: effort } : {}),
      }),
      signal,
    });
    return res;
  };

  let res = await attempt(solvedHash);
  if (res.status === 418 && hash1) {
    const fresh = await solveDuckChallenge(hash1, ua).catch(() => null);
    if (fresh) res = await attempt(fresh);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`DuckDuckGo chat ${res.status}: ${body.slice(0, 160)}`);
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") continue;
      try {
        const chunk = JSON.parse(payload);
        const piece = chunk.message || chunk.content || "";
        if (piece) {
          text += piece;
          if (onToken) onToken(piece);
        }
      } catch {
        /* partial line */
      }
    }
  }
  return { text, model };
}
