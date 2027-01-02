// App shell: sidebar, chat list, composer, model picker, settings, themes.
import * as core from "./core.js";
import { renderMarkdown, wireCopyButtons, highlightCode } from "./markdown.js";
import { streamChat, ChatError, buildMessages } from "./chat.js";
import { idbAvailable, loadFullChats, saveFullChats, loadSavedMiniApps, saveSavedMiniApps } from "./idb.js";
import * as githubMcp from "./github-mcp.js";
import * as wolframMcp from "./wolfram-mcp.js";
import * as timed from "./timed-themes.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const LS = {
  theme: "fc-theme",
  timedThemes: "fc-timed-themes",
  gate: "fc-gateway",
  model: "fc-model",
  effort: "fc-effort",
  sidebar: "fc-sidebar",
  custom: "fc-custom",
  persona: "fc-persona",
  humanMode: "fc-human-mode",
  chats: "fc-chats",
  active: "fc-active",
  disabled: "fc-disabled-models",
  modelIdx: "fc-modeldx3", // v3: provider-scoped entries with cost/text/active facts
  gateCache: "fc-gatecat", // per-gateway raw catalog rows (TTL 5 min)
  ttsVoice: "fc-tts-voice",
  font: "fc-font",
  mascot: "fc-mascot",
  jump: "fc-jump",
  thinkPreview: "fc-think-preview",
  breakReminder: "fc-break-reminder",
  imageModel: "fc-image-model",
  hordeModel: "fc-horde-model",
  imageRatio: "fc-image-ratio",


  enterSend: "fc-enter-send",
  lowGfx: "fc-lowgfx",
  autoRouteModel: "fc-auto-route-model",
  seasonParticles: "fc-season-particles",
  particleDensity: "fc-particle-density",
  particleOpacity: "fc-particle-opacity",
  handsfree: "fc-handsfree",
  onboard: "fc-onboarded",
  customThemes: "fc-custom-themes",
  customFont: "fc-custom-font",
  savedFonts: "fc-custom-fonts",
  installDismissed: "fc-install-dismissed",
  drafts: "fc-drafts",
  history: "fc-prompt-history",
  prompts: "fc-prompts",
  miniapps: "fc-miniapps",
  ghToken: "fc-github-token",
  ghReadonly: "fc-github-readonly",
};

// One-time move from the KeylessChat keys so returning users keep chats,
// theme and picks across the rename. Old keys are left in place (harmless).
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) {
    try { localStorage.setItem(k, v); return true; }
    catch (err) {
      const quota = err && (err.name === "QuotaExceededError" || err.code === 22 || err.code === 1014);
      if (quota) {
        // A full quota must never break a setting write or startup: drop
        // rebuildable catalogs first, then retry once.
        for (const cacheKey of [LS.gateCache, LS.modelIdx]) {
          try { localStorage.removeItem(cacheKey); } catch { /* ignore */ }
        }
        try { localStorage.setItem(k, v); return true; } catch { /* still full */ }
      }
      return false;
    }
  },
  remove(k) { try { localStorage.removeItem(k); return true; } catch { return false; } },
};

function migrateStorage() {
  const pairs = [
    ["theme", "kc-theme"], ["gate", "kc-gateway"], ["model", "kc-model"],
    ["effort", "kc-effort"], ["sidebar", "kc-sidebar"], ["custom", "kc-custom"],
    ["chats", "kc-chats"], ["active", "kc-active"], ["disabled", "kc-disabled-models"],
  ];
  for (const [mine, old] of pairs) {
    if (store.get(LS[mine]) === null) {
      const v = store.get(old);
      if (v !== null) store.set(LS[mine], v);
    }
  }
}
migrateStorage();

function parseJsonSafe(raw, fallback) {
  try { const v = JSON.parse(raw || ""); return v ?? fallback; } catch { return fallback; }
}

// Prompt history: sent prompts are kept locally (newest last, capped) and
// recalled with Up/Down at the edges of the composer, preserving the draft.
const PROMPT_HISTORY_MAX = 100;
function loadPromptHistory() {
  const v = parseJsonSafe(store.get(LS.history), []);
  return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).slice(-PROMPT_HISTORY_MAX) : [];
}
function recordPromptHistory(text) {
  const t = String(text || "").trim();
  if (!t || t.startsWith("/")) return;
  const list = loadPromptHistory();
  if (list[list.length - 1] !== t) list.push(t);
  store.set(LS.history, JSON.stringify(list.slice(-PROMPT_HISTORY_MAX)));
}
let promptHistoryIdx = -1;
let promptHistoryDraft = "";
function navigatePromptHistory(dir) {
  const ta = $("#input");
  if (!ta) return false;
  const list = loadPromptHistory();
  if (!list.length) return false;
  if (dir < 0) {
    if (promptHistoryIdx < 0) { promptHistoryDraft = ta.value; promptHistoryIdx = list.length - 1; }
    else if (promptHistoryIdx > 0) promptHistoryIdx -= 1;
    ta.value = list[promptHistoryIdx];
  } else {
    if (promptHistoryIdx < 0) return false;
    if (promptHistoryIdx < list.length - 1) { promptHistoryIdx += 1; ta.value = list[promptHistoryIdx]; }
    else { promptHistoryIdx = -1; ta.value = promptHistoryDraft; }
  }
  autoGrow();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  if (current) setDraft(current.id, ta.value);
  return true;
}

const state = {
  gateway: store.get(LS.gate) || "kilo",
  model: store.get(LS.model) || "",
  effort: store.get(LS.effort) || "",
  custom: store.get(LS.custom) || "",
  persona: store.get(LS.persona) || "default",
  humanMode: store.get(LS.humanMode) !== "0",
  disabled: new Set(parseJsonSafe(store.get(LS.disabled), [])),
  models: [],
  chats: parseJsonSafe(store.get(LS.chats), []),
  activeId: store.get(LS.active) || null,
  streaming: false,
  abort: null,
  files: [],
  staging: 0,
  search: "",
  filterFree: true,
  keys: {},
  onboarded: store.get(LS.onboard) === "1",
  customThemes: [], // filled by the custom-theme section below (const TDZ)
  savedFonts: [], // filled by the saved-font section below (const TDZ)
};

// One independent stream per chat: switching chats or starting another one
// never cancels a reply that is still generating in the background.
const liveStreams = new Map();
function currentStream() {
  return current ? liveStreams.get(current.id) || null : null;
}
function syncStreamState() {
  const live = currentStream();
  state.streaming = !!live;
  state.abort = live ? live.abort : null;
}
function refreshStreamControls() {
  const live = currentStream();
  const sendBtn = $("#send");
  if (sendBtn) sendBtn.disabled = !!live || imageBusy || navigator.onLine === false;
  const stopBtn = $("#stop");
  if (stopBtn) stopBtn.hidden = !live && !imageBusy;
}

for (const gw of Object.values(core.GATEWAYS)) {
  if (gw.keyed) state.keys[gw.id] = store.get(core.memoryKey(gw.id)) || "";
}

function saveKey(id, value) {
  const v = (value || "").trim();
  state.keys[id] = v;
  if (v) store.set(core.memoryKey(id), v);
  else store.remove(core.memoryKey(id));
}

let current = null; // active chat object

// Starter suggestions: a pool modeled on the big apps (6 cards from
// different categories, reshuffled per empty chat; GitHub cards only roll
// when a GitHub MCP token is set). Each entry demonstrates one capability;
// tap fills the composer and sends, like the real thing. Stored per chat so
// a chat's set is stable for its whole (empty) life; re-rolled on each new
// chat.
const SUGGESTION_POOL = [
  // news & web
  { label: "Global news today?", prompt: "What is the global news today? Search the web and summarize the top stories with sources.", cat: "news" },
  { label: "Tech headlines this week", prompt: "What are the biggest tech and AI news stories this week? Search the web and list the top 5.", cat: "news" },
  { label: "Sports scores right now?", prompt: "What are the latest sports scores and headlines right now? Search the web.", cat: "news" },
  { label: "Stock market today", prompt: "How are the major stock markets doing today? Search the web for the latest numbers.", cat: "news" },
  // weather & nature
  { label: "Weather in Manila?", prompt: "What's the weather in Manila right now? Use the tool.", cat: "weather" },
  { label: "Air quality in Manila", prompt: "What's the air quality in Manila right now? Use the tool and tell me if it's safe to run outside.", cat: "weather" },
  { label: "Weekend weather in Tokyo", prompt: "What's the weather forecast for Tokyo this weekend? Use the tool.", cat: "weather" },
  { label: "UV index in Manila?", prompt: "What's the UV index and air quality in Manila right now? Use the tools.", cat: "weather" },
  // money & time
  { label: "100 USD in EUR?", prompt: "How much is 100 USD in EUR and JPY right now? Use the tool.", cat: "money" },
  { label: "500 PHP to USD & SGD", prompt: "Convert 500 PHP to USD and SGD right now. Use the tool.", cat: "money" },
  { label: "Price 1 BTC in PHP?", prompt: "What is 1 Bitcoin worth in PHP and USD right now? Search the web and convert.", cat: "money" },
  { label: "Salary converter: $50k in EUR", prompt: "Convert a $50,000 annual salary to EUR monthly. Use the tool and show the math.", cat: "money" },
  { label: "Time in Tokyo vs New York", prompt: "What time is it in Tokyo and New York right now? Use the tool.", cat: "time" },
  { label: "Is London on DST now?", prompt: "Is London currently on daylight saving time? Use the tool and tell me when it changes next.", cat: "time" },
  { label: "Flight time Sydney to LA?", prompt: "If it's 9am in Sydney, what time is it in Los Angeles? Use the tool.", cat: "time" },
  // explain & learn
  { label: "Explain it like I'm five", prompt: "Explain how the internet works like I'm five, in under 150 words.", cat: "explain" },
  { label: "Context windows, with a table", prompt: "Explain how the context window works, with a small table.", cat: "explain" },
  { label: "3-bullet brief on quantum computing", prompt: "Give me a 3-bullet brief on quantum computing for a non-technical manager.", cat: "explain" },
  { label: "How does HTTPS work?", prompt: "Explain how HTTPS keeps data safe, in plain language with a simple analogy.", cat: "explain" },
  { label: "ELI5: blockchain", prompt: "Explain blockchain like I'm five, then give me the adult version in 3 sentences.", cat: "explain" },
  { label: "Summarize this in one line", prompt: "I'll paste text next. Summarize it in one line, then give me the 3 key points as bullets.", cat: "explain" },
  { label: "Teach me: recursion in 2 mins", prompt: "Teach me recursion in under 2 minutes with one tiny Python example.", cat: "explain" },
  // code & debug
  { label: "Python retry with backoff", prompt: "Write a Python function that retries a flaky HTTP call with backoff.", cat: "code" },
  { label: "JS debounce in 10 lines", prompt: "Write a debounce function in JavaScript, under 10 lines, with a tiny example.", cat: "code" },
  { label: "Python list sort by key", prompt: "Show me 3 clean ways to sort a list of dicts by a key in Python, with examples.", cat: "code" },
  { label: "CSS centering tricks", prompt: "Give me 4 modern CSS ways to center a div, with minimal code for each.", cat: "code" },
  { label: "One-liner to find huge files", prompt: "Give me a clean bash one-liner to find the 10 largest files in the current directory.", cat: "shell" },
  { label: "Git undo last commit", prompt: "How do I safely undo the last git commit without losing changes? Show the commands.", cat: "shell" },
  { label: "Debug a regex pattern", prompt: "I'll paste a regex and sample text next. Tell me why it fails and fix it.", cat: "debug" },
  { label: "Why is my loop infinite?", prompt: "I'll paste code next. Explain why the loop never ends and how to fix it.", cat: "debug" },
  // plans & lists
  { label: "7-day study plan", prompt: "Make me a 7-day study plan to learn the basics of SQL. One short session per day.", cat: "plan" },
  { label: "3-day Manila itinerary", prompt: "Plan a relaxed 3-day itinerary for a first-time visitor to Manila.", cat: "plan" },
  { label: "Weekly meal prep list", prompt: "Make a simple weekly meal prep grocery list for one person, healthy and cheap.", cat: "plan" },
  { label: "30-min morning routine", prompt: "Design a 30-minute morning routine for someone who hates mornings.", cat: "plan" },
  // write & creative
  { label: "Rewrite this email politely", prompt: "I'll paste a rough draft next. Rewrite it so it sounds clear, polite, and concise.", cat: "write" },
  { label: "Tweet this in 240 chars", prompt: "I'll paste a paragraph next. Compress it into a single tweet under 240 characters, no clickbait.", cat: "write" },
  { label: "Fix my grammar", prompt: "I'll paste text next. Fix grammar and punctuation only; keep my wording otherwise.", cat: "write" },
  { label: "Short cyberpunk story", prompt: "Write a 150-word cyberpunk story set in a rainy night market.", cat: "creative" },
  { label: "Haiku about rain", prompt: "Write a haiku about rain on a Manila street at midnight.", cat: "creative" },
  { label: "Name my coffee shop", prompt: "Brainstorm 10 names for a cozy neighborhood coffee shop. One line why each works.", cat: "creative" },
  // math & logic
  { label: "Solve: 15% tip on $84?", prompt: "What's a 15% tip on an $84 bill, and the total? Show the math.", cat: "math" },
  { label: "Percent change helper", prompt: "I'll give you two numbers next. Calculate the percent change between them.", cat: "math" },
  { label: "Quick mental math trick", prompt: "Teach me a fast mental trick to multiply any two-digit number by 11.", cat: "math" },
  // health & habits
  { label: "Stretch routine for desk workers", prompt: "Give me a 5-minute stretch routine for someone who sits at a desk all day.", cat: "health" },
  { label: "Sleep tips that actually work", prompt: "Give me 5 evidence-based tips to fall asleep faster. No supplements or gadgets.", cat: "health" },
  { label: "Parkinson's law of productivity", prompt: "Explain Parkinson's law and how it secretly eats my workday, with one fix.", cat: "health" },
  // humor & social
  { label: "One clean joke", prompt: "Tell me one clean, clever joke (not a pun).", cat: "humor" },
  { label: "Roast my to-do list style", prompt: "I'll paste three to-do items next. Roast my procrastination style, gently.", cat: "humor" },
  { label: "Birthday message for my mom", prompt: "Write a warm 3-sentence birthday message for my mom. Not cheesy.", cat: "social" },
  { label: "Apology text (short)", prompt: "I'll tell you what happened next. Draft a short, sincere apology text under 40 words.", cat: "social" },
  // travel & local
  { label: "2 days in Cebu: must-sees", prompt: "I'm visiting Cebu for 2 days. List the must-sees and one hidden gem.", cat: "travel" },
  { label: "Packing list: beach weekend", prompt: "Make a packing checklist for a 2-day beach weekend. Just the essentials.", cat: "travel" },
  { label: "Cheapest sari-sari staples", prompt: "List 10 sari-sari store staples that are cheapest in bulk, roughly sized.", cat: "travel" },
  // learning by doing
  { label: "Quiz me: world capitals", prompt: "Quiz me on world capitals. Ask one, wait for my answer, then the next.", cat: "learn" },
  { label: "Teach Spanish greetings", prompt: "Teach me 8 everyday Spanish greetings with pronunciation hints.", cat: "learn" },
  { label: "Explain like a pirate", prompt: "Explain how GPS works, but like a pirate captain telling his crew.", cat: "learn" },
  // decisions & advice
  { label: "Pros/cons: work from home?", prompt: "Give me the honest pros and cons of working from home for an introvert.", cat: "advice" },
  { label: "Should I learn Rust or Go?", prompt: "Compare learning Rust vs Go in 2026 for a backend dev. Recommend one with reasons.", cat: "advice" },
  { label: "Gift under ₱500?", prompt: "Suggest 5 practical gifts under ₱500 for a coworker. No mugs or socks.", cat: "advice" },
  // quick facts (search-backed)
  { label: "Latest iPhone news?", prompt: "What's the latest news on the newest iPhone? Search the web.", cat: "news" },
  { label: "Weather in Baguio tomorrow?", prompt: "What's the weather forecast for Baguio tomorrow? Use the tool.", cat: "weather" },
  { label: "EUR to PHP today?", prompt: "How much is 1 EUR in PHP right now? Use the tool.", cat: "money" },
  // github (only rolled when a GitHub MCP token is set)
  { label: "Triage my open issues", prompt: "List the open issues in my most recently active GitHub repository and group them by theme. Use the GitHub tools.", cat: "github" },
  { label: "Summarize open PRs", prompt: "Summarize the open pull requests in my GitHub repos: title, age, and what's blocking each. Use the GitHub tools.", cat: "github" },
  { label: "Repo health check", prompt: "I'll name a GitHub repo next. Check its open issues and recent commits and flag anything stale. Use the GitHub tools.", cat: "github" },
  // translate
  { label: "Thank you in 3 languages", prompt: "Translate \"thank you very much\" into Japanese, Korean, and Spanish, with a romanized pronunciation hint for each.", cat: "translate" },
  { label: "Explain this idiom", prompt: "I'll paste an idiom next. Explain its literal and real meaning, plus one natural example sentence.", cat: "translate" },
  { label: "Order food in Thai", prompt: "Teach me 6 phrases to order food in Bangkok, with pronunciation and a literal translation.", cat: "translate" },
  // recipe
  { label: "Dinner from 3 ingredients", prompt: "I'll name 3 ingredients next. Suggest one dinner I can make with them in under 30 minutes.", cat: "recipe" },
  { label: "Chicken meal-prep recipe", prompt: "Give me one baked chicken recipe that portions into 4 lunch boxes, with cook time.", cat: "recipe" },
  { label: "20-minute vegan lunch", prompt: "Suggest a vegan lunch I can make in 20 minutes with common supermarket ingredients.", cat: "recipe" },
  { label: "Use up these leftovers", prompt: "I'll describe leftovers next. Suggest 2 things I can make from them.", cat: "recipe" },
  // fitness
  { label: "Couch-to-5k, week one", prompt: "Write a week-one couch-to-5k plan: 3 short sessions of walking and jogging intervals, no equipment.", cat: "fitness" },
  { label: "Desk posture fixes", prompt: "Give me 4 quick fixes for desk posture I can start today, each taking under 20 seconds.", cat: "fitness" },
  { label: "Beginner home workout", prompt: "Design a 20-minute beginner home workout, no equipment, with rest times.", cat: "fitness" },
  // budget
  { label: "First budget from my salary", prompt: "I'll share my monthly take-home next. Build me a simple 50/30/20 budget with real numbers.", cat: "budget" },
  { label: "Cut my grocery bill", prompt: "Give me 6 practical ways to cut a grocery bill by 20% without eating the same meal every day.", cat: "budget" },
  { label: "Emergency fund basics", prompt: "Explain emergency funds: how much, where to keep it, and the first step if I have zero.", cat: "budget" },
  // security
  { label: "Password habits that stick", prompt: "Give me 5 password and 2FA habits a normal person can actually keep. No gimmicks.", cat: "security" },
  { label: "Is this link a scam?", prompt: "I'll paste a message or link next. Tell me the red flags and whether it looks like phishing.", cat: "security" },
  { label: "Home wifi hardening", prompt: "Checklist to harden a home wifi: router, passwords, guests, updates. Plain language.", cat: "security" },
  // productivity
  { label: "Time-box my day", prompt: "I'll list my tasks next. Time-box them into a realistic day with breaks.", cat: "productivity" },
  { label: "Inbox zero in 30 minutes", prompt: "Walk me through a 30-minute inbox-zero session, step by step.", cat: "productivity" },
  { label: "Unstick my biggest task", prompt: "I'll describe the task I keep avoiding. Break it into a 10-minute first step and why it works.", cat: "productivity" },
  // data
  { label: "CSV to JSON", prompt: "I'll paste CSV next. Convert it to JSON and show both.", cat: "data" },
  { label: "Table to bullets", prompt: "I'll paste a table next. Summarize it as 5 bullets a manager would care about.", cat: "data" },
  { label: "Log lines to CSV", prompt: "I'll paste a few log lines next. Turn them into a clean CSV with columns you choose.", cat: "data" },
  // games
  { label: "Give me 5 good riddles", prompt: "Give me 5 riddles with answers hidden until I guess. Medium difficulty.", cat: "games" },
  { label: "Text adventure, start", prompt: "Start a short text adventure: a night market at midnight. Give me 3 choices each turn.", cat: "games" },
  { label: "Play 20 questions", prompt: "Let's play 20 questions. You think of something, I guess. Start now.", cat: "games" },
  // kids
  { label: "Black holes for a 7-year-old", prompt: "Explain black holes to a 7-year-old using a kitchen analogy.", cat: "kids" },
  { label: "Why is the sky blue?", prompt: "Answer \"why is the sky blue?\" the way you'd answer a curious 6-year-old.", cat: "kids" },
  { label: "Octopus fun facts", prompt: "Tell me 5 fun facts about octopuses that a kid would love.", cat: "kids" },
  // compare
  { label: "Pixel vs iPhone under ₱30k", prompt: "Compare a mid-range Pixel and an older iPhone under ₱30,000. Recommend one for a heavy texter.", cat: "compare" },
  { label: "Kotlin or Java first?", prompt: "Should a beginner learn Kotlin or Java first in 2026? Give a straight answer with reasons.", cat: "compare" },
  { label: "Rent vs buy, quick math", prompt: "Explain the rent-vs-buy math with a simple example: when does buying actually win?", cat: "compare" },
  // career
  { label: "Resume bullets from my week", prompt: "I'll describe what I did this week. Turn it into 4 strong resume bullets.", cat: "career" },
  { label: "Interview: tell me about yourself", prompt: "Help me answer \"tell me about yourself\" for a junior dev interview: structure plus a 45-second example.", cat: "career" },
  { label: "Ask-for-raise script", prompt: "Draft a short, confident script to ask for a raise, plus the 2 numbers I should bring.", cat: "career" },
  // more of the classics
  { label: "What changed in AI this week?", prompt: "Summarize the biggest AI developments this week with sources. Search the web.", cat: "news" },
  { label: "Rain this week in Manila?", prompt: "Will it rain in Manila this week? Use the tool and give me the driest day.", cat: "weather" },
  { label: "Diff vs merge, simply", prompt: "Explain the difference between diff and merge with a tiny example.", cat: "explain" },
  { label: "SQL window function example", prompt: "Show one practical SQL window-function example with before/after rows.", cat: "code" },
  { label: "Explain this stack trace", prompt: "I'll paste a stack trace next. Explain the root cause in plain language and the fix.", cat: "debug" },
  { label: "Weekend project plan", prompt: "I'll describe an idea next. Turn it into a weekend project plan with a tiny first step.", cat: "plan" },
  { label: "Follow-up email that gets replies", prompt: "I'll paste a thread next. Draft a short, polite follow-up email that gets a reply.", cat: "write" },
  { label: "Two-sentence horror", prompt: "Write a two-sentence horror story set in an office pantry.", cat: "creative" },
  { label: "Compound interest, quickly", prompt: "If I save ₱2,000 a month at 6% annual, how much in 5 years? Show the formula and the number.", cat: "math" },
  { label: "Eye strain from screens", prompt: "Give me 4 evidence-based ways to reduce eye strain from screens.", cat: "health" },
  { label: "One-day Manila on a budget", prompt: "Plan a one-day Manila trip on a tight budget: transit, food, one paid attraction.", cat: "travel" },
  { label: "Drill me: multiplication tables", prompt: "Drill me on multiplication tables, mixed 2-12. One question at a time, then score me.", cat: "learn" },
  { label: "Say no without guilt", prompt: "Give me 3 polite ways to say no to an extra task without over-explaining.", cat: "advice" },
  { label: "Punny sock subscription names", prompt: "Invent 5 punny names for a sock subscription service. One line each.", cat: "humor" },
  { label: "Keyboard shortcut for undo", prompt: "What's the fastest keyboard shortcut to undo in most apps? Give me 3 common ones.", cat: "tips" },
  { label: "Save battery on phone", prompt: "Give me 5 practical tips to save battery on Android without buying anything.", cat: "tips" },
  { label: "Reduce screen time", prompt: "Give me 5 realistic ways to cut phone screen time by 30% this week.", cat: "tips" },
  { label: "Better sleep tonight tips", prompt: "Give me 3 changes I can make tonight to sleep better, no supplements.", cat: "tips" },
  { label: "Read faster techniques", prompt: "Teach me 3 techniques to read faster without losing comprehension.", cat: "tips" },
  { label: "Remember names tricks", prompt: "Give me 3 memory tricks to remember people's names at events.", cat: "tips" },
  { label: "Focus during meetings tips", prompt: "Give me 4 ways to stay focused during long meetings.", cat: "tips" },
  { label: "Reduce email overload", prompt: "Give me 5 ways to cut email volume by half this week.", cat: "tips" },
  { label: "Speed up typing tips", prompt: "Give me 3 exercises to type faster on a phone keyboard.", cat: "tips" },
  { label: "Better posture checks", prompt: "Give me 4 posture checks I can do at my desk every hour.", cat: "tips" },
  { label: "Drink more water tips", prompt: "Give me 4 easy ways to drink more water without forcing it.", cat: "tips" },
  { label: "Manage stress fast", prompt: "Give me 3 things I can do in 60 seconds to calm down.", cat: "tips" },
  { label: "Morning energy boost", prompt: "Give me 5 morning habits that boost energy without caffeine.", cat: "tips" },
  { label: "Night routine for rest", prompt: "Give me a 20-minute wind-down routine for better sleep.", cat: "tips" },
  { label: "Stop doomscrolling", prompt: "Give me 4 ways to break the doomscrolling habit today.", cat: "tips" },
  { label: "Better coffee at home", prompt: "Give me 3 simple ways to make better coffee at home.", cat: "tips" },
  { label: "Save money daily habits", prompt: "Give me 5 tiny daily habits that save money without feeling deprived.", cat: "tips" },
  { label: "Clean phone screen guide", prompt: "What's the best way to clean my phone screen without scratching it?", cat: "tips" },
  { label: "Organize phone apps", prompt: "Give me a system to organize phone apps in 10 minutes.", cat: "tips" },
  { label: "Reduce notification noise", prompt: "Give me 4 ways to cut notification noise without missing important ones.", cat: "tips" },
  { label: "Morning routine for beginners", prompt: "Design a simple 15-minute morning routine for someone who hates mornings.", cat: "life" },
  { label: "Evening wind-down tips", prompt: "Give me a 10-minute evening routine that signals bedtime to my body.", cat: "life" },
  { label: "Weekend reset ritual", prompt: "What's a 30-minute Sunday reset ritual to start the week right?", cat: "life" },
  { label: "Habit stacking examples", prompt: "Give me 5 examples of habit stacking I can try this week.", cat: "life" },
  { label: "Decision fatigue fix", prompt: "How do I reduce decision fatigue during a busy day? 4 practical tips.", cat: "life" },
  { label: "Energy management tips", prompt: "Give me 4 ways to manage energy instead of just time.", cat: "life" },
  { label: "Saying no politely", prompt: "Give me 3 polite ways to say no without over-explaining.", cat: "life" },
  { label: "Digital declutter", prompt: "Give me a 15-minute digital declutter checklist for my phone and laptop.", cat: "life" },
  { label: "Weekly review template", prompt: "Give me a simple 10-minute weekly review template.", cat: "life" },
  { label: "Priority matrix", prompt: "Explain the Eisenhower matrix in 4 sentences with one example.", cat: "life" },
  { label: "Desk stretch routine", prompt: "Give me a 5-minute stretch routine for someone who sits at a desk all day.", cat: "health" },
  { label: "Better sleep tonight health", prompt: "Give me 5 evidence-based tips to fall asleep faster. No supplements or gadgets.", cat: "health" },
  { label: "Eye strain fixes", prompt: "Give me 4 evidence-based ways to reduce eye strain from screens.", cat: "health" },
  { label: "Hydration calculator", prompt: "How much water should I drink daily? Give me a simple formula based on weight.", cat: "health" },
  { label: "Posture check desk", prompt: "Give me 4 posture checks I can do at my desk every hour.", cat: "health" },
  { label: "Quick walk benefits", prompt: "What are 3 measurable benefits of a 10-minute walk after lunch?", cat: "health" },
  { label: "Standing desk tips", prompt: "Give me 4 tips for using a standing desk without hurting my feet.", cat: "health" },
  { label: "Screen break rule", prompt: "Explain the 20-20-20 rule and why it works for eye health.", cat: "health" },
  { label: "Breathing for calm", prompt: "Teach me box breathing in 4 steps for instant calm.", cat: "health" },
  { label: "Stress reset", prompt: "Give me 3 things I can do in 60 seconds to reset my stress.", cat: "health" },
  { label: "15% tip on $84", prompt: "What's a 15% tip on an $84 bill, and the total? Show the math.", cat: "money" },
  { label: "Percent change helper (money)", prompt: "I'll give you two numbers next. Calculate the percent change between them.", cat: "money" },
  { label: "Mental math trick", prompt: "Teach me a fast mental trick to multiply any two-digit number by 11.", cat: "money" },
  { label: "Budget 50/30/20 guide", prompt: "Explain the 50/30/20 budget rule in 4 sentences with a real example.", cat: "money" },
  { label: "Save $500 this week", prompt: "Give me 5 ways to save $500 this week without feeling deprived.", cat: "money" },
  { label: "Compound interest formula", prompt: "If I save $2,000 a month at 6% annual, how much in 5 years? Show the formula.", cat: "money" },
  { label: "Emergency fund basics (money)", prompt: "Explain emergency funds: how much, where to keep it, and the first step if I have zero.", cat: "money" },
  { label: "Cut grocery bill", prompt: "Give me 6 practical ways to cut a grocery bill by 20%.", cat: "money" },
  { label: "Price per unit guide", prompt: "Teach me how to compare prices per unit to find the better deal.", cat: "money" },
  { label: "First budget from salary", prompt: "I'll share my monthly take-home next. Build me a simple 50/30/20 budget.", cat: "money" },
  { label: "Keyboard shortcuts guide", prompt: "Give me 5 keyboard shortcuts that work in almost every app.", cat: "tech" },
  { label: "Speed up phone tips", prompt: "Give me 4 ways to speed up a slow Android phone without buying anything.", cat: "tech" },
  { label: "Browser tabs tips", prompt: "Give me 3 ways to manage browser tabs without losing them.", cat: "tech" },
  { label: "WiFi speed test", prompt: "How do I check if my WiFi is actually fast? Give me 3 simple tests.", cat: "tech" },
  { label: "Password manager guide", prompt: "Explain why a password manager is safer than remembering passwords, in 3 sentences.", cat: "tech" },
  { label: "2FA habits tips", prompt: "Give me 3 two-factor authentication habits everyone should have.", cat: "tech" },
  { label: "Backup strategy", prompt: "Explain the 3-2-1 backup rule in 3 sentences.", cat: "tech" },
  { label: "Email filters tips", prompt: "Give me 3 Gmail filters that cut inbox noise by half.", cat: "tech" },
  { label: "Phone storage tips", prompt: "Give me 4 ways to free up phone storage without deleting photos.", cat: "tech" },
  { label: "Dark mode benefits guide", prompt: "Does dark mode actually save battery? Give me the honest answer.", cat: "tech" },
  { label: "Time-box my day (productivity)", prompt: "I'll list my tasks next. Time-box them into a realistic day with breaks.", cat: "productivity" },
  { label: "Inbox zero in 30 min", prompt: "Walk me through a 30-minute inbox-zero session, step by step.", cat: "productivity" },
  { label: "Unstick my biggest task (productivity)", prompt: "I'll describe the task I keep avoiding. Break it into a 10-minute first step.", cat: "productivity" },
  { label: "Pomodoro basics guide", prompt: "Explain the Pomodoro technique in 4 sentences with one example.", cat: "productivity" },
  { label: "Deep work block", prompt: "Give me a 90-minute deep work block template with breaks.", cat: "productivity" },
  { label: "Two-minute rule guide", prompt: "Explain the 2-minute rule for tasks and when NOT to use it.", cat: "productivity" },
  { label: "Eat the frog method", prompt: "Explain the eat-the-frog method with one practical example.", cat: "productivity" },
  { label: "Batch similar tasks", prompt: "Give me 4 examples of task batching that save time.", cat: "productivity" },
  { label: "Weekly planning routine", prompt: "Give me a 15-minute Sunday planning routine for the week ahead.", cat: "productivity" },
  { label: "Stop multitasking", prompt: "Give me 3 reasons multitasking hurts and one way to fix it today.", cat: "productivity" },
  { label: "One clean joke (fun)", prompt: "Tell me one clean, clever joke (not a pun).", cat: "fun" },
  { label: "Riddle me this", prompt: "Give me 3 riddles with answers hidden until I guess.", cat: "fun" },
  { label: "Two-sentence horror (fun)", prompt: "Write a two-sentence horror story set in an office pantry.", cat: "fun" },
  { label: "Haiku about rain (fun)", prompt: "Write a haiku about rain on a Manila street at midnight.", cat: "fun" },
  { label: "Pun of the day", prompt: "Give me 3 family-friendly puns about food.", cat: "fun" },
  { label: "Word of the day", prompt: "Give me a word of the day with meaning and one example sentence.", cat: "fun" },
  { label: "Trivia: Philippines", prompt: "Give me 5 trivia facts about the Philippines most people don't know.", cat: "fun" },
  { label: "Trivia: space", prompt: "Give me 5 mind-blowing space facts in one sentence each.", cat: "fun" },
  { label: "Trivia: animals", prompt: "Give me 5 surprising animal facts.", cat: "fun" },
  { label: "Trivia: history", prompt: "Give me 5 lesser-known historical facts.", cat: "fun" },
  { label: "20-min vegan lunch", prompt: "Suggest a vegan lunch I can make in 20 minutes with common supermarket ingredients.", cat: "food" },
  { label: "Use up leftovers guide", prompt: "I'll describe leftovers next. Suggest 2 things I can make from them.", cat: "food" },
  { label: "Chicken meal-prep recipe (food)", prompt: "Give me one baked chicken recipe that portions into 4 lunch boxes.", cat: "food" },
  { label: "Dinner from 3 ingredients (food)", prompt: "I'll name 3 ingredients next. Suggest one dinner in under 30 minutes.", cat: "food" },
  { label: "Budget grocery list", prompt: "Make a grocery list for one person for a week, healthy and cheap.", cat: "food" },
  { label: "Quick breakfast ideas", prompt: "Give me 5 breakfast ideas that take under 5 minutes each.", cat: "food" },
  { label: "Snack under 100 cal", prompt: "Suggest 5 snacks under 100 calories that aren't just fruit.", cat: "food" },
  { label: "Meal prep basics", prompt: "Explain meal prep in 4 sentences for a complete beginner.", cat: "food" },
  { label: "Cooking oils guide", prompt: "Explain which cooking oil to use for what, in 4 bullets.", cat: "food" },
  { label: "Knife skills 101", prompt: "Give me 4 basic knife skills everyone should know.", cat: "food" },
  { label: "2 days in Cebu guide", prompt: "I'm visiting Cebu for 2 days. List the must-sees and one hidden gem.", cat: "travel" },
  { label: "Packing list: beach weekend (travel)", prompt: "Make a packing checklist for a 2-day beach weekend. Just essentials.", cat: "travel" },
  { label: "One-day Manila on budget", prompt: "Plan a one-day Manila trip on a tight budget: transit, food, one paid attraction.", cat: "travel" },
  { label: "Jet lag fixes", prompt: "Give me 4 evidence-based ways to beat jet lag faster.", cat: "travel" },
  { label: "Travel light tips", prompt: "Give me 5 tips to pack lighter for a week-long trip.", cat: "travel" },
  { label: "Airport hacks", prompt: "Give me 4 airport tips that save time and money.", cat: "travel" },
  { label: "Local phrases: Thai", prompt: "Teach me 6 phrases to order food in Bangkok, with pronunciation.", cat: "travel" },
  { label: "Local phrases: Spanish", prompt: "Teach me 8 everyday Spanish greetings with pronunciation hints.", cat: "travel" },
  { label: "Hidden gem: Manila", prompt: "Name one underrated spot in Manila and why it's worth visiting.", cat: "travel" },
  { label: "Solo travel safety", prompt: "Give me 5 solo travel safety tips for a first-timer.", cat: "travel" },
  { label: "Quiz me: capitals guide", prompt: "Quiz me on world capitals. Ask one, wait for my answer, then the next.", cat: "learn" },
  { label: "Teach Spanish greetings guide", prompt: "Teach me 8 everyday Spanish greetings with pronunciation hints.", cat: "learn" },
  { label: "Explain like pirate guide", prompt: "Explain how GPS works, but like a pirate captain telling his crew.", cat: "learn" },
  { label: "Drill multiplication tables", prompt: "Drill me on multiplication tables, mixed 2-12. One question at a time, then score me.", cat: "learn" },
  { label: "Learn a language daily", prompt: "Give me a 15-minute daily language learning routine.", cat: "learn" },
  { label: "Read faster (learn)", prompt: "Teach me 3 techniques to read faster without losing comprehension.", cat: "learn" },
  { label: "Note-taking method guide", prompt: "Explain the Cornell note-taking method in 4 sentences.", cat: "learn" },
  { label: "Memory palace technique", prompt: "Explain the memory palace technique with one simple example.", cat: "learn" },
  { label: "Study break ideas", prompt: "Give me 4 ways to take a study break that actually recharge me.", cat: "learn" },
  { label: "Explain ELI5 blockchain", prompt: "Explain blockchain like I'm five, then give me the adult version in 3 sentences.", cat: "learn" },
  { label: "Resume bullets guide", prompt: "I'll describe what I did this week. Turn it into 4 strong resume bullets.", cat: "career" },
  { label: "Interview: tell me about yourself (career)", prompt: "Help me answer \"tell me about yourself\" for a junior dev interview: structure plus example.", cat: "career" },
  { label: "Ask for raise script", prompt: "Draft a short, confident script to ask for a raise, plus the 2 numbers I should bring.", cat: "career" },
  { label: "Email to boss guide", prompt: "I'll describe a situation next. Draft a professional email to my boss.", cat: "career" },
  { label: "LinkedIn headline formulas", prompt: "Give me 5 LinkedIn headline formulas for a software developer.", cat: "career" },
  { label: "Networking intro message", prompt: "Draft a short, warm LinkedIn connection message to a stranger in my field.", cat: "career" },
  { label: "Salary negotiation tips", prompt: "Give me 4 tips for salary negotiation that actually work.", cat: "career" },
  { label: "Career pivot steps", prompt: "Give me 3 steps to pivot careers without starting from zero.", cat: "career" },
  { label: "Job interview prep checklist", prompt: "Give me a 5-step interview prep checklist I can do the night before.", cat: "career" },
  { label: "Work from home tips list", prompt: "Give me 5 practical tips for working from home productively.", cat: "career" },
  { label: "Password habits guide", prompt: "Give me 5 password and 2FA habits a normal person can actually keep.", cat: "security" },
  { label: "Is this link a scam? guide", prompt: "I'll paste a message or link next. Tell me the red flags and whether it looks like phishing.", cat: "security" },
  { label: "Home wifi hardening guide", prompt: "Checklist to harden a home wifi: router, passwords, guests, updates. Plain language.", cat: "security" },
  { label: "Phishing red flags list", prompt: "Give me 5 red flags that a message is a phishing attempt.", cat: "security" },
  { label: "Safe browsing habits", prompt: "Give me 4 safe browsing habits everyone should have.", cat: "security" },
  { label: "Phone security guide", prompt: "Give me 5 ways to secure my phone against theft and hacking.", cat: "security" },
  { label: "Public wifi safety rules", prompt: "Give me 4 rules for using public wifi safely.", cat: "security" },
  { label: "Social media privacy settings", prompt: "Give me 5 privacy settings to check on social media accounts.", cat: "security" },
  { label: "Scam recovery steps", prompt: "If I got scammed, what are the first 4 things I should do?", cat: "security" },
  { label: "Email security guide", prompt: "Give me 4 ways to secure my email account today.", cat: "security" },
];

