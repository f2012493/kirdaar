// Kirdaar MCP server: brand-safe story characters for anyone writing content with an AI assistant.
//   POST /api/mcp   one JSON-RPC message per request (Streamable HTTP, JSON responses, no sessions, no sign-in)
//   GET|DELETE /api/mcp -> 405 (no server-sent stream)
// Speaks MCP 2025-03-26, 2025-06-18 and 2025-11-25. The model does the matching and the writing; licence.mjs alone says
// what is allowed. Tools: plan_trends, find_characters, get_character, check_licence, book_character. Prompt: character_campaign.
// The pitch: trends your ideal customer already shares, made with characters they already love.
// Resources: kirdaar://guide and kirdaar://character/{id}.
import { castPublic } from "./characters.mjs";
import { check, findCharacter, kidsBanned, ALL_CATEGORIES, USES, VERSION as LICENCE_VERSION } from "./licence.mjs";
import { GUIDE, VIBES, vibesOf, MISMATCHES } from "./mcp-taste.mjs";
import { MOOD_LIST, moodsIn, moodScore } from "./moods.mjs";
import { validate as validateBrief, saveBrief, emailLimited, GOALS, BUDGETS, TIMELINES } from "./dfy.mjs";
import { count } from "./growth.mjs";
import { ranked as rankedTrends } from "./trends.mjs";
import { moments, demand, CALENDAR } from "./moments.mjs";

