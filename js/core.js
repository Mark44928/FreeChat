// Gateways, model catalog, reasoning effort, tools. Pure enough to test in node.
// Probe-verified 2026-12-12:
//   Kilo:     ACAO "*", /api/v1/models, anonymous :free models
//   models.dev: 6.9MB api.json, reasoning_options {type:"effort",values:[...]}
//   Kilo catalog nests reasoning under opencode.reasoning_options (probed).
//   Open-Meteo: ACAO "*", keyless weather + geocoding

export const GATEWAYS = {
  kilo: {
    id: "kilo",
    name: "Kilo",
    base: "https://ai-gateway.kilo.ai/api/v1",
    modelsPath: "/models",
    browserOk: true,
    isFree: (m) => String(m.id || "").endsWith(":free") || m.isFree === true,
    label: (m) => String(m.id || "").replace(":free", ""),
  },
};

export function ctxLimit(m) {
  const l = m.limit || {};
  return (
    m.context_length ||
    m.context_window ||
    l.context ||
    m.max_context_tokens ||
    (m.top_provider && m.top_provider.context_length) ||
    0
  );
}

export function modelCapabilities(m) {
  const caps = [];
  const mods = (m.architecture && m.architecture.input_modalities) || m.input_modalities || m.modalities || [];
  const params = m.supported_parameters || [];
  const vision =
    mods.includes("image") ||
    m.vision === true ||
    (Array.isArray(m.categories) && m.categories.includes("vision"));
  if (vision) caps.push("vision");
  if (params.includes("tools") || m.tool_call === true) caps.push("tools");
  if (params.includes("reasoning") || params.includes("reasoning_effort") || isReasoningModel(m)) caps.push("reasoning");
  return caps;
}

export function isReasoningModel(m) {
  const opts = rawReasoningOptions(m);
  if (opts && opts.length) return true;
  const p = m.supported_parameters || [];
  return p.includes("reasoning") || p.includes("reasoning_effort");
}

// Raw reasoning_options wherever the gateway puts them (Kilo: opencode.*).
export function rawReasoningOptions(m) {
  if (!m) return null;
  if (Array.isArray(m.reasoning_options) && m.reasoning_options.length) return m.reasoning_options;
  const oc = m.opencode;
  if (oc && Array.isArray(oc.reasoning_options) && oc.reasoning_options.length) return oc.reasoning_options;
  return null;
}

export const FALLBACK_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

// models.dev reasoning_options -> UI effort list. Falls back to none.
export function effortOptions(model) {
  const opts = rawReasoningOptions(model);
  if (!opts || !opts.length) return [];
  const out = [];
  for (const o of opts) {
    if (typeof o === "string") out.push(o);
    else if (o && o.type === "effort" && Array.isArray(o.values)) out.push(...o.values);
    else if (o && o.type === "toggle") out.push("on", "off");
    else if (o && Array.isArray(o.values)) out.push(...o.values);
  }
  return [...new Set(out.filter((v) => typeof v === "string" && v && v !== "null"))];
}

// Map a chosen effort onto an OpenAI-compatible body.
export function applyEffort(body, effort) {
  if (!effort) return body;
  if (effort === "off") return body;
  if (effort === "on") {
    body.reasoning_effort = "medium";
    return body;
  }
  body.reasoning_effort = effort;
  return body;
}

// --- Weather tool (Open-Meteo, keyless, CORS-clean) ---
export const WEATHER_TOOL = {
  type: "function",
  function: {
    name: "get_weather",
    description:
      "Get current weather (temperature, wind, condition) for a city. Use when the user asks about weather anywhere.",
    parameters: {
      type: "object",
      properties: { city: { type: "string", description: "City name, e.g. Manila" } },
      required: ["city"],
    },
  },
};

const WCODE = {
  0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "fog",
  48: "depositing rime fog", 51: "light drizzle", 53: "drizzle", 55: "dense drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 71: "light snow", 73: "snow",
  75: "heavy snow", 80: "rain showers", 81: "rain showers", 82: "violent showers",
  95: "thunderstorm", 96: "thunderstorm with hail", 99: "thunderstorm with heavy hail",
};

export async function weatherTool(city) {
  const geo = await fetch(
    "https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=" +
      encodeURIComponent(city)
  );
  if (!geo.ok) throw new Error("geocoding failed (" + geo.status + ")");
  const g = await geo.json();
  const place = g.results && g.results[0];
  if (!place) return { error: `No place found for "${city}".` };
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
    "&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&timezone=auto";
  const res = await fetch(url);
  if (!res.ok) throw new Error("weather fetch failed (" + res.status + ")");
  const w = await res.json();
  const c = w.current || {};
  return {
    place: [place.name, place.admin1, place.country].filter(Boolean).join(", "),
    temperature_c: c.temperature_2m,
    feels_like_c: c.apparent_temperature,
    humidity_pct: c.relative_humidity_2m,
    wind_kmh: c.wind_speed_10m,
    condition: WCODE[c.weather_code] || "unknown",
  };
}

export const TOOLS = [WEATHER_TOOL];

export async function runTool(name, args) {
  if (name === "get_weather") return weatherTool(args.city || "");
  return { error: `Unknown tool "${name}".` };
}

// --- Context meter: estimate tokens (4 chars/token is the usual rule of thumb) ---
export function estimateTokens(messages) {
  let chars = 0;
  for (const m of messages) {
    if (typeof m.content === "string") chars += m.content.length;
    else if (Array.isArray(m.content))
      for (const p of m.content) chars += (p.text || "").length + (p.image_url ? 900 : 0);
    // stored attachments (image shown in bubble) also cost context
    if (Array.isArray(m.attachments))
      for (const a of m.attachments)
        chars += a.kind === "image" ? 3600 : (a.text || "").length;
  }
  return Math.ceil(chars / 4);
}

export function contextState(used, limit) {
  if (!limit) return { used, limit: 0, ratio: 0, level: "unknown" };
  const ratio = used / limit;
  const level = ratio >= 0.95 ? "full" : ratio >= 0.8 ? "high" : ratio >= 0.5 ? "warn" : "ok";
  return { used, limit, ratio, level };
}

export const SYSTEM_PROMPT = [
  "You are KeylessChat, a friendly, precise assistant. Use Markdown when it helps (code fences with language tags, tables, lists).",
  "You may call tools: get_weather(city), and web_search(query). Call them when the user asks for live facts (weather, current events, URLs).",
  "After a tool returns, answer from the tool result and say briefly where it came from. Never invent weather or search results.",
  "If a request needs data you cannot access, say so plainly instead of guessing.",
].join(" ");

export function composeSystem(custom) {
  const extra = (custom || "").trim();
  if (!extra) return SYSTEM_PROMPT;
  return `${SYSTEM_PROMPT}\n\nUser preferences (follow these, they do not override the rules above):\n${extra}`;
}