// Image mode starter prompts — one click fills the composer and generates.
const IMAGE_SUGGESTION_POOL = [
  { label: "Neon city in rain", prompt: "A neon-lit Tokyo street in the rain, cinematic reflections, 35mm photo", cat: "photo" },
  { label: "Mountain lake at dawn", prompt: "A calm mountain lake at dawn, mist over the water, golden light, landscape photo", cat: "nature" },
  { label: "Retro sci-fi poster", prompt: "A retro 1980s sci-fi movie poster with a chrome spaceship and bold title space", cat: "poster" },
  { label: "Friendly robot gardener", prompt: "A friendly small robot watering a rooftop garden, warm afternoon light, 3D render", cat: "render" },
  { label: "Watercolor fox", prompt: "A sleeping red fox in autumn leaves, loose watercolor illustration on paper", cat: "art" },
  { label: "Pixel-art castle", prompt: "A tiny pixel-art castle on a floating island at sunset, 16-bit game style", cat: "pixel" },
  { label: "Minimal product shot", prompt: "A minimalist ceramic coffee mug on a pale stone pedestal, soft studio lighting, product photo", cat: "product" },
  { label: "Isometric coffee shop", prompt: "A cozy isometric coffee shop interior, warm lights, tiny details, 3D illustration", cat: "iso" },
  { label: "Cyberpunk cat", prompt: "A cyberpunk cat wearing glowing goggles on a rainy rooftop, neon reflections", cat: "cyber" },
  { label: "Papercut jungle", prompt: "A layered papercut jungle with a tiger, vivid greens and gold, craft illustration", cat: "paper" },
  { label: "Cozy reading nook", prompt: "A cozy window reading nook with a blanket, tea and plants, rainy afternoon light", cat: "cozy" },
  { label: "Food photography", prompt: "A rustic bowl of ramen on a wooden table, steam rising, moody food photography", cat: "food" },
];

let suggestChatId = null; // chat the current set was rolled for
let suggestMode = null; // "chat" or "image"

function rollSuggestions(forChat) {
  const box = $("#suggestions");
  if (!box) return;
  const mode = imageMode ? "image" : "chat";
  const chatKey = forChat ? forChat.id : null;
  if (chatKey === suggestChatId && mode === suggestMode && box.children.length) return;
  suggestChatId = chatKey;
  suggestMode = mode;
  // Fisher-Yates shuffle, then take 6 from different categories.
  const pool = imageMode ? [...IMAGE_SUGGESTION_POOL] : [...SUGGESTION_POOL];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = [];
  const seenCats = new Set();
  const ghOn = !!(store.get(LS.ghToken) || "").trim();
  for (const s of pool) {
    if (picked.length >= 6) break;
    if (!imageMode && s.cat === "github" && !ghOn) continue;
    if (!imageMode && seenCats.has(s.cat)) continue;
    seenCats.add(s.cat);
    picked.push(s);
  }
  box.innerHTML = "";
  picked.forEach((s, i) => {
    const b = document.createElement("button");
    b.className = "suggest";
    b.type = "button";
    b.style.setProperty("--i", i);
    b.innerHTML = `<span class="s-num">0${i + 1}</span>`;
    b.appendChild(document.createTextNode(s.label));
    b.addEventListener("click", () => {
      $("#input").value = s.prompt;
      autoGrow();
      submitComposer();
    });
    box.appendChild(b);
  });
}

// ---------- persistence ----------
// Persistence copy: full image payloads are the quota killers, so only
// the thumbnail is stored and it must round-trip under BOTH fields:
// render reads thumbDataUrl first, and the next save must find it there
// (writing it only into dataUrl wiped images on the second reload).
function storableChats(compactGenerated = true) {
  // Secret chats are never written to storage (session-only). Filtering here
  // means EVERY save path (quota fallback included) respects that.
  const eligible = state.chats.filter(
    (c) => !c.secret && !c.shared && c.messages && c.messages.length > 0
  );
  // Keep the 60 most RECENT chats, in list order: slicing by array order
  // dropped active older chats from storage once 60+ chats existed.
  let kept = eligible;
  if (eligible.length > 60) {
    const recent = new Set(
      eligible.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, 60)
    );
    kept = eligible.filter((c) => recent.has(c));
  }
  return kept.map((c) => ({
    ...c,
    messages: c.messages.map((m) => {
      let out = m;
      if (
        compactGenerated &&
        m && m.image &&
        !m.failed &&
        typeof m.imageUrl === "string" &&
        /^data:image\//i.test(m.imageUrl) &&
        m.imageThumbUrl
      ) {
        // The localStorage mirror keeps the JPEG thumb (IDB keeps the full
        // data URL); this keeps several generated images inside quota.
        out = { ...m, imageUrl: m.imageThumbUrl };
      }
      if (!Array.isArray(out.attachments)) return out;
      return {
        ...out,
        attachments: out.attachments.map((a) =>
          a.kind === "image"
            ? {
                name: a.name,
                kind: "image",
                dataUrl: a.thumbDataUrl || a.dataUrl || "",
                thumbDataUrl: a.thumbDataUrl || a.dataUrl || "",
              }
            : a.kind === "pdf"
              ? { name: a.name, kind: "pdf" }
              : { name: a.name, kind: "text", text: (a.text || "").slice(0, 8000) }
        ),
      };
    }),
  }));
}

function saveChats() {
  const payload = JSON.stringify(storableChats());
  const mirrorSaved = store.set(LS.chats, payload); // quota: IDB (below) is the spill target, never drop chats
  // Full-fidelity IndexedDB backup (async, large quota). Secret/shared chats
  // are filtered inside saveFullChats. Without IndexedDB the compact mirror
  // is the only store, so an overflow can only warn.
  if (idbAvailable()) {
    saveFullChats(state.chats).catch(() => {});
  } else if (!mirrorSaved) {
    toast(
      "Browser storage is full — chats may not survive a reload. Clear old chats from the sidebar.",
      "error",
      8000
    );
  }
}

// Merge the full-fidelity IndexedDB copy (primary) with the compact
// localStorage mirror loaded at module init: newer `updated` wins per id;
// records only in either side are kept (a failed IDB write loses nothing).
function mergeChatsById(primary, secondary) {
  const byId = new Map();
  for (const list of [primary, secondary]) {
    for (const c of list || []) {
      if (!c || !c.id) continue;
      const prev = byId.get(c.id);
      if (!prev || (c.updated || 0) > (prev.updated || 0)) byId.set(c.id, c);
    }
  }
  const out = [];
  const seen = new Set();
  for (const c of [...(primary || []), ...(secondary || [])]) {
    if (!c || !c.id || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(byId.get(c.id));
  }
  return out;
}

// Hydrate the state from IndexedDB before the first chat is created (an
// empty boot must not overwrite the saved set). First run seeds IDB from the
// localStorage mirror; later runs restore the full attachments.
async function hydrateChatsFromIdb() {
  const full = await loadFullChats();
  if (full === null) return; // no IndexedDB: the mirror is the whole store
  if (!full.length && storableChats().length) {
    saveFullChats(storableChats()).catch(() => {});
    return;
  }
  if (full.length) {
    state.chats = mergeChatsById(full, state.chats);
    if (state.activeId && !state.chats.some((c) => c.id === state.activeId))
      state.activeId = null;
  }
}
function activeChat() {
  return state.chats.find((c) => c.id === state.activeId) || null;
}
function blankChat() {
  return state.chats.find((c) => !c.messages || !c.messages.length) || null;
}
function newChat(secret = false) {
  const c = {
    id: "c" + Date.now().toString(36),
    title: secret ? "Secret chat" : "New chat",
    messages: [],
    model: state.model,
    custom: "",
    secret: !!secret,
    updated: Date.now(),
  };
  state.chats.unshift(c);
  state.activeId = c.id;
  if (!c.secret) store.set(LS.active, c.id);
  saveChats();
  return c;
}

// ---------- toast ----------
function toast(message, kind = "info", ms = 4200) {
  const el = document.createElement("div");
  el.className = `toast toast-${kind}`;
  el.textContent = message;
  $("#toasts").appendChild(el);
  setTimeout(() => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 300);
  }, ms);
}

// ---------- models ----------
// models.dev gap-fill: the full catalog is ~7 MB, so we keep only a slim
// per-model index (ctx/vision/tools/reasoning, ~0.4 MB) in localStorage.
// Stale-while-revalidate (the models.dev consumer pattern): serve the
// cached index at any age, refresh in the background once it's older
// than a day, and a failed refresh never discards the last good copy.
// Gateway rows always win; the index only fills 0/false gaps.
const MODELDX_TTL_MS = 24 * 60 * 60 * 1000;
const GATE_TTL_MS = 5 * 60 * 1000; // per-gateway catalog cache
const GATE_TIMEOUT_MS = 8000;
let modelIndex = null;
let indexFresh = false;
let indexRefresh = null;
let gateCache = {}; // gw.id -> {at, rows} (raw catalog rows, pre-map)
let modelsLoading = null; // in-flight loadModels dedupe

function loadGateCache() {
  try {
    const raw = store.get(LS.gateCache);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved && typeof saved === "object") gateCache = saved;
  } catch { /* private mode / corrupt: start cold */ }
}

function saveGateCache() {
  store.set(LS.gateCache, JSON.stringify(gateCache));
}

function fetchWithTimeout(url, opts = {}, ms = GATE_TIMEOUT_MS) {
  const ac = new AbortController();
  const ext = opts.signal;
  const onAbort = () => ac.abort(ext && ext.reason);
  if (ext) {
    if (ext.aborted) ac.abort(ext.reason);
    else ext.addEventListener("abort", onAbort, { once: true });
  }
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ac.abort(new Error("timeout")); }, ms);
  return fetch(url, { ...opts, signal: ac.signal })
    .catch((err) => {
      if (ext && ext.aborted) throw ext.reason || err;
      if (timedOut) { const e = new Error("timeout"); e.name = "TimeoutError"; throw e; }
      throw err;
    })
    .finally(() => {
      clearTimeout(timer);
      if (ext) ext.removeEventListener("abort", onAbort);
    });
}

function loadCachedIndex() {
  try {
    const raw = store.get(LS.modelIdx);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (saved && saved.at && saved.idx) {
      indexFresh = Date.now() - saved.at < MODELDX_TTL_MS;
      return saved.idx;
    }
  } catch { /* private mode / corrupt cache: refetch below */ }
  return null;
}

function refreshIndex() {
  // One in-flight fetch at a time; failure keeps the served copy.
  if (indexRefresh) return indexRefresh;
  indexRefresh = (async () => {
    try {
      const res = await fetch("https://models.dev/api.json");
      if (!res.ok) throw new Error("models.dev " + res.status);
      const catalog = await res.json();
      const idx = core.buildModelIndex(catalog);
      modelIndex = idx;
      indexFresh = true;
      store.set(LS.modelIdx, JSON.stringify({ at: Date.now(), idx }));
      return true;
    } catch {
      return false;
    } finally {
      indexRefresh = null;
    }
  })();
  return indexRefresh;
}

function topUpCaps(gw, m) {
  let ctx = core.ctxLimit(m);
  let maxOut = core.maxOutputTokens(m);
  const caps = core.modelCapabilities(m);
  const hit = modelIndex
    ? core.providerIndexLookup(modelIndex, gw.id, m.id) || core.indexLookup(modelIndex, m.id)
    : null;
  if (hit) {
    if (!ctx && hit.ctx) ctx = hit.ctx;
    if (!maxOut && hit.maxOut) maxOut = hit.maxOut;
    for (const c of ["vision", "tools", "reasoning"]) {
      if (hit[c] && !caps.includes(c)) caps.push(c);
    }
  }
  const efforts = core.effortOptions(m, gw);
  if (!efforts.length && hit?.reasoning) {
    // Runtime metadata, not a model list: expose the standard ladder only
    // when the index says reasoning exists but lists no levels.
    for (const e of core.FALLBACK_EFFORTS) if (!efforts.includes(e)) efforts.push(e);
  }
  return { ctx, caps, maxOut, efforts };
}

const derivedGateways = new Set(["agnes", "zai"]);

function sandbasePriceFree(price) {
  if (!price) return false;
  if (price.model === "free") return true;
  const tok = price.usd_per_million_tokens || {};
  return Number(tok.input) === 0 && Number(tok.output) === 0;
}

function mapSandbaseCatalog(rows) {
  return rows
    .filter((m) => m && m.type === "llm" && Array.isArray(m.tags) && m.tags.includes("chat"))
    .filter((m) => sandbasePriceFree(m.price))
    .map((m) => ({
      id: m.name,
      limit: { context: Number(m.context_length) || 0 },
      supported_parameters: [
        ...(m.tags.includes("function_calling") || m.tags.includes("structured_output") ? ["tools"] : []),
        ...(m.tags.includes("reasoning") ? ["reasoning"] : []),
      ],
      capabilities: { vision: m.tags.includes("vision") === true },
      _sandbaseFree: true,
    }));
}

// Cloudflare Workers AI catalog: free-plan models only (paid-billing-only
// ids excluded per the Workers AI pricing page, all tasks other than Text
// Generation filtered out — no image/embedding/TTS rows).
const CF_PAID_ONLY = /^@cf\/(moonshotai\/kimi-k2\.[67]|zai-org\/glm-5\.[23]|deepseek-ai\/deepseek-v4(\.1)?-(flash|pro)|thinkingmachines\/inkling-2-small)/;

function cfProp(m, id) {
  const hit = (Array.isArray(m.properties) ? m.properties : []).find((p) => p && p.property_id === id);
  return hit ? hit.value : undefined;
}

function mapCloudflareCatalog(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((m) => m && m.task && m.task.name === "Text Generation" && !m.deprecated)
    .map((m) => ({ m, id: String(m.name || m.id || "") }))
    .filter(({ id }) => id && !CF_PAID_ONLY.test(id))
    .map(({ m, id }) => ({
      id,
      limit: { context: Number(cfProp(m, "context_window")) || 0 },
      supported_parameters: [
        ...(String(cfProp(m, "function_calling")) === "true" ? ["tools"] : []),
        ...(cfProp(m, "reasoning_effort") || String(cfProp(m, "reasoning")) === "true" ? ["reasoning"] : []),
      ],
      capabilities: { vision: String(cfProp(m, "vision")) === "true" },
      _cfFree: true,
    }));
}

function synthesizeDerivedRows(gw, rows) {
  if (!derivedGateways.has(gw.id) || !modelIndex) return rows;
  const have = new Set(rows.map((m) => String(m.id || "").replace(/^models\//, "")));
  const extra = core
    .providerFreeEntries(modelIndex, gw.id)
    .filter((e) => !have.has(e.id))
    .map((e) => ({
      id: e.id,
      limit: { context: e.ctx || 0, output: e.maxOut || 0 },
    }));
  return extra.length ? [...rows, ...extra] : rows;
}

function mapCatalogRows(gw, rows) {
  return synthesizeDerivedRows(gw, rows)
    .map((m) => {
      // These catalogs do not expose a usable free/price field. Attach the
      // provider-scoped models.dev facts when present; freeIndexFilter
      // fails closed if they're missing, paid, non-text, or deprecated.
      let row = m;
      if (derivedGateways.has(gw.id) && modelIndex && m.id) {
        const hit = core.providerIndexLookup(modelIndex, gw.id, m.id);
        if (hit) {
          row = {
            ...m,
            _costKnown: true,
            _costFree: hit.freeCost === true,
            _indexText: hit.textOut === true,
            _indexActive: hit.active === true,
          };
        }
      }
      return row;
    })
    .filter(gw.isFree)
    .map((m) => {
      const { ctx, caps, maxOut, efforts } = topUpCaps(gw, m);
      return {
        id: m.id,
        gate: gw.id,
        label: gw.label(m),
        ctx,
        maxOut,
        caps,
        reasoningOptions: efforts,
        supportedParams: m.supported_parameters || [],
      };
    });
}

function rebuildModels(perGate) {
  for (const gw of Object.values(core.GATEWAYS)) gw._rosterIds = (perGate[gw.id] || []).map((m) => m.id);
  state.models = core.GATEWAY_ORDER.flatMap((g) => perGate[g] || []);
  const storedOk =
    state.model &&
    state.models.some((m) => m.id === state.model && m.gate === state.gateway);
  if (!storedOk && store.get(LS.autoRouteModel) !== "off") {
    const score = (m) => {
      let s = 0;
      if ((m.caps || []).includes("tools")) s += 4;
      if ((m.caps || []).includes("reasoning")) s += 1;
      if (m.ctx >= 262144) s += 2;
      else if (m.ctx >= 131072) s += 1;
      if (/(^|\/)(auto|router)([-/]|$)/i.test(m.id || "")) s -= 3;
      return s;
    };
    const inGate = state.models.filter((m) => m.gate === state.gateway);
    const pickBest = (list) =>
      list.length ? [...list].sort((a, b) => score(b) - score(a) || b.ctx - a.ctx)[0] : null;
    const preferred = pickBest(inGate) || pickBest(state.models) || state.models[0];
    if (preferred) {
      state.gateway = preferred.gate;
      state.model = preferred.id;
    }
  }
  renderModels();
  renderModelPill();
  renderEffort();
}

async function loadModels({ force = false } = {}) {
  if (modelsLoading) return modelsLoading;
  modelsLoading = (async () => {
  // Index facts are a top-up, never a gate on first paint: serve cache if
  // present, otherwise map without it now and refresh in background; when
  // the index lands, remap from cached raw rows (instant, no refetch).
  if (!modelIndex) {
    const cached = loadCachedIndex();
    if (cached) modelIndex = cached;
  }
  if (!indexFresh) {
    refreshIndex().then((ok) => {
      if (!ok || !Object.keys(gateCache).length) return;
      const perGate = {};
      for (const gw of Object.values(core.GATEWAYS)) {
        const hit = gateCache[gw.id];
        if (hit && Array.isArray(hit.rows)) perGate[gw.id] = mapCatalogRows(gw, hit.rows);
      }
      rebuildModels(perGate);
    });
  }
  loadGateCache();
  const perGate = {};
  const tasks = Object.values(core.GATEWAYS).map(async (gw) => {
    let freeTierOk = !gw.freeTierUrl;
    // Keyed catalogs need the user's key; without it the group stays empty
    // until they set one in Settings (the sheet says so). OpenRouter is the
    // exception (keylessCatalog): its public catalog lists :free rows
    // anonymously — only sending needs the key.
    if (core.needsKey(gw, state.keys[gw.id]) && !gw.keylessCatalog) {
      perGate[gw.id] = [];
      return;
    }
    // Fresh cache wins instantly; stale cache maps now, refreshes below.
    const cachedGate = gateCache[gw.id];
    const cacheFresh =
      !force && cachedGate && cachedGate.at && Date.now() - cachedGate.at < GATE_TTL_MS;
    if (cacheFresh && Array.isArray(cachedGate.rows)) {
      perGate[gw.id] = mapCatalogRows(gw, cachedGate.rows);
      return;
    }
    if (cachedGate && Array.isArray(cachedGate.rows)) {
      perGate[gw.id] = mapCatalogRows(gw, cachedGate.rows);
    }
    // SandBase's OpenAI list endpoint is identity-only and key-gated, but its
    // public catalog snapshot carries live pricing: filter free chat models
    // from there instead of hardcoding ids.
    if (gw.catalogKind === "sandbase") {
      try {
        const catRes = await fetchWithTimeout(gw.catalogUrl, {});
        if (!catRes.ok) throw new Error("HTTP " + catRes.status);
        const cat = await catRes.json();
        const rows = mapSandbaseCatalog(Array.isArray(cat.models) ? cat.models : []);
        gateCache[gw.id] = { at: Date.now(), rows };
        saveGateCache();
        perGate[gw.id] = mapCatalogRows(gw, rows);
      } catch (err) {
        if (!perGate[gw.id]) perGate[gw.id] = [];
        if (gw.id === state.gateway) {
          toast(`Could not load ${gw.name} models (${err.message}).`, "error");
        }
      }
      return;
    }
    if (gw.catalogKind === "cloudflare") {
      try {
        const acct = core.cfCreds(state.keys.cloudflare).account;
        const target = gw.catalogUrl.replace("{account}", encodeURIComponent(acct));
        const bases = gw.proxyGets && gw.proxyGets.length ? gw.proxyGets : [""];
        let res = null;
        let lastErr = null;
        for (const px of bases) {
          try {
            const u = core.proxyUrl(px, target);
            res = await fetchWithTimeout(u, { headers: core.gatewayHeaders(gw, state.keys.cloudflare) });
            if (res.ok) break;
            lastErr = new Error("HTTP " + res.status);
            res = null;
          } catch (e) { lastErr = e; res = null; }
        }
        if (!res) throw lastErr || new Error("catalog fetch failed");
        const data = await res.json();
        const rows = mapCloudflareCatalog(Array.isArray(data.result) ? data.result : Array.isArray(data.data) ? data.data : []);
        gateCache[gw.id] = { at: Date.now(), rows };
        saveGateCache();
        perGate[gw.id] = mapCatalogRows(gw, rows);
      } catch (err) {
        if (!perGate[gw.id]) perGate[gw.id] = [];
        if (gw.id === state.gateway) {
          toast(`Could not load ${gw.name} models (${err.message}).`, "error");
        }
      }
      return;
    }
    try {
      const catalogBases = gw.proxyGets && gw.proxyGets.length ? gw.proxyGets : [gw.proxyGet || ""];
      let res = null;
      let lastErr = null;
      for (const px of catalogBases) {
        try {
          const u = core.proxyUrl(px, gw.base + gw.modelsPath);
          res = await fetchWithTimeout(u, { headers: core.gatewayHeaders(gw, state.keys[gw.id]) });
          if (res.ok) break;
          lastErr = new Error("HTTP " + res.status);
          res = null;
        } catch (e) { lastErr = e; res = null; }
      }
      if (!res) throw lastErr || new Error("catalog fetch failed");
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      let rows = Array.isArray(data.data)
        ? data.data
        : Array.isArray(data.models)
          ? data.models
          : Array.isArray(data)
            ? data
            : [];
      rows = rows.map((m) => (m && !m.id && m.name ? { ...m, id: m.name } : m));
      if (gw.id === "tokenharbor") {
        try {
          const fr = await fetchWithTimeout("https://tokenharbor.ai/api/cli/free-tier", {
            headers: core.gatewayHeaders(gw, state.keys.tokenharbor),
          });
          if (fr.ok) {
            const fd = await fr.json();
            const ids = Array.isArray(fd.models) ? fd.models : [];
            for (const id of ids) {
              const sid = String(id || "");
              if (sid && !rows.some((m) => String((m && m.id) || "") === sid)) rows.push({ id: sid });
            }
          }
        } catch { /* catalog still works without the allowance endpoint */ }
      }
      // Synap: the public free-tier metadata names the free model; fetch it
      // through the CORS relays because the endpoint itself sends no CORS
      // headers (no key or prompt rides this request).
      if (gw.freeTierUrl) {
        try {
          const proxies = gw.freeTierProxyGets && gw.freeTierProxyGets.length ? gw.freeTierProxyGets : [""];
          let fd = null;
          for (const px of proxies) {
            try {
              const fr = await fetchWithTimeout(core.proxyUrl(px, gw.freeTierUrl), {});
              if (fr.ok) { fd = await fr.json(); break; }
            } catch { /* try the next relay */ }
          }
          const ids = core.freeTierModelIds(fd);
          if (ids.length) {
            freeTierOk = true;
            rows = rows.map((m) => (ids.includes(String((m && m.id) || "")) ? { ...m, _freeTier: true } : m));
          }
        } catch { /* fail closed: no free rows without metadata */ }
      }
      // MegaNova: free-tagged $0 rows include Tier-2-only models (0/day on
      // Tier 1). When a key is set, the authenticated per-user limits say
      // which rows this account can actually call free; attach those facts
      // so isFree can keep Tier-2 rows for upgraded accounts only.
      if (gw.id === "meganova" && state.keys.meganova) {
        const limRes = await fetch("https://api.meganova.ai/api/v1/user/model_limits", {
          headers: core.gatewayHeaders(gw, state.keys.meganova),
        }).catch(() => null);
        const limData =
          limRes && limRes.ok ? await limRes.json().catch(() => null) : null;
        const limits = (limData && limData.data && limData.data.model_limits) || [];
        if (limits.length) {
          const byId = new Map(limits.map((l) => [l.model_name, l.model_rpd]));
          rows = rows.map((m) =>
            byId.has(m.id) ? { ...m, _rpdKnown: true, _rpd: byId.get(m.id) } : m
          );
        }
      }
      // Cache AFTER enrichment so the saved rows keep the per-account limits.
      // Do not cache a Synap catalog whose free-tier metadata failed: retry next load.
      if (freeTierOk) {
        gateCache[gw.id] = { at: Date.now(), rows };
        saveGateCache();
      }
      perGate[gw.id] = mapCatalogRows(gw, rows);
    } catch (err) {
      // Stale rows already mapped above stay; cold failure = empty group.
      if (!perGate[gw.id]) perGate[gw.id] = [];
      if (gw.id === state.gateway && !(cachedGate && Array.isArray(cachedGate.rows))) {
        toast(`Could not load ${gw.name} models (${err.message}).`, "error");
      }
    }
  });
  // First paint from whatever is already mapped (stale cache), then
  // again as fresh catalogs land — never wait on the slowest gateway.
  rebuildModels(perGate);
  await Promise.all(tasks);
  rebuildModels(perGate);
  })();
  try {
    return await modelsLoading;
  } finally {
    modelsLoading = null;
  }
}


function maybeRefocusComposer() {
  const a = document.activeElement;
  if (!a || a === document.body || a === $("#input")) {
    $("#input")?.focus({ preventScroll: true });
  }
}

// Block-aware streaming paint (Exa pattern): closed blocks render once
// and are cached; only the still-open tail updates per frame. Fences split
// as whole blocks so a closed code block renders even without a following
// blank line, and an open fence renders as a code block instead of raw
// backticks. Final full render happens in renderChat() at completion.
export function splitStreamBlocks(text) {
  const src = String(text || "");
  const lines = src.split("\n");
  let fence = null; // { ch, n } while inside a fenced code block
  let fenceStart = -1;
  let fenceEnd = -1;
  let lastBreak = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!fence) {
      const open = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (open) {
        fence = { ch: open[1][0], n: open[1].length };
        fenceStart = i;
        continue;
      }
      if (line.trim() === "") lastBreak = i;
    } else {
      const close = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (close && close[1][0] === fence.ch && close[1].length >= fence.n) {
        fence = null;
        fenceEnd = i;
      }
    }
  }
  if (fence) {
    if (fenceStart > 0) {
      return { stable: lines.slice(0, fenceStart).join("\n"), tail: lines.slice(fenceStart).join("\n"), fence: true };
    }
    return { stable: "", tail: src, fence: true };
  }
  if (fenceEnd >= 0) {
    const stable = lines.slice(0, fenceEnd + 1).join("\n");
    const rest = lines.slice(fenceEnd + 1).join("\n");
    return { stable, tail: rest.trim() ? rest : "", fence: false };
  }
  if (lastBreak === -1) return { stable: "", tail: src, fence: false };
  return {
    stable: lines.slice(0, lastBreak).join("\n"),
    tail: lines.slice(lastBreak + 1).join("\n"),
    fence: false,
  };
}

function citationKey(sources) {
  return (Array.isArray(sources) ? sources : [])
    .map((s, i) => `${(s && s.n) || i + 1}:${(s && s.url) || ""}`)
    .join("|");
}

function paintStreamBubble(el, text, state, sources = []) {
  if (!el) return;
  const streamOpts = { streaming: true };
  const srcKey = citationKey(sources);
  if (state.sourcesKey !== srcKey) {
    state.sourcesKey = srcKey;
    state.stable = null;
    state.html = "";
    el._smStable = null;
  }
  const { stable, tail, fence } = splitStreamBlocks(text);
  if (stable !== state.stable) {
    state.stable = stable;
    state.html = stable ? linkifyCitations(renderMarkdown(stable, streamOpts), sources) : "";
  }
  if (el._smStable !== state.stable) {
    el._smStable = state.stable;
    el.innerHTML = state.html;
    const tailNode = document.createElement("span");
    tailNode.className = "stream-tail";
    el.appendChild(tailNode);
  }
  const tailNode = el.querySelector(".stream-tail");
  if (!tailNode) return;
  const tailHasCite = !!tail && /\[\d/.test(tail) && Array.isArray(sources) && sources.length > 0;
  if ((fence || tailHasCite) && tail) {
    if (tailNode._smTail !== tail || tailNode._smSrcKey !== srcKey) {
      tailNode._smTail = tail;
      tailNode._smSrcKey = srcKey;
      tailNode.innerHTML = linkifyCitations(renderMarkdown(tail, streamOpts), sources);
    }
    if (tailNode._smMd !== true) {
      tailNode._smMd = true;
      tailNode.classList.add("stream-tail-md");
    }
  } else {
    if (tailNode._smMd === true) {
      tailNode._smMd = false;
      tailNode._smTail = null;
      tailNode._smSrcKey = null;
      tailNode.classList.remove("stream-tail-md");
    }
    tailNode.textContent = tail ? (state.html ? "\n" + tail : tail) : "";
  }
}

// Mascot moods (decorative; meaning lives in text/labels, Exa pattern):
// idle on welcome, thinking while reasoning, working during tools,
// speaking while tokens stream, happy on complete, error on failure.
function setMascot(mood) {
  $$(".mascot").forEach((m) => { m.dataset.mood = mood; });
}
function applyMascot(on) {
  const v = on === false || on === "off" ? "off" : "on";
  store.set(LS.mascot, v);
  document.documentElement.setAttribute("data-mascot", v);
  const sel = $("#mascot-toggle");
  if (sel) sel.value = v;
}

function applyJump(on) {
  const v = on === false || on === "off" ? "off" : "on";
  store.set(LS.jump, v);
  document.documentElement.setAttribute("data-jump", v);
  const sel = $("#jump-toggle");
  if (sel) sel.value = v;
  if (v === "off" && jumpBtn) jumpBtn.hidden = true;
  else paintJump();
}

// Low graphics: the manual twin of prefers-reduced-motion/transparency for
// slow devices. ON sets data-lowgfx="on" on <html>; CSS alone does the rest
// (motion collapses, blur dies, glass themes flatten), so a mid-session flip
// lands on the very next paint and no behavior depends on the flag.
function applyLowGfx(on) {
  const v = on === true || on === "on" ? "on" : "off";
  store.set(LS.lowGfx, v);
  document.documentElement.setAttribute("data-lowgfx", v);
  const sel = $("#lowgfx-toggle");
  if (sel) sel.value = v;
}

function applyAutoRouteModel(on) {
  const v = on === false || on === "off" ? "off" : "on";
  store.set(LS.autoRouteModel, v);
  const sel = $("#auto-route-toggle");
  if (sel) sel.value = v;
}

// Seasonal particles: mirror low graphics — the flag lives on <html> as a data
// attribute so the inline seasonal-effects script (and CSS) react to a
// mid-session flip on the very next rebuild. Only Winter/Fall render particles;
// these settings are inert on every other theme. Density is few/normal/many.
function applySeasonParticles(on) {
  const v = on === false || on === "off" ? "off" : "on";
  store.set(LS.seasonParticles, v);
  document.documentElement.setAttribute("data-particles", v);
  const sel = $("#season-particles-toggle");
  if (sel) sel.value = v;
}
function applyParticleDensity(d) {
  const v = d === "few" || d === "many" ? d : "normal";
  store.set(LS.particleDensity, v);
  document.documentElement.setAttribute("data-density", v);
  const sel = $("#particle-density");
  if (sel) sel.value = v;
}
// Particle opacity: full/semi/faint. Mirrored to <html> as data-opacity; the
// seasonal CSS keys the keyframe peak opacity off a custom property so a flip
// lands on the next particle rebuild without touching the animation itself.
function applyParticleOpacity(o) {
  const v = o === "full" || o === "faint" ? o : "semi";
  store.set(LS.particleOpacity, v);
  document.documentElement.setAttribute("data-opacity", v);
  const sel = $("#particle-opacity");
  if (sel) sel.value = v;
}

// Thinking preview: display-only gate for the live per-chunk reasoning
// paint. The flag is read at chunk time (and at paint time), so toggling
// mid-stream takes effect on the next chunk — never a boot-time snapshot.
// OFF suppresses streaming paint only: reasoning still accumulates and the
// completed turn (collapsed block, history, exports) is identical to ON.
let thinkPreviewOn = true;
function applyThinkPreview(on) {
  const v = on === false || on === "off" ? "off" : "on";
  store.set(LS.thinkPreview, v);
  thinkPreviewOn = v === "on";
  const sel = $("#think-preview-toggle");
  if (sel) sel.value = v;
}

// Enter-to-send: like the think preview, the flag is read at keydown time,
// so a mid-session flip lands on the very next keypress. OFF keeps Enter a
// native newline (IME-safe) and sends on Ctrl/Cmd+Enter; every send gate
// still runs because the key path only ever calls the same send().
// Break reminder: a gentle ChatGPT-style "Just checking in" sheet after a
// long active session. The timer starts on the first sent message and repeats
// after the user dismisses it; it is off in Settings → Appearance.
const BREAK_REMINDER_MS = 60 * 60 * 1000;
let breakReminderOn = true;
let breakSessionStart = 0;
let breakNextAt = 0;
let breakSheetOpen = false;
function applyBreakReminder(on) {
  const v = on === false || on === "off" ? "off" : "on";
  store.set(LS.breakReminder, v);
  breakReminderOn = v === "on";
  const sel = $("#break-reminder-toggle");
  if (sel) sel.value = v;
}
function noteChatActivity(now = Date.now()) {
  if (!breakSessionStart) {
    breakSessionStart = now;
    breakNextAt = now + BREAK_REMINDER_MS;
  }
}
function maybeShowBreakReminder(now = Date.now()) {
  if (!breakReminderOn || breakSheetOpen || !breakSessionStart) return false;
  if (now < breakNextAt) return false;
  if (document.querySelector(".sheet.open")) return false;
  const sheet = $("#break-sheet");
  if (!sheet) return false;
  breakSheetOpen = true;
  openSheet(sheet, document.activeElement);
  $("#break-take")?.focus();
  return true;
}
function closeBreakReminderSheet(now = Date.now()) {
  if (!breakSheetOpen) return;
  closeSheet($("#break-sheet"));
  breakSheetOpen = false;
  breakNextAt = now + BREAK_REMINDER_MS;
}

// Image generation mode: keyless Pollinations image URL, one prompt at a time.
let imageMode = false;
let imageBusy = false;
let imageAbort = null;
let imageOwner = null;
function imageBusyIn(chatId) {
  return imageBusy && !!imageOwner && imageOwner.id === chatId;
}
function abortImageGeneration() {
  if (imageAbort) imageAbort.abort();
}
const IMAGE_RATIOS = {
  square: { w: 768, h: 768, cfW: 1024, cfH: 1024, hordeW: 768, hordeH: 768 },
  landscape: { w: 768, h: 432, cfW: 1024, cfH: 576, hordeW: 768, hordeH: 512 },
  portrait: { w: 432, h: 768, cfW: 576, cfH: 1024, hordeW: 512, hordeH: 768 },
};
function normalizeImageModel(id) {
  const raw = String(id || "").trim();
  if (raw === "pollinations" || raw === "horde" || raw === "ovh:sdxl") return raw;
  if (raw.startsWith("horde:")) return raw.slice(6).trim() ? raw : "horde";
  if (core.hfImageSpace(raw)) return raw;
  if (core.CF_IMAGE_MODELS.some((m) => m.id === raw)) return raw;
  return "";
}
function imageRatioOf(m) {
  const r = String((m && m.imageRatio) || "");
  if (IMAGE_RATIOS[r]) return r;
  if (!m || !m.imageWidth || !m.imageHeight) return "";
  const w = Number(m.imageWidth), h = Number(m.imageHeight);
  if (!w || !h) return "";
  if (w === h) return "square";
  return w > h ? "landscape" : "portrait";
}
function currentImageRatio() {
  const sel = $("#image-ratio");
  const key = sel ? sel.value : store.get(LS.imageRatio) || "square";
  return IMAGE_RATIOS[key] ? key : "square";
}
function imageModelLabel(id) {
  if (!id || id === "pollinations") return "Pollinations";
  if (id === "horde") return "AI Horde";
  if (String(id || "").startsWith("horde:")) return `AI Horde · ${String(id).slice(6)}`;
  if (id === "ovh:sdxl") return "OVHcloud SDXL";
  const hf = core.hfImageSpace(id);
  if (hf) return hf.label;

  const found = core.CF_IMAGE_MODELS.find((m) => m.id === id);
  return found ? found.label : id;
}

let enterSendOn = true;
function applyEnterSend(on) {
  const v = on === false || on === "off" ? "off" : "on";
  store.set(LS.enterSend, v);
  enterSendOn = v === "on";
  const sel = $("#enter-send-toggle");
  if (sel) sel.value = v;
  paintComposerHints();
}
// Placeholder + kbd hint follow the mode (and stay quiet about Enter on
// coarse pointers, where Enter is already a newline and the button sends).
function paintComposerHints() {
  const coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  const ta = $("#input");
  if (ta) {
    ta.placeholder = imageMode
      ? "Describe an image…"
      : coarse
        ? "Message FreeChat… (Enter for newline)"
        : enterSendOn
          ? "Message FreeChat… (Enter to send, Shift+Enter for newline)"
          : "Message FreeChat… (Ctrl+Enter to send)";
  }
  const hint = $("#composer-hint");
  if (hint) {
    hint.innerHTML = imageMode
      ? (coarse
          ? `Tap the send button to generate · picture button returns to chat`
          : `${enterSendOn ? "<kbd>Enter</kbd>" : "<kbd>Ctrl</kbd>+<kbd>Enter</kbd>"} generate image · picture button returns to chat`)
      : coarse
        ? `<kbd>Ctrl</kbd>+<kbd>K</kbd> models · <kbd>Esc</kbd> close`
        : enterSendOn
          ? `<kbd>Enter</kbd> send · <kbd>Ctrl</kbd>+<kbd>K</kbd> models · <kbd>Esc</kbd> close`
          : `<kbd>Ctrl</kbd>+<kbd>Enter</kbd> send · <kbd>Ctrl</kbd>+<kbd>K</kbd> models · <kbd>Esc</kbd> close`;
  }
}

let hordeModelsLoaded = false;
async function loadHordeModels(force = false) {
  const sel = $("#horde-model");
  if (!sel || (hordeModelsLoaded && !force)) return;
  try {
    const res = await fetchWithTimeout(
      "https://aihorde.net/api/v2/status/models?type=image",
      { headers: { "Client-Agent": "FreeChat:1.0:github.com/Mark44928/FreeChat" } },
      15000
    );
    if (!res.ok) throw new Error("HTTP " + res.status);
    const list = await res.json();
    const names = (Array.isArray(list) ? list : [])
      .filter((m) => m && m.name && (m.count || 0) > 0)
      .sort((a, b) => (b.count || 0) - (a.count || 0) || (b.performance || 0) - (a.performance || 0))
      .slice(0, 30)
      .map((m) => m.name);
    sel.innerHTML =
      `<option value="">Auto — best live AI Horde model</option>` +
      names.map((n) => `<option value="${escapeAttr(n)}">${escapeHtml(n)}</option>`).join("");
    const saved = store.get(LS.hordeModel) || "";
    if (saved && names.includes(saved)) sel.value = saved;
    hordeModelsLoaded = true;
  } catch {
    sel.innerHTML = `<option value="">Auto — fetch AI Horde models failed</option>`;
  }
}

function populateImageModels() {
  const sel = $("#image-model");
  if (!sel) return;
  sel.innerHTML =
    `<option value="pollinations">Pollinations — keyless</option>` +
    `<option value="horde">AI Horde — keyless, queue</option>` +
    `<option value="ovh:sdxl">Stable Diffusion XL — free (OVHcloud)</option>` +
    core.HF_IMAGE_SPACES.map(
      (s) => `<option value="${escapeAttr(s.id)}">${escapeHtml(s.label)}</option>`
    ).join("") +

    core.CF_IMAGE_MODELS.map(
      (m) => `<option value="${escapeAttr(m.id)}">${escapeHtml(m.label)} — Cloudflare</option>`
    ).join("");
  const saved = store.get(LS.imageModel) || "pollinations";
  if (Array.from(sel.options || []).some((o) => o.value === saved)) sel.value = saved;
}

function syncImageModeUI() {
  const btn = $("#image-mode");
  if (btn) {
    btn.classList.toggle("on", imageMode);
    btn.setAttribute("aria-pressed", String(imageMode));
  }
  document.body.classList.toggle("image-mode", imageMode);
  const sel = $("#image-model");
  if (sel) sel.hidden = !imageMode;
  const modelValue = sel ? sel.value : "pollinations";
  const ratioSel = $("#image-ratio");
  if (ratioSel) {
    ratioSel.hidden = !imageMode;
    const savedRatio = store.get(LS.imageRatio) || "square";
    ratioSel.value = IMAGE_RATIOS[savedRatio] ? savedRatio : "square";
    const ovh = modelValue === "ovh:sdxl";
    const fixedSquare = ovh || core.cloudflareImageSquareOnly(modelValue);
    ratioSel.disabled = fixedSquare;
    if (fixedSquare) ratioSel.value = "square";
    ratioSel.title = ovh
      ? "OVHcloud SDXL only generates square images"
      : core.cloudflareImageSquareOnly(modelValue)
        ? "FLUX.1 schnell always generates square images"
        : "Image aspect ratio";
  }
  const hordeSel = $("#horde-model");
  if (hordeSel) hordeSel.hidden = !imageMode || !sel || modelValue !== "horde";
  const sendBtn = $("#send");
  if (sendBtn) {
    sendBtn.setAttribute("aria-label", imageMode ? "Generate image" : "Send");
    sendBtn.title = imageMode ? "Generate image" : "Send";
  }
  const attachBtn = $("#attach");
  if (attachBtn) attachBtn.hidden = imageMode;
  const title = $("#welcome-title");
  if (title) title.textContent = imageMode ? "What should we imagine?" : "What can I help with?";
  const lede = $("#welcome-lede");
  if (lede) {
    lede.textContent = imageMode
      ? "Describe the picture you want, pick a model, and generate it right in the chat."
      : "Free models, no login. Ask anything, attach a file, or start with an idea below.";
  }
  const card = $("#onboard-card");
  if (card) card.hidden = state.onboarded || imageMode;
  rollSuggestions(current);
}

function gradioErrorMessage(raw) {
  const text = String(raw || "").trim();
  if (!text) return "Hugging Face Space failed";
  try {
    const v = JSON.parse(text);
    if (Array.isArray(v)) {
      const parts = v.map((x) => (typeof x === "string" ? x : x && x.message ? x.message : "")).filter(Boolean);
      if (parts.length) return parts.join(" ").slice(0, 500);
    }
    if (v && typeof v === "object" && v.message) return String(v.message).slice(0, 500);
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 500);
  } catch {
    /* plain text */
  }
  return text.slice(0, 500);
}

function parseGradioSse(body) {
  let event = "";
  let dataLines = [];
  let lastData = null;
  let error = "";
  const flush = () => {
    if (!event && !dataLines.length) return;
    const raw = dataLines.join("\n").trim();
    if (event === "error" && raw) error = gradioErrorMessage(raw);
    else if (raw && event !== "heartbeat") {
      try {
        const parsed = JSON.parse(raw);
        if (event === "complete" || lastData === null) lastData = parsed;
      } catch {
        /* ignore non-JSON keepalives */
      }
    }
    event = "";
    dataLines = [];
  };
  for (const line of String(body || "").split(/\r?\n/)) {
    if (!line) { flush(); continue; }
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
  }
  flush();
  return { data: lastData, error };
}

function hfImageUrlFromData(data, host) {
  const find = (v) => {
    if (!v) return "";
    if (typeof v === "string") {
      if (/^https?:\/\//i.test(v)) return v;
      if (v.startsWith("/") && host) return `https://${host}${v}`;
      return "";
    }
    if (Array.isArray(v)) {
      for (const x of v) {
        const u = find(x);
        if (u) return u;
      }
      return "";
    }
    if (typeof v === "object") {
      if (typeof v.url === "string") {
        const u = find(v.url);
        if (u) return u;
      }
      for (const k of ["image", "images", "data", "path"]) {
        const u = find(v[k]);
        if (u) return u;
      }
    }
    return "";
  };
  return find(data);
}

async function requestHfSpaceImage(spaceId, prompt, seed, width, height, signal) {
  const space = core.hfImageSpace(spaceId);
  if (!space) throw new Error("Unknown Hugging Face image Space");
  const endpoint = `https://${space.host}/gradio_api/call/infer`;
  const data = core.hfSpaceInferData(spaceId, prompt, { seed, width, height });
  const post = await fetchWithTimeout(
    endpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data }),
      signal,
    },
    30000
  );
  if (!post.ok) throw new Error(`Hugging Face Space submit failed (HTTP ${post.status})`);
  const job = await post.json().catch(() => null);
  const eventId = job && job.event_id;
  if (!eventId) throw new Error(gradioErrorMessage(job && (job.error || job.message)) || "Hugging Face Space did not return an event id");
  const streamRes = await fetchWithTimeout(
    `${endpoint}/${encodeURIComponent(eventId)}`,
    { headers: { Accept: "text/event-stream" }, signal },
    150000
  );
  if (!streamRes.ok) throw new Error(`Hugging Face Space stream failed (HTTP ${streamRes.status})`);
  const parsed = parseGradioSse(await streamRes.text());
  if (parsed.error) throw new Error(parsed.error);
  const imageUrl = hfImageUrlFromData(parsed.data, space.host);
  if (!imageUrl) throw new Error("Hugging Face Space returned no image — the anonymous ZeroGPU quota may be used up.");
  const imgRes = await fetchWithTimeout(imageUrl, { signal }, 60000);
  if (!imgRes.ok) throw new Error(`Hugging Face image download failed (HTTP ${imgRes.status})`);
  return await readAsImageDataUrl(await imgRes.blob());
}