export const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SERVER = { name: "kirdaar", title: "Kirdaar: trends with loved characters", version: "1.1.0" };
const SITE = () => (process.env.PUBLIC_URL || "https://kirdaar-studio.netlify.app").replace(/\/$/, "");
const ORIGINS = /^(https:\/\/([a-z0-9-]+\.)*(claude\.ai|claude\.com|anthropic\.com)|https:\/\/kirdaar-studio\.netlify\.app|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/i;
const AUDIENCES = ["kids", "parents", "genz", "women", "pros", "older"];
const FORMATS = { strip: "Branded comic strip (from ₹25,000)", episode: "Branded comic episode (from ₹60,000)", monthly: "Monthly character series (from ₹1,80,000)", ad: "Short video ad", other: "Something else" };

const cast = () => castPublic().cast.filter(c => c.id !== "hamid");
const pub = id => cast().find(c => c.id === id);
const art = id => `${SITE()}/art/${id}-480.webp`;
const short = c => ({ id: c.id, name: c.name, from: c.src, known_for: c.why, moods: c.moods, setting: c.setting, vibes: vibesOf(c.id), suits: c.bestFor, audience: c.audience });

// ---- tools -------------------------------------------------------------------------------------------------
const brandProps = {
  brief: { type: "string", description: "What the brand sells, who it is for, how it wants to feel, and the occasion. The brand's own words are best." },
  category: { type: "string", enum: ALL_CATEGORIES, description: "The brand's category. Use Other only when none fits." },
  audience: { type: "string", enum: AUDIENCES },
  aimed_at_children: { type: "boolean", description: "True if the work is aimed at children." },
  territory: { type: "string", description: "Two-letter country code where it will run. Default IN." }
};
const PLATFORMS = ["Instagram Reels", "YouTube Shorts", "WhatsApp Status", "Moj or Josh", "LinkedIn", "Any"];
export const TOOLS = [
  {
    name: "plan_trends", title: "Plan trend content for your ideal customer",
    description: "Start here. Give the brand's ideal customer profile (who they are, age, where they live, what they watch, joke about and share, and who with). Returns the short-video trend formats working now (each with how hot it is, when and where it was last seen, why it works and its shot structure), the cultural moments coming up in India, what India is searching for today (news, politics and tragedy filtered out), which story characters people worldwide look up most on Wikipedia, and the characters this brand may use in each format. Then you decide: propose 2-3 concepts, each a trend x moment x loved character, with the hook in the first two seconds, three shots, the line, why THIS customer would share it, and how it repeats as a series. Never promise virality; give the reason it would be shared.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["ideal_customer"],
      properties: {
        ideal_customer: { type: "string", description: "The ideal customer in plain words: who, age, city or town, language, what they watch, joke about and share, and who they share with." },
        brand: { type: "string" }, brief: brandProps.brief, category: brandProps.category, aimed_at_children: brandProps.aimed_at_children,
        mood: { type: "array", items: { type: "string", enum: MOOD_LIST }, maxItems: 4, description: "How the content should feel, from Kirdaar's mood list. Optional: if left out, moods are read from the ideal customer and brief." },
        platform: { type: "string", enum: PLATFORMS }, horizon_days: { type: "integer", minimum: 7, maximum: 130, description: "How far ahead to look for moments. Default 60." }
      }
    },
    annotations: { title: "Plan trend content for your ideal customer", readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true }
  },
  {
    name: "find_characters", title: "Find characters for a brand",
    description: "Lists the loved story characters (Birbal, Tenali, Sherlock Holmes, Alice, Dracula and about 45 more) that this brand may use, after the licence check, each with what people love about them and the brand vibes they suit, plus a short guide to matching. Read the brand, then choose 2-3 characters yourself and say for each whether the brand is like the character (hero) or beats them (foil). Characters that are refused for this brand are listed separately with the reason. Call get_character before writing in a character's voice.",
    inputSchema: { type: "object", properties: brandProps, required: ["brief"], additionalProperties: false },
    annotations: { title: "Find characters for a brand", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "get_character", title: "Get a character's profile",
    description: "Full profile of one character: where they come from, look (for consistent art), voice and how to write them, story angles, the brands they suit, what they must never do, and a portrait preview. Use it before pitching or writing with the character.",
    inputSchema: { type: "object", properties: { character: { type: "string", description: "Character id or name, e.g. birbal or Tenali Rama." } }, required: ["character"], additionalProperties: false },
    annotations: { title: "Get a character's profile", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "check_licence", title: "Check if a brand may use a character",
    description: "Rule-based licence check (not a model's opinion): may this brand use this character in this category, for this audience, in this country, on these dates, for this use? Returns allowed, needs_approval or refused, with reasons and the conditions to follow. Call it before recommending a character for published work.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["character", "category"],
      properties: {
        character: { type: "string" }, category: brandProps.category, brand: { type: "string", description: "Brand name." },
        brief: { type: "string", description: "What the work is about (checked for banned categories)." },
        audience: brandProps.audience, aimed_at_children: brandProps.aimed_at_children, territory: brandProps.territory,
        start_date: { type: "string", description: "YYYY-MM-DD. Default today." }, end_date: { type: "string", description: "YYYY-MM-DD. Default the start date." },
        use: { type: "string", enum: USES, description: "idea = pitching only; organic = the brand's own feed; paid = ads. Default paid." }
      }
    },
    annotations: { title: "Check if a brand may use a character", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "book_character", title: "Ask Kirdaar to make the finished piece",
    description: "Sends a booking request to Kirdaar, the studio that draws and writes these characters, for finished work (a branded comic, a series or a short ad) with the licence to publish it. Only call this when the user has asked to book and has confirmed the name, email and company to send. Kirdaar replies by email with questions or a quote; nothing is charged by this tool.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["name", "email", "company", "characters", "format", "brief", "user_confirmed"],
      properties: {
        name: { type: "string" }, email: { type: "string" }, company: { type: "string" }, role: { type: "string" }, site: { type: "string", description: "Brand website." },
        characters: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 4 },
        category: brandProps.category,
        format: { type: "string", enum: Object.keys(FORMATS), description: Object.entries(FORMATS).map(([k, v]) => `${k}: ${v}`).join("; ") },
        goal: { type: "string", enum: Object.keys(GOALS) }, budget: { type: "string", enum: Object.keys(BUDGETS) }, timeline: { type: "string", enum: Object.keys(TIMELINES) },
        brief: { type: "string", description: "The idea and what the brand wants, 2-10 sentences." },
        user_confirmed: { type: "boolean", description: "True only if the user explicitly agreed to send these contact details to Kirdaar." }
      }
    },
    annotations: { title: "Ask Kirdaar to make the finished piece", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
  }
];

const bad = (msg) => Object.assign(new Error(msg), { toolError: true });
const str = (v, n) => String(v ?? "").slice(0, n);

function findCharacters(a) {
  if (!str(a.brief, 4000).trim()) throw bad("Give a brief: what the brand sells, who for, and how it should feel.");
  const q = { category: a.category, text: str(a.brief, 4000), audience: a.audience, aimedAtChildren: a.aimed_at_children === true, territory: a.territory, use: "idea" };
  const ok = [], refused = [];
  for (const c of cast()) {
    const r = check({ ...q, character: c.id });
    if (r.verdict === "refused") refused.push({ id: c.id, name: c.name, why_not: r.reasons[0] });
    else ok.push({ ...short(c), published_use: c.tier === "amber" ? "needs Kirdaar's review" : "cleared in India" });
  }
  count("mcp_find");
  return { guide: GUIDE, examples: VIBES.map(([v, h, f, why]) => `${v}: hero ${h.join(", ")}${f.length ? "; foil " + f.join(", ") : ""} (${why})`), avoid: MISMATCHES,
    category: ALL_CATEGORIES.includes(a.category) ? a.category : "Other", characters: ok, not_for_this_brand: refused,
    next: "Pick 2-3 and explain why in the brand's terms. Call get_character for voice and angles, and check_licence with dates before published use." };
}

function profile(id) {
  const c = pub(id);
  if (!c) return null;
  return { id: c.id, name: c.name, from: c.src, group: c.group, known_for: c.why, moods: c.moods, setting: c.setting, vibes: vibesOf(c.id), suits: c.bestFor, audience: c.audience,
    look: c.look, avoid_looks: c.avoid, how_to_write: c.voice, story_angles: c.angles, never: c.never.split("\n").filter(Boolean),
    not_for: c.blocked, away_from_children: kidsBanned({ blocked: c.blocked, never: c.never.split("\n") }), portrait_preview: art(c.id),
    rights: c.tier === "amber" ? "Free to pitch; published use needs Kirdaar's review." : "Free to pitch; cleared for published use in India with a booking.",
    note: "The portrait is a preview of Kirdaar's design, not a licence to publish it. Finished art and the right to publish come with a booking." };
}
function getCharacter(a) {
  const c = findCharacter(a.character);
  const p = c && profile(c.id);
  if (!p) { const r = check({ character: a.character, use: "idea" }); throw bad(r.reasons[0] || "Not on Kirdaar's roster."); }
  count("mcp_get");
  return p;
}

function checkLicence(a) {
  const r = check({ character: a.character, category: a.category, brand: str(a.brand, 120), text: str(a.brief, 4000), audience: a.audience,
    aimedAtChildren: a.aimed_at_children === true, territory: a.territory, start: a.start_date, end: a.end_date, use: a.use });
  count("mcp_check");
  return { ...r, licensor: "Kirdaar", note: r.verdict === "allowed" ? "Valid for the details given, on the date checked." : undefined };
}

// Anyone can call this without signing in, so it is limited: one booking per email a day (shared with the form) and
// 20 an hour across the whole MCP.
const recent = [];
function bookCharacter(a) {
  if (a.user_confirmed !== true) throw bad("Ask the user to confirm they want to send their name, email and company to Kirdaar, then call again with user_confirmed true.");
  const chars = (Array.isArray(a.characters) ? a.characters : []).slice(0, 4).map(x => findCharacter(x)).filter(Boolean);
  if (!chars.length) throw bad("Name at least one character from find_characters.");
  const format = Object.hasOwn(FORMATS, a.format) ? a.format : "other";
  let b;
  try {
    b = validateBrief({ name: a.name, email: a.email, company: a.company, role: a.role, site: a.site, goal: a.goal || "awareness", budget: a.budget || "unsure",
      timeline: a.timeline || "exploring", formats: [FORMATS[format], ...chars.map(c => "Character: " + c.name)], brief: a.brief });
  } catch (e) { throw bad(e.message); }
  const now = Date.now();
  while (recent.length && now - recent[0] > 3600e3) recent.shift();
  if (recent.length >= 20) throw bad("Kirdaar has had many booking requests this hour. Try again later, or use the form at " + SITE() + "/#dfy.");
  if (emailLimited(b.email)) throw bad("Kirdaar already has a booking from this email today. Reply to Kirdaar's email to add to it.");
  recent.push(now);
  const licence = chars.map(c => { const r = check({ character: c.id, category: a.category, brand: b.company, text: b.brief, use: "paid" }); return { character: c.name, verdict: r.verdict, reasons: r.reasons }; });
  const d = saveBrief(b, { source: "mcp", licence });
  count("mcp_book");
  return { ok: true, reference: d.id, sent_to: "Kirdaar", licence,
    next: `Kirdaar replies to ${b.email} by email within one working day with questions or a quote. Work starts after a 50% advance. Reference ${d.id}.` };
}

// Live signals must never hold a tool call up: each gets 2.5 s, then the tool answers without it.
const within = (p, ms, fallback) => Promise.race([Promise.resolve(p).catch(() => fallback), new Promise(r => setTimeout(() => r(fallback), ms).unref?.())]);
const TREND_GUIDE = [
  "Ideal customer first: write down what this customer jokes about, shares and with whom, in their words. The trend must be one they would make themselves.",
  "Trend x moment x character: pick a format that is working now, an upcoming moment that gives a reason to post, and a character whose known trait carries the joke (the brand is like them, or beats them).",
  "Hook in the first two seconds, three shots, one line that lands the brand without a sales pitch.",
  "Make it repeat: the same character and format can return every week, which is what makes a brand stick.",
  "Only touch a live search topic if it genuinely connects and is light; never newsjack tragedy, politics or health.",
  "Never promise virality. Say why this customer would share it.",
  "Check the licence for each character with the dates before anything is published. Kirdaar can make the finished reels or series (book_character)."
];
async function planTrends(a) {
  const icp = str(a.ideal_customer, 2000).trim();
  if (icp.length < 15) throw bad("Describe the ideal customer in a sentence or two: who they are, where they live, what they watch and share.");
  const text = [icp, str(a.brief, 2000), str(a.brand, 120)].join(" \n ");
  const kids = a.aimed_at_children === true;
  const ok = id => check({ character: id, category: a.category, brand: a.brand, text, aimedAtChildren: kids, use: "idea" }).verdict !== "refused";
  const pre = check({ character: "birbal", category: a.category, brand: a.brand, text, aimedAtChildren: kids, use: "idea" });
  const banned = pre.reasons.find(r => /never appear in this category/.test(r));
  if (banned) throw bad(banned);
  const usable = cast().filter(c => ok(c.id));
  const asked = (Array.isArray(a.mood) ? a.mood : []).filter(m => MOOD_LIST.includes(m)).slice(0, 4);
  const wanted = asked.length ? asked : moodsIn(text).slice(0, 4);
  const horizon = Number.isInteger(a.horizon_days) ? Math.min(130, Math.max(7, a.horizon_days)) : 60;
  const offline = process.env.MCP_OFFLINE === "1";
  const [m, d] = await Promise.all([offline ? { calendar: [], trending: [] } : within(moments(), 2500, { calendar: [], trending: [] }), offline ? { characters: {} } : within(demand(), 2500, { characters: {} })]);
  const today = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" })); today.setHours(0, 0, 0, 0);
  const upcoming = CALENDAR.map(c => ({ ...c, in_days: Math.round((new Date(c.date + "T00:00:00") - today) / 864e5) })).filter(c => c.in_days >= 0 && c.in_days <= horizon);
  const name = id => usable.find(c => c.id === id)?.name;
  const trends = rankedTrends().map(t => ({
    id: t.id, name: t.name, format: t.format, heat: t.heat, idea: t.tagline, why_it_works: t.why,
    last_seen: t.seen ? `${t.seen.month}, ${t.seen.source}` : undefined, source_url: t.seen?.url,
    shots: (t.beats || []).map((b, i) => `${i + 1}. ${b.camera}: ${b.does}; line ${b.says}`),
    suits: t.bestFor, characters_that_fit: (t.cast || []).map(name).filter(Boolean)
  }));
  const looked = Object.entries(d.characters || {}).filter(([id]) => usable.some(c => c.id === id)).map(([id, v]) => ({ character: name(id), views_30_days: v.views30 }))
    .sort((x, y) => y.views_30_days - x.views_30_days).slice(0, 10);
  count("mcp_trends");
  return {
    ideal_customer: icp, platform: PLATFORMS.includes(a.platform) ? a.platform : "Any", guide: TREND_GUIDE,
    trends, upcoming_moments: upcoming.map(c => ({ name: c.name, date: c.date, in_days: c.in_days, angle: c.angle })),
    searching_now_in_india: (m.trending || []).slice(0, 10).map(x => ({ topic: x.topic, searches: x.traffic })),
    searching_now_note: m.trending?.length ? "Google Trends India, today. News, politics, crime, health and tragedy filtered out." : "Live searches unavailable right now.",
    most_looked_up_worldwide: looked.length ? { period: `${d.from} to ${d.to}`, source: d.source, note: "English Wikipedia page views from all countries, not India only. A sign of how widely loved a character is, not of trending in India.", characters: looked } : undefined,
    moods_wanted: wanted.length ? { moods: wanted, from: asked.length ? "mood argument" : "read from the ideal customer and brief" } : { moods: [], note: "No mood asked for or found. Pass mood to rank characters by feel.", mood_list: MOOD_LIST },
    characters_this_brand_may_use: usable.map(c => ({ id: c.id, name: c.name, known_for: c.why, moods: c.moods, setting: c.setting, mood_match: wanted.length ? moodScore(c.id, wanted) : undefined }))
      .sort((x, y) => (y.mood_match || 0) - (x.mood_match || 0)),
    next: "Propose 2-3 concepts (trend x moment x character) for this customer, leading with characters whose moods match. Call get_character for the voice, then check_licence with the dates."
  };
}

const HANDLERS = { plan_trends: planTrends, find_characters: findCharacters, get_character: getCharacter, check_licence: checkLicence, book_character: bookCharacter };

// ---- prompts and resources ------------------------------------------------------------------------------------
const PROMPTS = [{ name: "character_campaign", title: "Trend campaign with a loved character", description: "Turn trends a brand's ideal customer shares into three reel concepts starring a loved character.",
  arguments: [{ name: "brand", description: "Brand name and what it sells", required: true }, { name: "ideal_customer", description: "Who the ideal customer is", required: false }, { name: "occasion", description: "Festival, season or launch", required: false }] }];
function getPrompt(p) {
  if (p?.name !== "character_campaign") throw rpcError(-32602, "Unknown prompt.");
  const brand = str(p.arguments?.brand, 400), occ = str(p.arguments?.occasion, 120), icp = str(p.arguments?.ideal_customer, 600);
  return { description: PROMPTS[0].description, messages: [{ role: "user", content: { type: "text", text:
    `Use the Kirdaar tools. Brand: ${brand}.${icp ? " Ideal customer: " + icp + "." : " First ask me who the ideal customer is, in a sentence."}${occ ? " Occasion: " + occ + "." : ""} 1) Call plan_trends with the ideal customer. 2) Propose three reel concepts, each a trend x moment x loved character: the hook in the first two seconds, three shots, the line, why this customer would share it, and how it comes back as a series. 3) Call get_character for the character you would lead with and write concept 1 in their voice. 4) Call check_licence for each character with the category and dates, and show the verdicts.` } }] };
}
const RESOURCES = [{ uri: "kirdaar://guide", name: "guide", title: "How brands borrow love from characters", mimeType: "text/plain" }];
const TEMPLATES = [{ uriTemplate: "kirdaar://character/{id}", name: "character", title: "Character profile", mimeType: "application/json" }];
function readResource(uri) {
  if (uri === "kirdaar://guide") return { contents: [{ uri, mimeType: "text/plain", text: GUIDE + "\n\nExamples:\n" + VIBES.map(([v, h, f]) => `${v}: hero ${h.join(", ")}${f.length ? "; foil " + f.join(", ") : ""}`).join("\n") }] };
  const m = /^kirdaar:\/\/character\/([a-z0-9]{1,40})$/.exec(String(uri));
  const p = m && profile(m[1]);
  if (!p) throw rpcError(-32002, "Resource not found.");
  return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(p) }] };
}

