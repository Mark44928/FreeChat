// Providers, model catalog, reasoning effort, tools. Pure enough to test in node.
// Provider catalogs are fetched at runtime. models.dev metadata is cached
// locally and used to fill gaps and, for Agnes, to derive free listings
// from provider-scoped zero-cost text rows. Google/Groq listings use
// family patterns because their catalogs and models.dev carry list prices,
// not free-tier prices.

import * as githubMcp from "./github-mcp.js";
import * as wolframMcp from "./wolfram-mcp.js";

export const GATEWAYS = {
  kilo: {
    id: "kilo",
    name: "Kilo",
    base: "https://ai-gateway.kilo.ai/api/v1",
    modelsPath: "/models",
    browserOk: true,
    note: "Free models, streamed reasoning",
    // The gateway flag decides: suffix twins and zero-priced base rows can
    // still be paid through other pricing legs.
    isFree: (m) => m.isFree === true,
    // Keep the proving suffix visible (z-ai/glm-5.3:free): stripping it
    // makes the free variant indistinguishable from the paid row.
    label: (m) => String(m.id || ""),
  },

  tokenharbor: {
    id: "tokenharbor",
    name: "Token Harbor",
    base: "https://tokenharbor.ai/v1",
    modelsPath: "/models",
    browserOk: true,
    keyed: true,
    keyUrl: "https://tokenharbor.ai/dashboard/api-keys",
    note: "Your Token Harbor key · free models end in :free",
    isFree: (m) => /:free$/i.test(String(m.id || "")) || m.free === true || m.is_free === true,
    label: (m) => String(m.id || ""),
  },

  google: {
    id: "google",
    name: "Google AI Studio",
    base: "https://generativelanguage.googleapis.com/v1beta/openai",
    modelsPath: "/models",
    browserOk: true,
    keyed: true,
    keyUrl: "https://aistudio.google.com/apikey",
    reasoningParams: false, // OpenAI-compat layer 400s on include_reasoning
    note: "Your Gemini key · prompts may train",
    // No price flag in /models, and models.dev cost is list price (free
    // rows carry paid prices there). Exact chat shapes only: substring
    // "flash" leaked paid image/TTS/Live/Omni rows. Paid-only frontier
    // and Pro names never list; Hydrogen is the free 4-series exception,
    // and Helium (GA 2026-12-18) is free-of-charge on the AI Studio free
    // tier (input + output per Google's pricing page), so it lists too.
    isFree: (m) => {
      const id = String(m.id || "").replace(/^models\//, "").toLowerCase();
      if (/-(carbon|neon|argon)([-@:]|$)/.test(id) || /-pro([-@:]|$)/.test(id)) return false;
      if (id === "gemini-4-hydrogen") return true;
      if (/^gemini-helium([-@:]|$)/.test(id) && !/-(image|tts|live|audio|transcribe|embedding)/.test(id))
        return true;
      if (/(^|\/)gemma-/.test(id)) return true;
      if (id.includes("omni")) return false;
      // Text-chat Flash only, optional -lite/-preview/-latest in any order:
      // flash, flash-lite, flash-preview, flash-latest,
      // flash-lite-latest, flash-lite-preview.
      return /(^|\/)gemini-[\w.-]*flash(-lite)?(-preview|-latest)?$/i.test(id) && !/-(image|tts|live|audio|transcribe|embedding)/.test(id);
    },
    label: (m) => String(m.id || "").replace(/^models\//, ""),
  },
  groq: {
    id: "groq",
    name: "Groq",
    base: "https://api.groq.com/openai/v1",
    modelsPath: "/models",
    browserOk: true,
    keyed: true,
    keyUrl: "https://console.groq.com/keys",
    reasoningParams: false, // Groq rejects unknown reasoning fields
    note: "Your Groq key · free plan",
    // No price flag in /models and models.dev cost is list price.
    // Chat free-plan pattern: gpt-oss family + qwen 27b line, minus
    // contact-sales and non-chat (audio/guard) families.
    isFree: (m) => {
      const id = String(m.id || "");
      if (/(whisper|orpheus|prompt-guard)/i.test(id)) return false;
      if (/gpt-oss/i.test(id)) return true;
      return /qwen.*-27b/i.test(id);
    },
    label: (m) => String(m.id || ""),
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    base: "https://openrouter.ai/api/v1",
    modelsPath: "/models",
    browserOk: true,
    keyed: true,
    keylessCatalog: true, // public /models lists :free rows anonymously; chat still needs a key
    keyUrl: "https://openrouter.ai/keys",
    note: "Free models list keyless · your key sends",
    // Require zero pricing on both legs, no nonzero overrides, and text
    // output. A suffix alone is not proof; "-1" routers bill downstream.
    isFree: (m) => {
      const id = String(m.id || "");
      if (id.startsWith("google/lyria")) return false;
      const p = m.pricing || {};
      if (String(p.prompt) !== "0" || String(p.completion) !== "0") return false;
      const outs = (m.architecture && m.architecture.output_modalities) || [];
      if (outs.length && !outs.includes("text")) return false;
      if (Array.isArray(p.overrides)) {
        for (const o of p.overrides) {
          if (o.prompt !== undefined && String(o.prompt) !== "0") return false;
          if (o.completion !== undefined && String(o.completion) !== "0") return false;
        }
      }
      return true;
    },
    label: (m) => String(m.id || ""),
  },
  requesty: {
    id: "requesty",
    name: "Requesty",
    base: "https://router.requesty.ai/v1",
    modelsPath: "/models",
    browserOk: true,
    keyed: true,
    keylessCatalog: true, // /models answers anonymously with zero-price tiers; chat still needs a key
    keyUrl: "https://app.requesty.ai/",
    note: "Free models list keyless · your key sends",
    // Requesty /models pricing tiers: in/out both 0 = free plan model.
    isFree: (m) => {
      const tiers = m.pricing;
      if (!Array.isArray(tiers) || !tiers.length) return false;
      return tiers.every((t) => Number(t.input_price) === 0 && Number(t.output_price) === 0);
    },
    label: (m) => String(m.id || ""),
  },
  hanzo: {
    id: "hanzo",
    name: "Hanzo",
    base: "https://api.hanzo.ai/v1",
    modelsPath: "/models",
    browserOk: true,
    keyed: true,
    keyUrl: "https://console.hanzo.ai/",
    note: "Your Hanzo key · free plan",
    // Catalog itself flags free rows (free:true + zero pricing); only text
    // outputs are chat models (image/audio/video rows share the catalog).
    isFree: (m) => {
      if (m.free !== true) return false;
      const outs = m.outputs;
      if (Array.isArray(outs) && outs.length && !outs.includes("text")) return false;
      const p = m.pricing || {};
      return String(p.prompt) === "0" && String(p.completion) === "0";
    },
    label: (m) => String(m.id || ""),
  },
  agnes: {
    id: "agnes",
    name: "Agnes",
    base: "https://apihub.agnes-ai.com/v1",
    modelsPath: "/models",
    browserOk: true,
    keyed: true,
    keyUrl: "https://platform.agnes-ai.com/",
    note: "Your Agnes key · free forever",
    // Derived from provider-scoped models.dev zero-cost text rows.
    isFree: (m) => freeIndexFilter(m),
    label: (m) => String(m.id || ""),
  },
  meganova: {
    id: "meganova",
    name: "MegaNova",
    base: "https://api.meganova.ai/v1",
    modelsPath: "/models",
    browserOk: true,
    keyed: true,
    keylessCatalog: true, // /models lists anonymously; chat still needs a key
    keyUrl: "https://console.meganova.ai/",
    note: "Free models list keyless · your key sends",
    // Free rows carry the "free" tag AND zero prices across all legs.
    // Tier-gated rows (manta-pro, GLM-4.7-Flash: 0/day on Tier 1) stay out
    // unless /user/model_limits says this key's quota is nonzero.
    // Text output only — embedding/rerank rows are not chat models.
    isFree: (m) => {
      if (!(m.tags || []).includes("free")) return false;
      const outs = (m.architecture && m.architecture.output_modalities) || [];
      if (outs.length && !outs.includes("text")) return false;
      const p = m.pricing || {};
      if (!(Number(p.prompt) === 0 && Number(p.completion) === 0)) return false;
      if (m._rpdKnown === true) return m._rpd > 0;
      return !/manta-pro|GLM-4\.7-Flash/i.test(m.id || "");
    },
    label: (m) => String(m.id || ""),
  },
  sandbase: {
    id: "sandbase",
    name: "SandBase",
    base: "https://api.sandbase.ai/v1",
    modelsPath: "/models",
    catalogKind: "sandbase",
    catalogUrl: "https://cdn.jsdelivr.net/gh/sandbaseai/sandbase@main/catalog/index.json",
    browserOk: true,
    keyed: true,
    keylessCatalog: true,
    keyUrl: "https://www.sandbase.ai/console",
    note: "Your SandBase key \u00b7 free catalog \u00b7 via public proxy (key transits proxy)",
    proxyGets: [
      (u) => "https://api.codetabs.app/v1/proxy?quest=" + encodeURIComponent(u),
      (u) => "https://proxy.cors.dev/" + u,
    ],
    proxyPosts: [
      (u) => "https://api.codetabs.app/v1/proxy?quest=" + encodeURIComponent(u),
      (u) => "https://api.allorigins.dev/raw/" + u,
    ],
    isFree: (m) => m._sandbaseFree === true,
    label: (m) => String(m.id || ""),
  },
  cloudflare: {
    id: "cloudflare",
    name: "Cloudflare Workers AI",
    base: "https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1",
    needsAccount: true,
    modelsPath: "/models",
    catalogKind: "cloudflare",
    catalogUrl: "https://api.cloudflare.com/client/v4/accounts/{account}/ai/models/search?per_page=100",
    browserOk: true,
    keyed: true,
    reasoningParams: false, // OpenAI-compat layer rejects unknown reasoning fields
    keyUrl: "https://dash.cloudflare.com/profile/api-tokens",
    note: "Your account ID:token \u00b7 free neurons daily \u00b7 via public proxy (key transits proxy)",
    proxyGets: [
      (u) => "https://api.codetabs.app/v1/proxy?quest=" + encodeURIComponent(u),
      (u) => "https://proxy.cors.dev/" + u,
    ],
    proxyPosts: [
      (u) => "https://api.codetabs.app/v1/proxy?quest=" + encodeURIComponent(u),
      (u) => "https://api.allorigins.dev/raw/" + u,
    ],
    isFree: (m) => m._cfFree === true,
    label: (m) => String(m.id || ""),
  },
  blockrun: {
    id: "blockrun",
    name: "BlockRun Free",
    base: "https://blockrun.ai/api/v1",
    modelsPath: "/models",
    browserOk: true,
    note: "Open-weight free models \u00b7 no key \u00b7 via public proxy",
    proxyGets: [
      (u) => "https://proxy.cors.dev/" + u,
      (u) => "https://api.codetabs.app/v1/proxy?quest=" + encodeURIComponent(u),
      (u) => "https://api.allorigins.dev/raw/" + u,
    ],
    proxyPosts: [
      (u) => "https://api.codetabs.app/v1/proxy?quest=" + encodeURIComponent(u),
      (u) => "https://api.allorigins.dev/raw/" + u,
    ],
    isFree: (m) =>
      m.billing_mode === "free" &&
      m.available !== false &&
      Array.isArray(m.categories) &&
      m.categories.includes("chat") &&
      !m.categories.includes("judgment"),
    label: (m) => String(m.name || m.id || ""),
  },
  zai: {
    id: "zai",
    name: "Z.ai GLM",
    base: "https://api.z.ai/api/paas/v4",
    modelsPath: "/models",
    browserOk: true,
    keyed: true,
    keyUrl: "https://z.ai/manage-apikey/apikey-list",
    note: "Your Z.ai key · GLM Flash free",
    // Only the three $0 Flash ids list; paid GLM ids (1113 balance error)
    // never pass. Ordered 4.5 first: 4.7/4.6V shed 1305 more often.
    // Derived from provider-scoped models.dev zero-cost rows (exactly
    // the three $0 Flash ids); paid GLM never passes.
    isFree: (m) => freeIndexFilter(m),
    label: (m) => String(m.id || ""),
  },
};

export const GATEWAY_ORDER = ["kilo", "tokenharbor", "google", "groq", "openrouter", "requesty", "hanzo", "agnes", "meganova", "sandbase", "cloudflare", "blockrun", "zai"];

// For Google/Groq/Agnes, free listings come from provider-scoped models.dev
// index facts attached by app.js. Missing facts fail closed.
export function freeIndexFilter(m) {
  return !!(
    m &&
    m._costKnown === true &&
    m._costFree === true &&
    m._indexText === true &&
    m._indexActive !== false
  );
}

export function memoryKey(id) {
  return "fc-key-" + id;
}

export function proxyUrl(prefix, target) {
  if (typeof prefix === "function") return prefix(target);
  const p = String(prefix || "");
  if (p.includes("%URL%")) return p.replace("%URL%", encodeURIComponent(target));
  if (p.endsWith("?url=") || p.includes("?quest=")) return p + encodeURIComponent(target);
  return p + target;
}

// Cloudflare Workers AI keys are "<account_id>:<api_token>": the account id
// lives in the request path, the token in the Authorization header.
export function cfCreds(key) {
  const raw = String(key || "").trim();
  const i = raw.indexOf(":");
  if (i < 1) return { account: "", token: raw };
  return { account: raw.slice(0, i).trim(), token: raw.slice(i + 1).trim() };
}

export function gatewayBase(gw, key) {
  const b = String((gw && gw.base) || "");
  if (!b.includes("{account}")) return b;
  return b.replace("{account}", encodeURIComponent(cfCreds(key).account));
}

export function gatewayHeaders(gw, key) {
  if (gw.keyed) {
    const k = (typeof key === "string" ? key : "").trim();
    if (!k) return {};
    if (gw.needsAccount) {
      const c = cfCreds(k);
      return c.account && c.token ? { Authorization: "Bearer " + c.token } : {};
    }
    if (gw.id === "google") return { Authorization: "Bearer " + k, "x-goog-api-key": k };
    return { Authorization: "Bearer " + k };
  }
  if (gw.auth) return gw.auth();
  return {};
}

export function needsKey(gw, key) {
  if (!gw || !gw.keyed) return false;
  const k = typeof key === "string" ? key.trim() : "";
  if (!k) return true;
  if (gw.needsAccount) return !cfCreds(k).account;
  return false;
}

export function ctxLimit(m) {
  const l = m.limit || {};
  const cw = m.context_window;
  const v = m.virtual_context_window;
  return (
    (typeof cw === "number" ? cw : cw && cw.tokens) ||
    (typeof v === "number" ? v : v && v.tokens) ||
    m.context_length ||
    l.context ||
    m.max_context_tokens ||
    (m.top_provider && m.top_provider.context_length) ||
    0
  );
}

export function maxOutputTokens(m) {
  const l = m.limit || {};
  return l.output || m.max_output_tokens || m.maxCompletionTokens || 0;
}