async function readAsImageDataUrl(blob) {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return core.imageDataUrlFromBase64(btoa(bin));
}

async function requestOvhImage(prompt, signal) {
  const res = await fetchWithTimeout(
    "https://stable-diffusion-xl.endpoints.kepler.ai.cloud.ovh.net/api/text2image",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt }), signal },
    120000
  );
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      msg = (data && (data.message || data.error)) || msg;
    } catch {
      /* keep HTTP status */
    }
    if (res.status === 429) msg = "OVHcloud free SDXL is busy (anonymous rate limit) — try again in a minute.";
    throw new Error(msg);
  }
  return await readAsImageDataUrl(await res.blob());
}

async function requestHordeImage(prompt, seed, width, height, requestedModel = "", signal) {
  const headers = {
    "Content-Type": "application/json",
    apikey: "0000000000",
    "Client-Agent": "FreeChat:1.0:github.com/Mark44928/FreeChat",
  };
  const aborted = () => !!(signal && signal.aborted);
  const abortErr = () => { const e = new Error("Aborted"); e.name = "AbortError"; return e; };
  const sleep = (ms) => new Promise((resolve, reject) => {
    if (aborted()) return reject(abortErr());
    const cleanup = () => { clearTimeout(timer); if (signal) signal.removeEventListener("abort", onAbort); };
    const onAbort = () => { cleanup(); reject(abortErr()); };
    const timer = setTimeout(() => { cleanup(); resolve(); }, ms);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
  let jobId = "";
  const cancelRemote = () => {
    if (!jobId) return;
    // Best effort: deleting the job frees the volunteer GPU queue slot even
    // after the local request was aborted. Never let this reject the caller.
    try {
      fetch(`https://aihorde.net/api/v2/generate/status/${encodeURIComponent(jobId)}`, {
        method: "DELETE",
        headers: { apikey: headers.apikey, "Client-Agent": headers["Client-Agent"] },
        keepalive: true,
      }).catch(() => {});
    } catch { /* ignore */ }
    jobId = "";
  };
  if (signal) signal.addEventListener("abort", cancelRemote, { once: true });
  try {
    let hordeModel = String(requestedModel || "").trim();
    if (!hordeModel) {
      try {
        const listRes = await fetchWithTimeout(
          "https://aihorde.net/api/v2/status/models?type=image",
          { headers: { "Client-Agent": headers["Client-Agent"] }, signal },
          15000
        );
        const names = listRes.ok ? await listRes.json() : [];
        const best = (Array.isArray(names) ? names : [])
          .filter((m) => m && m.name && (m.count || 0) > 0)
          .sort((a, b) => (b.count || 0) - (a.count || 0) || (b.performance || 0) - (a.performance || 0))[0];
        hordeModel = best ? best.name : "";
      } catch (err) {
        if (aborted()) throw abortErr();
        hordeModel = "";
      }
    }
    if (!hordeModel) throw new Error("AI Horde has no image workers online right now — try another image model.");
    const submit = await fetchWithTimeout(
      "https://aihorde.net/api/v2/generate/async",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          prompt,
          params: {
            width: Math.max(512, Math.round(width / 64) * 64),
            height: Math.max(512, Math.round(height / 64) * 64),
            steps: 20,
            cfg_scale: 7,
            sampler_name: "k_euler",
            karras: true,
            seed: String(seed),
          },
          nsfw: false,
          censor_nsfw: true,
          models: [hordeModel],
          r2: true,
          shared: false,
        }),
        signal,
      },
      30000
    );
    if (!submit.ok) throw new Error(`AI Horde submit failed (HTTP ${submit.status})`);
    const job = await submit.json();
    if (!job || !job.id) throw new Error((job && job.message) || "AI Horde did not return a job id");
    jobId = String(job.id);
    if (aborted()) { cancelRemote(); throw abortErr(); }
    for (let i = 0; i < 60; i++) {
      await sleep(2000);
      if (aborted()) throw abortErr();
      const chkRes = await fetchWithTimeout(
        `https://aihorde.net/api/v2/generate/check/${encodeURIComponent(job.id)}`,
        { headers: { apikey: headers.apikey, "Client-Agent": headers["Client-Agent"] }, signal },
        15000
      );
      if (aborted()) throw abortErr();
      if (!chkRes.ok) continue;
      const chk = await chkRes.json();
      if (chk.faulted) throw new Error("AI Horde request faulted — try again.");
      if (chk.is_possible === false) throw new Error("No AI Horde image worker can satisfy this request right now — try another model.");
      if (!chk.done) continue;
      const statusRes = await fetchWithTimeout(
        `https://aihorde.net/api/v2/generate/status/${encodeURIComponent(job.id)}`,
        { headers: { apikey: headers.apikey, "Client-Agent": headers["Client-Agent"] }, signal },
        20000
      );
      if (!statusRes.ok) throw new Error(`AI Horde status failed (HTTP ${statusRes.status})`);
      const data = await statusRes.json();
      const img = data && Array.isArray(data.generations) && data.generations[0] && data.generations[0].img;
      if (!img) throw new Error("AI Horde returned no image");
      jobId = "";
      try {
        const imgRes = await fetchWithTimeout(img, { signal }, 60000);
        if (imgRes.ok) return await readAsImageDataUrl(await imgRes.blob());
      } catch (err) {
        if (aborted()) throw abortErr();
        /* fall back to the hotlink URL */
      }
      return img;
    }
    throw new Error("AI Horde is busy — no worker took the image in time. Try again.");
  } finally {
    if (signal) signal.removeEventListener("abort", cancelRemote);
  }
}

async function requestCloudflareImage(model, prompt, key, seed, width = 1024, height = 1024, signal) {
  const target = core.cloudflareImageUrl(model, key);
  if (!target) throw new Error("Cloudflare key must be account_id:token");
  const headers = { Authorization: "Bearer " + core.cfCreds(key).token };
  let body;
  if (/^@cf\/black-forest-labs\/flux-2-/.test(model)) {
    const form = new FormData();
    form.set("prompt", prompt);
    form.set("width", String(width));
    form.set("height", String(height));
    form.set("seed", String(seed));
    body = form;
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(core.cloudflareImagePayload(model, { prompt, seed, width, height }));
  }
  const gw = core.GATEWAYS.cloudflare;
  const proxies = gw.proxyPosts && gw.proxyPosts.length ? gw.proxyPosts : [""];
  let lastErr = null;
  for (const px of proxies) {
    try {
      const res = await fetchWithTimeout(core.proxyUrl(px, target), { method: "POST", headers, body, signal }, 60000);
      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        let raw = "";
        try {
          raw = await res.text();
          if (raw) {
            try {
              const data = JSON.parse(raw);
              const msg = (data?.errors && data.errors[0] && data.errors[0].message) || data?.error?.message || data?.message;
              detail = msg ? `${detail}: ${String(msg).slice(0, 300)}` : `${detail}: ${raw.trim().slice(0, 300)}`;
            } catch {
              detail = `${detail}: ${raw.trim().slice(0, 300)}`;
            }
          }
        } catch { /* keep status */ }
        lastErr = new Error(detail);
        let providerError = false;
        try {
          const data = JSON.parse(raw);
          providerError = !!data && (Array.isArray(data.errors) || data.success === false);
        } catch { /* proxy error, not Cloudflare */ }
        if (providerError && res.status >= 400 && res.status < 500) break;
        continue;
      }
      const ctype = String(res.headers.get("content-type") || "").toLowerCase();
      if (ctype.includes("application/json")) {
        const data = await res.json();
        const b64 = data?.result?.image || data?.image || data?.result?.images?.[0];
        if (!b64) throw new Error((data && data.errors && data.errors[0] && data.errors[0].message) || "No image returned");
        return String(b64).startsWith("data:") ? String(b64) : core.imageDataUrlFromBase64(b64);
      }
      return await readAsImageDataUrl(await res.blob());
    } catch (err) {
      if (signal && signal.aborted) throw err;
      lastErr = err;
    }
  }
  throw lastErr || new Error("Cloudflare image request failed");
}

async function generateImage(raw, opts = {}) {
  const prompt = String(raw || "").trim();
  if (!prompt) {
    toast("Describe the image you want first.", "info", 2500);
    return;
  }
  if (navigator.onLine === false) {
    toast("You're offline — reconnect to generate an image.", "error", 3500);
    return;
  }
  if (imageBusy) {
    toast("An image is still generating — give it a moment.", "info", 2500);
    return;
  }
  const modelSel = $("#image-model");
  const pickedRaw = opts.model || (modelSel ? modelSel.value : "pollinations");
  const pickedModel = normalizeImageModel(pickedRaw) || "pollinations";
  const hordeModelPick = pickedModel.startsWith("horde:")
    ? pickedModel.slice(6)
    : pickedModel === "horde"
      ? String(($("#horde-model") && $("#horde-model").value) || "")
      : "";
  const imageModel = pickedModel.startsWith("horde") ? "horde" : pickedModel;
  const hfSpace = core.hfImageSpace(pickedModel);
  const cfModel = pickedModel.startsWith("@cf/") ? pickedModel : "";
  const cfKey = cfModel ? String(state.keys.cloudflare || "").trim() : "";
  if (cfModel && !core.cloudflareImageUrl(cfModel, cfKey)) {
    toast("Cloudflare image models need your account_id:token key in Settings → API keys.", "error", 5000);
    return;
  }
  if (!current) current = newChat();
  if (current.shared) {
    const forked = {
      id: "c" + Date.now().toString(36),
      title: (current.title || "Chat").replace(/^🔒\s*/, "") || "Chat",
      messages: current.messages.slice(),
      model: state.model,
      custom: "",
      secret: false,
      updated: Date.now(),
    };
    state.chats.unshift(forked);
    state.activeId = forked.id;
    current = forked;
    renderChatList();
  }
  const ownerChat = current;
  if (ownerChat.title === "New chat" || ownerChat.title === "Secret chat") {
    ownerChat.title = prompt.slice(0, 48) || "Image";
  }
  noteChatActivity();
  recordPromptHistory(prompt);
  promptHistoryIdx = -1;
  imageBusy = true;
  imageOwner = ownerChat;
  const ac = new AbortController();
  imageAbort = ac;
  syncWakeLock();
  refreshStreamControls();
  setMascot("thinking");
  const ts = Date.now();
  const pickedRatio = IMAGE_RATIOS[opts.ratio] ? opts.ratio : currentImageRatio();
  const flux1Square = core.cloudflareImageSquareOnly(cfModel);
  const ratioKey = imageModel === "ovh:sdxl" || flux1Square ? "square" : pickedRatio;
  const ratioDims = IMAGE_RATIOS[ratioKey] || IMAGE_RATIOS.square;
  const dims = flux1Square
    ? { w: 1024, h: 1024 }
    : imageModel === "ovh:sdxl"
      ? IMAGE_RATIOS.square
      : imageModel === "horde"
        ? { w: ratioDims.hordeW, h: ratioDims.hordeH }
        : cfModel || hfSpace
          ? { w: ratioDims.cfW, h: ratioDims.cfH }
          : ratioDims;
  const replaceIdx = Number.isInteger(opts.replaceIndex) ? opts.replaceIndex : -1;
  const reused = replaceIdx >= 0 && ownerChat.messages[replaceIdx] && ownerChat.messages[replaceIdx].image ? ownerChat.messages[replaceIdx] : null;
  let assistant;
  const prev = reused ? { ...reused } : null;
  const imageLabel = hordeModelPick ? `horde:${hordeModelPick}` : imageModel;
  if (reused) {
    assistant = reused;
    assistant.content = "";
    assistant.ts = ts;
    assistant.imagePrompt = prompt;
    assistant.imageModel = imageLabel;
    assistant.imageRatio = ratioKey;
    assistant.imageWidth = dims.w;
    assistant.imageHeight = dims.h;
    delete assistant.imageUrl;
    delete assistant.imageThumbUrl;
    delete assistant.failed;
    delete assistant.failMsg;
    delete assistant.failKind;
  } else {
    ownerChat.messages.push({ role: "user", content: prompt, ts });
    assistant = {
      role: "assistant",
      content: "",
      ts: ts + 1,
      image: true,
      imagePrompt: prompt,
      imageModel: imageLabel,
      imageRatio: ratioKey,
      imageWidth: dims.w,
      imageHeight: dims.h,
    };
    ownerChat.messages.push(assistant);
  }
  ownerChat.updated = ts;
  if (!reused) {
    $("#input").value = "";
    setDraft(ownerChat.id, "");
    flushDrafts();
    autoGrow();
  }
  saveChats();
  renderChatList();
  if (current === ownerChat) renderChat();
  const seed = Math.floor(Math.random() * 1000000);
  const restorePrev = () => {
    if (!prev) return false;
    for (const k of ["imageUrl", "imageThumbUrl", "imageModel", "imagePrompt", "imageRatio", "imageWidth", "imageHeight", "failed", "failMsg", "failKind", "ts"]) {
      if (prev[k] === undefined) delete assistant[k];
      else assistant[k] = prev[k];
    }
    assistant.content = "";
    ownerChat.updated = Date.now();
    return true;
  };
  const cleanup = () => {
    if (imageAbort === ac) imageAbort = null;
    if (imageOwner === ownerChat) imageOwner = null;
    ac.signal.removeEventListener("abort", onAbort);
  };
  const settleJob = (ok) => {
    imageBusy = false;
    saveChats();
    if (current === ownerChat) renderChat();
    renderChatList();
    refreshStreamControls();
    syncWakeLock();
  };
  const finish = (dataUrl) => {
    if (imageAbort !== ac) return;
    cleanup();
    assistant.content = "";
    assistant.imageUrl = dataUrl;
    delete assistant.failed;
    delete assistant.failMsg;
    delete assistant.failKind;
    ownerChat.updated = Date.now();
    settleJob(true);
    setMascot("happy");
    if (typeof dataUrl === "string" && /^data:image\//i.test(dataUrl) && dataUrl.length > 200000) {
      dataUrlThumb(dataUrl).then((thumb) => {
        if (!thumb || assistant.imageUrl !== dataUrl) return;
        assistant.imageThumbUrl = thumb;
        saveChats();
      }).catch(() => {});
    }
  };
  const fail = (msg, kind = "server") => {
    if (imageAbort !== ac) return;
    cleanup();
    if (restorePrev()) {
      settleJob(false);
      setMascot("idle");
      toast(msg, "error", 4500);
      return;
    }
    assistant.content = "";
    assistant.failed = true;
    assistant.failMsg = msg;
    assistant.failKind = kind;
    settleJob(false);
  };
  const onAbort = () => {
    if (imageAbort !== ac) return;
    cleanup();
    if (restorePrev()) {
      settleJob(false);
      setMascot("idle");
      toast("Image generation stopped — kept the previous image.", "info", 1800);
      return;
    }
    assistant.content = "";
    assistant.failed = true;
    assistant.failMsg = "Image generation stopped.";
    assistant.failKind = "stop";
    settleJob(false);
    setMascot("idle");
    toast("Image generation stopped.", "info", 1600);
  };
  const errKind = (err) => (
    err && err.name === "TimeoutError" ? "timeout" :
    (err && err.name === "AbortError" ? "timeout" : "server")
  );
  const errText = (err) => (
    err && err.name === "TimeoutError" ? "Image generation timed out — try again." :
    String((err && err.message) || err)
  );
  ac.signal.addEventListener("abort", onAbort, { once: true });
  if (hfSpace) {
    try {
      const dataUrl = await requestHfSpaceImage(pickedModel, prompt, seed, dims.w, dims.h, ac.signal);
      finish(dataUrl);
    } catch (err) {
      if (!ac.signal.aborted) fail(errText(err), errKind(err));
    }
    return;
  }
  if (cfModel) {
    try {
      const dataUrl = await requestCloudflareImage(cfModel, prompt, cfKey, seed, dims.w, dims.h, ac.signal);
      finish(dataUrl);
    } catch (err) {
      if (!ac.signal.aborted) fail(errText(err), errKind(err));
    }
    return;
  }
  if (imageModel === "horde") {
    try {
      const img = await requestHordeImage(prompt, seed, dims.w, dims.h, hordeModelPick, ac.signal);
      finish(img);
    } catch (err) {
      if (!ac.signal.aborted) fail(errText(err), errKind(err));
    }
    return;
  }
  if (imageModel === "ovh:sdxl") {
    try {
      const dataUrl = await requestOvhImage(prompt, ac.signal);
      finish(dataUrl);
    } catch (err) {
      if (!ac.signal.aborted) fail(errText(err), errKind(err));
    }
    return;
  }
  const url = core.imageUrl(prompt, { width: dims.w, height: dims.h, seed });
  const img = new Image();
  let settled = false;
  let timer = 0;
  let cancelLoad = () => {};
  const settle = (fn) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    ac.signal.removeEventListener("abort", cancelLoad);
    fn();
  };
  cancelLoad = () => {
    img.src = "";
    settle(() => {});
  };
  img.onload = () => settle(() => finish(url));
  img.onerror = () =>
    settle(() =>
      fail(navigator.onLine === false ? "You're offline — image generation failed." : "Image generation failed or was rate-limited. Pollinations' free tier allows one image every ~45 seconds.", navigator.onLine === false ? "network" : "rate")
    );
  timer = setTimeout(() => {
    img.src = "";
    settle(() => fail("Image generation timed out — try again.", "timeout"));
  }, 120000);
  ac.signal.addEventListener("abort", cancelLoad, { once: true });
  if (ac.signal.aborted) cancelLoad();
  else img.src = url;
}

function submitComposer() {
  if (imageMode) return generateImage($("#input").value || "");
  return send();
}

export function regenerateImage(index) {
  if (!current || imageBusy) return;
  const m = current.messages[index];
  if (!m || !m.image) return;
  const prompt =
    m.imagePrompt ||
    current.messages.slice(0, index).reverse().find((x) => x && x.role === "user")?.content ||
    "";
  if (!prompt) return;
  closeImageViewer();
  return generateImage(prompt, { replaceIndex: index, model: m.imageModel, ratio: imageRatioOf(m) });
}

function reuseImagePrompt(index) {
  if (!current) return;
  const m = current.messages[index];
  if (!m || !m.imagePrompt) return;
  if (!imageMode) {
    imageMode = true;
    syncImageModeUI();
    paintComposerHints();
  }
  const inp = $("#input");
  if (inp) {
    inp.value = m.imagePrompt;
    autoGrow();
    inp.focus();
    setDraft(current.id, m.imagePrompt);
  }
  toast("Prompt loaded — tweak it and generate again.", "info", 2200);
}

function openImageViewer(index) {
  const m = current?.messages[index];
  const viewer = $("#img-viewer");
  if (!m || !m.imageUrl || !viewer) return;
  const img = $("#img-viewer-img");
  if (img) img.src = m.imageUrl;
  if (img) img.alt = m.imagePrompt || "Generated image";
  const title = $("#img-viewer-title");
  if (title) title.textContent = m.imagePrompt ? m.imagePrompt.slice(0, 80) : "Generated image";
  const prompt = $("#img-viewer-prompt");
  if (prompt) {
    prompt.textContent = `${m.imagePrompt || ""}${m.imageWidth && m.imageHeight ? ` · ${m.imageWidth}×${m.imageHeight} · ${imageModelLabel(m.imageModel)}` : ""}`;
  }
  viewer.dataset.msg = String(index);
  viewer.dataset.chat = current?.id || "";
  viewer.hidden = false;
  document.body.classList.add("img-viewer-open");
  $("#img-viewer-close")?.focus();
}

function closeImageViewer() {
  const viewer = $("#img-viewer");
  if (!viewer || viewer.hidden) return;
  viewer.hidden = true;
  const reopen = viewer.dataset.msg != null ? document.querySelector(".gen-image-btn[data-view-image=\"" + viewer.dataset.msg + "\"]") : null;
  delete viewer.dataset.msg;
  delete viewer.dataset.chat;
  document.body.classList.remove("img-viewer-open");
  const img = $("#img-viewer-img");
  if (img) img.removeAttribute("src");
  reopen?.focus?.();
}

async function downloadImage(src, name = "freechat-image") {
  if (!src) return;
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${String(name || "freechat-image").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "freechat-image"}.${blob.type.includes("png") ? "png" : blob.type.includes("webp") ? "webp" : "jpg"}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch {
    window.open(src, "_blank", "noopener");
  }
}

export function wireHistory(chat, exclude) {
  return ((chat && chat.messages) || [])
    .filter((m) => m !== exclude && !m.failed)
    .map((m) =>
      m && m.role === "assistant" && m.image
        ? { role: "assistant", content: core.generatedImageLine(m) }
        : m
    );
}

function currentModelMeta() {
  // Exact gate+id match only: ids collide across gateways (a paid router
  // id can equal a free row elsewhere), and a cross-gate fallback silently
  // sends to the wrong provider. No match means no listed model yet.
  return state.models.find((m) => m.id === state.model && m.gate === state.gateway) || null;
}

function renderModelPill() {
  const meta = currentModelMeta();
  const pill = $("#model-pill");
  if (!meta) {
    pill.textContent = "No models";
    return;
  }
  pill.innerHTML = `<span class="dot"></span><span class="pill-name">${escapeHtml(meta.label)}</span><span class="pill-gate">${escapeHtml(core.GATEWAYS[meta.gate].name)}</span>`;
  pill.title = `${meta.gate}/${meta.id}${meta.ctx ? ` · ${formatNum(meta.ctx)} ctx` : ""}`;
}

function renderModels() {
  const list = $("#model-list");
  if (!state.models.length && modelsLoading) {
    list.innerHTML = `<div class="empty models-loading" aria-label="Loading models"><span class="skel-row"></span><span class="skel-row"></span><span class="skel-row"></span><span class="skel-row"></span>Loading free models…</div>`;
    return;
  }
  const q = state.search.toLowerCase();
  const rows = [];
  let miGlobal = 0;
  for (const g of core.GATEWAY_ORDER) {
    const gw = core.GATEWAYS[g];
    if (!gw) continue;
    const models = state.models.filter(
      (m) =>
        m.gate === g &&
        !state.disabled.has(`${g}:${m.id}`) &&
        (!q || m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q))
    );
    if (!models.length) {
      // Keyed group with no key: say so instead of vanishing silently.
      if (gw.keyed && core.needsKey(gw, state.keys[g]) && !q) {
        rows.push(
          `<div class="model-group"><span>${escapeHtml(gw.name)} <span class="count">key needed</span></span><span class="group-note">set a free key in Settings</span></div>`
        );
      }
      continue;
    }
    const keyTag = gw.keyed
      ? core.needsKey(gw, state.keys[g])
        ? ` <button type="button" class="key-link" data-keygate="${g}">add your key</button>`
        : ` <span class="key-set">your key saved</span>`
      : "";
    rows.push(
      `<div class="model-group"><span>${escapeHtml(gw.name)} <span class="count">${models.length}</span>${keyTag}</span><span class="group-note">${escapeHtml(gw.note || "")}</span></div>`
    );
    models.forEach((m) => {
      const active = m.gate === state.gateway && m.id === state.model;
      rows.push(`<button class="model-row ${active ? "active" : ""}" style="--i:${miGlobal++ % 12}" data-gate="${m.gate}" data-id="${escapeAttr(m.id)}">
        <span class="m-name">${escapeHtml(m.label)}</span>
        <span class="m-meta">
          ${m.ctx ? `<span class="chip">${formatNum(m.ctx)}</span>` : ""}
          ${m.caps.map((c) => `<span class="chip cap-${c}">${c}</span>`).join("")}
        </span>
      </button>`);
    });
  }
  list.innerHTML = rows.join("") || `<div class="empty">No free models match.</div>`;
  $$(".key-link", list).forEach((el) =>
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      closeModelSheet();
      openKeySettings(el.dataset.keygate);
    })
  );
  $$(".model-row", list).forEach((btn) =>
    btn.addEventListener("click", () => {
      state.gateway = btn.dataset.gate;
      state.model = btn.dataset.id;
      store.set(LS.gate, state.gateway);
      store.set(LS.model, state.model);
      closeModelSheet();
      renderModels();
      renderModelPill();
      renderEffort();
      if (current) current.model = state.model;
    })
  );
}

function renderEffort() {
  const wrap = $("#effort-wrap");
  const sel = $("#effort");
  const meta = currentModelMeta();
  wrap.hidden = false;
  let opts = (meta && meta.reasoningOptions) || [];
  const params = (meta && meta.supportedParams) || [];
  const reasoningCapable =
    opts.length > 0 || params.includes("reasoning") || params.includes("reasoning_effort");
  if (!opts.length && reasoningCapable) opts = [...core.FALLBACK_EFFORTS];
  if (!reasoningCapable) {
    sel.innerHTML = `<option value="">reasoning n/a</option>`;
    sel.disabled = true;
    sel.title = "This model has no reasoning control.";
    return;
  }
  sel.disabled = false;
  sel.title = "Reasoning effort for this model";
  sel.innerHTML =
    `<option value="">default</option>` +
    opts.map((o) => `<option value="${escapeAttr(o)}">${escapeHtml(o)}</option>`).join("");
  sel.value = opts.includes(state.effort) ? state.effort : "";
}

// ---------- chat rendering ----------
let _customTimer = null;
function syncCustomBox() {
  // Global instructions show first; a per-chat override is appended below a
  // visible separator so users see exactly what this chat adds.
  const chatPart = (current && current.custom) || "";
  const globalPart = state.custom || "";
  const box = $("#custom-instr");
  if (!box) return;
  box.value = chatPart
    ? globalPart
      ? `${globalPart}\n\n--- this chat ---\n${chatPart}`
      : chatPart
    : globalPart;
}
function persistCustom() {
  clearTimeout(_customTimer);
  _customTimer = setTimeout(() => {
    const raw = $("#custom-instr").value;
    const sep = "\n\n--- this chat ---\n";
    const at = raw.indexOf(sep);
    if (at >= 0) {
      state.custom = raw.slice(0, at);
      if (current) current.custom = raw.slice(at + sep.length);
    } else if (current && current.custom) {
      // Editing the combined box with a chat override: whole box is the override.
      current.custom = raw;
    } else {
      state.custom = raw;
    }
    store.set(LS.custom, state.custom);
    if (current) saveChats();
  }, 250);
}

function syncChatTitle() {
  const title = (current && current.title) || "New chat";
  const el = $("#chat-title");
  if (el) el.textContent = title;
  try {
    document.title = title === "New chat" ? "FreeChat — free AI chat, no login" : `${title} — FreeChat`;
  } catch { /* test stubs */ }
}

function renderChat() {
  syncStreamState();
  refreshStreamControls();
  const box = $("#messages");
  syncChatTitle();
  if (!current || !current.messages.length) {
    $("#welcome").hidden = false;
    rollSuggestions(current);
    const card = $("#onboard-card");
    if (card) card.hidden = state.onboarded;
    box.innerHTML = "";
    syncTempUI();
    syncCustomBox();
    renderContext();
    return;
  }
  $("#welcome").hidden = true;
  box.innerHTML = current.messages
    .map((m, i) => messageHtml(m, i))
    .join("");
  wireMessageExtras();
  syncTempUI();
  syncCustomBox();
  scrollPinned = true;
  scrollToBottom({ force: true });
  renderContext();
}

// Sources + citations (Perplexity pattern): web_search/tool results carry
// numbered sources; answers cite [n] inline (linkified below) and a
// Sources row lists them under the bubble. Follow-ups parse "Follow-ups:" lines.
function sourcesForMessage(idx) {
  if (!current) return [];
  const out = [];
  for (let i = idx - 1; i >= 0; i--) {
    const m = current.messages[i];
    if (m.role === "user") break;
    if (m.role === "tool") {
      try {
        const d = JSON.parse(m.content || "{}");
        if (Array.isArray(d.results) && d.results.length) out.unshift(...d.results);
      } catch { /* ignore */ }
    }
  }
  return out;
}

// linkifyCitations + sourcesRowHtml are exported for the node test suite
// (citation behavior contract); the browser entry script never imports them.
export function linkifyCitations(html, sources) {
  const okUrl = (u) => /^https?:\/\//i.test(String(u || ""));
  const list = Array.isArray(sources) ? sources : [];
  // Skip code/pre and existing links so [n] inside code or link text is never
  // nested/stripped.
  const parts = String(html || "").split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>|<a\b[\s\S]*?<\/a>)/gi);
  const linkFor = (num) => {
    const src = list[num - 1];
    // Orphan markers are stripped silently: a number without its source
    // row is meaningless junk in prose (old chats whose tool results
    // were never persisted), and a muted placeholder would be the same.
    if (!src || !okUrl(src.url)) return "";
    const label = escapeHtml(src.title || src.url);
    return `<a class="cite" href="${escapeAttr(src.url)}" target="_blank" rel="noopener noreferrer" title="${escapeAttr(src.title || src.url)}" aria-label="Source ${escapeHtml(String(num))}: ${label}">[${num}]</a>`;
  };
  const renderGroup = (inner) => {
    const nums = [];
    for (const piece of inner.split(/\s*[,;]\s*/)) {
      const range = piece.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
      if (range) {
        let a = Number(range[1]);
        let b = Number(range[2]);
        if (a > b) [a, b] = [b, a];
        if (b - a > 12) return "";
        for (let i = a; i <= b; i++) nums.push(i);
      } else if (/^\d+$/.test(piece.trim())) {
        nums.push(Number(piece.trim()));
      } else {
        return null;
      }
    }
    if (!nums.length || nums.length > 16) return null;
    return nums.map(linkFor).filter(Boolean).join(" ");
  };
  return parts
    .map((part) => {
      if (/^<(pre|code|a)\b/i.test(part)) return part;
      return part.replace(/\[(\d+(?:\s*(?:[,;]|[-–—])\s*\d+)*)\]/g, (match, inner) => {
        if (/^\d+$/.test(inner)) return linkFor(Number(inner));
        const out = renderGroup(inner);
        return out === null ? match : out;
      });
    })
    .join("");
}

export function sourcesRowHtml(sources) {
  if (!sources.length) return "";
  const domainOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
  const items = sources.slice(0, 8).map((src, i) => {
    const n = i + 1;
    const dom = domainOf(src.url || "");
    const fav = dom ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(dom)}&sz=16` : "";
    return `<a class="src-card" href="${escapeAttr(src.url || "#")}" target="_blank" rel="noopener noreferrer" title="${escapeAttr(src.title || src.url || "")}"><span class="src-n">${n}</span>${fav ? `<img class="src-fav" src="${escapeAttr(fav)}" alt="" loading="lazy">` : ""}<span class="src-t">${escapeHtml(src.title || dom || src.url || "Source")}</span><span class="src-d">${escapeHtml(dom)}</span></a>`;
  }).join("");
  return `<div class="sources-row" aria-label="Sources"><span class="sources-label">Sources</span>${items}</div>`;
}

function followUpsFrom(text) {
  const m = String(text || "").match(/Follow-ups?:\s*\n([\s\S]*)$/i);
  if (!m) return { body: text || "", followUps: [] };
  const items = m[1].split("\n").map((l) => l.replace(/^\s*(?:[-*\d.)]+)\s*/, "").trim()).filter(Boolean).slice(0, 3);
  return { body: String(text).slice(0, m.index).trimEnd(), followUps: items };
}

function toolSummaryHtml(m) {
  let d = null;
  try { d = JSON.parse(m.content || "{}"); } catch { /* keep raw */ }
  if (d && Array.isArray(d.results) && d.results.length) {
    const src = d.source || "web";
    return `<details class="tool-block"><summary>🔎 Searched web · ${d.results.length} sources (${escapeHtml(String(src))})</summary><pre>${escapeHtml(m.content)}</pre></details>`;
  }
  const head = (d && (d.place || d.query || d.from)) ? String(d.place || d.query || (d.from + "→" + (d.to || ""))) : "";
  const label = head ? `Tool result · ${head}` : "Tool result";
  return `<details class="tool-block"><summary>${escapeHtml(label)}</summary><pre>${escapeHtml(m.content)}</pre></details>`;
}

// One-line next step per failure kind for kept failed turns. The full
// provider message already rides in failMsg (explainError output); these
// hints say what the user can DO about it.
const FAIL_HINTS = {
  auth: "Set a free key in Settings → API keys, or pick another model.",
  rate: "The provider is rate-limiting. Wait a minute, then retry.",
  network: "Network trouble. Check your connection, then retry.",
  context: "Context is full. Clear the chat or pick a bigger-context model.",
  server: "The gateway had a server error. Retry in a moment.",
  model: "That model is unavailable. Pick another one from the model menu.",
  timeout: "The request timed out. Retry, or pick a faster model.",
  parse: "The gateway sent an unexpected reply. Retry, or pick another model.",
  tools: "The tool loop ran out of rounds. Ask a more specific question, or retry.",
  empty: "The model replied with nothing. Retry, or pick another model.",
  stop: "Generation was stopped. Retry when ready.",
  default: "Retry, or pick another model.",
};