// ---- JSON-RPC ------------------------------------------------------------------------------------------------
const rpcError = (code, message) => Object.assign(new Error(message), { rpc: code });
export async function handle(msg) {
  const { method, params = {} } = msg;
  switch (method) {
    case "initialize": {
      count("mcp_init");
      const v = VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0];
      return { protocolVersion: v, capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, resources: { listChanged: false, subscribe: false } }, serverInfo: SERVER,
        instructions: "Kirdaar turns trends a brand's ideal customer already shares into content starring story characters people love. Start from the ideal customer: plan_trends, then find_characters or get_character, then check_licence before published use. Only call book_character after the user asks to book and confirms their contact details." };
    }
    case "ping": return {};
    case "tools/list": return { tools: TOOLS };
    case "tools/call": {
      const fn = HANDLERS[params.name];
      if (!fn) throw rpcError(-32602, `Unknown tool: ${String(params.name).slice(0, 60)}`);
      try {
        const out = await fn(params.arguments || {});
        return { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out, isError: false };
      } catch (e) {
        if (!e.toolError) { console.error("mcp tool:", params.name, e); return { content: [{ type: "text", text: "Kirdaar could not finish that. Try again in a minute." }], isError: true }; }
        return { content: [{ type: "text", text: e.message }], isError: true };
      }
    }
    case "prompts/list": return { prompts: PROMPTS };
    case "prompts/get": return getPrompt(params);
    case "resources/list": return { resources: RESOURCES };
    case "resources/templates/list": return { resourceTemplates: TEMPLATES };
    case "resources/read": return readResource(params.uri);
    default: throw rpcError(-32601, `Method not found: ${String(method).slice(0, 60)}`);
  }
}

