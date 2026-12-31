// Providers, model catalog, reasoning effort, tools. Pure enough to test in node.
// Provider catalogs are fetched at runtime. models.dev metadata is cached
// locally and used to fill gaps and, for Agnes, to derive free listings
// from provider-scoped zero-cost text rows. Google listings use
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
    isFree: (m) => m.isFree === true,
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
    reasoningParams: false,
    note: "Your Gemini key · prompts may train",
    isFree: (m) => {
      const id = String(m.id || "").replace(/^models\//, "").toLowerCase();
      if (/-(carbon|neon|argon)([-@:]|$)/.test(id) || /-pro([-@:]|$)/.test(id)) return false;
      if (id === "gemini-4-hydrogen") return true;
      if (/^gemini-helium([-@:]|$)/.test(id) && !/-(image|tts|live|audio|transcribe|embedding)/.test(id))
        return true;
      if (/(^|\/)gemma-/.test(id)) return true;
      if (id.includes("omni")) return false;
      return /(^|\/)gemini-[\w.-]*flash(-lite)?(-preview|-latest)?$/i.test(id) && !/-(image|tts|live|audio|transcribe|embedding)/.test(id);
    },
    label: (m) => String(m.id || "").replace(/^models\//, ""),
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    base: "https://openrouter.ai/api/v1",
    modelsPath: "/models",
    browserOk: true,
    keyed: true,
    keylessCatalog: true,
    keyUrl: "https://openrouter.ai/keys",
    note: "Free models list keyless · your key sends",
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
};

export const GATEWAY_ORDER = ["kilo", "tokenharbor", "google", "openrouter", "requesty", "hanzo", "agnes", "meganova", "sandbase", "cloudflare", "blockrun", "zai"];