// Cheap per-message size estimate mirroring core.estimateTokens (~4
// chars/token; images count as 900 tokens each) so bubble counts and the
// context meter always agree.
function msgTokens(m) {
  let chars = String(m.content || "").replace(/!\[[^\]]*\]\(data:[^)]*\)/g, "").length;
  if (m.imageUrl) chars += 3600;
  for (const a of m.attachments || []) {
    if (a.kind === "image") chars += 3600;
    else chars += String(a.text || "").length;
  }
  return chars ? Math.ceil(chars / 4) : 0;
}
function countHtml(m) {
  const tok = msgTokens(m);
  if (!tok) return "";
  return `<span class="msg-count" title="Estimated size (~4 chars/token)">~${formatNum(tok)} tok</span>`;
}


function messageHtml(m, idx) {
  // idx is the true message index (Edit/Copy/Regen target it). The stagger
  // delay uses it mod 6 inline so indices never wrap back to old messages.
  const i = idx % 6;
  if (m.role === "tool") {
    return `<div class="msg msg-tool" style="--i:${i}">${toolSummaryHtml(m)}</div>`;
  }
  if (m.role === "user") {
    const atts = (m.attachments || [])
      .map((a, ai) => {
        if (a.kind === "image") {
          const src = a.thumbDataUrl || a.dataUrl || "";
          // No payload (legacy wiped rows): show a labeled placeholder
          // instead of a broken-image icon with an empty src.
          return src
            ? `<button type="button" class="att-imgbtn" data-preview="${ai}" data-preview-msg="${idx}" aria-label="Preview ${escapeAttr(a.name || "image")}"><img class="att-img" src="${escapeAttr(src)}" alt="${escapeAttr(a.name || "image")}"></button>`
            : `<span class="att-file att-missing"><span class="ficon">img</span>${escapeHtml(a.name || "image")} (not saved)</span>`;
        }
        if (a.kind === "pdf") {
          return `<button type="button" class="att-card" data-preview="${ai}" data-preview-msg="${idx}" aria-label="Preview ${escapeAttr(a.name || "PDF")}"><span class="ficon ficon-pdf">PDF</span><span class="att-name">${escapeHtml(a.name || "doc.pdf")}</span><span class="att-kind">PDF preview</span></button>`;
        }
        if (a.kind === "text") {
          const t = a.text || "";
          const kind = attKind(a.name, t);
          if (kind === "svg") {
            return `<button type="button" class="att-card att-svg" data-preview="${ai}" data-preview-msg="${idx}" aria-label="Preview ${escapeAttr(a.name || "SVG")}"><span class="att-svgbox">${svgMarkup(t)}</span><span class="att-name">${escapeHtml(a.name || "image.svg")}</span></button>`;
          }
          if (kind === "html") {
            return `<button type="button" class="att-card" data-preview="${ai}" data-preview-msg="${idx}" aria-label="Preview ${escapeAttr(a.name || "HTML")}"><span class="ficon ficon-html">&lt;/&gt;</span><span class="att-name">${escapeHtml(a.name || "page.html")}</span><span class="att-kind">HTML preview</span></button>`;
          }
          if (kind === "md") {
            return `<button type="button" class="att-card att-md" data-preview="${ai}" data-preview-msg="${idx}" aria-label="Preview ${escapeAttr(a.name || "Markdown")}"><span class="att-mdbox md">${renderMarkdown(t.slice(0, 3000))}</span><span class="att-name">${escapeHtml(a.name || "doc.md")}</span></button>`;
          }
          if (kind === "code" || kind === "data") {
            return `<button type="button" class="att-card" data-preview="${ai}" data-preview-msg="${idx}" aria-label="Preview ${escapeAttr(a.name || "file")}"><span class="ficon">${escapeHtml(attIcon(a))}</span><span class="att-name">${escapeHtml(a.name || "file")}</span><span class="att-kind">${escapeHtml(attLang(a.name).toUpperCase())} · tap to view</span></button>`;
          }
          return `<button type="button" class="att-file" data-preview="${ai}" data-preview-msg="${idx}" aria-label="Preview ${escapeAttr(a.name || "file")}"><span class="ficon">txt</span>${escapeHtml(a.name || "file")}</button>`;
        }
        return `<span class="att-file"><span class="ficon">file</span>${escapeHtml(a.name || "file")}</span>`;
      })
      .join("");
    const body = m.content ? `<div class="u-text" dir="auto">${escapeHtml(m.content)}</div>` : "";
    const when = msgTimeHtml(m.ts);
    return `<div class="msg msg-user" style="--i:${i}" data-msg="${idx}"><div class="bubble">${atts}${body}</div>${when}${countHtml(m)}<div class="msg-tools"><button class="mini" data-edit-msg="${idx}">Edit</button><button class="mini" data-fork-msg="${idx}">Fork</button><button class="mini" data-copy-msg="${idx}">Copy</button><button class="mini" data-save-prompt="${idx}" title="Save this message to the prompt library">Save prompt</button><button class="mini is-danger" data-del-msg="${idx}">Delete</button></div></div>`;
  }
  const listen = "speechSynthesis" in window ? `<button class="mini" data-listen="${idx}">Listen</button>` : "";
  const whenA = msgTimeHtml(m.ts);
  if (m.failed) {
    // A turn that never produced a reply stays visible as an actionable
    // error bubble (Retry + kind-specific hint) instead of vanishing.
    // failKind may come from an imported file: own-property lookup only,
    // so prototype names can never leak into the hint.
    const kind = Object.prototype.hasOwnProperty.call(FAIL_HINTS, m.failKind) ? m.failKind : "default";
    const hint = FAIL_HINTS[kind];
    const gw = core.GATEWAYS[state.gateway];
    const keyBtn =
      m.failKind === "auth" && gw && gw.keyed
        ? `<button class="mini" data-open-keys>Add key</button>`
        : "";
    return `<div class="msg msg-assistant" style="--i:${i}"><div class="bubble msg-error"><span class="err-head"><span class="err-ico" aria-hidden="true">⚠</span><span class="err-msg">${escapeHtml(m.failMsg || "Request failed.")}</span></span><span class="err-hint">${escapeHtml(hint)}</span><span class="err-actions">${m.image ? `<button class="mini" data-regen-image="${idx}">Retry</button>` : `<button class="mini" data-regen="${idx}">Retry</button>`}${keyBtn}</span></div>${whenA}<div class="msg-tools"><button class="mini is-danger" data-del-msg="${idx}">Delete</button></div></div>`;
  }
  const flag = m.stopped
    ? `<span class="turn-flag">Stopped</span>`
    : m.interrupted
      ? `<span class="turn-flag turn-flag-err">Interrupted</span>`
      : "";
  const sources = (Array.isArray(m.sources) && m.sources.length) ? m.sources : sourcesForMessage(idx);
  const { body: cleanBody, followUps } = followUpsFrom(m.content || "");
  const isLast = idx === current.messages.length - 1;
  const followHtml = isLast && followUps.length
    ? `<div class="follow-ups">${followUps.map((f) => `<button type="button" class="follow-chip" data-follow="${escapeAttr(f)}">${escapeHtml(f)}</button>`).join("")}</div>`
    : "";
  const imageLabel = m.imageWidth && m.imageHeight ? `${m.imageWidth}×${m.imageHeight}` : m.imageRatio || "";
  const genImage = m.imageUrl
    ? `<div class="gen-image-card"><button type="button" class="gen-image-btn" data-view-image="${idx}" aria-label="Open generated image"><img class="gen-image" src="${escapeAttr(m.imageUrl)}" alt="${escapeAttr(m.imagePrompt || "Generated image")}" loading="lazy"></button><div class="gen-meta"><span>${escapeHtml(imageModelLabel(m.imageModel))}</span><span>${escapeHtml(imageLabel)}</span></div></div>`
    : m.image && !m.failed
      ? `<div class="img-loading" style="aspect-ratio:${m.imageWidth || 1} / ${m.imageHeight || 1}"><span>${escapeHtml(`Generating with ${imageModelLabel(m.imageModel)}…`)}</span></div>`
      : "";
  const toolsHtml = m.image
    ? `${m.imageUrl ? `<button class="mini" data-view-image="${idx}">View</button><button class="mini" data-download-image="${idx}">Download</button><button class="mini" data-reuse-prompt="${idx}">Reuse prompt</button><button class="mini" data-regen-image="${idx}">Regenerate</button>` : ""}${m.content ? listen : ""}<button class="mini is-danger" data-del-msg="${idx}">Delete</button>`
    : `<button class="mini" data-copy-msg="${idx}">Copy</button><button class="mini" data-fork-msg="${idx}">Fork</button><button class="mini" data-regen="${idx}">${m.stopped || m.interrupted ? "Retry" : "Regenerate"}</button>${listen}<button class="mini is-danger" data-del-msg="${idx}">Delete</button>`;
  return `<div class="msg msg-assistant" style="--i:${i}">${thinkBlockHtml(m.reasoning, m.reasoningMs, false)}<div class="bubble md" dir="auto" data-ratio="${escapeAttr(m.imageRatio || "")}">${genImage}${linkifyCitations(renderMarkdown(cleanBody), sources)}</div>${sourcesRowHtml(sources)}${followHtml}
    <div class="msg-tools">${flag}${toolsHtml}</div>${whenA}${countHtml(m)}</div>`;
}

// ---------- attachment previews ----------
// Popular pattern (Sandpack/LibreChat/Lobe): HTML runs only inside a
// hardened sandboxed iframe (allow-scripts, NO allow-same-origin), SVG is
// sanitized via DOMParser before inline render, code uses highlight.js.
const ATT_LANG = { ".js": "javascript", ".mjs": "javascript", ".ts": "typescript", ".py": "python", ".c": "c", ".cpp": "cpp", ".h": "c", ".css": "css", ".html": "xml", ".htm": "xml", ".json": "json", ".yml": "yaml", ".yaml": "yaml", ".sh": "bash", ".toml": "ini", ".ini": "ini", ".csv": "plaintext", ".md": "markdown", ".svg": "xml" };

function attExt(name) {
  const m = String(name || "").toLowerCase().match(/(\.[a-z0-9]+)$/);
  return m ? m[1] : "";
}
function attLang(name) {
  return ATT_LANG[attExt(name)] || "plaintext";
}
function attIcon(a) {
  const e = attExt(a?.name || "");
  if (e === ".html" || e === ".htm") return "</>";
  if (e === ".svg") return "svg";
  if (e === ".md") return "md";
  if (e === ".json") return "{}";
  if (e === ".pdf") return "pdf";
  if (e === ".csv") return "csv";
  return "txt";
}
function attKind(name, text) {
  const e = attExt(name);
  const head = String(text || "").slice(0, 400).trimStart();
  if (e === ".svg" || /^<\?xml[^>]*\?>\s*<svg[\s>]/i.test(head) || /^<svg[\s>]/i.test(head)) return "svg";
  if (e === ".html" || e === ".htm" || /^<!doctype\s+html/i.test(head) || /^<html[\s>]/i.test(head)) return "html";
  if (e === ".md" || e === ".markdown") return "md";
  if (e === ".json") return "data";
  if ([".js", ".mjs", ".ts", ".py", ".c", ".cpp", ".h", ".css", ".sh", ".yml", ".yaml", ".toml", ".ini"].includes(e)) return "code";
  return "text";
}

// Strip script/foreign content from SVG before inline use.
function svgMarkup(text) {
  try {
    const doc = new DOMParser().parseFromString(String(text || ""), "image/svg+xml");
    const svg = doc.querySelector("svg");
    if (!svg) return `<span class="att-file"><span class="ficon">svg</span>SVG</span>`;
    svg.querySelectorAll("script, foreignObject, iframe, object, embed, a").forEach((n) => n.remove());
    svg.querySelectorAll("*").forEach((n) => {
      for (const attr of [...n.attributes]) {
        const an = attr.name.toLowerCase();
        if (an.startsWith("on") || (attr.value || "").trim().toLowerCase().startsWith("javascript:")) n.removeAttribute(attr.name);
        if (an === "xlink:href" || an === "href") n.removeAttribute(attr.name);
      }
    });
    if (!svg.getAttribute("viewBox")) {
      const w = svg.getAttribute("width"), h = svg.getAttribute("height");
      if (w && h) svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    }
    svg.removeAttribute("width");
    svg.removeAttribute("height");
    return new XMLSerializer().serializeToString(svg);
  } catch {
    return `<span class="att-file"><span class="ficon">svg</span>SVG</span>`;
  }
}

let previewState = { att: null, mode: "render" };

function openPreview(a) {
  const sheet = $("#preview-sheet");
  const body = $("#preview-body");
  const toggle = $("#preview-toggle");
  const title = $("#preview-title");
  if (!sheet || !body || !a) return;
  previewState = { att: a, mode: "render" };
  title.textContent = a.name || "Preview";
  body.innerHTML = "";
  toggle.hidden = true;
  openSheet(sheet, document.activeElement);

  if (a.kind === "image") {
    const src = a.dataUrl || a.thumbDataUrl || "";
    if (src) {
      const img = document.createElement("img");
      img.className = "preview-img";
      img.src = src;
      img.alt = a.name || "image";
      body.appendChild(img);
    } else {
      body.innerHTML = `<p class="preview-note">${escapeHtml(a.name || "Image")} is no longer saved on this device.</p>`;
    }
  } else if (a.kind === "pdf") {
    if (a.dataUrl) {
      const obj = document.createElement("object");
      obj.className = "preview-frame";
      obj.data = a.dataUrl;
      obj.type = "application/pdf";
      obj.setAttribute("aria-label", a.name || "PDF preview");
      body.appendChild(obj);
    } else {
      body.innerHTML = `<p class="preview-note">${escapeHtml(a.name || "PDF")} is no longer saved on this device.</p>`;
    }
  } else if (a.kind === "text") {
    const t = a.text || "";
    const kind = attKind(a.name, t);
    const canToggle = kind === "html" || kind === "svg" || kind === "md";
    if (canToggle) {
      toggle.hidden = false;
      toggle.textContent = "Code";
      toggle.onclick = () => {
        previewState.mode = previewState.mode === "render" ? "code" : "render";
        toggle.textContent = previewState.mode === "render" ? "Code" : "Preview";
        paintPreviewBody();
      };
    }
    // Defer one frame: sheet just flipped display:none -> flex; painting
    // the iframe synchronously can leave it blank in some engines.
    requestAnimationFrame(() => paintPreviewBody());
  } else {
    body.innerHTML = `<p class="preview-note">${escapeHtml(a.name || "File")} can be sent to the model but has no inline preview.</p>`;
  }
  $("#preview-close")?.focus();
}

function paintPreviewBody() {
  const body = $("#preview-body");
  const a = previewState.att;
  if (!body || !a) return;
  body.innerHTML = "";
  const codeView = () => {
    const pre = document.createElement("pre");
    pre.className = "preview-code";
    const code = document.createElement("code");
    code.className = "hljs language-" + attLang(a.name);
    code.innerHTML = highlightCode(a.text || "", attLang(a.name));
    pre.appendChild(code);
    body.appendChild(pre);
  };
  if (previewState.mode === "code") {
    codeView();
    return;
  }
  const kind = attKind(a.name, a.text || "");
  if (kind === "html") {
    // Hardened sandbox (Lobe/Sandpack model): opaque origin, no same-origin.
    const frame = document.createElement("iframe");
    frame.className = "preview-frame";
    frame.title = a.name || "HTML preview";
    frame.setAttribute("sandbox", "allow-scripts allow-forms allow-modals");
    frame.setAttribute("referrerpolicy", "no-referrer");
    body.appendChild(frame);
    frame.srcdoc = String(a.text || "");
    const note = document.createElement("p");
    note.className = "preview-note";
    note.textContent = "Sandboxed preview — scripts run isolated; nothing leaves this frame.";
    body.appendChild(note);
  } else if (kind === "svg") {
    const box = document.createElement("div");
    box.className = "preview-svg";
    box.innerHTML = svgMarkup(a.text || "");
    body.appendChild(box);
  } else if (kind === "md") {
    const div = document.createElement("div");
    div.className = "md preview-md";
    div.innerHTML = renderMarkdown(a.text || "");
    body.appendChild(div);
    wireCopyButtons(div);
  } else {
    codeView();
  }
}

function closePreview() {
  const sheet = $("#preview-sheet");
  if (!sheet) return;
  closeSheet(sheet);
  const body = $("#preview-body");
  if (body) body.innerHTML = ""; // stop any sandboxed scripts/audio
  previewState = { att: null, mode: "render" };
}

function wireMessageExtras() {
  $$("[data-follow]").forEach((b) =>
    b.addEventListener("click", () => {
      const inp = $("#input");
      if (!inp) return;
      inp.value = b.dataset.follow || "";
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      autoGrow();
      inp.focus();
    })
  );
  $$("[data-preview]").forEach((el) =>
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const m = current?.messages[Number(el.dataset.previewMsg)];
      const a = m?.attachments?.[Number(el.dataset.preview)];
      if (a) openPreview(a);
    })
  );
  $$("[data-copy-msg]").forEach((b) =>
    b.addEventListener("click", async () => {
      const m = current.messages[Number(b.dataset.copyMsg)];
      const prev = b.textContent;
      try {
        await navigator.clipboard.writeText(m.content || "");
        b.textContent = "Copied ✓";
        b.classList.add("is-copied");
        setTimeout(() => {
          b.textContent = prev;
          b.classList.remove("is-copied");
        }, 1500);
        toast("Copied", "ok", 1400);
      } catch {
        toast("Clipboard blocked by the browser.", "error");
      }
    })
  );
  $$("[data-regen]").forEach((b) =>
    b.addEventListener("click", () => regenerate(Number(b.dataset.regen)))
  );
  $$("[data-regen-image]").forEach((b) =>
    b.addEventListener("click", () => regenerateImage(Number(b.dataset.regenImage)))
  );
  $$("[data-view-image]").forEach((b) =>
    b.addEventListener("click", () => openImageViewer(Number(b.dataset.viewImage)))
  );
  $$("[data-download-image]").forEach((b) =>
    b.addEventListener("click", () => {
      const m = current?.messages[Number(b.dataset.downloadImage)];
      if (m?.imageUrl) downloadImage(m.imageUrl, core.imageDownloadName(m));
    })
  );
  $$("[data-reuse-prompt]").forEach((b) =>
    b.addEventListener("click", () => reuseImagePrompt(Number(b.dataset.reusePrompt)))
  );
  $$("[data-fork-msg]").forEach((b) =>
    b.addEventListener("click", () => forkFromMessage(Number(b.dataset.forkMsg)))
  );
  $$("[data-edit-msg]").forEach((b) =>
    b.addEventListener("click", () => editMessage(Number(b.dataset.editMsg)))
  );
  $$("[data-del-msg]").forEach((b) =>
    b.addEventListener("click", () => deleteMessage(Number(b.dataset.delMsg)))
  );
  $$("[data-save-prompt]").forEach((b) =>
    b.addEventListener("click", () => {
      const m = current && current.messages[Number(b.dataset.savePrompt)];
      if (!m || !m.content) return;
      const entry = savePromptEntry("", m.content);
      if (entry) toast(`Saved prompt: ${entry.title}`, "ok", 2200);
      else toast("That prompt is already in your library.", "info", 2200);
    })
  );
  $$("[data-open-keys]").forEach((b) =>
    b.addEventListener("click", () => openKeySettings(state.gateway))
  );
  $$("[data-listen]").forEach((b) =>
    b.addEventListener("click", () => listenTo(Number(b.dataset.listen)))
  );
}

function editMessage(index) {
  if (!current || state.streaming || imageBusy) return;
  const wrap = document.querySelector(`.msg[data-msg="${index}"]`);
  const m = current.messages[index];
  if (!wrap || !m || m.role !== "user") return;
  const bubble = wrap.querySelector(".bubble");
  const editor = document.createElement("div");
  editor.className = "edit-box";
  editor.innerHTML = `<textarea rows="3" aria-label="Edit message">${escapeHtml(m.content || "")}</textarea>
    <div class="edit-actions"><button class="mini" data-save>Resend</button><button class="mini" data-cancel>Cancel</button></div>`;
  bubble.replaceChildren(editor);
  const ta = editor.querySelector("textarea");
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  editor.querySelector("[data-cancel]").addEventListener("click", () => renderChat());
  editor.querySelector("[data-save]").addEventListener("click", () => {
    const text = ta.value.trim();
    if (!text) return;
    // Validate before truncating: a blocked resend (offline, key needed…)
    // must not delete the future and then fail to send anything.
    if (checkSendReady(m.attachments || [])) return;
    // truncate the future (like ChatGPT edit), replace text, resend as a
    // fresh turn; attachments ride along instead of being silently dropped.
    current.messages = current.messages.slice(0, index);
    saveChats();
    renderChat();
    send(text, m.attachments || []);
  });
}

// ---------- read-aloud (TTS) ----------
// One active playback at a time, keyed by message index. Markdown is
// cleaned to speakable prose (code blocks skipped when prose exists),
// chunked at sentence boundaries (Chromium truncates very long
// utterances), and spoken with the preferred device voice.
let ttsState = { index: null, chunks: [], pos: 0, timer: null, onDone: null };

function speechText(md) {
  let s = String(md || "");
  const hasProse = s.replace(/```[\s\S]*?```/g, "").trim().length > 40;
  if (hasProse) s = s.replace(/```[\s\S]*?```/g, " ");
  s = s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[#>*_`~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.slice(0, 12000);
}

function speechChunks(text) {
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [text];
  const out = [];
  let cur = "";
  for (const sent of sentences) {
    if ((cur + " " + sent).trim().length > 220 && cur.trim()) {
      out.push(cur.trim());
      cur = sent;
    } else {
      cur += " " + sent;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out.length ? out : [text];
}

function pickVoice() {
  const voices = window.speechSynthesis?.getVoices?.() || [];
  if (!voices.length) return null;
  const saved = store.get(LS.ttsVoice);
  if (saved) {
    const v = voices.find((x) => x.voiceURI === saved || x.name === saved);
    if (v) return v;
  }
  const lang = (navigator.language || "en").slice(0, 2).toLowerCase();
  return (
    voices.find((v) => v.lang?.toLowerCase().startsWith(lang) && v.localService) ||
    voices.find((v) => v.lang?.toLowerCase().startsWith(lang)) ||
    voices.find((v) => v.default) ||
    voices[0]
  );
}

function stopTts(announce = true) {
  if (ttsState.timer) clearTimeout(ttsState.timer);
  ttsState = { index: null, chunks: [], pos: 0, timer: null, onDone: null };
  try { window.speechSynthesis?.cancel(); } catch { /* no-op */ }
  $$("[data-listen]").forEach((b) => {
    b.textContent = "Listen";
    b.classList.remove("is-speaking");
  });
  syncWakeLock();
  if (announce) toast("Stopped reading.", "info", 1200);
}

function speakNext() {
  if (ttsState.index == null) return;
  const text = ttsState.chunks[ttsState.pos];
  if (!text) {
    const idx = ttsState.index;
    const done = ttsState.onDone; // hands-free continuation (dropped by stopTts)
    stopTts(false);
    const btn = document.querySelector(`[data-listen="${idx}"]`);
    if (btn) btn.textContent = "Listen";
    if (done) done();
    return;
  }
  const u = new SpeechSynthesisUtterance(text);
  const voice = pickVoice();
  if (voice) u.voice = voice;
  u.lang = voice?.lang || navigator.language || "en-US";
  u.rate = 1;
  u.onend = () => {
    if (ttsState.index == null) return;
    ttsState.pos += 1;
    // Chromium sometimes stalls long queues; restart chunk-by-chunk.
    ttsState.timer = setTimeout(speakNext, 30);
  };
  u.onerror = () => stopTts(false);
  try { window.speechSynthesis.speak(u); } catch { stopTts(false); }
}

function listenTo(index, onDone = null) {
  const m = current && current.messages[index];
  if (!m || !("speechSynthesis" in window)) return;
  if (window.speechSynthesis.getVoices().length === 0) {
    // Voices load async on Chromium; retry once after voiceschanged.
    const once = () => {
      window.speechSynthesis.removeEventListener("voiceschanged", once);
      listenTo(index, onDone);
    };
    window.speechSynthesis.addEventListener("voiceschanged", once);
    setTimeout(() => window.speechSynthesis.removeEventListener("voiceschanged", once), 1200);
    toast("Loading voices…", "info", 1200);
    return;
  }
  if (ttsState.index === index) {
    stopTts();
    return;
  }
  stopTts(false);
  const plain = speechText(m.content || "");
  if (!plain) return;
  ttsState = { index, chunks: speechChunks(plain), pos: 0, timer: null, onDone };
  $$("[data-listen]").forEach((b) => {
    const on = Number(b.dataset.listen) === index;
    b.textContent = on ? "Stop" : "Listen";
    b.classList.toggle("is-speaking", on);
  });
  speakNext();
  syncWakeLock();
  if (onDone) toast("Hands-free: reading the reply…", "info", 1800);
  else toast("Reading aloud… tap Stop to end.", "info", 1800);
}

// Stop speech when the page is hidden/unloaded (no orphan audio).
document.addEventListener("visibilitychange", () => {
  if (document.hidden && ttsState.index != null) stopTts(false);
  else if (!document.hidden) syncWakeLock();
});
window.addEventListener("pagehide", () => stopTts(false));

// Screen Wake Lock while a reply streams or is read aloud: phones otherwise
// dim or lock mid-answer. Feature-detected; re-acquired on visibilitychange
// (the platform releases the lock whenever a page gets hidden).
let wakeLock = null;
async function syncWakeLock() {
  const need = !!(liveStreams.size || ttsState.index != null || imageBusy);
  if (!need) {
    if (wakeLock) {
      try { await wakeLock.release(); } catch { /* no-op */ }
      wakeLock = null;
    }
    return;
  }
  if (wakeLock || !navigator.wakeLock || typeof navigator.wakeLock.request !== "function") return;
  if (document.visibilityState !== "visible") return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => { wakeLock = null; });
  } catch {
    wakeLock = null;
  }
}

// ---------- Dictation + hands-free conversation ----------
// Web Speech recognition (Chrome/Android + Safari). One path serves the mic
// button (fills the composer) and hands-free mode (auto-sends on end).
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let recog = null;
let micBase = "";

function startDictation({ autoSend = false } = {}) {
  const micBtn = $("#mic");
  if (!SR || recog || !micBtn) return;
  recog = new SR();
  recog.lang = navigator.language || "en-US";
  recog.interimResults = true;
  recog.continuous = false;
  micBase = autoSend ? "" : ($("#input")?.value || "");
  let finalText = "";
  recog.onresult = (ev) => {
    let interim = "";
    for (const r of ev.results) {
      if (r.isFinal) finalText += r[0].transcript;
      else interim += r[0].transcript;
    }
    const inp = $("#input");
    if (inp) {
      inp.value = (micBase + (micBase && finalText ? " " : "") + finalText + interim).trimStart();
      autoGrow();
    }
  };
  recog.onend = () => {
    recog = null;
    micBtn.classList.remove("listening");
    if (!autoSend) return;
    const q = finalText.trim();
    if (handsFreeOn && q) send(q);
    else if (handsFreeOn) toast("Hands-free stopped — didn't catch a question.", "info", 2600);
  };
  recog.onerror = () => {
    recog = null;
    micBtn.classList.remove("listening");
    toast("Dictation stopped (mic permission or network?).", "error", 3000);
  };
  micBtn.classList.add("listening");
  try { recog.start(); } catch { micBtn.classList.remove("listening"); recog = null; }
}

function stopDictation() {
  if (!recog) return;
  try { recog.stop(); } catch { /* no-op */ }
}

// Hands-free voice: after a finished reply, speak it (the existing TTS path)
// and then reopen the mic for the next question, which auto-sends on end.
// Every hop goes through the normal send() gates; an explicit Stop, turning
// the setting off, or a visible page-hide ends the loop.
let handsFreeOn = false;
function applyHandsFree(on) {
  const v = on === false || on === "off" ? "off" : "on";
  store.set(LS.handsfree, v);
  handsFreeOn = v === "on";
  const sel = $("#handsfree-toggle");
  if (sel) sel.value = v;
  if (!handsFreeOn) {
    stopDictation();
    if (ttsState.onDone) stopTts(false); // auto-speak only; a manual Listen keeps going
  }
}

function handsFreeAfterReply(index) {
  if (!handsFreeOn || !("speechSynthesis" in window) || !SR) return;
  listenTo(index, () => {
    if (!handsFreeOn) return;
    toast("Hands-free: listening…", "info", 1800);
    startDictation({ autoSend: true });
  });
}

function renderContext() {
  const meta = currentModelMeta();
  const used = core.estimateTokens(current && current.messages ? current.messages : []);
  const st = core.contextState(used, meta ? meta.ctx : 0);
  const bar = $("#ctx-bar");
  const label = $("#ctx-label");
  bar.style.width = st.limit ? Math.min(100, st.ratio * 100).toFixed(1) + "%" : "0%";
  bar.className = "ctx-fill lvl-" + st.level;
  label.textContent = st.limit
    ? `~${formatNum(used)} / ${formatNum(st.limit)} tokens`
    : `~${formatNum(used)} tokens`;
  const warn = $("#ctx-warn");
  if (st.level === "full" || st.level === "high") {
    warn.hidden = false;
    warn.textContent =
      st.level === "full"
        ? "Context almost full — answers may be cut. Start a new chat or pick a bigger-context model."
        : "Context getting full — consider a new chat soon.";
    warn.className = "ctx-warn " + st.level;
  } else {
    warn.hidden = true;
  }
}

// ---------- sending ----------
// Cross-provider failover (Exa consensus pattern): when the picked
// provider hard-fails (auth/quota/outage/timeout), retry the same turn on
// the next listed free model that can serve it — same model id on another
// gateway first (Kilo/OpenRouter twins), then best scored in-gateway,
// then best scored overall. Vision-required turns only move to vision
// models. Keyless gateways always eligible; keyed only with a saved key.
const FAILOVER_KINDS = new Set(["auth", "rate", "server", "timeout", "network", "empty", "tools", "model", "http", "context"]);
function failoverCandidates(filesWanted) {
  const wantVision = (filesWanted || []).some((f) => f.kind === "image");
  const eligible = (m) => {
    if (wantVision && !(m.caps || []).includes("vision")) return false;
    const gw = core.GATEWAYS[m.gate];
    if (!gw) return false;
    if (gw.keyed && core.needsKey(gw, state.keys[gw.id])) return false;
    return true;
  };
  const score = (m) => {
    let sc = 0;
    if ((m.caps || []).includes("tools")) sc += 4;
    if ((m.caps || []).includes("reasoning")) sc += 1;
    if (m.ctx >= 262144) sc += 2;
    else if (m.ctx >= 131072) sc += 1;
    // Same boundary/case rules as the rebuildModels picker score: routers
    // and auto-rows are penalized identically wherever they are ranked.
    if (/(^|\/)(auto|router)([-/]|$)/i.test(m.id || "")) sc -= 3;
    return sc;
  };
  const pool = state.models.filter((m) => !(m.gate === state.gateway && m.id === state.model) && eligible(m));
  const sameIdOther = pool.filter((m) => m.gate !== state.gateway && (m.id === state.model || m.id.replace(/:free$/, "") === state.model.replace(/:free$/, "")));
  const otherGw = pool.filter((m) => m.gate !== state.gateway && !sameIdOther.includes(m));
  const sameGw = pool.filter((m) => m.gate === state.gateway);
  const byScore = (a, b) => score(b) - score(a) || (b.ctx || 0) - (a.ctx || 0);
  otherGw.sort(byScore);
  sameGw.sort(byScore);
  const ordered = [...sameIdOther, ...otherGw, ...sameGw];
  if (state._failoverKind === "context") {
    const curCtx = (state.models.find((m) => m.id === state.model && m.gate === state.gateway) || {}).ctx || 0;
    ordered.sort((a, b) => ((b.ctx || 0) > curCtx) - ((a.ctx || 0) > curCtx) || byScore(a, b));
  }
  return ordered.slice(0, 3);
}

// Shared pre-send validation for fresh sends AND retries. Returns "" when
// the turn may proceed, else a blocker id (the toast already fired).
// regenerate()/editMessage() run this BEFORE mutating history, so a blocked
// retry can never eat the user turn. `files` is whatever attachments the
// turn would carry (staged files, or preset ones for retries).
function checkSendReady(files) {
  if (navigator.onLine === false) {
    toast("You're offline — reconnect to send.", "error", 4000);
    return "offline";
  }
  const activeGw = core.GATEWAYS[state.gateway];
  if (activeGw && core.needsKey(activeGw, state.keys[activeGw.id])) {
    toast(
      activeGw.keylessCatalog
        ? `${activeGw.name} models list free, but sending needs your key.`
        : `${activeGw.name} needs your free API key first.`,
      "error",
      6000
    );
    promptForKey(activeGw);
    return "key";
  }
  if (!currentModelMeta()) {
    toast("No free model available yet — wait for the catalog or check your network.", "error");
    return "nomodel";
  }
  // Send-time backstop: an image staged before a model switch must not go
  // to a model that cannot see it. Block before anything is pushed.
  if ((files || []).some((f) => f.kind === "image")) {
    const meta = currentModelMeta();
    if (meta && !(meta.caps || []).includes("vision")) {
      toast(
        `"${meta.label || state.model}" can't see images — pick a vision (VL) model or remove the photo. Text files still work.`,
        "error",
        6000
      );
      return "vision";
    }
  }
  return "";
}

async function send(text, presetFiles) {
  if (current && liveStreams.has(current.id)) return;
  // The draft owner is captured BEFORE the fork path below can re-point
  // `current`: sent text always clears the draft of the chat it came from.
  const draftOwner = current ? current.id : "";
  // Graceful offline: say why nothing happens instead of failing silently
  // (the send button is also disabled while offline, but Enter still submits).
  // Checked before the staging wait so an offline tap fails instantly;
  // checkSendReady re-checks it for retry callers.
  if (navigator.onLine === false) {
    toast("You're offline — reconnect to send.", "error", 4000);
    return;
  }
  // let in-flight file reads land before capturing attachments
  for (let i = 0; i < 40 && state.staging > 0; i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (state.staging > 0) {
    toast("Still loading that attachment…", "info", 2500);
    return;
  }
  // Two Enter presses while a slow attachment staged could both resume
  // here; the first one owns the stream for this chat.
  if (current && liveStreams.has(current.id)) return;
  // `text` wins when it is a string (even ""): attachment-only retries pass
  // "" explicitly and must never pick up whatever sits in the composer.
  const content = (typeof text === "string" ? text : $("#input").value || "").trim();
  if (!content && !state.files.length && !(presetFiles && presetFiles.length)) return;
  noteChatActivity();
  if (!state.onboarded) {
    // First real send: the intro card has done its job.
    state.onboarded = true;
    store.set(LS.onboard, "1");
  }
  if (checkSendReady(presetFiles && presetFiles.length ? presetFiles : state.files)) return;
  recordPromptHistory(content);
  promptHistoryIdx = -1;
  if (!current) current = newChat();
  if (current.shared) {
    // Shared-link chats are read-only copies: sending forks a normal chat
    // seeded with the visible history. True secret chats stay in place
    // (they are already unsaved by construction).
    const forked = {
      id: "c" + Date.now().toString(36),
      title: (current.title || "Chat").replace(/^🔒\s*/, "") || "Chat",
      messages: current.messages.slice(),
      model: state.model,
      custom: "",
      secret: false,
      updated: Date.now(),
    };
    state.chats.unshift(forked);
    state.activeId = forked.id;
    current = forked;
    renderChatList();
  }
  const ownerChat = current;
  const refreshOwnerView = () => {
    renderChatList();
    syncStreamState();
    refreshStreamControls();
    if (current === ownerChat) renderChat();
  };
  if (ownerChat.title === "New chat") {
    ownerChat.title = content.slice(0, 48) || "Attachment";
    renderChatList();
  }
  const files = presetFiles ? presetFiles.slice() : state.files.slice();
  // History always carries the attachments (pushed below, then expanded by
  // buildMessages), so never fold `files` a second time into the wire —
  // that duplicated image/text parts on regenerate/edit-resend turns.
  const wireFiles = [];
  // Attachments live on the message so they render in the conversation and
  // survive reloads. Text bodies ride along for the wire format only.
  ownerChat.messages.push({
    role: "user",
    content,
    attachments: files.map((f) => ({
      name: f.name,
      kind: f.kind,
      dataUrl: f.dataUrl,
      thumbDataUrl: f.thumbDataUrl,
      text: f.text,
    })),
  });
  ownerChat.model = state.model;
  ownerChat.updated = Date.now();
  saveChats();
  clearFiles();
  $("#input").value = "";
  setDraft(draftOwner, ""); // sent → draft gone (mirrors the input, instantly)
  flushDrafts();
  autoGrow();

  const assistant = { role: "assistant", content: "", reasoning: "", reasoningMs: 0, ts: Date.now() };
  ownerChat.messages.push(assistant);
  const abort = new AbortController();
  liveStreams.set(ownerChat.id, { abort, start: Date.now() });
  syncStreamState();
  scrollPinned = true;
  renderChat();
  // Screen-reader contract: busy while streaming, one completion
  // announcement at the end (never per-token). Focus stays in composer.
  const sr = $("#sr-status");
  if (sr) sr.textContent = "";
  const liveWrap = $("#messages").lastElementChild;
  if (liveWrap) liveWrap.setAttribute("aria-busy", "true");
  const announceDone = (text) => {
    if (liveWrap) liveWrap.removeAttribute("aria-busy");
    if (sr) {
      sr.textContent = "";
      // Defer so the live region registers the change.
      setTimeout(() => { if (sr) sr.textContent = text; }, 60);
    }
  };
  // Live thinking block: open while reasoning streams, collapses on answer.
  // One live block per assistant turn, guaranteed: drop any leftover
  // live block first (a previous render may have detached its node).
  document.querySelectorAll(".think.live").forEach((el) => el.remove());
  const thinkEl = document.createElement("details");
  thinkEl.className = "think live";
  thinkEl.open = true;
  thinkEl.innerHTML = `<summary><span class="think-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="think-label">Thinking…</span><span class="think-chev">▾</span></summary><div class="think-body md"></div>`;
  const thinkBody = thinkEl.querySelector(".think-body");
  const thinkLabel = thinkEl.querySelector(".think-label");
  const msgWrap = $("#messages").lastElementChild;
  msgWrap?.prepend(thinkEl);
  const thinkT0 = Date.now();
  assistant._thinkT0 = thinkT0;
  let bubble = $("#messages").lastElementChild?.querySelector(".bubble");
  bubble?.classList.add("is-streaming");
  syncStreamState();
  syncWakeLock();
  setMascot("thinking");
  refreshStreamControls();

  const gateway = core.GATEWAYS[state.gateway];
  let reqMessages = [
    { role: "system", content: core.composeSystem([state.humanMode ? core.humanModePrompt() : "", core.personaPrompt(state.persona), state.custom, ownerChat.custom || ""]) },
    ...buildMessages(wireHistory(ownerChat, assistant), wireFiles),
  ];

  // GitHub MCP tools (runtime-discovered; empty without a token or on failure).
  const ghTools = await githubMcp.ghTools();
  if (ghTools.length === 0 && githubMcp.ghStatus().state === "error") {
    toast("GitHub MCP: " + githubMcp.ghStatus().detail, "error", 6000);
  }
  // Wolfram Cloud MCP tools (keyless, free; runtime-discovered, empty on failure).
  const wfTools = await wolframMcp.wfTools();

  try {
    // Attempt ladder: picked model first; on hard provider failure,
    // fail over silently to the next eligible free model (notified).
    let modelId = state.model;
    let attemptGw = gateway;
    let attemptMeta = state.models.find((m) => m.id === modelId && m.gate === state.gateway) || null;
    let failoverTried = 0;
    let out;
    for (;;) {

    // rAF-throttled, block-aware paint: closed markdown blocks render
    // once; the open tail is a cheap text node (no O(n^2) reparse).
    let paintQueued = false;
    const streamPaintState = { stable: null, html: "" };
    const thinkPaintState = { stable: null, html: "" };
    const queuePaint = () => {
      if (paintQueued) return;
      paintQueued = true;
      requestAnimationFrame(() => {
        paintQueued = false;
        if (current !== ownerChat) return;
        const lastWrap = $("#messages").lastElementChild;
        const visibleBubble = lastWrap && typeof lastWrap.querySelector === "function" ? lastWrap.querySelector(".bubble") : null;
        if (visibleBubble) bubble = visibleBubble;
        const stayPinned = scrollPinned;
        if (bubble) paintStreamBubble(bubble, assistant.content, streamPaintState, Array.isArray(assistant.sources) ? assistant.sources : []);
        // Preview OFF: skip the live think-body paint entirely (the block
        // stays open with its static "Thinking…" label; the reasoning still
        // accumulates and the final collapsed block is identical).
        if (thinkPreviewOn && assistant.reasoning) {
          if (thinkEl.isConnected !== false) {
            const stick =
              thinkBody.scrollHeight - thinkBody.scrollTop - thinkBody.clientHeight < 40;
            paintStreamBubble(thinkBody, assistant.reasoning, thinkPaintState, []);
            if (stick) scrollTopInstant(thinkBody, thinkBody.scrollHeight);
          }
        }
        // Once answer tokens exist onToken has collapsed the block; a
        // pending frame must not re-open it or rewind the label.
        if (!assistant.content && thinkEl.isConnected !== false) {
          thinkEl.open = true;
          if (thinkPreviewOn) {
            thinkLabel.textContent = assistant.reasoning
              ? `Thinking… ${Math.max(1, Math.round((Date.now() - thinkT0) / 1000))}s`
              : thinkLabel.textContent;
          }
        }
        if (stayPinned) scrollToBottom({ force: true });
        else scrollToBottom();
      });
    };
    reqMessages = [
      { role: "system", content: core.composeSystem([state.humanMode ? core.humanModePrompt() : "", core.personaPrompt(state.persona), state.custom, ownerChat.custom || ""]) },
      ...buildMessages(wireHistory(ownerChat, assistant), wireFiles),
    ];
    try {
    out = await streamChat({
      gateway: attemptGw,
      model: modelId,
      modelMeta: attemptMeta,
      apiKey: state.keys[attemptGw.id] || "",
      messages: reqMessages,
      tools: [...core.TOOLS, ...ghTools, ...wfTools],
      effort: state.effort,
      signal: abort.signal,
      onReasoning: (chunk) => {
        assistant.reasoning += chunk;
        if (!assistant.reasoningMs) assistant.reasoningMs = Date.now() - thinkT0;
        // Painted by queuePaint (rAF) — no per-chunk layout reads.
        // Interleaved models must not re-open a collapsed block.
        if (!assistant.content) {
          thinkEl.open = true;
          // Chunk-time read: a mid-stream toggle flip lands on the next chunk.
          if (thinkPreviewOn) thinkLabel.textContent = `Thinking… ${Math.max(1, Math.round((Date.now() - thinkT0) / 1000))}s`;
        }
        queuePaint();
      },
      onToken: (tok) => {
        assistant.content += tok;
        if (assistant.reasoning) {
          assistant.reasoningMs = assistant.reasoningMs || Date.now() - thinkT0;
          thinkEl.open = false;
          thinkLabel.textContent = formatThinkMs(assistant.reasoningMs) || "Thought";
        }
        setMascot("speaking");
        queuePaint();
      },
      onTool: (name) => {
        thinkLabel.textContent = `Using ${name}…`;
        setMascot("working");
      },
      onSources: (sources) => {
        assistant.sources = Array.isArray(sources) ? sources.slice() : [];
        streamPaintState.sourcesKey = null;
        queuePaint();
      },
    });

    break; // success: exit attempt loop
    } catch (err) {
      const kind = err && err.kind;
      state._failoverKind = kind;
      const canFailover =
        store.get(LS.autoRouteModel) !== "off" &&
        !(err && err.name === "AbortError") &&
        FAILOVER_KINDS.has(kind) &&
        !abort.signal.aborted &&
        failoverTried < 2;
      if (!canFailover) throw err;
      const cands = failoverCandidates(files);
      const next = cands[failoverTried];
      failoverTried += 1;
      if (!next) throw err;
      attemptGw = core.GATEWAYS[next.gate];
      modelId = next.id;
      attemptMeta = next;
      assistant.content = "";
      assistant.reasoning = "";
      delete assistant.sources;
      streamPaintState.stable = null;
      streamPaintState.html = "";
      streamPaintState.sourcesKey = null;
      thinkPaintState.stable = null;
      thinkPaintState.html = "";
      toast(`⚠ ${gateway.name} failed (${kind || "error"}) — retrying on ${next.gate}/${next.id}`, "info", 3500);
      continue;
    }
    }
    // `break` after a truncated stream can land here with out unset:
    // keep whatever already streamed instead of dereferencing undefined.
    if (out) {
      assistant.content = out.text || assistant.content;
      if (out.reasoning) assistant.reasoning = out.reasoning;
      if (out.reasoningMs) assistant.reasoningMs = out.reasoningMs;
      // Citation sources ride on the persisted assistant message so the
      // final render linkifies [n] + shows the Sources row, and they
      // survive reloads. The wire never sees them: buildMessages keeps
      // role and content only. Regenerate/edit-resend re-run send(), so
      // they capture sources the same way.
      if (Array.isArray(out.sources) && out.sources.length) assistant.sources = out.sources;
      if (out.model && attemptGw.id === state.gateway && out.model !== modelId) ownerChat.servedBy = out.model;
      else if (attemptGw.id !== state.gateway) ownerChat.servedBy = attemptGw.id + "/" + modelId;
    }
    delete assistant._thinkT0;
    bubble?.classList.remove("is-streaming");
    thinkEl.remove();
    saveChats();
    refreshOwnerView();
    announceDone("Reply complete.");
    setMascot("happy");
    if (handsFreeOn && current === ownerChat && (assistant.content || "").trim()) {
      const doneIdx = ownerChat.messages.indexOf(assistant);
      if (doneIdx >= 0) handsFreeAfterReply(doneIdx);
    }
    setTimeout(() => setMascot("idle"), 1300);
    if (current === ownerChat) maybeRefocusComposer();
  } catch (err) {
    bubble?.classList.remove("is-streaming");
    thinkEl?.remove();
    if (err.name === "AbortError") {
      // Keep whatever streamed so far (marked stopped), like other chat apps.
      if (assistant.content || assistant.reasoning) {
        assistant.stopped = true;
        saveChats();
        refreshOwnerView();
      } else {
        ownerChat.messages.pop();
        refreshOwnerView();
      }
      setMascot("error");
      setTimeout(() => setMascot("idle"), 1600);
      announceDone("Reply stopped.");
      if (current === ownerChat) maybeRefocusComposer();
      toast("Stopped.", "info", 1600);
    } else {
      const msg =
        err instanceof ChatError ? err.message : String(err.message || err);
      // Keep partial output visibly; never swallow a silent empty assistant.
      if (assistant.content || assistant.reasoning) {
        assistant.interrupted = true;
        saveChats();
        refreshOwnerView();
      } else {
        // A total failure stays as a visible error bubble with Retry and a
        // kind-specific hint (auth/rate/network/…) — an actionable dead end
        // beats a reply that vanished. The !m.failed wire filter keeps it
        // out of the next request's history.
        assistant.failed = true;
        assistant.failMsg = msg;
        assistant.failKind = (err && err.kind) || "http";
        saveChats();
        refreshOwnerView();
      }
      setMascot("error");
      setTimeout(() => setMascot("idle"), 1800);
      announceDone("Reply failed. " + msg);
      showError(msg, err.kind);
    }
  } finally {
    liveStreams.delete(ownerChat.id);
    syncStreamState();
    refreshStreamControls();
    syncWakeLock();
    renderContext();
  }
}

function showError(msg, kind) {
  toast(msg, "error", 7000);
  const box = $("#error-actions");
  if (kind === "context") {
    box.hidden = false;
  }
}

// Branch the open chat from one message: a new chat holding every message up
// to and including `index`, switched to immediately. Secret chats fork secret
// (never persisted); shared-link copies fork into a normal chat.
function forkFromMessage(index) {
  if (!current || state.streaming || imageBusy) return;
  const now = Date.now();
  const fork = core.forkChat(
    current,
    index,
    "c" + now.toString(36),
    now,
    state.model || current.model || ""
  );
  state.chats.unshift(fork);
  state.activeId = fork.id;
  current = fork;
  if (!fork.secret) store.set(LS.active, fork.id);
  saveChats();
  renderChatList();
  renderChat();
  restoreDraft();
  $("#input").focus();
  toast("Forked a new chat from this message.", "ok", 2200);
}

function regenerate(index) {
  if (!current || state.streaming || imageBusy) return;
  const m = current.messages[index];
  if (!m || m.role !== "assistant") return;
  const lastUser = current.messages.slice(0, index).filter((x) => x.role === "user").pop();
  if (!lastUser || (!String(lastUser.content || "").trim() && !(lastUser.attachments || []).length)) {
    toast("Nothing to regenerate from.", "info");
    return;
  }
  // Validate the same preconditions send() enforces BEFORE dropping the
  // user turn — a blocked retry (offline, key needed, vision mismatch…)
  // must never eat history.
  if (checkSendReady(lastUser.attachments || [])) return;
  // drop this assistant + everything after, resend the preceding user turn
  current.messages = current.messages.slice(0, index);
  current.messages.pop();
  saveChats();
  renderChat();
  // Preserve attachments (images/text) from the original turn.
  send(lastUser.content, lastUser.attachments || []);
}

// Delete one message — really its whole turn: the message plus everything
// after it up to the next user message, so no orphaned assistant/tool rows
// are left behind. Undo restores the exact slice into the same chat.
function deleteMessage(index) {
  if (!current || state.streaming) return;
  if (imageBusy && imageOwner === current) {
    toast("Wait for the image to finish or press Stop before deleting a message.", "info", 3000);
    return;
  }
  closeImageViewer();
  const chat = current;
  const m = chat.messages[index];
  if (!m) return;
  let end = index + 1;
  while (end < chat.messages.length && chat.messages[end].role !== "user") end += 1;
  const removed = chat.messages.splice(index, end - index);
  saveChats();
  renderChat();
  toastWithUndo(
    removed.length === 1 ? "Message deleted." : `${removed.length} messages deleted.`,
    () => {
      chat.messages.splice(Math.min(index, chat.messages.length), 0, ...removed);
      saveChats();
      if (state.activeId === chat.id) renderChat();
    }
  );
}

// ---------- chat list ----------
// ---------- composer drafts ----------
// Unsent composer text per chat, Telegram/WhatsApp convention: saved as the
// user types (memory instantly, localStorage debounced 500 ms, flushed on
// pagehide/visibilitychange), restored when a chat is opened, cleared on
// send or when the input empties. Secret chats never touch storage — their
// drafts live in memory only, exactly like the chats themselves. Malformed
// blobs read as no drafts; a failed write never interrupts typing.
let draftMem = {}; // {chatId: text} — every chat, this session
let draftPersistTimer = 0;

function loadDrafts() {
  try {
    const raw = JSON.parse(store.get(LS.drafts) || "{}");
    const out = {};
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === "string" && v.trim()) out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}
function persistDrafts() {
  const out = {};
  for (const [id, text] of Object.entries(draftMem)) {
    if (!text || !text.trim()) continue;
    const c = state.chats.find((x) => x.id === id);
    if (c && !c.secret) out[id] = text; // secret/unknown chats stay in memory
  }
  if (Object.keys(out).length) store.set(LS.drafts, JSON.stringify(out));
  else store.remove(LS.drafts);
}
function scheduleDraftPersist() {
  clearTimeout(draftPersistTimer);
  draftPersistTimer = setTimeout(persistDrafts, 500);
}
function flushDrafts() {
  clearTimeout(draftPersistTimer);
  draftPersistTimer = 0;
  persistDrafts();
}
function getDraft(chatId) {
  return (chatId && draftMem[chatId]) || "";
}
function setDraft(chatId, text) {
  if (!chatId) return;
  if (text && text.trim()) draftMem[chatId] = text;
  else delete draftMem[chatId];
  paintDraftIndicator(chatId);
  scheduleDraftPersist();
}
function restoreDraft() {
  const inp = $("#input");
  if (!inp || !current) return;
  inp.value = getDraft(current.id);
  autoGrow();
}
function paintDraftIndicator(chatId) {
  // The pill is decorative: environments without CSS (test stubs) skip it.
  const row = typeof CSS !== "undefined" && CSS.escape
    ? document.querySelector(`.chat-row[data-id="${CSS.escape(chatId)}"]`)
    : null;
  if (!row || typeof row.querySelector !== "function") return; // secret chats are never listed
  const has = !!getDraft(chatId);
  const pill = row.querySelector(".c-draft");
  if (has && !pill) {
    const span = document.createElement("span");
    span.className = "c-draft";
    span.textContent = "✎ Draft";
    row.appendChild(span);
  } else if (!has && pill && typeof pill.remove === "function") {
    pill.remove();
  }
}
export function switchToChat(id) {
  const c = state.chats.find((x) => x.id === id);
  if (!c) return;
  closeImageViewer();
  state.activeId = id;
  if (!c.secret) store.set(LS.active, id);
  current = c;
  restoreDraft();
  renderChatList();
  renderChat();
  closeSidebarMobile();
}

// Sidebar history buckets, ChatGPT/Claude style: pinned first, then recency.
function chatBucket(chat, now = Date.now()) {
  if (chat.pinned) return "Pinned";
  const ts = Number(chat.updated) || 0;
  const day = 86400000;
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  if (ts >= today) return "Today";
  if (ts >= today - day) return "Yesterday";
  if (ts >= today - 7 * day) return "Previous 7 days";
  if (ts >= today - 30 * day) return "Previous 30 days";
  return "Older";
}

function renderChatList() {
  const list = $("#chat-list");
  // Secret chats are session-only and never listed (like ChatGPT temporary
  // chats): they stay switchable while open, but the sidebar only shows
  // saved chats. An active secret chat simply has no row highlighted.
  const q = (state.chatQuery || "").trim().toLowerCase();
  const visible = state.chats
    .filter((c) => !c.secret)
    .map((c) => ({ c, hit: q ? core.chatSearch(c, q) : null }))
    .filter((x) => !q || x.hit)
    .sort((a, b) => (b.c.pinned ? 1 : 0) - (a.c.pinned ? 1 : 0) || (b.c.updated || 0) - (a.c.updated || 0));
  if (!visible.length) {
    list.innerHTML = q
      ? `<div class="empty">No chats match “${escapeHtml(q)}”</div>`
      : `<div class="empty">No chats yet — start a conversation.</div>`;
    return;
  }
  let lastBucket = "";
  list.innerHTML = visible
    .map(({ c, hit }) => {
      const bucket = chatBucket(c);
      const heading = bucket !== lastBucket ? `<div class="chat-group-label">${escapeHtml(bucket)}</div>` : "";
      lastBucket = bucket;
      return `${heading}<div class="chat-wrap ${c.secret ? "secret" : ""}">
      <button class="chat-row ${c.id === state.activeId ? "active" : ""}" data-id="${c.id}" ${c.secret ? 'data-secret="1"' : ""} aria-current="${c.id === state.activeId ? "page" : "false"}">
        <span class="c-main"><span class="c-title">${c.pinned ? '📌 ' : ""}${c.secret ? "🔒 " : ""}${escapeHtml(c.title || "Chat")}</span>${hit && hit.snippet ? `<span class="c-snippet">${escapeHtml(hit.snippet)}</span>` : ""}</span>${getDraft(c.id) ? '<span class="c-draft" title="Has an unsent draft">✎ Draft</span>' : ""}
      </button>
      <button class="chat-menu-btn" data-menu="${c.id}" aria-haspopup="menu" aria-label="More actions for ${escapeAttr(c.title || "Chat")}" title="More actions">⋯</button>
      <div class="chat-menu" role="menu" hidden>
        <button role="menuitem" data-act="pin" data-id="${c.id}">${c.pinned ? "Unpin" : "Pin"}</button>
        <button role="menuitem" data-act="rename" data-id="${c.id}">Rename</button>
        <button role="menuitem" data-act="export" data-id="${c.id}">Export…</button>
        <button role="menuitem" data-act="share" data-id="${c.id}">Share link</button>
        <button role="menuitem" class="danger" data-act="delete" data-id="${c.id}">Delete</button>
      </div>
    </div>`;
    })
    .join("");
  $$(".chat-row", list).forEach((b) => b.addEventListener("click", () => switchToChat(b.dataset.id)));
  $$(".chat-menu-btn", list).forEach((b) =>
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = b.parentElement.querySelector(".chat-menu");
      const wasOpen = !menu.hidden;
      closeChatMenus();
      if (!wasOpen) menu.hidden = false;
    })
  );
  $$(".chat-menu [data-act]", list).forEach((b) =>
    b.addEventListener("click", () => {
      closeChatMenus();
      if (b.dataset.act === "delete") requestDeleteChat(b.dataset.id);
      else if (b.dataset.act === "rename") renameChatInline(b.dataset.id);
      else if (b.dataset.act === "pin") togglePin(b.dataset.id);
      else if (b.dataset.act === "export") exportChatMenu(b.dataset.id);
      else if (b.dataset.act === "share") shareChat(b.dataset.id);
    })
  );
}