function reply(res, status, obj, extra = {}) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...extra });
  res.end(obj === null ? "" : JSON.stringify(obj));
}
async function post({ req, res }) {
  const origin = req.headers.origin;
  if (origin && !ORIGINS.test(origin)) return reply(res, 403, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Origin not allowed." } });
  const pv = req.headers["mcp-protocol-version"];
  if (pv && !VERSIONS.includes(pv)) return reply(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: `Unsupported protocol version. Supported: ${VERSIONS.join(", ")}`, data: { supported: VERSIONS } } });
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 64 * 1024) return reply(res, 413, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large." } }); chunks.push(c); }
  let msg;
  try { msg = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return reply(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error." } }); }
  if (Array.isArray(msg)) return reply(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batches are not supported." } });
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return reply(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request." } });
  if (msg.id === undefined || msg.id === null) return reply(res, 202, null);           // notifications and stray responses
  if (typeof msg.method !== "string") return reply(res, 202, null);
  try { return reply(res, 200, { jsonrpc: "2.0", id: msg.id, result: await handle(msg) }); }
  catch (e) { return reply(res, 200, { jsonrpc: "2.0", id: msg.id, error: { code: e.rpc || -32603, message: e.rpc ? e.message : "Internal error." } }); }
}
const noStream = ({ res }) => reply(res, 405, null, { allow: "POST" });

export const routes = [["POST", "/api/mcp", post, { raw: true }], ["GET", "/api/mcp", noStream], ["DELETE", "/api/mcp", noStream]];