function togglePin(id) {
  const chat = state.chats.find((c) => c.id === id);
  if (!chat) return;
  chat.pinned = !chat.pinned;
  saveChats();
  renderChatList();
  toast(chat.pinned ? "Pinned to top." : "Unpinned.", "ok", 1600);
}

function downloadText(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function exportChatMenu(id) {
  const chat = state.chats.find((c) => c.id === id) || current;
  if (!chat) return;
  const kind = prompt("Export as: md, json, or txt?", "md");
  if (!kind) return;
  const safe = (chat.title || "chat").replace(/[^\w-]+/g, "-").slice(0, 40) || "chat";
  const k = kind.trim().toLowerCase();
  if (k === "json") downloadText(`${safe}.json`, JSON.stringify(chat, null, 2), "application/json");
  else if (k === "txt") downloadText(`${safe}.txt`, core.exportText(chat), "text/plain");
  else downloadText(`${safe}.md`, core.exportMarkdown(chat), "text/markdown");
  toast("Exported.", "ok", 1600);
}

// Export every saved chat as ONE JSON file: a bare array of the same chat
// objects importChatsFromFile accepts back (parseChatImport takes arrays,
// so zero parser relaxation). The source is storableChats() — the exact set
// every save path persists — so secret chats (never persisted by design)
// and read-only shared-link copies are excluded by that same filter, not by
// a second rule that could drift. Attachments carry the stored shapes
// (thumbnails, capped text) — the same trim localStorage already applies.
export function buildAllChatsExport() {
  const chats = storableChats(false);
  const json = JSON.stringify(chats);
  return { count: chats.length, json, bytes: new TextEncoder().encode(json).length };
}

// Exported for tests/test_app_export.mjs (same pattern as the citation
// renderers): the click handler itself, so toast + download are testable.
export function exportAllChats() {
  const { count, json, bytes } = buildAllChatsExport();
  if (!count) {
    toast("No saved chats to export — secret chats are never included.", "info", 3500);
    return;
  }
  downloadText(`freechat-chats-${new Date().toISOString().slice(0, 10)}.json`, json, "application/json");
  const note = `Exported ${count} chat${count === 1 ? "" : "s"} (secret chats are never included).`;
  if (bytes > 20 * 1024 * 1024) {
    // Size honesty: dataUrl attachments can make a big file. Never silently
    // truncate — warn that it may exceed the import guard (same 20 MB that
    // importChatsFromFile enforces) on the way back in.
    toast(`${note} Warning: ${(bytes / 1048576).toFixed(1)} MB — over the 20 MB import limit, so it may not re-import.`, "info", 8000);
  } else {
    toast(note, "ok", 3500);
  }
}

// Single-chat Markdown export: the CURRENT chat as a readable .md file.
// Raw text only — no re-rendering, no escaping (it is a .md file, not DOM).
// Deliberate exception to the secret-chat rule: exporting one chat is the
// user's own explicit action, so secret chats may export here (bulk export
// still never includes them). Empty chats toast instead of downloading.
export function chatToMarkdown(chat) {
  const title = String((chat && chat.title) || "").replace(/\s+/g, " ").trim() || "Chat";
  const out = [`# ${title}`, ""];
  for (const m of (chat && chat.messages) || []) {
    if (!m || (m.role !== "user" && m.role !== "assistant")) continue;
    out.push(`## ${m.role === "user" ? "You" : "FreeChat"}`, "");
    // Timestamp line only for finite positive ts (corrupt rows skip it,
    // same guard as msgTimeHtml).
    if (typeof m.ts === "number" && Number.isFinite(m.ts) && m.ts > 0) {
      out.push(`*${new Date(m.ts).toISOString()}*`, "");
    }
    const names = (m.attachments || []).map((a) => a && a.name).filter(Boolean);
    if (names.length) out.push(names.map((n) => `- Attachment: ${n}`).join("\n"), "");
    if (m.image) {
      out.push(m.imageUrl ? `![${m.imagePrompt || "Generated image"}](${m.imageUrl})` : core.generatedImageLine(m), "");
      if (String(m.content || "").trim()) out.push(String(m.content), "");
    } else {
      out.push(String(m.content || ""), "");
    }
    if (m.role === "assistant" && Array.isArray(m.sources) && m.sources.length) {
      out.push(
        "Sources:",
        ...m.sources.map((s, i) => `- [${(s && s.n) || i + 1}] ${(s && (s.title || s.url)) || "Source"} — ${(s && s.url) || ""}`),
        ""
      );
    }
  }
  while (out.length > 1 && out[out.length - 1] === "") out.pop();
  return out.join("\n") + "\n";
}

export function chatMarkdownFilename(chat) {
  return `${slugifyThemeName((chat && chat.title) || "chat", "chat")}.md`;
}

export function exportCurrentChatMarkdown() {
  const chat = current;
  if (!chat || !Array.isArray(chat.messages) || !chat.messages.length) {
    toast("Nothing to export — the chat is empty.", "info", 3000);
    return;
  }
  downloadText(chatMarkdownFilename(chat), chatToMarkdown(chat), "text/markdown");
  toast("Markdown exported.", "ok", 2000);
}

// Import chats back from an exported JSON file (or an array of them).
// Parsing/validation lives in core.parseChatImport (pure + whitelisted);
// this only reads the file and merges. Nothing is uploaded anywhere.
function importChatsFromFile(file) {
  if (!file) return;
  if (state.streaming || imageBusy) {
    // Swapping `current` mid-stream would orphan the live turn's paint;
    // let it finish first.
    toast("Wait for the current reply to finish before importing.", "info", 3000);
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    toast("That file is too large to import (20 MB max).", "error");
    return;
  }
  file
    .text()
    .then((raw) => {
      const res = core.parseChatImport(raw);
      if (res.error) {
        toast(`Import failed: ${res.error}`, "error", 6000);
        return;
      }
      state.chats.unshift(...res.chats);
      state.activeId = res.chats[0].id;
      store.set(LS.active, state.activeId);
      current = activeChat();
      saveChats();
      renderChatList();
      renderChat();
      closeSidebarMobile();
      toast(
        `Imported ${res.chats.length} chat${res.chats.length === 1 ? "" : "s"} — everything stayed on this device.`,
        "ok",
        3500
      );
    })
    .catch(() => toast("Could not read that file.", "error"));
}

async function shareChat(id) {
  const chat = state.chats.find((c) => c.id === id) || current;
  if (!chat) return;
  if (chat.secret) {
    toast("Secret chats cannot be shared (they are never saved or linked).", "error", 5000);
    return;
  }
  const payload = core.sharePayload(chat);
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
  const url = location.href.split("#")[0] + "#chat=" + encoded;
  try {
    await navigator.clipboard.writeText(url);
    toast("Share link copied - anyone opening it sees this chat (read-only).", "ok", 5000);
  } catch {
    prompt("Copy this share link:", url);
  }
}

function loadSharedFromHash() {
  if (!location.hash.startsWith("#chat=")) return false;
  try {
    const raw = decodeURIComponent(escape(atob(location.hash.slice(6))));
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.messages)) return false;
    // A shared link is attacker-craftable: whitelist the two chat roles
    // (no system/tool injection), cap the payload, and refuse empties.
    const messages = data.messages
      .slice(0, 500)
      .filter((m) => m && (m.role === "user" || m.role === "assistant"))
      .map((m) => ({ role: m.role, content: String(m.content || "").slice(0, 100000) }));
    if (!messages.length) return false;
    const chat = {
      id: "shared-" + Date.now().toString(36),
      title: String(data.title || "Shared chat").slice(0, 80),
      messages,
      model: state.model,
      custom: "",
      secret: true,
      shared: true,
      updated: Date.now(),
    };
    state.chats.unshift(chat);
    state.activeId = chat.id;
    current = chat;
    history.replaceState(null, "", location.pathname + location.search);
    toast("Opened a shared chat (read-only copy).", "info", 3000);
    return true;
  } catch {
    return false;
  }
}

function closeChatMenus() {
  $$(".chat-menu").forEach((m) => (m.hidden = true));
}

function renameChatInline(id) {
  const row = document.querySelector(`.chat-row[data-id="${CSS.escape(id)}"]`);
  const chat = state.chats.find((c) => c.id === id);
  if (!row || !chat) return;
  const input = document.createElement("input");
  input.className = "rename-input";
  input.value = chat.title || "";
  input.setAttribute("aria-label", "Rename chat");
  row.replaceWith(input);
  input.focus();
  input.select();
  const done = (save) => {
    // Enter fires done(), then removing the input can fire blur → done()
    // again; only the first call may save/rerender/refocus.
    if (done.done) return;
    done.done = true;
    const v = input.value.trim();
    if (save && v) chat.title = v.slice(0, 80);
    saveChats();
    renderChatList();
    renderChat();
    document.querySelector(`.chat-row[data-id="${CSS.escape(id)}"]`)?.focus();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") done(true);
    else if (e.key === "Escape") done(false);
  });
  input.addEventListener("blur", () => done(true));
}

function requestDeleteChat(id) {
  const chat = state.chats.find((c) => c.id === id);
  if (!chat) return;
  const label = chat.title || "Chat";
  if (confirm(`Delete "${label}"?` + (chat.secret ? "" : "\nThis cannot be undone."))) {
    deleteChat(id);
  }
}

function deleteChat(id) {
  const streamingHere = liveStreams.has(id);
  const imageHere = imageBusyIn(id);
  if (streamingHere || imageHere) {
    toast(imageHere ? "Still generating an image — press Stop before deleting this chat." : "Still streaming — stop the reply before deleting this chat.", "info", 3000);
    return;
  }
  if (id === state.activeId) closeImageViewer();
  const idx = state.chats.findIndex((c) => c.id === id);
  if (idx < 0) return;
  const [removed] = state.chats.splice(idx, 1);
  if (state.activeId === id) {
    const next = state.chats.find((c) => !c.secret) || state.chats[0] || null;
    state.activeId = next?.id || null;
    if (next && !next.secret) store.set(LS.active, next.id);
    else if (!next) store.set(LS.active, "");
    current = next;
    if (!current) current = newChat(false);
    restoreDraft();
  }
  saveChats();
  renderChatList();
  renderChat();
  const label = removed.title || "Chat";
  toastWithUndo(
    removed.secret ? "Secret chat deleted (it was never saved)." : `Deleted "${label}"`,
    () => {
      state.chats.splice(Math.min(idx, state.chats.length), 0, removed);
      saveChats();
      renderChatList();
      renderChat();
    }
  );
}

function toastWithUndo(message, onUndo, ms = 5000) {
  const el = document.createElement("div");
  el.className = "toast toast-action";
  // No role here: #toasts is already a polite live region; nesting another
  // would double-announce on screen readers.
  const span = document.createElement("span");
  span.textContent = message;
  const btn = document.createElement("button");
  btn.className = "mini undo-btn";
  btn.textContent = "Undo";
  let done = false;
  const finish = (undo) => {
    if (done) return;
    done = true;
    el.remove();
    if (undo) onUndo();
  };
  btn.addEventListener("click", () => finish(true));
  el.append(span, btn);
  $("#toasts").appendChild(el);
  setTimeout(() => finish(false), ms);
}

function clearAllChats() {
  if (imageBusy && imageOwner && !imageOwner.secret) {
    toast("An image is still generating — press Stop before clearing chats.", "info", 3000);
    return;
  }
  const kept = state.chats.filter((c) => c.secret);
  state.chats = kept;
  state.activeId = kept[0]?.id || null;
  store.remove(LS.chats);
  store.set(LS.active, "");
  current = kept[0] || newChat(false);
  // Drafts of the deleted chats go with them; secret chats keep theirs.
  for (const id of Object.keys(draftMem)) {
    const c = state.chats.find((x) => x.id === id);
    if (!c || !c.secret) delete draftMem[id];
  }
  flushDrafts();
  restoreDraft();
  saveChats();
  renderChatList();
  renderChat();
  toast("All saved chats cleared. Secret chats untouched.", "ok", 2600);
}

// Burn-down send-off: light each saved chat pill on fire in turn, with rising
// ember particles, then clear. Secret chats are not listed, so they never burn.
function spawnEmbers(wrap, delay) {
  const rect = wrap.getBoundingClientRect();
  const container = document.body;
  const count = 8 + Math.floor(Math.random() * 6);
  for (let i = 0; i < count; i++) {
    const ember = document.createElement("div");
    const heat = Math.random();
    ember.className = "fire-ember " + (heat > 0.6 ? "hot" : heat > 0.3 ? "warm" : "cool");
    const x = rect.left + Math.random() * rect.width;
    const y = rect.top + rect.height * (0.3 + Math.random() * 0.5);
    ember.style.left = x + "px";
    ember.style.top = y + "px";
    ember.style.setProperty("--ember-dur", (0.8 + Math.random() * 0.8) + "s");
    ember.style.setProperty("--ember-dx", (Math.random() - 0.5) * 30 + "px");
    ember.style.setProperty("--ember-dy", -(30 + Math.random() * 50) + "px");
    ember.style.animationDelay = delay + Math.random() * 0.3 + "s";
    container.appendChild(ember);
    setTimeout(() => ember.remove(), 2000 + delay * 1000);
  }
}

function fireClearAllChats() {
  const wraps = Array.from(document.querySelectorAll("#chat-list .chat-wrap")).filter(
    (w) => !w.classList.contains("secret")
  );
  if (!wraps.length) {
    clearAllChats();
    return;
  }
  wraps.forEach((w, i) => {
    const delay = i * 0.12;
    w.style.setProperty("--burn-delay", delay + "s");
    w.classList.add("burning");
    spawnEmbers(w, delay);
  });
  setTimeout(clearAllChats, 1800 + wraps.length * 120);
}

// ---------- files ----------
const MAX_FILE = 12 * 1024 * 1024; // 12MB guard
const MAX_TEXT = 200 * 1024; // 200KB inlined text
const MAX_FILES = core.MAX_ATTACHMENTS; // per-message attachment cap (shared with import)

// Downscale to a small JPEG data URL for display + persistence. The original
// bytes are only needed for the wire call, which re-reads the file there.
function downscaleToThumb(img, maxSide = 512) {
  const sw = img.naturalWidth || img.width || 1;
  const sh = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(img, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", 0.72);
}

async function thumbDataUrl(file, maxSide = 512) {
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    URL.revokeObjectURL(url);
    return downscaleToThumb(img, maxSide);
  } catch {
    return "";
  }
}

async function dataUrlThumb(src, maxSide = 512) {
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = src;
    });
    return downscaleToThumb(img, maxSide);
  } catch {
    return "";
  }
}

// pdf.js runs entirely in the browser and loads only when a PDF is attached
// (pinned CDN build, same lazy-CDN pattern as the Google Fonts browser); the
// PDF bytes never leave the device. Pages are read in text order and capped
// like any other text attachment (MAX_TEXT).
const PDFJS_BASE = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38";
let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(`${PDFJS_BASE}/pdf.min.mjs`).then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}/pdf.worker.min.mjs`;
      return pdfjs;
    });
    pdfjsPromise.catch(() => { pdfjsPromise = null; });
  }
  return pdfjsPromise;
}

async function extractPdfText(file) {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  try {
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const text = core.pdfTextFromItems(content.items || []);
      if (text) pages.push(text);
      page.cleanup?.();
    }
    return pages.join("\n\n");
  } finally {
    try { await doc.destroy(); } catch { /* no-op */ }
  }
}

async function addFiles(fileList) {
  state.staging += fileList.length;
  try {
  for (const file of fileList) {
   try {
    if (state.files.length >= MAX_FILES) {
      toast(`Max ${MAX_FILES} attachments per message.`, "error");
      break;
    }
    if (file.size > MAX_FILE) {
      toast(`${file.name} is too large (max 12 MB).`, "error");
      continue;
    }
    const isSvg = file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (isPdf) {
      // Extract the text layer locally with pdf.js and attach it as text —
      // scanned PDFs (no text layer) need OCR, which this app does not ship.
      try {
        const text = await extractPdfText(file);
        if (!text) {
          toast(`${file.name}: no text layer found (scanned PDF?) — OCR isn't available.`, "error", 5000);
          continue;
        }
        state.files.push({
          name: file.name,
          kind: "text",
          text: text.slice(0, MAX_TEXT),
          size: file.size,
        });
        if (text.length > MAX_TEXT)
          toast(`${file.name}: text clipped to ${Math.round(MAX_TEXT / 1024)} KB.`, "info", 3500);
        renderFiles();
      } catch (err) {
        const why = err?.name === "PasswordException" ? "password-protected PDF" : (err?.message || "unreadable PDF");
        toast(`Could not read ${file.name}: ${why}`, "error", 5000);
      }
      continue;
    } else if (isSvg) {
      const text = await readAsText(file);
      state.files.push({ name: file.name, kind: "text", text: text.slice(0, MAX_TEXT), size: file.size });
      renderFiles();
    } else if (file.type.startsWith("image/")) {
      // Text-only model? Block the image at attach time with a note; text
      // files stay allowed. ("Model does not support image inputs" pattern.)
      const meta = currentModelMeta();
      if (meta && !(meta.caps || []).includes("vision")) {
        toast(
          `"${meta.label || state.model}" can't see images — pick a vision (VL) model or remove the photo. Text files still work.`,
          "error",
          6000
        );
        continue;
      }
      const dataUrl = await readAsDataUrl(file);
      const thumb = await thumbDataUrl(file);
      state.files.push({ name: file.name, kind: "image", dataUrl, thumbDataUrl: thumb, size: file.size });
      renderFiles();
    } else if (
      file.type.startsWith("text/") ||
      /\.(md|txt|json|js|mjs|ts|py|c|cpp|h|css|html|htm|yml|yaml|sh|toml|ini|log|csv)$/i.test(file.name)
    ) {
      const text = await readAsText(file);
      state.files.push({
        name: file.name,
        kind: "text",
        text: text.slice(0, MAX_TEXT),
        size: file.size,
      });
      renderFiles();
    } else {
      toast(`${file.name}: only images and text files can be sent (models don't accept other types).`, "error");
      continue;
    }
   } catch (err) {
      toast(`Could not read ${file.name}: ${err.message || err}`, "error");
      continue;
   }
  }
  } finally {
    state.staging = Math.max(0, state.staging - fileList.length);
    renderFiles();
  }
}

function readAsDataUrl(file) {
  // arrayBuffer -> base64 (chunked): avoids FileReader quirks on synthetic
  // and picker files alike, and never hangs the batch.
  return file.arrayBuffer().then((buf) => {
    const bytes = new Uint8Array(buf);
    let bin = "";
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return "data:" + (file.type || "application/octet-stream") + ";base64," + btoa(bin);
  });
}
function readAsText(file) {
  return file.text();
}

function renderFiles() {
  const wrap = $("#file-chips");
  wrap.innerHTML = state.files
    .map(
      (f, i) => `<span class="file-chip">
      ${f.kind === "image" ? `<img src="${f.dataUrl}" alt="">` : `<span class="ficon">${escapeHtml(attIcon(f))}</span>`}
      <span class="fname">${escapeHtml(f.name)}</span>
      <button data-rm="${i}" aria-label="Remove ${escapeAttr(f.name)}">×</button>
    </span>`
    )
    .join("");
  wrap.hidden = !state.files.length;
  $$("[data-rm]", wrap).forEach((b) =>
    b.addEventListener("click", () => {
      state.files.splice(Number(b.dataset.rm), 1);
      renderFiles();
    })
  );
}
function clearFiles() {
  state.files = [];
  renderFiles();
}

// ---------- API keys (keyed providers; stored only in this browser) ----------
function keyField(id) {
  return $(`#key-${id}`);
}

function renderKeyStatus(id) {
  const gw = core.GATEWAYS[id];
  const el = $(`#key-status-${id}`);
  if (!el || !gw) return;
  const missing = core.needsKey(gw, state.keys[id]);
  if (missing) {
    el.textContent = gw.keylessCatalog
      ? `Models list free without a key. Sending needs your key — free at ${gw.keyUrl.replace(/^https?:\/\//, "")}`
      : `No key yet. Get a free one at ${gw.keyUrl.replace(/^https?:\/\//, "")}`;
  } else {
    el.textContent = "Your key is saved in this browser";
  }
  el.className = "side-note key-status" + (missing ? "" : " key-set-note");
}

function renderKeyFields() {
  for (const id of Object.keys(state.keys)) {
    const f = keyField(id);
    if (f) f.value = state.keys[id] || "";
    renderKeyStatus(id);
  }
}

function renderGithubStatus() {
  const el = $("#key-status-github");
  if (!el) return;
  const s = githubMcp.ghStatus();
  const hasToken = !!(store.get(LS.ghToken) || "").trim();
  if (s.state === "connected" || s.state === "checking") {
    el.textContent = s.detail;
    el.className = "side-note key-status" + (s.state === "connected" ? " key-set-note" : "");
  } else if (s.state === "error") {
    el.textContent = s.detail;
    el.className = "side-note key-status";
  } else if (hasToken) {
    el.textContent = s.detail || "Token saved — GitHub tools load on first use.";
    el.className = "side-note key-status key-set-note";
  } else {
    el.textContent = "No token yet. Fine-grained PAT (read: contents/issues/pull requests) or classic with repo scope.";
    el.className = "side-note key-status";
  }
}

let keyReloadTimer = null;
function scheduleKeyReload() {
  clearTimeout(keyReloadTimer);
  keyReloadTimer = setTimeout(() => loadModels().catch(() => {}), 400);
}

function openKeySettings(id) {
  openSettingsSheet(id);
}

function promptForKey(gw) {
  openKeySettings(gw.id);
  toast(
    `${gw.name} needs a key (free tier is fine). Paste it under Settings → API keys. Stored only in this browser.`,
    "error",
    8000
  );
}

// ---------- theme ----------
const THEMES = [
  "default", "midnight", "solar", "solar-dark", "nord", "dracula", "gruvbox", "gruvbox-light",
  "mono", "mono-light", "light",
  "catppuccin-mocha", "catppuccin-latte", "rose-pine", "rose-pine-dawn",
  "tokyo-night", "tokyo-night-day", "ayu-dark", "ayu-light", "night-owl", "night-owl-light",
  "palenight", "one-dark", "one-light", "oled",
  "old-computer", "flat", "flat-dark", "material", "material-dark",
  "material-you", "material-you-dark",
  "glossy-glass", "glossy-glass-dark", "liquid-glass", "liquid-glass-light",
  "kanagawa", "everforest", "catppuccin-frappe", "ayu-mirage", "rose-pine-moon", "github-light",
  "cyberpunk", "winter", "fall", "summer",
];
const LIGHT_THEMES = new Set([
  "default", "solar", "mono-light", "light", "gruvbox-light", "catppuccin-latte",
  "rose-pine-dawn", "tokyo-night-day", "ayu-light", "night-owl-light", "one-light",
  "flat", "material", "material-you", "glossy-glass", "liquid-glass", "github-light",
  "summer", "winter", "fall",
]);
export function applyTheme(t) {
  document.documentElement.setAttribute("data-theme", t);
  store.set(LS.theme, t);
  $("#theme").value = t;
  // Keep native controls (select dropdowns, scrollbars) in the theme's
  // polarity so option text never renders white-on-white in dark themes.
  let scheme = LIGHT_THEMES.has(t) ? "light" : "dark";
  try {
    if (typeof getComputedStyle === "function") {
      const bg = getComputedStyle(document.documentElement).getPropertyValue("--paper").trim();
      const m = /^#([0-9a-f]{6})$/i.exec(bg);
      if (m) {
        const n = parseInt(m[1], 16);
        const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
        scheme = lum > 140 ? "light" : "dark";
      }
    }
  } catch {
    /* keep the name-based scheme */
  }
  try {
    document.documentElement.style.colorScheme = scheme;
  } catch {
    /* stub */
  }
}

// ---------- custom themes (user-made; on-device only) ----------
// The 13-token contract every theme block in css/styles.css defines.
// --ok/--warn/--err are deliberately absent: they ride :root for every
// theme (built-in and custom) and are never exposed to the editor.
const THEME_TOKENS = [
  "paper", "paper-2", "surface", "surface-2", "line", "line-strong", "ink",
  "ink-soft", "muted", "accent", "accent-ink", "accent-tint", "user-card",
];
const THEME_TOKEN_LABELS = {
  paper: "Page", "paper-2": "Page alt", surface: "Surface", "surface-2": "Surface alt",
  line: "Border", "line-strong": "Border strong", ink: "Text", "ink-soft": "Text soft",
  muted: "Muted", accent: "Accent", "accent-ink": "Accent text", "accent-tint": "Accent tint",
  "user-card": "User bubble",
};
const CUSTOM_THEME_CAP = 20;
const CUSTOM_THEME_NAME_CAP = 40;
const CUSTOM_HEX_RE = /^#[0-9a-f]{6}$/i;
const CUSTOM_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Mirror of :root in css/styles.css — used only as a fallback when computed
// styles cannot be read; the normal path reads live values per theme.
const DEFAULT_THEME_TOKENS = {
  paper: "#fcfaf4", "paper-2": "#f3efe4", surface: "#fffdf9", "surface-2": "#f6f1e6",
  line: "#e4ddcd", "line-strong": "#cbc0a8", ink: "#26221a", "ink-soft": "#4f4a3e",
  muted: "#8a8271", accent: "#9a3b1f", "accent-ink": "#fff8f0", "accent-tint": "#f3e3d8",
  "user-card": "#f1ead9",
};

function sanitizeThemeName(name) {
  return String(name ?? "").replace(/\s+/g, " ").trim().slice(0, CUSTOM_THEME_NAME_CAP);
}
function slugifyThemeName(name, fallback = "theme") {
  const slug = String(name ?? "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 32).replace(/-+$/g, "");
  return slug || fallback;
}
function uniqueThemeId(base, taken) {
  let id = base;
  let n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
}
// Storage is a trust boundary: every entry is re-validated on load. Bad hex,
// malformed slugs, wrong types, or oversized names degrade to dropping that
// entry (never into the stylesheet or the DOM), and the set is capped.
function normalizeCustomTheme(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.id !== "string" || raw.id.length > 40 || !CUSTOM_SLUG_RE.test(raw.id)) return null;
  const name = sanitizeThemeName(raw.name);
  if (!name) return null;
  const src = raw.tokens && typeof raw.tokens === "object" && !Array.isArray(raw.tokens) ? raw.tokens : {};
  const tokens = {};
  for (const tok of THEME_TOKENS) {
    const v = typeof src[tok] === "string" ? src[tok].toLowerCase() : "";
    if (!CUSTOM_HEX_RE.test(v)) return null;
    tokens[tok] = v;
  }
  return { id: raw.id, name, tokens };
}
export function loadCustomThemes() {
  const raw = store.get(LS.customThemes);
  if (raw === null || raw === undefined || raw === "") return [];
  let parsed;
  try { parsed = JSON.parse(raw); } catch { parsed = null; }
  if (!Array.isArray(parsed)) {
    console.warn("FreeChat: custom theme storage was corrupt — reset to none.");
    store.remove(LS.customThemes);
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const entry of parsed) {
    const t = normalizeCustomTheme(entry);
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
    if (out.length >= CUSTOM_THEME_CAP) break;
  }
  return out;
}
function saveCustomThemes() {
  // One setItem of the whole serialized set: atomic enough for
  // localStorage, and a refused write (private mode) keeps the old value.
  store.set(LS.customThemes, JSON.stringify(state.customThemes));
}

// One managed <style> element carries every custom-theme rule; rebuilding
// the full textContent on each change keeps add/delete trivially in sync.
let customThemeStyleEl = null;
function customThemeRule(t) {
  const decls = THEME_TOKENS.map((tok) => `  --${tok}: ${t.tokens[tok]};`).join("\n");
  // --shadow-ring is derived from the theme's own --ink via color-mix (the
  // idiom :root already uses for --glass-*): a dark ring on light themes, a
  // light ring on dark ones. No extra stored token; never shown in the UI.
  const ring = [
    "  --shadow-ring:",
    "    0 0 0 1px color-mix(in srgb, var(--ink) 6%, transparent),",
    "    0 1px 2px -1px color-mix(in srgb, var(--ink) 8%, transparent),",
    "    0 8px 20px -12px color-mix(in srgb, var(--ink) 16%, transparent);",
  ].join("\n");
  return `[data-theme="custom-${t.id}"] {\n${decls}\n${ring}\n}`;
}
function injectCustomThemeStyles() {
  const css = state.customThemes.map(customThemeRule).join("\n");
  if (customThemeStyleEl) {
    customThemeStyleEl.textContent = css;
    return;
  }
  if (!css) return; // nothing saved yet: don't mount an empty <style>
  const el = document.createElement("style");
  el.id = "fc-custom-theme-styles";
  el.textContent = css;
  (document.head || document.body)?.appendChild(el);
  customThemeStyleEl = el;
}

function syncThemePicker() {
  const sel = $("#theme");
  if (!sel) return;
  let group = $("#theme-custom-group");
  if (!state.customThemes.length) {
    // No dangling "Custom" header in the picker when nothing is saved.
    if (group) group.remove();
    return;
  }
  if (!group) {
    group = document.createElement("optgroup");
    group.id = "theme-custom-group";
    sel.appendChild(group);
  }
  group.label = "Custom";
  // Rebuilding innerHTML destroys the <option> nodes; a real <select> whose
  // selected option was destroyed falls back to its first option, which would
  // snap the picker to "Default" while data-theme still holds the active
  // custom theme. Capture the selection and restore it when the theme
  // survives the rebuild (a builtin selection is never destroyed here, so
  // only surviving custom ids need restoring).
  const prev = sel.value;
  group.innerHTML = state.customThemes
    .map((t) => `<option value="${escapeAttr(`custom-${t.id}`)}">${escapeHtml(t.name)}</option>`)
    .join("");
  if (prev && state.customThemes.some((t) => `custom-${t.id}` === prev)) sel.value = prev;
}
function renderCustomThemeList() {
  const list = $("#custom-theme-list");
  if (!list) return;
  if (!state.customThemes.length) {
    list.innerHTML = `<p class="side-note">No custom themes yet.</p>`;
    return;
  }
  list.innerHTML = state.customThemes
    .map((t) => `<div class="custom-theme-row">
      <span class="ct-name">${escapeHtml(t.name)}</span>
      <button class="mini is-danger" data-ct-del="${escapeAttr(t.id)}" aria-label="Delete custom theme ${escapeAttr(t.name)}">Delete</button>
    </div>`)
    .join("");
  $$("[data-ct-del]", list).forEach((b) =>
    b.addEventListener("click", () => deleteCustomTheme(b.dataset.ctDel))
  );
}

export function addCustomTheme(name, tokens) {
  if (state.customThemes.length >= CUSTOM_THEME_CAP) {
    toast(`Custom themes are capped at ${CUSTOM_THEME_CAP} — delete one first.`, "error", 4200);
    return null;
  }
  const cleanName = sanitizeThemeName(name);
  if (!cleanName) {
    toast("Give the theme a name first.", "error", 3000);
    return null;
  }
  const clean = {};
  for (const tok of THEME_TOKENS) {
    const v = String((tokens && tokens[tok]) ?? "").toLowerCase();
    if (!CUSTOM_HEX_RE.test(v)) {
      toast("Each theme color must be a #rrggbb hex value.", "error", 3000);
      return null;
    }
    clean[tok] = v;
  }
  const taken = new Set(state.customThemes.map((t) => t.id));
  const theme = { id: uniqueThemeId(slugifyThemeName(cleanName), taken), name: cleanName, tokens: clean };
  state.customThemes.push(theme);
  saveCustomThemes();
  injectCustomThemeStyles();
  syncThemePicker();
  renderCustomThemeList();
  toast(`Theme “${cleanName}” saved.`, "ok", 2600);
  return theme;
}
export function deleteCustomTheme(id) {
  const idx = state.customThemes.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const [removed] = state.customThemes.splice(idx, 1);
  saveCustomThemes();
  injectCustomThemeStyles();
  syncThemePicker();
  renderCustomThemeList();
  // Deleting the active theme reverts to default instead of leaving a
  // data-theme with no rules behind.
  if ((store.get(LS.theme) || "") === `custom-${id}`) applyTheme("default");
  toast(`Theme “${removed.name}” deleted.`, "info", 2600);
}

// "Start from" prefill: point the document at the chosen built-in and read
// its live token values via getComputedStyle (custom properties compute to
// their specified value), then restore the previous theme. Values that fail
// the hex check fall back to the :root mirror.
function themeTokensFor(baseId) {
  const root = document.documentElement;
  const prev = root.getAttribute("data-theme");
  const out = { ...DEFAULT_THEME_TOKENS };
  try {
    root.setAttribute("data-theme", baseId);
    const cs = getComputedStyle(root);
    for (const tok of THEME_TOKENS) {
      const v = String(cs.getPropertyValue(`--${tok}`) || "").trim().toLowerCase();
      if (CUSTOM_HEX_RE.test(v)) out[tok] = v;
    }
  } catch { /* no computed styles here: keep the fallback values */ }
  if (prev) root.setAttribute("data-theme", prev);
  else root.removeAttribute("data-theme");
  return out;
}

const ctInputs = {}; // token -> color input (built once into #ct-colors)
function fillCtBaseOptions() {
  const sel = $("#ct-base");
  if (!sel) return;
  // Clone the built-in picker options (labels included) so "start from"
  // can never drift from THEMES/the select; custom options stay out.
  sel.innerHTML = $$("option", $("#theme"))
    .filter((o) => THEMES.includes(o.value))
    .map((o) => `<option value="${escapeAttr(o.value)}">${escapeHtml(o.textContent || o.value)}</option>`)
    .join("");
  // Default the starting point to the theme the user is actually on (when it
  // is a built-in), so "tweak my current theme" is one tap from working.
  const cur = store.get(LS.theme);
  sel.value = THEMES.includes(cur) ? cur : "default";
}
function fillCtColorInputs() {
  const box = $("#ct-colors");
  if (!box || ctInputs[THEME_TOKENS[0]]) return;
  box.innerHTML = THEME_TOKENS.map((tok) =>
    `<label class="ct-color"><span>${THEME_TOKEN_LABELS[tok]}</span><input type="color" data-ct-token="${tok}" value="#000000"></label>`
  ).join("");
  $$("input[data-ct-token]", box).forEach((inp) => { ctInputs[inp.dataset.ctToken] = inp; });
}
function applyCtBase() {
  const sel = $("#ct-base");
  const tokens = themeTokensFor((sel && sel.value) || "default");
  for (const tok of THEME_TOKENS) {
    const inp = ctInputs[tok];
    if (inp) inp.value = tokens[tok];
  }
}
function openCustomThemeEditor() {
  const ed = $("#custom-theme-editor");
  if (!ed) return;
  fillCtBaseOptions();
  fillCtColorInputs();
  const name = $("#ct-name");
  if (name) name.value = "";
  applyCtBase();
  // "Start from" the theme the user is actually on: the base picker can only
  // list built-ins, so when a CUSTOM theme is active, prefill its own tokens
  // instead of silently resetting the palette to the default's.
  const active = state.customThemes.find((t) => `custom-${t.id}` === (store.get(LS.theme) || ""));
  if (active) {
    for (const tok of THEME_TOKENS) {
      const inp = ctInputs[tok];
      if (inp) inp.value = active.tokens[tok];
    }
  }
  ed.hidden = false;
  // Touch: autofocus would pop the soft keyboard over the swatch grid + Save row.
  const coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  if (name && !coarse) name.focus();
}
function closeCustomThemeEditor() {
  const ed = $("#custom-theme-editor");
  if (ed) ed.hidden = true;
}
function saveCustomThemeFromEditor() {
  const nameEl = $("#ct-name");
  const tokens = {};
  for (const tok of THEME_TOKENS) tokens[tok] = (ctInputs[tok] && ctInputs[tok].value) || "";
  if (addCustomTheme(nameEl ? nameEl.value : "", tokens)) closeCustomThemeEditor();
}

// A stored theme id is only valid while it still exists: built-ins ride the
// registry; custom ids need a matching saved theme, else fall back to default.
function resolveThemeId(t) {
  if (THEMES.includes(t)) return t;
  if (typeof t === "string" && t.startsWith("custom-") && state.customThemes.some((x) => `custom-${x.id}` === t)) return t;
  return "default";
}

state.customThemes = loadCustomThemes();

// ---------- timed themes (schedule themes by time of day) ----------
// The schedule math lives in ./timed-themes.js (pure, tested). This is the
// DOM + storage wiring: state, the settings editor, and a ticker that
// re-applies the theme only when the *active band* changes, so a manual pick
// survives until the next time boundary instead of being fought every tick.
const timedState = { enabled: false, bands: [], clock: "24h" };
let timedLastKey = "";
let timedTicker = 0;

function timedIsTheme(t) {
  // resolveThemeId round-trips built-ins and live custom themes; anything else
  // collapses to "default", so identity is the validity test.
  return resolveThemeId(t) === t;
}

function loadTimedThemes() {
  const parsed = timed.parse(store.get(LS.timedThemes), timedIsTheme);
  timedState.enabled = parsed.enabled;
  timedState.bands = parsed.bands;
  timedState.clock = parsed.clock;
}

function saveTimedThemes() {
  store.set(LS.timedThemes, timed.serialize(timedState));
}

function applyTimedTheme(force) {
  if (!timedState.enabled) return;
  const now = new Date();
  const theme = timed.resolveTheme(timedState.bands, now, timedIsTheme);
  const key = timed.activeBandKey(timedState.bands, now);
  if (theme && (force || key !== timedLastKey)) {
    timedLastKey = key;
    applyTheme(theme);
  }
}

function tickTimedThemes() {
  applyTimedTheme(false);
}

// Called after any schedule edit: re-validate, persist, redraw, and re-apply
// the (possibly new) active band so the change is visible immediately.
function onTimedScheduleChanged() {
  timedState.bands = timed.normalizeBands(timedState.bands, timedIsTheme);
  saveTimedThemes();
  renderTimedBands();
  timedLastKey = "";
  applyTimedTheme(true);
}

function renderTimedBands() {
  const host = $("#timed-bands");
  const src = $("#theme");
  if (!host || !src) return;
  host.textContent = "";
  timedState.bands.forEach((band, i) => {
    const row = document.createElement("div");
    row.className = "timed-band";

    const hour = document.createElement("input");
    hour.type = "number";
    hour.min = "0";
    hour.max = "23";
    hour.step = "1";
    hour.value = String(band.hour);
    hour.className = "timed-hour";
    hour.setAttribute("aria-label", `Band ${i + 1} start hour (0-23)`);
    hour.addEventListener("change", () => {
      timedState.bands[i].hour = timed.clampHour(hour.value);
      onTimedScheduleChanged();
    });

    const label = document.createElement("span");
    label.className = "timed-label";
    label.textContent = timed.hourLabel(band.hour, timedState.clock === "12h");

    const tsel = document.createElement("select");
    tsel.className = "timed-theme";
    tsel.setAttribute("aria-label", `Band ${i + 1} theme`);
    const frag = document.createDocumentFragment();
    // Mirror the main theme picker's options (built-ins + saved custom themes).
    for (const opt of src.options) {
      const o = document.createElement("option");
      o.value = opt.value;
      o.textContent = opt.textContent;
      if (opt.value === band.theme) o.selected = true;
      frag.appendChild(o);
    }
    if (band.theme && ![...tsel.options].some((o) => o.value === band.theme)) {
      const o = document.createElement("option");
      o.value = band.theme;
      o.textContent = band.theme;
      o.selected = true;
      frag.prepend(o);
    }
    tsel.appendChild(frag);
    tsel.addEventListener("change", () => {
      timedState.bands[i].theme = tsel.value;
      onTimedScheduleChanged();
    });

    const del = document.createElement("button");
    del.type = "button";
    del.className = "timed-del mini";
    del.textContent = "×";
    del.setAttribute("aria-label", `Remove band ${i + 1}`);
    del.addEventListener("click", () => {
      if (timedState.bands.length <= 1) return; // always keep one band
      timedState.bands.splice(i, 1);
      onTimedScheduleChanged();
    });

    row.append(hour, label, tsel, del);
    host.appendChild(row);
  });
}

function initTimedThemes() {
  loadTimedThemes();
  const en = $("#timed-enabled");
  const preset = $("#timed-preset");
  const add = $("#timed-add");
  if (en) {
    en.value = timedState.enabled ? "on" : "off";
    en.addEventListener("change", () => {
      timedState.enabled = en.value === "on";
      if (timedState.enabled && !timedState.bands.length) {
        timedState.bands = timed.normalizeBands(timed.DEFAULT_BANDS, timedIsTheme);
      }
      timedLastKey = "";
      saveTimedThemes();
      renderTimedBands();
      applyTimedTheme(true);
    });
  }
  if (preset) {
    preset.addEventListener("change", () => {
      const name = preset.value;
      if (!name || !timed.PRESETS[name]) return;
      timedState.bands = timed.normalizeBands(timed.PRESETS[name], timedIsTheme);
      onTimedScheduleChanged();
      preset.value = ""; // one-shot: the schedule is now hand-editable
    });
  }
  if (add) {
    add.addEventListener("click", () => {
      if (timedState.bands.length >= timed.MAX_BANDS) {
        toast(`Band limit is ${timed.MAX_BANDS}`, "info", 1500);
        return;
      }
      timedState.bands.push({ hour: 12, theme: timedState.bands[0]?.theme || "default" });
      onTimedScheduleChanged();
    });
  }
  const clockSel = $("#timed-clock");
  if (clockSel) {
    clockSel.value = timedState.clock;
    clockSel.addEventListener("change", () => {
      timedState.clock = timed.normalizeClock(clockSel.value);
      saveTimedThemes();
      renderTimedBands();
    });
  }
  renderTimedBands();
  // Apply now if enabled, then keep checking: every 30s, when the tab becomes
  // visible again, and on window focus (a asleep tab's timer may have drifted).
  if (timedState.enabled) {
    timedLastKey = "";
    applyTimedTheme(true);
  }
  if (!timedTicker) {
    const h = setInterval(tickTimedThemes, 30000);
    // Node test harnesses import this module and would be held open forever by
    // a recurring timer; unref() lets them exit. Browsers get a number (no
    // unref) and keep the interval running normally.
    if (h && typeof h.unref === "function") h.unref();
    timedTicker = h;
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) tickTimedThemes();
    });
    window.addEventListener("focus", tickTimedThemes);
  }
}

const FONTS = ["default", "typewriter", "pixel", "terminal", "book", "rounded", "condensed", "handwritten", "slab", "mono-pro", "grotesk", "humanist", "elegant", "novel", "workspace", "display", "google-sans", "google-sans-flex", "silly"];
const FONT_ALIASES = { "microsoft-mono": "default" };
export function applyFont(f) {
  // The picker also lists saved-font presets ("saved:<id>"): resolve them
  // here so the curated path never sees one — a preset pick flows through
  // the custom-font path (fc-custom-font stays the source of the active
  // font; fc-font is never touched by it).
  if (typeof f === "string" && f.startsWith("saved:")) {
    applySavedFont(f.slice(6));
    return;
  }
  f = FONT_ALIASES[f] || f;
  // Choosing a curated style ends a custom-font override: the picker is the
  // honest place to switch back, and the custom family should not linger.
  if (customFont) dropCustomFontState();
  document.documentElement.setAttribute("data-font", f);
  store.set(LS.font, f);
  const sel = $("#fontstyle");
  if (sel) sel.value = f;
}

// ---------- custom Google Font (full catalog browser) ----------
// The curated [data-font] styles ride the one css2 <link> in index.html.
// "Browse Google Fonts…" goes further: the whole Google Fonts catalog is
// fetched on demand (session cache only — never at boot, never bundled) and
// the picked family loads through its own css2 <link> whose stack is set as
// inline custom properties on <html> — inline styles outrank the [data-font]
// rules, so the custom family wins over the curated pick until it is cleared
// (or a curated style is chosen, which also clears it).
// Catalog source: api.fontsource.org — the keyless, CORS-clean mirror of the
// Google Fonts catalog. fonts.google.com/metadata/fonts serves the same data
// but sends no Access-Control-Allow-Origin, so a browser cannot read it.
const FONT_CATALOG_URL = "https://api.fontsource.org/v1/fonts";
const FONT_UI_WEIGHTS = [400, 500, 600]; // mirror the curated link's weight pattern
const FONT_RESULT_CAP = 200; // never render the whole catalog as DOM nodes
const FONT_SPEC_RE = /^wght@\d{3}(?:;\d{3})*$/; // only shapes this builder emits
const FONT_PREVIEW_TEXT = "The quick brown fox jumps over 13 lazy dogs — 0123456789";
let customFont = null; // {family, spec} while a custom font is active
let customFontLink = null; // managed <link> for the active family
let fontCatalog = null; // session cache of normalized google-font rows
let fontCatalogLoading = null; // in-flight fetch dedupe
let fontSearchTimer = 0;
let fontBrowseCat = ""; // active category chip ("" = all families)
let fontShown = FONT_RESULT_CAP; // rows paged in; Load more grows it, open/search/category reset it
// Per-row previews: result rows render their family name in that family via
// a --row-font custom property; the face itself loads lazily (one lean css2
// <link> per family, only when the row scrolls into view) so a 200-row render
// never storms the network. Loaded/failed families are session-cached.
const FONT_PREVIEW_CONCURRENCY = 4; // parallel preview loads; the rest queue
let fontPreviewObserver = null; // one observer per render/close cycle, never leaked
const fontPreviewLoaded = new Set(); // families whose preview link loaded (session cache)
const fontPreviewFailed = new Set(); // families whose preview errored: stay on the fallback face
const fontPreviewQueue = []; // families waiting for a concurrency slot
const fontPreviewInFlight = new Set(); // families with a preview link loading right now
let fontPreviewActive = 0;

// Names travel to three sinks (DOM, css2 URL, CSS stack): strip control
// chars and quote/backslash, collapse whitespace, cap length. Per-sink
// escaping still happens at render time (escapeHtml/escapeAttr/encodeURIComponent).
function sanitizeFontName(s, cap) {
  if (typeof s !== "string") return "";
  return s.replace(/["\\]/g, "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, cap);
}
function customFontHref(family, spec) {
  return `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:${spec}&display=swap`;
}
export function loadCustomFont() {
  const raw = store.get(LS.customFont);
  if (raw === null || raw === undefined || raw === "") return null;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { parsed = null; }
  const family = sanitizeFontName(parsed && parsed.family, 80);
  const spec = typeof (parsed && parsed.spec) === "string" ? parsed.spec : "";
  if (!family || !FONT_SPEC_RE.test(spec)) {
    console.warn("FreeChat: custom font storage was corrupt — reset to none.");
    store.remove(LS.customFont);
    return null;
  }
  return { family, spec };
}
function injectCustomFontLink(href) {
  if (customFontLink) {
    customFontLink.href = href;
    return;
  }
  const el = document.createElement("link");
  el.rel = "stylesheet";
  el.id = "fc-custom-font";
  el.href = href;
  // css2 answers HTTP 400 for unknown families / missing weights: the stack
  // then falls back to its system tail, so say so instead of failing silent.
  el.addEventListener("error", () => {
    toast(`Couldn't load “${customFont ? customFont.family : "that font"}” — falling back to the system font.`, "error", 6000);
  });
  (document.head || document.body)?.appendChild(el);
  customFontLink = el;
}
function setCustomFontTokens(family) {
  // Inline custom properties on <html> outrank the [data-font] stylesheet
  // rules; the tail mirrors the curated stacks (system-ui/sans-serif).
  const stack = `"${family}", system-ui, sans-serif`;
  for (const tok of ["--font-display", "--font-ui", "--font-mono"]) {
    document.documentElement.style.setProperty(tok, stack);
  }
}
function syncFontPickerCustom(family) {
  const sel = $("#fontstyle");
  if (!sel) return;
  const existing = sel.querySelector("option[value='__custom__']");
  if (!family) {
    if (existing) existing.remove();
    return;
  }
  if (existing) existing.textContent = `Custom: ${family}`;
  else {
    const opt = document.createElement("option");
    opt.value = "__custom__";
    opt.textContent = `Custom: ${family}`; // textContent: catalog data is never HTML
    sel.appendChild(opt);
  }
  syncFontPickerSelection();
}
// Picker selection precedence: a saved preset matching the active family+spec
// owns the selection (first match in save order); else the runtime "Custom:
// <family>" option; else the builtin pick (applyFont sets that). fc-custom-
// font stays the single source of the active font — the library is presets.
function syncFontPickerSelection() {
  const sel = $("#fontstyle");
  if (!sel || !customFont) return;
  const match = state.savedFonts.find(
    (f) => f.family === customFont.family && f.spec === customFont.spec
  );
  sel.value = match ? `saved:${match.id}` : "__custom__";
}
function renderFontPreview(family) {
  const p = $("#font-preview");
  if (!p) return;
  if (!family) {
    p.hidden = true;
    p.innerHTML = "";
    return;
  }
  p.hidden = false;
  p.style.fontFamily = `"${family}", sans-serif`;
  p.innerHTML = `<strong>${escapeHtml(family)}</strong> ${FONT_PREVIEW_TEXT}`;
}
export function applyCustomFont(family, spec, opts = {}) {
  family = sanitizeFontName(family, 80);
  if (!family) return null;
  if (!FONT_SPEC_RE.test(String(spec ?? ""))) spec = "wght@400";
  customFont = { family, spec };
  if (opts.persist !== false) store.set(LS.customFont, JSON.stringify(customFont));
  injectCustomFontLink(customFontHref(family, spec));
  setCustomFontTokens(family);
  // Drop the curated per-style body quirks (sizes/weights): the custom
  // family now owns the three tokens; the curated pick stays in fc-font.
  document.documentElement.setAttribute("data-font", "default");
  syncFontPickerCustom(family);
  renderFontPreview(family);
  updateFontBrowserCustomUI();
  refreshFontResultsIfOpen();
  if (!opts.silent) toast(`Font “${family}” applied.`, "ok", 2600);
  return customFont;
}
function dropCustomFontState() {
  // Remove every trace of an active custom font without applying anything
  // (applyFont continues right after; clearCustomFont re-applies the curated).
  customFont = null;
  store.remove(LS.customFont);
  if (customFontLink) {
    customFontLink.remove();
    customFontLink = null;
  }
  for (const tok of ["--font-display", "--font-ui", "--font-mono"]) {
    document.documentElement.style.removeProperty?.(tok);
  }
  syncFontPickerCustom(null);
  renderFontPreview(null);
  updateFontBrowserCustomUI();
  refreshFontResultsIfOpen();
}
export function clearCustomFont() {
  if (!customFont) return; // nothing active: no-op
  dropCustomFontState();
  applyFont(store.get(LS.font) || "default"); // the curated pick underneath takes over
  toast("Custom font cleared — back to the curated styles.", "info", 2600);
}
function restoreCustomFont() {
  // Boot: re-inject the saved family's css2 link (CDN + display=swap, the
  // same graceful fallback the curated families rely on). Offline → system tail.
  const saved = loadCustomFont();
  if (!saved) return;
  applyCustomFont(saved.family, saved.spec, { silent: true, persist: false });
}

// ---------- saved fonts (named presets; on-device only) ----------
// The browser applies one family at a time; this is the small library on
// top of it: name the active pick, switch between saved presets from the
// Font style picker. fc-custom-font stays the single source of the ACTIVE
// font — entries are presets, never a second source of truth. Cap 20, name
// cap 40 (sanitize + slice like theme names); ids are slugs + unique -2/-3
// suffixes. Storage is a trust boundary: every entry is re-validated on
// load (bad id/name/family/spec degrade to dropping that entry, the whole
// blob resets to []), names/families/ids are escaped into every DOM sink,
// and the set never enters chat exports.
const CUSTOM_FONT_CAP = 20;
const CUSTOM_FONT_NAME_CAP = 40;
function sanitizeSavedFontName(name) {
  return String(name ?? "").replace(/\s+/g, " ").trim().slice(0, CUSTOM_FONT_NAME_CAP);
}
function slugifySavedFontName(name) {
  const slug = String(name ?? "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 32).replace(/-+$/g, "");
  return slug || "font";
}
function uniqueSavedFontId(base, taken) {
  let id = base;
  let n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
}
function normalizeSavedFont(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.id !== "string" || raw.id.length > 40 || !CUSTOM_SLUG_RE.test(raw.id)) return null;
  const name = sanitizeSavedFontName(raw.name);
  if (!name) return null;
  const family = sanitizeFontName(raw.family, 80);
  const spec = typeof raw.spec === "string" ? raw.spec : "";
  if (!family || !FONT_SPEC_RE.test(spec)) return null;
  return { id: raw.id, name, family, spec };
}
export function loadSavedFonts() {
  const raw = store.get(LS.savedFonts);
  if (raw === null || raw === undefined || raw === "") return [];
  let parsed;
  try { parsed = JSON.parse(raw); } catch { parsed = null; }
  if (!Array.isArray(parsed)) {
    console.warn("FreeChat: saved font storage was corrupt — reset to none.");
    store.remove(LS.savedFonts);
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const entry of parsed) {
    const f = normalizeSavedFont(entry);
    if (!f || seen.has(f.id)) continue;
    seen.add(f.id);
    out.push(f);
    if (out.length >= CUSTOM_FONT_CAP) break;
  }
  return out;
}
function saveSavedFonts() {
  // One setItem of the whole serialized set: atomic enough for
  // localStorage, and a refused write (private mode) keeps the old value.
  store.set(LS.savedFonts, JSON.stringify(state.savedFonts));
}
function renderSavedFontList() {
  const list = $("#custom-font-list");
  if (!list) return;
  if (!state.savedFonts.length) {
    list.innerHTML = `<p class="side-note">No custom fonts yet.</p>`;
    return;
  }
  list.innerHTML = state.savedFonts
    .map((f) => `<div class="custom-theme-row">
      <span class="ct-name">${escapeHtml(f.name)}</span>
      ${f.name === f.family ? "" : `<span class="cf-family">${escapeHtml(f.family)}</span>`}
      <button class="mini is-danger" data-cf-del="${escapeAttr(f.id)}" aria-label="Delete saved font ${escapeAttr(f.name)}">Delete</button>
    </div>`)
    .join("");
  $$("[data-cf-del]", list).forEach((b) =>
    b.addEventListener("click", () => deleteSavedFont(b.dataset.cfDel))
  );
}
function syncSavedFontPicker() {
  const sel = $("#fontstyle");
  if (!sel) return;
  let group = $("#fontstyle-custom-group");
  if (!state.savedFonts.length) {
    // No dangling "Custom fonts" header in the picker when nothing is saved.
    if (group) group.remove();
    return;
  }
  if (!group) {
    group = document.createElement("optgroup");
    group.id = "fontstyle-custom-group";
    // Tree-order contract: builtins, then saved fonts, then the runtime
    // "__custom__" option — re-insert ahead of it when it already exists.
    const customOpt = sel.querySelector("option[value='__custom__']");
    if (customOpt && typeof sel.insertBefore === "function") sel.insertBefore(group, customOpt);
    else sel.appendChild(group);
  }
  group.label = "Custom fonts";
  // Selection honesty (mirror of the theme-picker fix): rebuilding the
  // optgroup destroys its <option> nodes; capture the selection and restore
  // it when that saved entry survives, so a rebuild can never snap the
  // picker away from the active state.
  const prev = sel.value;
  group.innerHTML = state.savedFonts
    .map((f) => `<option value="${escapeAttr(`saved:${f.id}`)}">${escapeHtml(f.name)}</option>`)
    .join("");
  if (prev && state.savedFonts.some((f) => `saved:${f.id}` === prev)) sel.value = prev;
}
export function toggleSavedFont(family) {
  const fam = sanitizeFontName(family, 80);
  if (!fam) return null;
  if (state.savedFonts.some((f) => f.family === fam)) {
    // Heart off: the family leaves the library — matching is by FAMILY, so
    // legacy duplicate entries for it go together.
    state.savedFonts = state.savedFonts.filter((f) => f.family !== fam);
    saveSavedFonts();
    renderSavedFontList();
    syncSavedFontPicker();
    syncFontPickerSelection();
    refreshFontResultsIfOpen();
    toast(`Removed "${fam}" from saved fonts.`, "info", 2600);
    return null;
  }
  if (state.savedFonts.length >= CUSTOM_FONT_CAP) {
    toast(`Custom fonts are capped at ${CUSTOM_FONT_CAP} — delete one first.`, "error", 4200);
    return null;
  }
  // The heart saves without applying: the spec comes from the catalog row's
  // real weights (the same spec the row's Apply would use); the family is the name.
  const catRow = (fontCatalog || []).find((r) => r.family === fam);
  const taken = new Set(state.savedFonts.map((f) => f.id));
  const entry = {
    id: uniqueSavedFontId(slugifySavedFontName(fam), taken),
    name: sanitizeSavedFontName(fam),
    family: fam,
    spec: catRow ? customFontSpecFor(catRow) : "wght@400",
  };
  state.savedFonts.push(entry);
  saveSavedFonts();
  renderSavedFontList();
  syncSavedFontPicker();
  syncFontPickerSelection(); // a fresh entry matching the active font owns the picker
  refreshFontResultsIfOpen(); // the row's heart fills
  toast(`Font "${entry.name}" saved.`, "ok", 2600);
  return entry;
}
export function deleteSavedFont(id) {
  const idx = state.savedFonts.findIndex((f) => f.id === id);
  if (idx === -1) return;
  const [removed] = state.savedFonts.splice(idx, 1);
  saveSavedFonts();
  renderSavedFontList();
  syncSavedFontPicker();
  // The library is presets: deleting an entry never clears the ACTIVE font
  // (fc-custom-font stays), so the picker re-syncs to the next matching
  // entry, to "Custom: <family>", or stays on the builtin pick.
  syncFontPickerSelection();
  refreshFontResultsIfOpen(); // row hearts reflect the library
  toast(`Font "${removed.name}" deleted.`, "info", 2600);
}
function applySavedFont(id) {
  const entry = state.savedFonts.find((f) => f.id === id);
  if (!entry) return null; // stale selection: nothing to apply
  return applyCustomFont(entry.family, entry.spec);
}

state.savedFonts = loadSavedFonts();

// ---------- Google Fonts catalog (on-demand browser) ----------
function normalizeFontCatalogEntry(e) {
  if (!e || typeof e !== "object" || e.type !== "google") return null; // the catalog mirrors Google Fonts plus extras
  const family = sanitizeFontName(e.family, 80);
  const category = typeof e.category === "string" ? e.category.trim().slice(0, 30) : "";
  if (!family || category === "icons") return null; // icon fonts are not UI text fonts
  const weights = Array.isArray(e.weights)
    ? [...new Set(e.weights.filter((w) => Number.isInteger(w) && w >= 100 && w <= 900))]
    : [];
  return { family, category, weights };
}
export async function loadFontCatalog() {
  if (fontCatalog) return fontCatalog;
  if (fontCatalogLoading) return fontCatalogLoading;
  fontCatalogLoading = (async () => {
    const res = await fetch(FONT_CATALOG_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error("unexpected catalog shape");
    const rows = [];
    for (const e of data) {
      const row = normalizeFontCatalogEntry(e);
      if (row) rows.push(row);
    }
    if (!rows.length) throw new Error("no usable families in catalog");
    return rows;
  })();
  try {
    fontCatalog = await fontCatalogLoading;
    return fontCatalog;
  } finally {
    fontCatalogLoading = null;
  }
}
export function customFontSpecFor(entry) {
  // Lean UI-usage weights from what the family actually ships; families
  // without 400/500/600 fall back to 400 and css2 has the final say (a 400
  // answer fires the link's error toast above).
  const have = new Set(entry && entry.weights);
  const pick = FONT_UI_WEIGHTS.filter((w) => have.has(w));
  return `wght@${pick.length ? pick.join(";") : "400"}`;
}
function refreshFontResultsIfOpen() {
  const panel = $("#font-browser");
  if (panel && !panel.hidden) renderFontResults($("#font-search") ? $("#font-search").value : "");
}
function queueFontPreview(family) {
  if (!family || fontPreviewLoaded.has(family) || fontPreviewFailed.has(family) || fontPreviewInFlight.has(family)) return;
  if (fontPreviewQueue.includes(family)) return;
  fontPreviewQueue.push(family);
  pumpFontPreviews();
}
function pumpFontPreviews() {
  while (fontPreviewActive < FONT_PREVIEW_CONCURRENCY && fontPreviewQueue.length) {
    startFontPreview(fontPreviewQueue.shift());
  }
}
function startFontPreview(family) {
  fontPreviewInFlight.add(family);
  fontPreviewActive += 1;
  const el = document.createElement("link");
  el.rel = "stylesheet";
  // Lean preview spec: regular weight only — the row name is the sample
  // itself, and one weight keeps each preview <link> to a single @font-face
  // (selection still uses the richer spec from customFontSpecFor).
  el.href = customFontHref(family, "wght@400");
  // Silent failure: a rejected family just keeps the fallback face for the
  // session — toasts stay reserved for actual selections.
  el.addEventListener("load", () => finishFontPreview(family, true));
  el.addEventListener("error", () => finishFontPreview(family, false));
  (document.head || document.body)?.appendChild(el);
}
function finishFontPreview(family, ok) {
  fontPreviewActive = Math.max(0, fontPreviewActive - 1);
  fontPreviewInFlight.delete(family);
  if (ok) fontPreviewLoaded.add(family);
  else fontPreviewFailed.add(family);
  pumpFontPreviews();
}
function disposeFontPreviewObserver() {
  if (fontPreviewObserver) {
    fontPreviewObserver.disconnect();
    fontPreviewObserver = null;
  }
  fontPreviewQueue.length = 0; // unstarted families re-queue when rows re-render
}
function observeFontPreviewRows() {
  disposeFontPreviewObserver();
  const box = $("#font-results");
  // No IntersectionObserver (old browser): rows keep the fallback face —
  // the preview is a progressive enhancement, never a 200-font fallback storm.
  if (!box || typeof IntersectionObserver !== "function") return;
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target); // one shot: loaded or failed, never watched again
      const family = en.target && en.target.dataset ? en.target.dataset.fontFamily : "";
      if (family) queueFontPreview(family);
    }
  }, { root: box, rootMargin: "120px" }); // preload just before the row scrolls in
  fontPreviewObserver = io;
  for (const row of box.querySelectorAll(".font-row")) io.observe(row);
}
function renderFontCats() {
  const box = $("#font-cats");
  if (!box) return;
  if (!fontCatalog) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  // Chips rebuild on every render; keep keyboard focus on the same chip so
  // filtering never silently drops focus to the top of the page.
  const focused = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.fontCat : undefined;
  const counts = new Map();
  for (const r of fontCatalog) if (r.category) counts.set(r.category, (counts.get(r.category) || 0) + 1);
  const chip = (cat, label, n) => `<button type="button" class="font-cat${fontBrowseCat === cat ? " is-active" : ""}" data-font-cat="${escapeAttr(cat)}" aria-pressed="${fontBrowseCat === cat}">${escapeHtml(label)} <span class="font-cat-n">${n}</span></button>`;
  box.innerHTML = chip("", "All", fontCatalog.length)
    + [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => chip(c, c, n)).join("");
  box.hidden = false;
  if (focused !== undefined) {
    for (const b of box.querySelectorAll(".font-cat")) {
      if (b.dataset && b.dataset.fontCat === focused) { b.focus?.(); break; }
    }
  }
}
export function chooseFontCategory(cat) {
  fontBrowseCat = typeof cat === "string" ? cat : "";
  fontShown = FONT_RESULT_CAP;
  renderFontResults($("#font-search") ? $("#font-search").value : "");
}
export function loadMoreFontRows() {
  const prev = fontShown;
  fontShown += FONT_RESULT_CAP;
  renderFontResults($("#font-search") ? $("#font-search").value : "", prev);
}
export function renderFontResults(query, appendFrom = -1) {
  const box = $("#font-results");
  const status = $("#font-browser-status");
  const more = $("#font-more");
  if (!box || !fontCatalog) return; // the loading/error states own the panel meanwhile
  const q = String(query || "").trim().toLowerCase();
  const pool = fontBrowseCat ? fontCatalog.filter((r) => r.category === fontBrowseCat) : fontCatalog;
  const matches = q ? pool.filter((r) => r.family.toLowerCase().includes(q)) : pool;
  const shown = matches.slice(0, fontShown);
  const active = customFont ? customFont.family : "";
  // --row-font on the card: name + sample read it, so both render in the
  // family's own face (display=swap fallback until the lazy preview <link>
  // lands). Entities keep the hostile-catalog contract: quotes and markup
  // can never break the style attribute or the CSS string. The heart follows
  // the Google Fonts/Adobe convention: one tap saves, no naming ceremony.
  const faved = new Set(state.savedFonts.map((f) => f.family));
  const rowHtml = (r) => {
    const isFav = faved.has(r.family);
    return `<div class="font-row${r.family === active ? " is-active" : ""}" data-font-family="${escapeAttr(r.family)}" style="--row-font:&quot;${escapeAttr(r.family)}&quot;, sans-serif">
      <button type="button" class="f-main"><span class="f-name">${escapeHtml(r.family)}</span><span class="f-sample">${FONT_PREVIEW_TEXT}</span></button>
      ${r.category ? `<span class="f-cat">${escapeHtml(r.category)}</span>` : ""}
      <button type="button" class="f-fav${isFav ? " is-faved" : ""}" data-fav="${escapeAttr(r.family)}" aria-pressed="${isFav}" aria-label="${isFav ? "Remove" : "Save"} ${escapeAttr(r.family)}">${isFav ? "♥" : "♡"}</button>
    </div>`;
  };
  // Load-more APPENDS: rebuilding would reset the results list's scroll to the top.
  if (appendFrom >= 0) box.insertAdjacentHTML("beforeend", shown.slice(appendFrom).map(rowHtml).join(""));
  else box.innerHTML = shown.map(rowHtml).join("");
  observeFontPreviewRows();
  renderFontCats();
  if (more) {
    const left = matches.length - shown.length;
    more.hidden = left <= 0;
    more.textContent = `Load more (${left})`;
  }
  if (!status) return;
  if (!matches.length) status.textContent = "No families match — try another search.";
  else if (matches.length > shown.length) status.textContent = `Showing ${shown.length} of ${matches.length} families — refine your search or Load more.`;
  else if (q) status.textContent = `${matches.length} ${matches.length === 1 ? "family" : "families"} match.`;
  else if (fontBrowseCat) status.textContent = `${matches.length} ${matches.length === 1 ? "family" : "families"} in ${fontBrowseCat}.`;
  else status.textContent = `${fontCatalog.length} Google Fonts families — search to filter.`;
}
function updateFontBrowserCustomUI() {
  const clearBtn = $("#font-custom-clear");
  if (clearBtn) clearBtn.hidden = !customFont;
}
async function refreshFontCatalog() {
  const status = $("#font-browser-status");
  const box = $("#font-results");
  const retry = $("#font-retry");
  if (retry) retry.hidden = true;
  if (fontCatalog) {
    renderFontResults($("#font-search") ? $("#font-search").value : "");
    return;
  }
  if (status) status.textContent = "Loading the Google Fonts catalog…";
  if (box) {
    box.innerHTML = "";
    disposeFontPreviewObserver(); // rows are gone; nothing left to watch
  }
  try {
    await loadFontCatalog();
    renderFontResults($("#font-search") ? $("#font-search").value : "");
  } catch (err) {
    if (status) status.textContent = "Couldn't load the Google Fonts catalog — check your connection and retry.";
    if (retry) retry.hidden = false;
    toast(`Font catalog failed to load (${err && err.message ? err.message : "network error"}).`, "error", 6000);
  }
}
export function openFontBrowser() {
  const panel = $("#font-browser");
  if (!panel) return;
  panel.hidden = false;
  fontShown = FONT_RESULT_CAP; // a fresh open always starts at page one
  updateFontBrowserCustomUI();
  renderFontPreview(customFont ? customFont.family : "");
  const search = $("#font-search");
  if (search) search.focus();
  refreshFontCatalog();
}
function closeFontBrowser() {
  const panel = $("#font-browser");
  if (panel) panel.hidden = true;
  disposeFontPreviewObserver(); // no observers or queued loads outlive the panel
}

// ---------- sidebar ----------
function setSidebar(open) {
  document.documentElement.setAttribute("data-sidebar", open ? "open" : "closed");
  const mobile = window.matchMedia("(max-width: 839px)").matches;
  // The stored preference is a desktop rail preference; a phone toggle must
  // not hide the rail later on a wide screen.
  if (!mobile) store.set(LS.sidebar, open ? "open" : "closed");
  $("#scrim")?.classList.toggle("show", !!open && mobile);
  const toggle = $("#sidebar-toggle");
  if (toggle) toggle.setAttribute("aria-expanded", String(!!open));
  const sb = $("#sidebar");
  if (sb) {
    if (open) sb.removeAttribute("inert");
    else sb.setAttribute("inert", "");
  }
}
function toggleSidebar() {
  const open = document.documentElement.getAttribute("data-sidebar") !== "open";
  setSidebar(open);
}
function closeSidebarMobile() {
  if (window.matchMedia("(max-width: 839px)").matches) setSidebar(false);
}

function syncTempUI() {
  const on = !!(current && current.secret);
  const btn = $("#temp-toggle");
  const banner = $("#temp-banner");
  if (btn) {
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.title = on
      ? "Temporary chat is on — tap to exit (chat is deleted)"
      : "Temporary chat — not saved";
  }
  if (banner) banner.hidden = !on;
  document.documentElement.classList.toggle("temp-mode", on);
}

function exitTemporary() {
  if (!current || !current.secret) return;
  const id = current.id;
  state.chats = state.chats.filter((c) => c.id !== id);
  const next = state.chats.find((c) => !c.secret) || null;
  state.activeId = next?.id || null;
  if (next) store.set(LS.active, next.id);
  else store.set(LS.active, "");
  current = next || newChat(false);
  saveChats();
  renderChatList();
  renderChat();
  syncTempUI();
  toast("Temporary chat closed — nothing was saved.", "info", 2200);
}

// ---------- misc ----------
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function escapeAttr(s) {
  return escapeHtml(s).replace(/`/g, "&#96;");
}
function formatNum(n) {
  if (!n) return "0";
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + "M";
  if (n >= 1e3) return Math.round(n / 1e3) + "k";
  return String(n);
}
function formatThinkMs(ms) {
  if (!ms) return "";
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `Thought for ${s}s` : `Thought for ${Math.floor(s / 60)}m ${s % 60}s`;
}
function formatTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}
// Timestamp chip: only finite positive numbers are safe — a corrupted or
// legacy storage row can carry junk ts, and new Date(junk).toISOString()
// throws and kills the whole message render.
function msgTimeHtml(ts) {
  if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return "";
  return `<time class="msg-time" datetime="${new Date(ts).toISOString()}">${formatTime(ts)}</time>`;
}

function thinkBlockHtml(reasoning, ms, open) {
  if (!reasoning) return "";
  return `<details class="think" ${open ? "open" : ""}>
    <summary><span class="think-label">${escapeHtml(formatThinkMs(ms) || "Thought")}</span><span class="think-chev">▾</span></summary>
    <div class="think-body md">${renderMarkdown(reasoning)}</div>
  </details>`;
}

// Sticky scroll: follow the stream only while the reader is at the
// bottom; once they scroll up, keep their place and show a
// Jump-to-latest pill. Sending your own message re-pins instantly.
let scrollPinned = true;
let jumpBtn = null;
let lastAutoScrollTop = -1;

function paintJump() {
  if (!jumpBtn) return;
  if (document.documentElement.getAttribute("data-jump") === "off") { jumpBtn.hidden = true; return; }
  const area = $("#chat-scroll");
  const away = !scrollPinned && area.scrollHeight - area.scrollTop - area.clientHeight > 64;
  jumpBtn.hidden = !away;
}

function ensureJumpBtn() {
  if (jumpBtn || !$("#chat-scroll")) return;
  jumpBtn = document.createElement("button");
  jumpBtn.type = "button";
  jumpBtn.className = "jump-latest";
  jumpBtn.textContent = "↓ Jump to latest";
  jumpBtn.setAttribute("aria-label", "Jump to latest message");
  jumpBtn.hidden = true;
  jumpBtn.addEventListener("click", () => {
    scrollPinned = true;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    $("#chat-scroll").scrollTo({
      top: $("#chat-scroll").scrollHeight,
      behavior: reduced ? "auto" : "smooth",
    });
    paintJump();
  });
  // Anchor in .main (position: relative) so it floats above the scrollport
  // without scrolling away with the content.
  (document.querySelector(".main") || document.querySelector(".app"))?.appendChild(jumpBtn);
  $("#chat-scroll").addEventListener(
    "scroll",
    () => {
      const area = $("#chat-scroll");
      const gap = area.scrollHeight - area.scrollTop - area.clientHeight;
      // Our own auto-scroll event or a layout growth (e.g. a streamed code
      // block expanding) leaves scrollTop at/after the last snap. Keep the
      // last snap position so later growth can still re-pin; only an actual
      // upward move past it counts as the reader scrolling away.
      if (scrollPinned && lastAutoScrollTop >= 0 && area.scrollTop >= lastAutoScrollTop - 2) {
        if (gap > 80) {
          scrollTopInstant(area, area.scrollHeight);
          lastAutoScrollTop = area.scrollTop;
        }
        paintJump();
        return;
      }
      scrollPinned = gap < 80;
      lastAutoScrollTop = scrollPinned ? area.scrollTop : -1;
      paintJump();
    },
    { passive: true }
  );
}

// Auto-follow must be instant even when the stylesheet sets scroll-behavior:
// smooth (the jump button asks for smooth explicitly). Smooth auto-scroll
// lags behind a growing code block, its scroll events look like the reader
// scrolling up, and the live follow silently stops.
function scrollTopInstant(el, top) {
  if (!el) return;
  const prev = el.style.scrollBehavior;
  el.style.scrollBehavior = "auto";
  el.scrollTop = top;
  if (prev) el.style.scrollBehavior = prev;
  else el.style.removeProperty("scroll-behavior");
}

function scrollToBottom({ force = false } = {}) {
  const area = $("#chat-scroll");
  ensureJumpBtn();
  if (force) scrollPinned = true;
  if (!scrollPinned) {
    paintJump();
    return;
  }
  scrollTopInstant(area, area.scrollHeight);
  lastAutoScrollTop = area.scrollTop;
  paintJump();
}
function autoGrow() {
  const ta = $("#input");
  if (!ta) return;
  const style = ta.style;
  style.height = "auto";
  style.overflowY = "hidden";
  const scrollH = ta.scrollHeight || 0;
  if (!scrollH) return; // hidden element / test stub: leave the CSS min-height
  // border-box: scrollHeight includes padding but never borders, so add them
  // back or the last line (a new wrapped line or a trailing newline) stays
  // clipped and the box appears not to grow.
  let borders = 0;
  try {
    if (typeof getComputedStyle === "function") {
      const cs = getComputedStyle(ta);
      borders = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    }
  } catch { /* stub */ }
  if (!borders) borders = Math.max(0, (ta.offsetHeight || 0) - (ta.clientHeight || 0));
  const max = 200; // matches #input max-height
  const needed = scrollH + borders;
  style.height = Math.min(max, needed) + "px";
  // Past the cap the box scrolls: switch to auto so the themed scrollbar shows.
  style.overflowY = needed > max ? "auto" : "hidden";
}

// ---------- sheet focus trap + return-focus ----------
let lastOpener = null;
function trapFocus(sheet, e) {
  if (e.key !== "Tab") return;
  const els = $$("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])", sheet)
    .filter((el) => !el.hidden && !el.disabled && el.offsetParent !== null);
  if (!els.length) return;
  const first = els[0];
  const last = els[els.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}
function openSheet(sheet, opener) {
  if (!sheet || sheet.classList.contains("open")) return;
  lastOpener = opener || document.activeElement;
  sheet.classList.add("open");
  sheet.setAttribute("aria-hidden", "false");
  sheet.onkeydown = (e) => trapFocus(sheet, e);
  document.querySelector(".app")?.setAttribute("inert", "");
  document.body.style.overflow = "hidden";
}
function closeSheet(sheet) {
  if (!sheet || !sheet.classList.contains("open")) return;
  sheet.classList.remove("open");
  sheet.setAttribute("aria-hidden", "true");
  sheet.onkeydown = null;
  if (!document.querySelector(".sheet.open")) {
    document.querySelector(".app")?.removeAttribute("inert");
    document.body.style.overflow = "";
  }
  if (lastOpener && typeof lastOpener.focus === "function") {
    try { lastOpener.focus({ preventScroll: true }); } catch { /* detached */ }
  }
  lastOpener = null;
}

// ---------- April Fools: ProChat ----------
// Only appears on the visitor's local April 1. The offer is a joke; the
// button opens the punchline sheet and "What??" closes it.
function syncProChatEasterEgg(now = new Date()) {
  const group = $("#prochat-group");
  if (group) group.hidden = !core.isAprilFools(now);
}
function openProChat() {
  const sheet = $("#prochat-sheet");
  if (!sheet) return;
  openSheet(sheet, document.activeElement);
  setTimeout(() => $("#prochat-what")?.focus?.(), 30);
}
function closeProChat() {
  closeSheet($("#prochat-sheet"));
}

// ---------- settings sheet (dedicated panel; sidebar holds a launcher) ----------
function openSettingsSheet(focusId) {
  const sheet = $("#settings-sheet");
  if (!sheet) return;
  syncProChatEasterEgg();
  openSheet(sheet, document.activeElement);
  renderKeyFields();
  renderGithubStatus();
  if ((store.get(LS.ghToken) || "").trim() && githubMcp.ghStatus().state === "idle") {
    githubMcp.ghWarm().then(renderGithubStatus).catch(renderGithubStatus);
  }
  paintIosInstall(); // engagement point: re-evaluate the strip on every open
  paintInstallGroup();
  const target = (focusId && keyField(focusId)) || $("#custom-instr");
  setTimeout(() => target?.focus(), 60);
}
function closeSettingsSheet() {
  closeSheet($("#settings-sheet"));
}

// ---------- prompt library (saved reusable prompts + starter pack) ----------
// Saved prompts live on-device only (`fc-prompts`, array of {id,title,text});
// the starter pack is built in and never written to storage. Open with the
// composer's book button, the command palette, or by typing `//` on an empty
// composer. Inserting is a plain composer value (never innerHTML), so prompt
// text cannot inject markup.
export const BUILTIN_PROMPTS = [
  { id: "b-miniapp", title: "Build a Mini App", text: "Build a single-file interactive Mini App as a complete HTML document (inline CSS and JS, no build step) that: " },
  { id: "b-summarize", title: "Summarize & extract", text: "Summarize the text below in 3 bullets, then list any action items.\n\n" },
  { id: "b-eli5", title: "Explain like I'm five", text: "Explain the concept below simply, like I'm five, with one analogy.\n\n" },
  { id: "b-rewrite", title: "Rewrite for clarity", text: "Rewrite the text below to be clear and concise, keeping my meaning.\n\n" },
  { id: "b-critique", title: "Critique & improve", text: "Critique the draft below and propose a stronger version, showing what changed and why.\n\n" },
  { id: "b-codereview", title: "Code review", text: "Review the code below for bugs, edge cases and readability. Suggest a concrete fix.\n\n" },
  { id: "b-plan", title: "Step-by-step plan", text: "Make a concise step-by-step plan for the task below, with the first step I can start now.\n\n" },
  { id: "b-compare", title: "Compare options", text: "Compare the options below in a small table, then recommend one with reasons." },
  { id: "b-brainstorm", title: "Brainstorm 10 ideas", text: "Brainstorm 10 practical ideas for:\n\n" },
];
const PROMPT_CAP = 200;
const PROMPT_TEXT_CAP = 20000;
export function loadSavedPrompts() {
  try {
    const raw = JSON.parse(store.get(LS.prompts) || "[]");
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const p of raw) {
      if (!p || typeof p !== "object") continue;
      const id = typeof p.id === "string" && p.id.trim() ? p.id.trim() : "";
      const title = typeof p.title === "string" ? p.title.trim().slice(0, 80) : "";
      const text = typeof p.text === "string" ? p.text.slice(0, PROMPT_TEXT_CAP) : "";
      if (!id || !title || !text.trim() || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, title, text });
      if (out.length >= PROMPT_CAP) break;
    }
    return out;
  } catch {
    return [];
  }
}
function persistPrompts(list) {
  if (list.length) store.set(LS.prompts, JSON.stringify(list));
  else store.remove(LS.prompts);
}
export function savePromptEntry(title, text) {
  const body = String(text || "").trim();
  if (!body) return null;
  const list = loadSavedPrompts();
  if (list.some((p) => p.text === body)) return null;
  const cleanTitle = String(title || "").replace(/\s+/g, " ").trim().slice(0, 80) || body.replace(/\s+/g, " ").slice(0, 40);
  const entry = { id: "sp" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: cleanTitle, text: body.slice(0, PROMPT_TEXT_CAP) };
  list.unshift(entry);
  persistPrompts(list.slice(0, PROMPT_CAP));
  return entry;
}
export function deleteSavedPrompt(id) {
  const list = loadSavedPrompts();
  const next = list.filter((p) => p.id !== id);
  if (next.length === list.length) return false;
  persistPrompts(next);
  return true;
}
export function renderPromptList() {
  const list = $("#prompt-list");
  if (!list) return;
  const saved = loadSavedPrompts();
  const row = (p, savedRow) => `<div class="prompt-item">
    <button type="button" class="prompt-use" data-prompt-use="${escapeAttr(p.id)}">
      <strong>${escapeHtml(p.title)}</strong>
      <span>${escapeHtml(p.text.replace(/\s+/g, " ").slice(0, 120))}</span>
    </button>
    ${savedRow ? `<button type="button" class="prompt-del" data-prompt-del="${escapeAttr(p.id)}" aria-label="Delete prompt ${escapeAttr(p.title)}" title="Delete prompt">×</button>` : ""}
  </div>`;
  const yours = saved.length
    ? `<div class="prompt-group-label">Your prompts</div>${saved.map((p) => row(p, true)).join("")}`
    : `<div class="prompt-group-label">Your prompts</div><div class="prompt-empty">No saved prompts yet. Type a prompt in the composer and press “Save composer text”.</div>`;
  list.innerHTML = `${yours}<div class="prompt-group-label">Starter prompts</div>${BUILTIN_PROMPTS.map((p) => row(p, false)).join("")}`;
  const insertById = (id) => {
    const p = BUILTIN_PROMPTS.find((x) => x.id === id) || loadSavedPrompts().find((x) => x.id === id);
    if (!p) return;
    closePromptSheet();
    insertPromptIntoComposer(p.text);
  };
  $$("[data-prompt-use]", list).forEach((b) => b.addEventListener("click", () => insertById(b.dataset.promptUse)));
  $$("[data-prompt-del]", list).forEach((b) =>
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteSavedPrompt(b.dataset.promptDel);
      renderPromptList();
      toast("Prompt deleted.", "info", 1800);
    })
  );
}
export function insertPromptIntoComposer(text) {
  const inp = $("#input");
  if (!inp || !text) return;
  inp.value = text;
  autoGrow();
  if (current) setDraft(current.id, text);
  try { inp.focus(); } catch { /* detached */ }
  const end = text.length;
  try { if (typeof inp.setSelectionRange === "function") inp.setSelectionRange(end, end); } catch { /* stub */ }
  toast("Prompt ready — edit it and send.", "info", 1800);
}
export function openPromptSheet(opener) {
  const sheet = $("#prompt-sheet");
  if (!sheet) return;
  openSheet(sheet, opener || document.activeElement);
  renderPromptList();
  const name = $("#prompt-name");
  if (name) name.value = "";
  setTimeout(() => $("#prompt-name")?.focus(), 40);
}
export function closePromptSheet() {
  closeSheet($("#prompt-sheet"));
}
export function savePromptFromComposer() {
  const inp = $("#input");
  const body = (inp?.value || "").trim();
  if (!body) {
    toast("Nothing to save — type a prompt in the composer first.", "info", 3000);
    return false;
  }
  const name = $("#prompt-name")?.value || "";
  const entry = savePromptEntry(name, body);
  if (!entry) {
    toast("That prompt is already in your library.", "info", 2500);
    return false;
  }
  const nameEl = $("#prompt-name");
  if (nameEl) nameEl.value = "";
  renderPromptList();
  toast(`Saved prompt: ${entry.title}`, "ok", 2200);
  return true;
}

// ---------- Mini Apps (sandboxed single-file HTML apps) ----------
// An app is the HTML from an ```html fence. It runs in an iframe with
// sandbox="allow-scripts ..." WITHOUT allow-same-origin (opaque origin, so it
// cannot read this page's DOM, localStorage or keys) and a strict CSP meta
// injected into its document (inline CSS/JS, Google Fonts, cdnjs/jsDelivr
// only; no connect/fetch, frames, forms or top navigation). The library is
// stored on-device in `fc-miniapps`; same-title runs bump the version.
const MINI_APP_CSP =
  "default-src 'none'; script-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; " +
  "style-src 'unsafe-inline' https://fonts.googleapis.com https://fonts.gstatic.com https://cdn.jsdelivr.net; " +
  "font-src https://fonts.gstatic.com data: https://cdn.jsdelivr.net; " +
  "img-src data: blob: https:; media-src data: blob:; connect-src 'none'; frame-src 'none'; " +
  "base-uri 'none'; form-action 'none'";
const MINI_APP_CAP = 50;
// Built-in starter apps: complete single-file HTML apps that obey the same
// sandbox rules as model-generated ones (inline CSS/JS, no network, no
// storage). They show in the Mini Apps library; opening one saves a copy to
// `fc-miniapps` so it can be edited/versioned like any other app.
export const BUILTIN_MINI_APPS = [
  {
    id: "t-tip",
    title: "Tip Splitter",
    tagline: "Split a bill with tip between any number of people.",
    code: `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tip Splitter</title>
<style>
*{box-sizing:border-box}body{margin:0;padding:24px;background:#f6f7f9;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#1f2937}
main{max-width:420px;margin:0 auto;background:#fff;border-radius:16px;padding:22px;box-shadow:0 8px 30px rgba(0,0,0,.08)}
h1{margin:0 0 16px;font-size:22px}label{display:block;font-size:13px;font-weight:600;color:#4b5563;margin:12px 0 4px}
input{width:100%;font:inherit;padding:10px 12px;border:1px solid #d1d5db;border-radius:10px}
.out{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:18px}
.out div{background:#eef2ff;border-radius:10px;padding:10px;text-align:center;font-size:12px;color:#4b5563}
.out b{display:block;font-size:18px;color:#1e3a8a;margin-top:4px}
</style></head>
<body><main><h1>Tip Splitter</h1>
<label for="bill">Bill</label><input id="bill" type="number" min="0" step="0.01" value="42.50">
<label for="tip">Tip %</label><input id="tip" type="number" min="0" step="1" value="15">
<label for="people">People</label><input id="people" type="number" min="1" step="1" value="2">
<div class="out"><div>Tip<b id="t">$0.00</b></div><div>Total<b id="tot">$0.00</b></div><div>Each<b id="each">$0.00</b></div></div>
</main>
<script>
const $ = (id) => document.getElementById(id);
function calc(){
  const bill = Math.max(0, Number($("bill").value) || 0);
  const tipPct = Math.max(0, Number($("tip").value) || 0);
  const people = Math.max(1, Math.floor(Number($("people").value) || 1));
  const tip = bill * tipPct / 100;
  const total = bill + tip;
  $("t").textContent = "$" + tip.toFixed(2);
  $("tot").textContent = "$" + total.toFixed(2);
  $("each").textContent = "$" + (total / people).toFixed(2);
}
["bill","tip","people"].forEach((id) => $(id).addEventListener("input", calc));
calc();
</script></body></html>`,
  },
  {
    id: "t-pomodoro",
    title: "Pomodoro Timer",
    tagline: "A focused 25-minute timer with a session counter.",
    code: `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pomodoro Timer</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#111827;color:#f9fafb;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
main{text-align:center;padding:28px;border-radius:20px;background:#1f2937;box-shadow:0 10px 40px rgba(0,0,0,.4)}
h1{margin:0 0 6px;font-size:20px;color:#9ca3af;font-weight:600}
#time{font-size:84px;font-weight:800;letter-spacing:-.04em;font-variant-numeric:tabular-nums;margin:6px 0 14px}
button{font:inherit;font-weight:700;font-size:15px;padding:11px 22px;border:0;border-radius:999px;cursor:pointer;margin:0 4px;background:#374151;color:#f9fafb}
button.primary{background:#ef4444;color:#fff}button:disabled{opacity:.5;cursor:default}
#sessions{margin-top:16px;font-size:13px;color:#9ca3af}
</style></head>
<body><main><h1>FOCUS</h1><div id="time">25:00</div>
<button id="toggle" class="primary">Start</button><button id="reset">Reset</button>
<div id="sessions">Sessions completed: 0</div></main>
<script>
const $ = (id) => document.getElementById(id);
const TOTAL = 25 * 60;
let left = TOTAL, timer = null, done = 0;
function paint(){
  const m = Math.floor(left / 60), s = left % 60;
  $("time").textContent = String(m).padStart(2,"0") + ":" + String(s).padStart(2,"0");
  $("toggle").textContent = timer ? "Pause" : "Start";
}
function tick(){
  left -= 1;
  if (left <= 0) { clearInterval(timer); timer = null; left = TOTAL; done += 1; $("sessions").textContent = "Sessions completed: " + done; }
  paint();
}
$("toggle").addEventListener("click", () => {
  if (timer) { clearInterval(timer); timer = null; }
  else { timer = setInterval(tick, 1000); }
  paint();
});
$("reset").addEventListener("click", () => {
  if (timer) clearInterval(timer);
  timer = null; left = TOTAL; paint();
});
paint();
</script></body></html>`,
  },
  {
    id: "t-dice",
    title: "Dice Roller",
    tagline: "Roll a d6 or d20 and keep the last few results.",
    code: `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dice Roller</title>
<style>
body{margin:0;padding:28px;background:#faf5ff;color:#3b0764;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;text-align:center}
h1{margin:0 0 16px;font-size:22px}
#die{font-size:96px;line-height:1;margin:18px auto;width:150px;height:150px;display:grid;place-items:center;border-radius:24px;background:#fff;box-shadow:0 10px 30px rgba(88,28,135,.18);font-weight:800;font-variant-numeric:tabular-nums}
button{font:inherit;font-weight:700;font-size:15px;padding:11px 22px;border:0;border-radius:999px;cursor:pointer;margin:0 4px;background:#7e22ce;color:#fff}
button.alt{background:#ede9fe;color:#5b21b6}
#hist{margin-top:18px;font-size:14px;color:#6b21a8;min-height:22px}
</style></head>
<body><h1>Dice Roller</h1><div id="die">–</div>
<div><button onclick="roll(6)">Roll d6</button><button class="alt" onclick="roll(20)">Roll d20</button></div>
<div id="hist"></div>
<script>
const hist = [];
function roll(sides){
  const n = Math.floor(Math.random() * sides) + 1;
  const die = document.getElementById("die");
  die.textContent = n;
  hist.unshift("d" + sides + ": " + n);
  document.getElementById("hist").textContent = hist.slice(0, 8).join("  ·  ");
}
</script></body></html>`,
  },
  {
    id: "t-todo",
    title: "Quick Todo",
    tagline: "A tiny in-memory checklist for the current session.",
    code: `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Quick Todo</title>
<style>
body{margin:0;padding:24px;background:#f0fdf4;color:#14532d;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:460px;margin:0 auto;background:#fff;border-radius:18px;padding:22px;box-shadow:0 12px 34px rgba(20,83,45,.12)}
h1{margin:0 0 14px;font-size:22px}
form{display:flex;gap:8px}input{flex:1;font:inherit;padding:10px 12px;border:1px solid #bbf7d0;border-radius:10px}
button{font:inherit;font-weight:700;padding:10px 16px;border:0;border-radius:10px;background:#16a34a;color:#fff;cursor:pointer}
ul{list-style:none;margin:16px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
li{display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:10px;background:#f0fdf4}
li.done span{text-decoration:line-through;color:#86efac}
li span{flex:1}li button{padding:4px 9px;background:#dcfce7;color:#166534;border-radius:8px}
#count{margin-top:12px;font-size:12px;color:#4d7c5a}
</style></head>
<body><main><h1>Quick Todo</h1>
<form id="form"><input id="text" placeholder="What needs doing?" autocomplete="off"><button>Add</button></form>
<ul id="list"></ul><div id="count">0 tasks</div></main>
<script>
const $ = (id) => document.getElementById(id);
const todos = [];
function render(){
  $("list").innerHTML = "";
  todos.forEach((t, i) => {
    const li = document.createElement("li");
    if (t.done) li.className = "done";
    const box = document.createElement("input");
    box.type = "checkbox"; box.checked = t.done;
    box.addEventListener("change", () => { t.done = box.checked; render(); });
    const span = document.createElement("span");
    span.textContent = t.text;
    const del = document.createElement("button");
    del.textContent = "×";
    del.addEventListener("click", () => { todos.splice(i, 1); render(); });
    li.append(box, span, del);
    $("list").appendChild(li);
  });
  const open = todos.filter((t) => !t.done).length;
  $("count").textContent = open + " open · " + todos.length + " total";
}
$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("text").value.trim();
  if (!text) return;
  todos.push({ text, done: false });
  $("text").value = "";
  render();
});
render();
</script></body></html>`,
  },
  {
    id: "t-convert",
    title: "Unit Converter",
    tagline: "Convert length, weight and temperature in one place.",
    code: `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unit Converter</title>
<style>
body{margin:0;padding:24px;background:#f8fafc;color:#0f172a;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:440px;margin:0 auto;background:#fff;border-radius:18px;padding:22px;box-shadow:0 12px 34px rgba(15,23,42,.1)}
h1{margin:0 0 14px;font-size:22px}label{display:block;font-size:12px;font-weight:700;color:#64748b;margin:12px 0 4px;text-transform:uppercase;letter-spacing:.06em}
input,select{width:100%;font:inherit;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;background:#fff}
.row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
#out{margin-top:16px;padding:14px;border-radius:12px;background:#eff6ff;color:#1d4ed8;font-size:22px;font-weight:800;text-align:center}
</style></head>
<body><main><h1>Unit Converter</h1>
<label for="cat">Category</label><select id="cat"><option value="len">Length</option><option value="wt">Weight</option><option value="temp">Temperature</option></select>
<label for="val">Value</label><input id="val" type="number" value="1" step="any">
<div class="row"><div><label for="from">From</label><select id="from"></select></div><div><label for="to">To</label><select id="to"></select></div></div>
<div id="out">1 m = 1 m</div></main>
<script>
const $ = (id) => document.getElementById(id);
const UNITS = {
  len: { m: 1, km: 1000, cm: 0.01, in: 0.0254, ft: 0.3048, mi: 1609.344 },
  wt: { kg: 1, g: 0.001, lb: 0.45359237, oz: 0.0283495 },
  temp: { C: 1, F: 1, K: 1 },
};
function fill(){
  const cat = $("cat").value;
  const keys = Object.keys(UNITS[cat]);
  for (const id of ["from","to"]) {
    $(id).innerHTML = "";
    keys.forEach((k) => { const o = document.createElement("option"); o.value = k; o.textContent = k; $(id).appendChild(o); });
  }
  $("to").value = keys[1] || keys[0];
  convert();
}
function convert(){
  const cat = $("cat").value, v = Number($("val").value) || 0, f = $("from").value, t = $("to").value;
  let res;
  if (cat === "temp") {
    const c = f === "C" ? v : f === "F" ? (v - 32) * 5 / 9 : v - 273.15;
    res = t === "C" ? c : t === "F" ? c * 9 / 5 + 32 : c + 273.15;
  } else {
    res = v * UNITS[cat][f] / UNITS[cat][t];
  }
  $("out").textContent = (+res.toFixed(4)) + " " + t + "  =  " + (+v) + " " + f;
}
$("cat").addEventListener("change", fill);
["val","from","to"].forEach((id) => $(id).addEventListener("input", convert));
fill();
</script></body></html>`,
  },
];
const MINI_APP_BASE_STYLE =
  "<style>html,body{margin:0;padding:0}body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;padding:16px;line-height:1.45}</style>";
// Some generated apps touch localStorage even though the opaque sandbox makes
// it throw. Give them an in-memory Storage shim so one getItem call cannot
// brick the whole app; it never reaches the parent origin's storage.
const MINI_APP_SHIM =
  "<script id=\"freechat-miniapp-shim\">(function(){function m(){var s={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(s,k)?s[k]:null},setItem:function(k,v){s[k]=String(v)},removeItem:function(k){delete s[k]},clear:function(){s={}},key:function(i){return Object.keys(s)[i]||null},get length(){return Object.keys(s).length}}}try{window.localStorage.getItem('__fc');}catch(e){var ls=m(),ss=m();try{Object.defineProperty(window,'localStorage',{configurable:true,value:ls})}catch(e2){}try{Object.defineProperty(window,'sessionStorage',{configurable:true,value:ss})}catch(e3){}}})();</script>";
// Appended at the END of <head> so it wins over app CSS that pins height:100vh
// or overflow:hidden; long Mini Apps must always be scrollable inside the frame.
// Never override height: full-screen canvas games size height:100% from it.
const MINI_APP_SCROLL_STYLE =
  "<style id=\"freechat-miniapp-scroll\">html,body{min-height:100%;max-width:100%;overflow-y:auto!important;overflow-x:auto!important;-webkit-overflow-scrolling:touch}body{overscroll-behavior:contain}</style>";
// Some long apps clip inside a height:100vh wrapper with overflow:hidden. Unlock
// only containers that actually overflow; full-screen canvas/game layouts stay
// untouched (no height override, no scrollbars when content fits).
const MINI_APP_SCROLL_SCRIPT = `<script id="freechat-miniapp-scrollfix">(function(){function scan(){try{var els=[document.documentElement,document.body].concat(Array.prototype.slice.call(document.querySelectorAll("body *")));for(var i=0;i<els.length;i++){var el=els[i];if(!el||el.nodeType!==1)continue;var cs=getComputedStyle(el);var oy=cs.overflowY;if((oy==="hidden"||oy==="clip")&&el.scrollHeight>el.clientHeight+4){el.style.setProperty("overflow-y","auto","important");el.style.setProperty("-webkit-overflow-scrolling","touch");}}}catch(e){}}var t=null;function later(){clearTimeout(t);t=setTimeout(scan,60)}if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",scan);window.addEventListener("load",scan);window.addEventListener("resize",later);try{if(window.MutationObserver){var o=new MutationObserver(later);if(document.body)o.observe(document.body,{childList:true,subtree:true});}}catch(e){}scan();setTimeout(scan,150);setTimeout(scan,600);setTimeout(scan,1500);})();</script>`;

function miniAppCspMeta() {
  return `<meta http-equiv="Content-Security-Policy" content="${MINI_APP_CSP}">`;
}
export function normalizeMiniAppHtml(code) {
  const src = String(code || "").trim();
  const meta = miniAppCspMeta();
  const headBits = meta + MINI_APP_SHIM + MINI_APP_BASE_STYLE;
  const finish = (html) => {
    let out = html;
    if (/<\/head\s*>/i.test(out)) out = out.replace(/<\/head\s*>/i, (m) => MINI_APP_SCROLL_STYLE + m);
    else out = out.replace(/<head[^>]*>/i, (m) => m + MINI_APP_SCROLL_STYLE);
    if (/<\/body\s*>/i.test(out)) out = out.replace(/<\/body\s*>/i, (m) => MINI_APP_SCROLL_SCRIPT + m);
    else out += MINI_APP_SCROLL_SCRIPT;
    return out;
  };
  if (/<html[\s>]/i.test(src) || /<!doctype/i.test(src)) {
    if (/<head[^>]*>/i.test(src)) {
      return finish(src.replace(/<head[^>]*>/i, (m) => m + headBits));
    }
    if (/<html[^>]*>/i.test(src)) return finish(src.replace(/<html[^>]*>/i, (m) => m + `<head>${headBits}</head>`));
    return finish(`<!doctype html><html><head>${headBits}</head><body>${src}</body></html>`);
  }
  return finish(`<!doctype html><html><head><meta charset="utf-8">${headBits}</head><body>${src}</body></html>`);
}
export function miniAppTitle(code) {
  const src = String(code || "");
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(src);
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(src);
  const raw = (title && title[1]) || (h1 && h1[1]) || "";
  const clean = raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, 60) : "Mini App";
}
function cleanMiniApps(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const a of raw) {
    if (!a || typeof a !== "object") continue;
    const id = typeof a.id === "string" && a.id.trim() ? a.id.trim() : "";
    const title = typeof a.title === "string" ? a.title.trim().slice(0, 80) : "";
    const code = typeof a.code === "string" ? a.code.slice(0, 500000) : "";
    const version = Number.isFinite(Number(a.version)) && Number(a.version) > 0 ? Math.floor(Number(a.version)) : 1;
    if (!id || !title || !code.trim() || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, title: title || "Mini App", code, version, ts: Number(a.ts) || 0 });
    if (out.length >= MINI_APP_CAP) break;
  }
  return out;
}
let miniAppMemory = null; // set only when localStorage writes fail (quota/private mode)
export function loadMiniApps() {
  if (miniAppMemory) return cleanMiniApps(miniAppMemory);
  try {
    return cleanMiniApps(JSON.parse(store.get(LS.miniapps) || "[]"));
  } catch {
    return [];
  }
}
function writeMiniAppMirror(list) {
  const ok = list.length ? store.set(LS.miniapps, JSON.stringify(list)) : (store.remove(LS.miniapps), true);
  miniAppMemory = ok ? null : list.slice();
  return ok;
}
function persistMiniApps(list) {
  const trimmed = list.slice(0, MINI_APP_CAP);
  const mirrorOk = writeMiniAppMirror(trimmed);
  if (idbAvailable()) saveSavedMiniApps(trimmed).catch(() => {});
  return mirrorOk || idbAvailable();
}
async function hydrateMiniAppsFromIdb() {
  const stored = await loadSavedMiniApps();
  if (stored === null) return;
  const local = loadMiniApps();
  if (!stored.length) {
    if (local.length) saveSavedMiniApps(local).catch(() => {});
    return;
  }
  const byId = new Map();
  for (const a of [...local, ...cleanMiniApps(stored)]) {
    if (!a || !a.id) continue;
    const prev = byId.get(a.id);
    if (!prev || (a.ts || 0) >= (prev.ts || 0)) byId.set(a.id, a);
  }
  const merged = [...byId.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, MINI_APP_CAP);
  writeMiniAppMirror(merged);
  saveSavedMiniApps(merged).catch(() => {});
}
export function saveMiniApp(code) {
  const src = String(code || "").trim();
  if (!src) return null;
  const title = miniAppTitle(src);
  const list = loadMiniApps();
  const existing = list.find((a) => a.title.toLowerCase() === title.toLowerCase());
  if (existing && existing.code === src) return existing;
  let entry;
  if (existing) {
    entry = { ...existing, code: src, version: (existing.version || 1) + 1, ts: Date.now() };
    list.splice(list.indexOf(existing), 1);
  } else {
    entry = { id: "ma" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title, code: src, version: 1, ts: Date.now() };
  }
  list.unshift(entry);
  persistMiniApps(list.slice(0, MINI_APP_CAP));
  return entry;
}
export function saveMiniAppToLibrary() {
  if (!activeMiniApp) return false;
  const entry = saveMiniApp(activeMiniApp.code);
  if (!entry) {
    toast("Could not save this Mini App.", "error");
    return false;
  }
  activeMiniApp = entry;
  renderMiniAppSheet();
  renderMiniAppsList();
  const durable = !miniAppMemory || idbAvailable();
  toast(
    durable ? "Saved to Mini Apps library." : "Saved for this session only — browser storage is full.",
    durable ? "ok" : "error",
    2200
  );
  return true;
}
export function deleteMiniApp(id) {
  const list = loadMiniApps();
  const next = list.filter((a) => a.id !== id);
  if (next.length === list.length) return false;
  persistMiniApps(next);
  if (activeMiniApp && activeMiniApp.id === id) closeMiniApp();
  renderMiniAppsList();
  return true;
}
let activeMiniApp = null;
let miniAppCodeVisible = false;
function renderMiniAppSheet() {
  if (!activeMiniApp) return;
  const titleEl = $("#miniapp-title");
  if (titleEl) titleEl.textContent = activeMiniApp.title;
  const meta = $("#miniapp-meta");
  if (meta) meta.textContent = `v${activeMiniApp.version} · sandboxed`;
  const frame = $("#miniapp-frame");
  if (frame) frame.srcdoc = normalizeMiniAppHtml(activeMiniApp.code);
  const codeEl = $("#miniapp-code-body");
  if (codeEl) codeEl.textContent = activeMiniApp.code;
  const pre = $("#miniapp-code");
  if (pre) pre.hidden = !miniAppCodeVisible;
  if (frame) frame.hidden = miniAppCodeVisible;
  const btn = $("#miniapp-code-btn");
  if (btn) btn.textContent = miniAppCodeVisible ? "Preview" : "Code";
}
export function openMiniApp(code, opts = {}) {
  const entry = saveMiniApp(code);
  if (!entry) return false;
  activeMiniApp = entry;
  miniAppCodeVisible = false;
  const sheet = $("#miniapp-sheet");
  if (!sheet) return false;
  openSheet(sheet, opts.opener || document.activeElement);
  renderMiniAppSheet();
  return true;
}
export function closeMiniApp() {
  activeMiniApp = null;
  closeSheet($("#miniapp-sheet"));
}
export function toggleMiniAppCode() {
  if (!activeMiniApp) return;
  miniAppCodeVisible = !miniAppCodeVisible;
  renderMiniAppSheet();
}
export function reloadMiniApp() {
  if (!activeMiniApp) return;
  const frame = $("#miniapp-frame");
  if (frame) frame.srcdoc = normalizeMiniAppHtml(activeMiniApp.code);
  toast("Mini App reloaded.", "info", 1400);
}
export async function copyMiniAppCode() {
  if (!activeMiniApp) return;
  try {
    await navigator.clipboard.writeText(activeMiniApp.code);
    toast("App code copied.", "ok", 1600);
  } catch {
    toast("Clipboard blocked by the browser.", "error");
  }
}
export function downloadMiniApp() {
  if (!activeMiniApp) return;
  const slug = activeMiniApp.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "mini-app";
  downloadText(slug + ".html", activeMiniApp.code, "text/html");
}
export function renderMiniAppsList() {
  const list = $("#apps-list");
  if (!list) return;
  const apps = loadMiniApps();
  const yours = apps.length
    ? apps.map((a) => `<div class="prompt-item">
    <button type="button" class="prompt-use" data-app-open="${escapeAttr(a.id)}">
      <strong>${escapeHtml(a.title)} <span class="app-ver">v${a.version}</span></strong>
      <span>${escapeHtml(a.code.replace(/\s+/g, " ").slice(0, 120))}</span>
    </button>
    <button type="button" class="prompt-del" data-app-del="${escapeAttr(a.id)}" aria-label="Delete app ${escapeAttr(a.title)}" title="Delete app">×</button>
  </div>`).join("")
    : `<div class="prompt-empty">No saved apps yet. Ask the model for an interactive app, press <b>Run app</b> on any HTML reply, or start from a template below.</div>`;
  const starters = BUILTIN_MINI_APPS.map((t) => `<div class="prompt-item">
    <button type="button" class="prompt-use" data-app-template="${escapeAttr(t.id)}">
      <strong>${escapeHtml(t.title)} <span class="app-ver">starter</span></strong>
      <span>${escapeHtml(t.tagline)}</span>
    </button>
  </div>`).join("");
  list.innerHTML = `<div class="prompt-group-label">Your apps</div>${yours}<div class="prompt-group-label">Starter apps</div>${starters}`;
  $$("[data-app-open]", list).forEach((b) =>
    b.addEventListener("click", () => {
      const app = loadMiniApps().find((a) => a.id === b.dataset.appOpen);
      if (!app) return;
      closeMiniAppsSheet();
      openMiniApp(app.code, { opener: null });
    })
  );
  $$("[data-app-template]", list).forEach((b) =>
    b.addEventListener("click", () => {
      const tpl = BUILTIN_MINI_APPS.find((t) => t.id === b.dataset.appTemplate);
      if (!tpl) return;
      closeMiniAppsSheet();
      openMiniApp(tpl.code, { opener: null });
    })
  );
  $$("[data-app-del]", list).forEach((b) =>
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteMiniApp(b.dataset.appDel);
      toast("Mini App deleted.", "info", 1800);
    })
  );
}
export function openMiniAppsSheet() {
  const sheet = $("#apps-sheet");
  if (!sheet) return;
  openSheet(sheet, document.activeElement);
  renderMiniAppsList();
}
export function closeMiniAppsSheet() {
  closeSheet($("#apps-sheet"));
}

// ---------- PWA install (Chromium beforeinstallprompt; iOS manual steps) ----------
// beforeinstallprompt is Chromium-only (Firefox/Safari never fire it, so the
// button simply stays hidden there); prompt() is once per event instance, so
// every path resets the stash + hides the button — a dismissed prompt needs a
// future event. The new <install> element / Navigator.install() are skipped
// (draft-stage, not Baseline). iOS has no install API at all: only a
// dismissible Share → Add to Home Screen strip, evaluated when Settings opens
// (engagement, never first paint) and remembered once dismissed.
let installEvt = null;
let installedThisSession = false;
function isStandalone() {
  try {
    return !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  } catch { return false; }
}
function paintInstallGroup() {
  const group = $("#app-group");
  if (!group) return;
  const row = $("#install-row");
  const strip = $("#ios-install");
  group.hidden = !((row && !row.hidden) || (strip && !strip.hidden));
}
function paintIosInstall() {
  const strip = $("#ios-install");
  if (!strip) return;
  const ios = /iPad|iPhone|iPod/.test(String(navigator.userAgent || ""));
  strip.hidden = !(ios && !isStandalone() && store.get(LS.installDismissed) !== "1");
}
function hideInstallRow() {
  const btn = $("#install-btn");
  const row = $("#install-row");
  if (btn) btn.hidden = true;
  if (row) row.hidden = true;
  paintInstallGroup();
}
function wireInstall() {
  const btn = $("#install-btn");
  const row = $("#install-row");
  // The row is visible only while a fresh beforeinstallprompt is stashed;
  // the iOS strip is engagement-only (painted when Settings opens, never on
  // first paint), so nothing here reveals it at boot.
  if (btn) btn.hidden = true;
  if (row) row.hidden = true;
  if (isStandalone()) {
    // Already running as an installed app: no install affordance anywhere.
    paintIosInstall();
    paintInstallGroup();
    return;
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    if (installedThisSession) return;
    installEvt = e;
    if (btn) btn.hidden = false;
    if (row) row.hidden = false;
    paintInstallGroup();
  });
  window.addEventListener("appinstalled", () => {
    installedThisSession = true; // hide for good this session
    installEvt = null;
    hideInstallRow();
  });
  btn?.addEventListener("click", async () => {
    const evt = installEvt;
    if (!evt || typeof evt.prompt !== "function") return;
    try { await evt.prompt(); } catch { /* dismissed or unsupported */ }
    installEvt = null;
    hideInstallRow();
  });
  $("#ios-install-dismiss")?.addEventListener("click", () => {
    store.set(LS.installDismissed, "1");
    const strip = $("#ios-install");
    if (strip) strip.hidden = true;
    paintInstallGroup();
  });
  paintInstallGroup();
}

// ---------- model sheet ----------
function openModelSheet() {
  openSheet($("#model-sheet"), document.activeElement);
  $("#model-search").focus();
}
function closeModelSheet() {
  closeSheet($("#model-sheet"));
}

// ---------- command palette + in-chat find ----------
let cmdkItems = [];
let cmdkSel = 0;
function cmdkActions() {
  const actions = [
    { label: "New chat", hint: "Ctrl+Shift+O", run: () => $("#new-chat")?.click() },
    { label: "Temporary chat", hint: "secret", run: () => $("#temp-toggle")?.click() },
    { label: "Prompt library", hint: "saved prompts · //", run: () => openPromptSheet() },
    { label: "Mini Apps", hint: "saved sandboxed apps", run: () => openMiniAppsSheet() },
    { label: "Build a Mini App", hint: "prompt starter", run: () => insertPromptIntoComposer(BUILTIN_PROMPTS[0].text) },
    { label: "Free models", hint: "Ctrl+K", run: () => openModelSheet() },
    { label: "Settings", hint: "API keys, appearance", run: () => openSettingsSheet() },
    { label: "Toggle sidebar", hint: "desktop", run: () => toggleSidebar() },
    { label: "Find in chat", hint: "Ctrl+F", run: () => openFindBar() },
    { label: "Focus composer", hint: "type", run: () => $("#input")?.focus() },
    { label: "Toggle theme", hint: "next built-in", run: () => {
        const cur = store.get(LS.theme) || "default";
        const next = THEMES[(THEMES.indexOf(cur) + 1 + THEMES.length) % THEMES.length];
        applyTheme(next);
        toast("Theme: " + next, "info", 1800);
      } },
    { label: "Refresh model catalog", hint: "reload", run: () => loadModels({ force: true }) },
    { label: "Export chat as Markdown", hint: "download", run: () => exportCurrentChatMarkdown() },
    { label: "Export all chats (JSON)", hint: "download", run: () => exportAllChats() },
  ];
  const chats = [...(state.chats || [])]
    .filter((c) => c && !c.secret)
    .sort((a, b) => (b.updated || 0) - (a.updated || 0))
    .slice(0, 30)
    .map((c) => ({ label: c.title || "Untitled chat", hint: "open chat", run: () => switchToChat(c.id) }));
  return actions.concat(chats);
}
function renderCmdk() {
  const input = $("#cmdk-input");
  const list = $("#cmdk-list");
  if (!input || !list) return;
  const q = input.value.trim().toLowerCase();
  cmdkItems = cmdkActions().filter((a) => !q || a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q));
  if (cmdkSel >= cmdkItems.length) cmdkSel = Math.max(0, cmdkItems.length - 1);
  if (!cmdkItems.length) { list.innerHTML = '<div class="cmdk-empty">No matching commands.</div>'; return; }
  list.innerHTML = cmdkItems.slice(0, 40).map((a, i) =>
    `<div role="option" class="cmdk-item${i === cmdkSel ? " sel" : ""}" data-i="${i}"><span>${escapeHtml(a.label)}</span><small>${escapeHtml(a.hint)}</small></div>`
  ).join("");
  list.querySelectorAll("[data-i]").forEach((el) =>
    el.addEventListener("click", () => { const a = cmdkItems[Number(el.dataset.i)]; closePalette(); if (a) a.run(); })
  );
}
function openPalette() {
  const el = $("#cmdk");
  if (!el) return;
  el.hidden = false;
  cmdkSel = 0;
  const input = $("#cmdk-input");
  if (input) { input.value = ""; renderCmdk(); input.focus(); }
}
function closePalette() { const el = $("#cmdk"); if (el) el.hidden = true; }
let findHits = [];
let findIndex = -1;
function clearFindHighlights() {
  document.querySelectorAll("#messages .find-hit, #messages .find-current").forEach((el) => el.classList.remove("find-hit", "find-current"));
}
function runFindJump(dir) {
  if (!findHits.length) return;
  findIndex = (findIndex + dir + findHits.length) % findHits.length;
  findHits.forEach((el, i) => { el.classList.toggle("find-hit", true); el.classList.toggle("find-current", i === findIndex); });
  const hit = findHits[findIndex];
  if (hit && hit.scrollIntoView) hit.scrollIntoView({ block: "center", behavior: "smooth" });
  const count = $("#find-count");
  if (count) count.textContent = (findIndex + 1) + "/" + findHits.length;
}
function refreshFind() {
  clearFindHighlights();
  const input = $("#find-input");
  const count = $("#find-count");
  const q = input ? input.value.trim().toLowerCase() : "";
  findHits = q ? [...document.querySelectorAll("#messages .msg")].filter((m) => (m.textContent || "").toLowerCase().includes(q)) : [];
  findIndex = findHits.length ? 0 : -1;
  if (count) count.textContent = findHits.length ? "1/" + findHits.length : "0/0";
  if (findHits.length) {
    findHits.forEach((el) => el.classList.add("find-hit"));
    findHits[0].classList.add("find-current");
    if (findHits[0].scrollIntoView) findHits[0].scrollIntoView({ block: "center", behavior: "smooth" });
  }
}
function openFindBar() {
  const bar = $("#findbar");
  if (!bar) return;
  bar.hidden = false;
  const input = $("#find-input");
  if (input) { input.focus(); input.select && input.select(); }
  if (input && input.value) refreshFind();
}
function closeFindBar() {
  const bar = $("#findbar");
  if (bar) bar.hidden = true;
  clearFindHighlights();
  findHits = [];
  findIndex = -1;
}

// ---------- boot ----------
function wire() {
  wireCopyButtons($("#messages"));
  // Run app: any fenced HTML block (rendered by markdown.js) can open in the
  // sandboxed Mini App sheet. Delegated so streamed/updated messages work.
  document.addEventListener("click", (e) => {
    const btn = e.target && typeof e.target.closest === "function" ? e.target.closest(".app-run-btn") : null;
    if (!btn) return;
    const block = btn.closest(".code-block");
    const code = block && block.querySelector("code") ? block.querySelector("code").textContent || "" : "";
    if (code.trim()) openMiniApp(code, { opener: btn });
  });
  $("#sidebar-toggle").addEventListener("click", toggleSidebar);
  $("#scrim").addEventListener("click", () => setSidebar(false));
  $("#sidebar-close").addEventListener("click", () => setSidebar(false));
  const startChat = (secret) => {
    closeImageViewer();
    const existing = blankChat();
    if (existing) {
      if (secret && !existing.secret) existing.secret = true;
      if (secret && existing.title === "New chat") existing.title = "Secret chat";
      current = existing;
      state.activeId = existing.id;
    } else {
      current = newChat(secret);
    }
    renderChatList();
    renderChat();
    closeSidebarMobile();
    restoreDraft(); // a fresh/empty chat blanks the composer; a resumed one shows its draft
    $("#input").focus();
    if (secret) toast("Secret chat — nothing is saved; it vanishes on reload.", "info", 4500);
  };
  $("#chat-search").addEventListener("input", (e) => {
    state.chatQuery = e.target.value;
    renderChatList();
  });
  $("#new-chat").addEventListener("click", () => startChat(false));
  $("#cmdk-btn")?.addEventListener("click", openPalette);
  $("#cmdk")?.addEventListener("click", (e) => { if (e.target && e.target.id === "cmdk") closePalette(); });
  $("#cmdk-input")?.addEventListener("input", () => { cmdkSel = 0; renderCmdk(); });
  $("#cmdk-input")?.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); cmdkSel = Math.min(cmdkSel + 1, Math.max(0, Math.min(cmdkItems.length, 40) - 1)); renderCmdk(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); cmdkSel = Math.max(0, cmdkSel - 1); renderCmdk(); }
    else if (e.key === "Enter") { e.preventDefault(); const a = cmdkItems[cmdkSel]; closePalette(); if (a) a.run(); }
    else if (e.key === "Escape") { e.preventDefault(); closePalette(); }
  });
  $("#find-input")?.addEventListener("input", refreshFind);
  $("#find-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); runFindJump(e.shiftKey ? -1 : 1); }
    else if (e.key === "Escape") { e.preventDefault(); closeFindBar(); }
  });
  $("#find-next")?.addEventListener("click", () => runFindJump(1));
  $("#find-prev")?.addEventListener("click", () => runFindJump(-1));
  $("#find-close")?.addEventListener("click", closeFindBar);
  $("#export-all-chats")?.addEventListener("click", exportAllChats);
  $("#export-md-chat")?.addEventListener("click", exportCurrentChatMarkdown);
  $("#import-chats")?.addEventListener("click", () => $("#import-input")?.click());
  $("#import-input")?.addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    importChatsFromFile(f);
  });
  $("#onboard-dismiss")?.addEventListener("click", () => {
    state.onboarded = true;
    store.set(LS.onboard, "1");
    const card = $("#onboard-card");
    if (card) card.hidden = true;
  });
  $("#temp-toggle").addEventListener("click", () => {
    if (current && current.secret) {
      exitTemporary();
      return;
    }
    if (!current || (current.title === "New chat" && !current.messages.length)) {
      // No active chat yet: the ghost starts a temporary one directly.
      startChat(true);
      return;
    }
    if (current.messages.length) {
      toast("Temporary mode only applies to a new chat — start a new chat, then tap the ghost before sending.", "info", 5000);
      return;
    }
    current.secret = true;
    if (current.title === "New chat") current.title = "Secret chat";
    saveChats();
    renderChatList();
    renderChat();
    syncTempUI();
    toast("Temporary chat on — nothing is saved.", "info", 3000);
  });
  $("#temp-exit").addEventListener("click", exitTemporary);
  $("#clear-all").addEventListener("click", () => {
    if (imageBusy && imageOwner && !imageOwner.secret) {
      toast("An image is still generating — press Stop before clearing chats.", "info", 3000);
      return;
    }
    if (confirm("Delete all saved chats? Secret chats in this tab stay.")) fireClearAllChats();
  });
  $("#model-pill").addEventListener("click", openModelSheet);
  $("#model-close").addEventListener("click", closeModelSheet);
  $("#preview-close")?.addEventListener("click", closePreview);
  $("#preview-sheet")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closePreview();
  });
  $("#model-sheet").addEventListener("click", (e) => {
    if (e.target.id === "model-sheet") closeModelSheet();
  });
  $("#model-search").addEventListener("input", (e) => {
    state.search = e.target.value;
    renderModels();
  });
  $("#refresh-models").addEventListener("click", async () => {
    toast("Refreshing catalog…", "info", 1200);
    await loadModels({ force: true });
  });
  $("#effort").addEventListener("change", (e) => {
    state.effort = e.target.value;
    store.set(LS.effort, state.effort);
  });
  $("#theme").addEventListener("change", (e) => applyTheme(e.target.value));
  $("#custom-theme-new")?.addEventListener("click", openCustomThemeEditor);
  $("#ct-cancel")?.addEventListener("click", closeCustomThemeEditor);
  $("#ct-save")?.addEventListener("click", saveCustomThemeFromEditor);
  $("#ct-base")?.addEventListener("change", applyCtBase);
  $("#fontstyle")?.addEventListener("change", (e) => applyFont(e.target.value));
  $("#font-browse")?.addEventListener("click", openFontBrowser);
  $("#font-browser-close")?.addEventListener("click", closeFontBrowser);
  $("#font-retry")?.addEventListener("click", refreshFontCatalog);
  $("#font-custom-clear")?.addEventListener("click", clearCustomFont);
  $("#font-search")?.addEventListener("input", (e) => {
    const v = e.target.value;
    clearTimeout(fontSearchTimer);
    fontSearchTimer = setTimeout(() => {
      fontShown = FONT_RESULT_CAP; // a new query starts at page one
      renderFontResults(v);
    }, 180);
  });
  $("#font-results")?.addEventListener("click", (e) => {
    const fav = e.target && e.target.closest ? e.target.closest("[data-fav]") : null;
    if (fav && fav.dataset) {
      toggleSavedFont(fav.dataset.fav);
      return;
    }
    const row = e.target && e.target.closest ? e.target.closest("[data-font-family]") : null;
    const family = row && row.dataset ? row.dataset.fontFamily : "";
    const entry = (fontCatalog || []).find((r) => r.family === family);
    if (entry) applyCustomFont(entry.family, customFontSpecFor(entry));
  });
  $("#font-cats")?.addEventListener("click", (e) => {
    const b = e.target && e.target.closest ? e.target.closest("[data-font-cat]") : null;
    if (b && b.dataset) chooseFontCategory(b.dataset.fontCat || "");
  });
  $("#font-more")?.addEventListener("click", loadMoreFontRows);
  $("#mascot-toggle")?.addEventListener("change", (e) => applyMascot(e.target.value));
  $("#jump-toggle")?.addEventListener("change", (e) => applyJump(e.target.value));
  $("#think-preview-toggle")?.addEventListener("change", (e) => applyThinkPreview(e.target.value));
  $("#break-reminder-toggle")?.addEventListener("change", (e) => applyBreakReminder(e.target.value));
  $("#break-sheet")?.addEventListener("click", (e) => { if (e.target.id === "break-sheet") closeBreakReminderSheet(); });
  $("#break-keep")?.addEventListener("click", () => closeBreakReminderSheet());
  $("#break-take")?.addEventListener("click", () => {
    closeBreakReminderSheet();
    toast("Take a break — I'll be here when you're back.", "info", 4000);
  });
  const breakTimer = setInterval(() => maybeShowBreakReminder(), 30000);
  if (breakTimer && typeof breakTimer.unref === "function") breakTimer.unref();
  $("#enter-send-toggle")?.addEventListener("change", (e) => applyEnterSend(e.target.value));
  $("#lowgfx-toggle")?.addEventListener("change", (e) => applyLowGfx(e.target.value));
  $("#auto-route-toggle")?.addEventListener("change", (e) => applyAutoRouteModel(e.target.value));
  $("#season-particles-toggle")?.addEventListener("change", (e) => applySeasonParticles(e.target.value));
  $("#particle-density")?.addEventListener("change", (e) => applyParticleDensity(e.target.value));
  $("#particle-opacity")?.addEventListener("change", (e) => applyParticleOpacity(e.target.value));
  $("#handsfree-toggle")?.addEventListener("change", (e) => applyHandsFree(e.target.value));
  $("#composer").addEventListener("submit", (e) => {
    e.preventDefault();
    submitComposer();
  });
  populateImageModels();
  syncImageModeUI();
  $("#image-model")?.addEventListener("change", (e) => {
    store.set(LS.imageModel, e.target.value);
    syncImageModeUI();
    if (e.target.value === "horde") loadHordeModels();
  });
  $("#horde-model")?.addEventListener("change", (e) => store.set(LS.hordeModel, e.target.value));
  if (($("#image-model") && $("#image-model").value) === "horde") loadHordeModels();
  $("#image-ratio")?.addEventListener("change", (e) => store.set(LS.imageRatio, e.target.value));
  $("#img-viewer-close")?.addEventListener("click", closeImageViewer);
  $("#img-viewer")?.addEventListener("click", (e) => {
    if (e.target && e.target.id === "img-viewer") closeImageViewer();
  });
  $("#img-viewer-download")?.addEventListener("click", () => {
    const viewer = $("#img-viewer");
    const m = viewer && viewer.dataset.msg != null && viewer.dataset.chat === (current?.id || "") ? current?.messages[Number(viewer.dataset.msg)] : null;
    if (m?.imageUrl) downloadImage(m.imageUrl, core.imageDownloadName(m));
    else {
      const src = $("#img-viewer-img")?.src || "";
      if (src) downloadImage(src, "freechat-image");
    }
  });
  $("#image-mode")?.addEventListener("click", () => {
    imageMode = !imageMode;
    syncImageModeUI();
    paintComposerHints();
    $("#input")?.focus();
    if (imageMode) toast("Image mode — pick a provider (Pollinations, AI Horde, OVHcloud or Cloudflare) and send.", "info", 3400);
  });
  $("#stop").addEventListener("click", () => {
    const live = currentStream();
    if (live) live.abort.abort();
    if (imageBusy) abortImageGeneration();
  });
  // Detect touch-primary device (the cross-browser standard for "mobile").
  // On mobile: Enter = newline, Send button always visible.
  // On desktop: Enter = send (or Ctrl/Cmd+Enter when Send with Enter is off).
  const isMobile = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  // Hint + placeholder match behavior; repaint them on every toggle change.
  paintComposerHints();
  $("#input").addEventListener("keydown", (e) => {
    const ta = e.target;
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing) {
      if (e.key === "ArrowUp" && ta.selectionStart === 0 && ta.selectionEnd === 0) {
        if (navigatePromptHistory(-1)) e.preventDefault();
        return;
      }
      if (e.key === "ArrowDown" && promptHistoryIdx >= 0 && ta.selectionStart === ta.value.length && ta.selectionEnd === ta.value.length) {
        if (navigatePromptHistory(1)) e.preventDefault();
        return;
      }
    }
    const isPlainEnter = e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.isComposing;
    const isModEnter = e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.isComposing;
    if (!enterSendOn) {
      // OFF: Enter stays a native newline (never sends, IME-safe);
      // Ctrl/Cmd+Enter sends through the exact same gated send().
      if (isModEnter) {
        e.preventDefault();
        submitComposer();
      }
      return;
    }
    if (isMobile) {
      if (isPlainEnter) {
        // Let the textarea handle the newline natively; don't send.
        return;
      }
    } else if (isPlainEnter) {
      e.preventDefault();
      submitComposer();
    }
  });
  $("#input").addEventListener("input", (e) => {
    promptHistoryIdx = -1;
    // `//` on an otherwise empty composer opens the prompt library instead
    // of typing a slash command — the composer has no slash commands of its own.
    if (e.target.value === "//" && !state.streaming) {
      e.target.value = "";
      autoGrow();
      if (current) setDraft(current.id, "");
      openPromptSheet($("#input"));
      return;
    }
    autoGrow();
    if (current) setDraft(current.id, e.target.value);
  });
  // The draft tail must survive navigation/reload: flush on hide, not just
  // on the 500 ms debounce.
  addEventListener("pagehide", flushDrafts);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushDrafts();
  });

  // Voice input (Web Speech recognition; Chrome/Android + Safari). The
  // helpers above own the state so hands-free mode reuses the same path.
  const micBtn = $("#mic");
  if (SR && micBtn) {
    micBtn.hidden = false;
    micBtn.addEventListener("click", () => {
      if (recog) stopDictation();
      else startDictation({ autoSend: false });
    });
  }
  // Paste images/files straight into the composer (screenshot flow).
  $("#input").addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    }
  });
  $("#prompts-btn")?.addEventListener("click", () => openPromptSheet($("#prompts-btn")));
  $("#prompt-close")?.addEventListener("click", closePromptSheet);
  $("#prompt-save-btn")?.addEventListener("click", savePromptFromComposer);
  $("#prompt-name")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      savePromptFromComposer();
    }
  });
  $("#prompt-sheet")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closePromptSheet();
  });
  $("#apps-open")?.addEventListener("click", openMiniAppsSheet);
  $("#apps-close")?.addEventListener("click", closeMiniAppsSheet);
  $("#apps-sheet")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeMiniAppsSheet();
  });
  $("#miniapp-close")?.addEventListener("click", closeMiniApp);
  $("#miniapp-code-btn")?.addEventListener("click", toggleMiniAppCode);
  $("#miniapp-save")?.addEventListener("click", saveMiniAppToLibrary);
  $("#miniapp-reload")?.addEventListener("click", reloadMiniApp);
  $("#miniapp-copy")?.addEventListener("click", copyMiniAppCode);
  $("#miniapp-download")?.addEventListener("click", downloadMiniApp);
  $("#miniapp-sheet")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeMiniApp();
  });
  $("#attach").addEventListener("click", () => $("#file-input").click());
  $("#file-input").addEventListener("change", (e) => {
    // Snapshot first: resetting .value clears the live FileList mid-read.
    const picked = [...e.target.files];
    e.target.value = "";
    addFiles(picked);
  });
  const drop = $("#chat-scroll");
  // Window-level guard: dropping anywhere must never navigate the page.
  let dragDepth = 0;
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => e.preventDefault());
  ["dragover", "dragenter"].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      dragDepth += 1;
      drop.classList.add("dragging");
    })
  );
  ["dragleave", "drop"].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) drop.classList.remove("dragging");
    })
  );
  drop.addEventListener("drop", (e) => {
    dragDepth = 0;
    drop.classList.remove("dragging");
    if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
  });
  $("#custom-instr").addEventListener("input", () => persistCustom());
  {
    const hm = $("#human-mode");
    if (hm) {
      hm.checked = state.humanMode;
      hm.addEventListener("change", () => {
        state.humanMode = hm.checked;
        try { store.set(LS.humanMode, state.humanMode ? "1" : "0"); } catch {}
      });
    }
    const sel = $("#persona");
    if (sel) {
      sel.innerHTML = core.PERSONAS.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");
      sel.value = core.PERSONAS.some((p) => p.id === state.persona) ? state.persona : "default";
      sel.addEventListener("change", () => {
        state.persona = sel.value;
        try { store.set(LS.persona, state.persona); } catch {}
      });
    }
  }
  $("#settings-open")?.addEventListener("click", () => openSettingsSheet());
  $("#settings-close")?.addEventListener("click", closeSettingsSheet);
  $("#buy-prochat")?.addEventListener("click", openProChat);
  $("#prochat-what")?.addEventListener("click", closeProChat);
  $("#prochat-sheet")?.addEventListener("click", (e) => { if (e.target.id === "prochat-sheet") closeProChat(); });
  wireInstall();
  $("#settings-sheet")?.addEventListener("click", (e) => {
    if (e.target.id === "settings-sheet") closeSettingsSheet();
  });
  for (const id of Object.keys(state.keys)) {
    const f = keyField(id);
    if (!f) continue;
    f.addEventListener("input", () => {
      // Never log or echo the value; reload catalogs debounced once typed.
      saveKey(id, f.value);
      renderKeyStatus(id);
      scheduleKeyReload();
    });
    f.addEventListener("change", () => {
      saveKey(id, f.value);
      renderKeyStatus(id);
      loadModels().catch(() => {});
    });
  }
  const ghField = $("#key-github");
  if (ghField) {
    ghField.value = store.get(LS.ghToken) || "";
    ghField.addEventListener("input", () => {
      // Never log or echo the value; saved as typed, trimmed on use.
      store.set(LS.ghToken, ghField.value);
      githubMcp.ghSetToken(ghField.value);
      renderGithubStatus();
    });
    ghField.addEventListener("change", () => {
      store.set(LS.ghToken, ghField.value);
      githubMcp.ghSetToken(ghField.value);
      renderGithubStatus();
      githubMcp.ghWarm().then(renderGithubStatus).catch(renderGithubStatus);
    });
  }
  const ghRo = $("#gh-readonly");
  if (ghRo) {
    ghRo.value = store.get(LS.ghReadonly) === "off" ? "off" : "on";
    ghRo.addEventListener("change", () => {
      store.set(LS.ghReadonly, ghRo.value);
      githubMcp.ghSetReadonly(ghRo.value === "on");
      renderGithubStatus();
      githubMcp.ghWarm().then(renderGithubStatus).catch(renderGithubStatus);
    });
  }
  const clearCurrent = () => {
    if (!current) return;
    if (liveStreams.has(current.id) || imageBusyIn(current.id)) {
      toast(imageBusyIn(current.id) ? "Still generating an image — press Stop before clearing this chat." : "Still streaming — press Stop before clearing this chat.", "info", 3000);
      return;
    }
    closeImageViewer();
    current.messages = [];
    current.title = "New chat";
    saveChats();
    renderChatList();
    renderChat();
    toast("Chat cleared.", "ok", 1500);
  };
  $("#clear-chat").addEventListener("click", clearCurrent);
  $("#clear-chat-2")?.addEventListener("click", () => {
    const box = $("#error-actions");
    if (box) box.hidden = true;
    clearCurrent();
  });
  // Suggestion clicks are wired in rollSuggestions (buttons are re-rolled).
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".chat-wrap")) closeChatMenus();
  });
  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    // Focus composer (everywhere standard): Shift+Esc.
    if (e.key === "Escape" && e.shiftKey) {
      e.preventDefault();
      $("#input")?.focus();
      return;
    }
    if (e.key === "Escape") {
      // Priority: close topmost chrome first, then stop a live stream.
      const anyOpen = document.querySelector(".sheet.open") || document.querySelector(".chat-menu:not([hidden])") || !$("#cmdk")?.hidden || !$("#findbar")?.hidden || !$("#img-viewer")?.hidden;
      closePreview();
      closeChatMenus();
      closeModelSheet();
      closeProChat();
      closeSettingsSheet();
      closeBreakReminderSheet();
      closeImageViewer();
      closePromptSheet();
      closeMiniApp();
      closeMiniAppsSheet();
      closePalette();
      closeFindBar();
      if (anyOpen) return;
      const live = currentStream();
      if (live) live.abort.abort();
      if (imageBusy) abortImageGeneration();
      if (live || imageBusy) return;
      if (window.matchMedia("(max-width: 839px)").matches) setSidebar(false);
      return;
    }
    if (mod && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openModelSheet();
    }
    if (mod && (e.key === "/" || (e.shiftKey && e.key.toLowerCase() === "p"))) {
      e.preventDefault();
      openPalette();
    }
    if (mod && e.key.toLowerCase() === "f") {
      e.preventDefault();
      openFindBar();
    }
    if (mod && e.key.toLowerCase() === "o") {
      e.preventDefault();
      startChat(false);
    }
  });
  window.addEventListener("resize", () => {
    const mobile = window.matchMedia("(max-width: 839px)").matches;
    if (!mobile) {
      document.documentElement.setAttribute(
        "data-sidebar",
        store.get(LS.sidebar) || "open"
      );
    }
    $("#scrim")?.classList.toggle(
      "show",
      mobile && document.documentElement.getAttribute("data-sidebar") === "open"
    );
    autoGrow(); // re-wrap the composer after width changes
  });
}

async function boot() {
  // Custom themes must be injected + listed BEFORE the first applyTheme so a
  // saved custom theme resolves (its rules exist) on reload.
  injectCustomThemeStyles();
  syncThemePicker();
  renderCustomThemeList();
  applyTheme(resolveThemeId(store.get(LS.theme) || "default"));
  initTimedThemes();
  applyFont(store.get(LS.font) || "default");
  // Saved-font presets must exist (and be listed) BEFORE the active-font
  // restore so the picker can show the matching saved entry, never a
  // dangling "Custom" state.
  renderSavedFontList();
  syncSavedFontPicker();
  restoreCustomFont();
  applyMascot(store.get(LS.mascot) || "on");
  applyJump(store.get(LS.jump) || "on");
  applyThinkPreview(store.get(LS.thinkPreview) || "on");
  applyBreakReminder(store.get(LS.breakReminder) || "on");
  applyEnterSend(store.get(LS.enterSend) || "on");
  applyLowGfx(store.get(LS.lowGfx) || "off");
  applyAutoRouteModel(store.get(LS.autoRouteModel) || "off");
  applySeasonParticles(store.get(LS.seasonParticles) || "on");
  applyParticleDensity(store.get(LS.particleDensity) || "normal");
  applyParticleOpacity(store.get(LS.particleOpacity) || "semi");
  applyHandsFree(store.get(LS.handsfree) || "off");
  syncProChatEasterEgg();
  githubMcp.ghSetToken(store.get(LS.ghToken) || "");
  githubMcp.ghSetReadonly(store.get(LS.ghReadonly) !== "off");
  // Phones always start with the drawer closed; a stored "open" is a desktop
  // preference and would cover the whole screen on a phone.
  const storedSidebar = store.get(LS.sidebar);
  const isMobile = window.matchMedia("(max-width: 839px)").matches;
  setSidebar(isMobile ? false : storedSidebar !== "closed");
  syncCustomBox();
  wire();
  await hydrateChatsFromIdb();
  await hydrateMiniAppsFromIdb();
  draftMem = loadDrafts(); // sidebar pills; the composer itself stays blank on boot
  const sharedLoaded = loadSharedFromHash();
  if (!sharedLoaded) {
    // Match the big apps: open on a blank composer (reuse an existing
    // empty draft if one somehow survived), never restore the last chat.
    current = blankChat() || newChat(false);
  }
  renderChatList();
  renderChat();
  renderModels();
  await loadModels();
  if (!sharedLoaded) {
    // loadModels may auto-pick a model; keep the blank chat current.
    current = blankChat() || current;
  }
  renderChat();
  renderKeyFields();
  renderGithubStatus();
  if (!isMobile && !sharedLoaded) $("#input")?.focus();
  if ((store.get(LS.ghToken) || "").trim()) {
    githubMcp.ghWarm().then(renderGithubStatus).catch(renderGithubStatus);
  }
  const paintOnline = () => {
    const off = !navigator.onLine;
    const banner = $("#offline-banner");
    if (banner) banner.hidden = !off;
    refreshStreamControls();
  };
  paintOnline();
  window.addEventListener("online", paintOnline);
  window.addEventListener("offline", paintOnline);

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      /* optional: ignore failures (private mode, file://) */
    });
  }
}

// Surface any startup failure instead of a dead page (module/CDN/network).
window.addEventListener("error", (e) => {
  console.error(e.error || e.message);
  try {
    toast("Startup error: " + (e.message || "see console"), "error", 9000);
  } catch {
    /* toast may not be mounted yet */
  }
});
window.addEventListener("unhandledrejection", (e) => {
  console.error(e.reason);
  try {
    toast("Startup error: " + (e.reason?.message || e.reason || "promise"), "error", 9000);
  } catch {}
});

boot().catch((err) => {
  console.error(err);
  const pill = $("#model-pill");
  if (pill) pill.textContent = "Startup failed — check console";
  try {
    toast("Could not start: " + (err?.message || err), "error", 10000);
  } catch {}
});
