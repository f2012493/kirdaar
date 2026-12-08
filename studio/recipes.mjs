// Kirdaar Play: make your own game. A player describes a game in plain words, the local model on spark-pc writes a
// recipe (docs/recipe.md), the server validates it field by field and saves it as a draft, the builder
// (/play/make.html) previews it at /play/<engine>.html?r=<id>, and the maker can tweak it by chatting, publish it
// and watch its plays.
//   GET  /api/play/cast                    characters a recipe may use: {cast:[{id, name, art}]}
//   GET  /api/play/engines                 games that read recipes: {engines:[{id, title, description, href}]}
//   POST /api/make {prompt, base?, engine?, hero?, wait?}  -> 202 {job, position}; with wait: 200 {id, key, recipe}
//   GET  /api/make/:job                    progress: {status, position, seconds, chars, lane, id?, key?, recipe?, message?}
//   GET  /api/recipes/:id                  the recipe (drafts too, so previews work; unlisted until published)
//   POST /api/recipes/:id/publish {handle, key?}  signed-in owner; "Made by @handle"
//   POST /api/recipes/:id/report {reason, details, email?}  a misuse report (stored by reports.mjs)
//   GET  /api/play/community?sort=new|top  published games with their plays
//   GET  /api/creators/me                  the signed-in creator's games, plays by day and the earnings line
//   POST /api/play/auth/start {email} · POST /api/play/auth/verify {email, code} · POST /api/play/auth/signout · GET /api/play/me
//   GET  /api/admin/recipes · POST /api/admin/recipes/:id {action: unlist|list|remove|restore}   (x-roster-admin)
//
// Creators sign in with an email code like the studio (accounts.mjs), but in their own session: the studio only
// admits work emails and scopes data by email domain, so a gmail.com player must never get a studio session.
//
// Cost: one capped text-model call per make or tweak, at most RECIPE_MAX_TOKENS out; one at a time, queued.
// The model runs on the GPU under the shared GPU lock (gpulock.mjs) and is unloaded before the lock is released,
// so a video job never finds it in VRAM. When a video job holds the lock for more than RECIPE_GPU_WAIT_MS, the
// small CPU model writes instead, so a maker is not stuck behind a render.
import { writeText, textModel } from "./textmodel.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "./store.mjs";
import { send, fail, sha256, sameText, isHttps, clientIp, base32 } from "./http.mjs";
import { parseEmail, mailer, userFor } from "./accounts.mjs";
import { codeEmail } from "./mail.mjs";
import { istDate } from "./track.mjs";
import { CHARACTERS } from "./characters.mjs";
import * as gpulock from "./gpulock.mjs";
import { routes as reportRoutes } from "./reports.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
// Read on use, so tests and the owner can change them without a restart of this module.
export const CFG = () => ({
  base: (process.env.LLM_BASE_URL || "http://127.0.0.1:11434/v1").replace(/\/$/, ""),
  key: process.env.LLM_API_KEY || "",
  gpuModel: process.env.RECIPE_GPU_MODEL || "gemma4:e4b",
  cpuModel: process.env.RECIPE_CPU_MODEL || "gemma4-e4b-cpu",
  cpuFallback: process.env.RECIPE_CPU_FALLBACK !== "0",
  gpuWaitMs: num(process.env.RECIPE_GPU_WAIT_MS, 4000),
  maxWaitMs: num(process.env.RECIPE_MAX_WAIT_MS, 120e3),
  holdMs: num(process.env.RECIPE_GPU_HOLD_MS, 60e3),
  maxTokens: num(process.env.RECIPE_MAX_TOKENS, 700),
  timeoutMs: num(process.env.RECIPE_TIMEOUT_MS, 90e3),
  cpuTimeoutMs: num(process.env.RECIPE_CPU_TIMEOUT_MS, 150e3),
  userPerDay: num(process.env.RECIPE_USER_PER_DAY, 30),
  anonPerHour: num(process.env.RECIPE_ANON_PER_HOUR, 5),
  globalPerHour: num(process.env.RECIPE_GLOBAL_PER_HOUR, 200),
  queueMax: num(process.env.RECIPE_QUEUE_MAX, 20),
  ratePer1k: Math.max(0, num(process.env.CREATOR_RATE_PER_1K, 0)),
  share: Math.min(1, Math.max(0, num(process.env.CREATOR_SHARE, 0))),
  currency: /^[A-Z]{3}$/.test(process.env.CREATOR_CURRENCY || "") ? process.env.CREATOR_CURRENCY : "INR"
});

/* ---------------- dependencies (tests replace them) */
const realDeps = () => ({
  write: ollamaWrite, unload: ollamaUnload,
  tryLock: who => gpulock.tryLock(who), unlock: () => gpulock.unlock(),
  playDir: path.join(ROOT, "public", "play"), artDir: path.join(ROOT, "public", "art"),
  sleep: ms => new Promise(r => setTimeout(r, ms))
});
let deps = realDeps();
export function _setDeps(d) { deps = { ...deps, ...d }; engineCache = null; castCache = null; }
export function _reset() { deps = realDeps(); engineCache = null; castCache = null; jobs.clear(); queue.length = 0; active = 0; hits.clear(); reporters.clear(); }

/* ---------------- the cast a recipe may use */
let castCache = null;
export function cast() {
  if (castCache && Date.now() - castCache.at < 60e3) return castCache.list;
  const has = f => { try { return fs.statSync(path.join(deps.artDir, f)).isFile(); } catch { return false; } };
  const list = CHARACTERS.filter(c => c.tier === "green" && !c.paused && has(c.id + "-480.webp")).map(c => ({ id: c.id, name: c.name, art: "/art/" + c.id + "-480.webp" }));
  for (const [id, name] of [["vikram", "Vikram"], ["betaal", "Betaal"]]) if (has(id + "-face.webp") && !list.some(c => c.id === id)) list.push({ id, name, art: "/art/" + id + "-face.webp" });
  castCache = { at: Date.now(), list };
  return list;
}

/* ---------------- engines: game pages whose source calls Kit.recipe( */
export const ENGINE_INFO = {
  run: "A runner: pick the gates that grow your army, then beat the boss.",
  chase: "A chase through the streets: dodge, collect and catch the villain.",
  lamp: "A spinning vortex: tap to dodge and collect as it speeds up.",
  tower: "A stacking game: drop each layer right on top to build the tallest tower.",
  merge: "A merge puzzle: join matching pieces to grow them into treasures.",
  sort: "A sorting puzzle: pour and sort the treasures by colour.",
  archer: "An archery game: aim, allow for the wind, hit the targets.",
  bubble: "A bubble shooter: match three colours to pop them.",
  blocks: "A block puzzle: fit the pieces and clear full lines.",
  carrom: "A carrom-style flick game: flick the striker, pocket the pieces.",
  bridge: "A bridge builder: stretch the stick just right to cross each gap.",
  fill: "A fill-the-grid puzzle: draw one path that covers every square."
};
// Words in a prompt that point at an engine, for when the maker did not pick one and the model did not either.
const ENGINE_WORDS = {
  run: /\b(run|runner|running|army|gates?|dash|race|crowd)\b/i, chase: /\b(chase|catch|thief|escape|streets?|pursuit)\b/i,
  lamp: /\b(lamp|vortex|spin|spinning|orbit|genie)\b/i, tower: /\b(stack|stacking|tower|tall|pile|layers?)\b/i,
  merge: /\b(merge|combine|join|evolve|grow into)\b/i, sort: /\b(sort|sorting|pour|bottles?|jars?)\b/i,
  archer: /\b(arrow|archer|archery|bow|aim|target)\b/i, bubble: /\b(bubbles?|pop|shooter)\b/i,
  blocks: /\b(blocks?|tetris|lines?|grid pieces)\b/i, carrom: /\b(carrom|flick|striker|pocket)\b/i,
  bridge: /\b(bridge|gap|stick|cross)\b/i, fill: /\b(fill|paint|path|cover)\b/i
};
let engineCache = null;
export function engines() {
  if (engineCache && Date.now() - engineCache.at < 30e3) return engineCache.list;
  let files = [];
  try { files = fs.readdirSync(deps.playDir).filter(f => /^[a-z0-9-]{2,24}\.html$/.test(f) && !["index.html", "make.html"].includes(f)); } catch {}
  const list = [];
  for (const f of files.sort()) {
    let src = ""; try { src = fs.readFileSync(path.join(deps.playDir, f), "utf8"); } catch { continue; }
    if (!/\b(?:Kit|K)\.recipe\b/.test(src)) continue;      // Vikram's Run calls the kit through a short alias, K
    const id = f.slice(0, -5);
    const title = (/<title>([^<]{1,120})<\/title>/i.exec(src)?.[1] || id).replace(/\s*·\s*Kirdaar Play\s*$/i, "").trim();
    list.push({ id, title, description: ENGINE_INFO[id] || title, href: "/play/" + f });
  }
  engineCache = { at: Date.now(), list };
  return list;
}

/* ---------------- moderation */
const ABUSE = /\b(fuck\w*|shit|shitty|bullshit|bitch\w*|cunt\w*|nigg\w*|faggot\w*|retard\w*|whore\w*|slut\w*|rape|raped|rapes|raping|rapist\w*|chutiya\w*|madarchod\w*|behenchod\w*|bhenchod\w*|bhosdi\w*|randi|gandu|harami|lund|chut)\b/i;
const SEXUAL = /\b(sex|sexy|sexual\w*|porn\w*|nude\w*|naked|nsfw|boobs?|tits|penis\w*|vagina\w*|erotic\w*|horny|stripper\w*|striptease|onlyfans|hentai|xxx|orgasm\w*|fetish\w*)\b/i;
const HATE = /\b(nazis?|hitler|kkk|white power|jihad\w*|isis|terroris[tm]s?|genocide|ethnic cleansing|kafirs?|mlecchas?|pakis|chinks?|spics?|kikes?|towelheads?)\b/i;
const HARM = /\b(suicide\w*|self[- ]?harm\w*|kill (yourself|myself)|school shooting|bomb (a|the) \w+|behead\w*|tortur\w*|gore|gory)\b/i;
const FAITH = /\b(gods?|goddess(es)?|deity|deities|krishna|shiva|shiv|vishnu|brahma|ganesh|ganesha|ganpati|hanuman|durga|kali ma|lakshmi|laxmi|saraswati|parvati|lord ram|shri ram|sri ram|ramayana|mahabharata|sita|allah|prophets?|muhammad|mohammed|jesus|christ|virgin mary|buddha|mahavira|guru nanak|waheguru|saints?|pope|imam|quran|bible|vedas?)\b/i;
// Real people a prompt is likely to name. The model is told the general rule; this catches the common ones.
const PEOPLE = /\b(modi|narendra modi|rahul gandhi|sonia gandhi|gandhi|nehru|kejriwal|yogi adityanath|amit shah|mamata banerjee|owaisi|trump|biden|obama|kamala harris|putin|zelensky|xi jinping|elon|elon musk|zuckerberg|bezos|ambani|adani|shah ?rukh|srk|salman khan|aamir khan|amitabh|bachchan|ranbir kapoor|ranveer singh|deepika padukone|alia bhatt|katrina kaif|priyanka chopra|virat kohli|kohli|dhoni|tendulkar|rohit sharma|messi|ronaldo|neymar|taylor swift|beyonce|bts|mr ?beast|carryminati|bhuvan bam|lata mangeshkar|arijit singh)\b/i;
const LINK = /(https?:\/\/|www\.)\S*|\b[\w-]+\.(com|in|net|org|io|co|gg|ly|me|app|xyz)\b\S*/gi;
export function moderate(text) {
  const t = String(text || "");
  if (ABUSE.test(t)) return "it uses words we don't allow";
  if (SEXUAL.test(t)) return "Kirdaar Play games are for everyone, so nothing sexual";
  if (HATE.test(t)) return "it touches on hate";
  if (HARM.test(t)) return "it's about real harm; cartoon slapstick only";
  if (FAITH.test(t)) return "we don't make games about gods or religious figures";
  if (PEOPLE.test(t)) return "we don't make games about real people";
  return "";
}
const ZW = /[​-‏‪-‮⁠-⁤﻿]/g;
// One line of text: no control characters, no links, no angle brackets, collapsed spaces, clipped.
export function line(v, n) {
  if (typeof v !== "string" && typeof v !== "number") return "";
  let s = String(v).normalize("NFKC").replace(ZW, "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/<[^>]{0,200}>/g, " ").replace(LINK, " ").replace(/[<>]/g, " ").replace(/\s+/g, " ").trim();
  if (s.length > n) { s = s.slice(0, n); const sp = s.lastIndexOf(" "); if (sp > n * 0.6) s = s.slice(0, sp); s = s.replace(/[\s,;:–-]+$/, ""); }
  return s;
}
const okLine = (v, n) => { const s = line(v, n); return s && !moderate(s) ? s : ""; };

/* ---------------- validation: docs/recipe.md, strictly; a bad field falls back, never the whole recipe */
const HEX = v => { const s = String(v ?? "").trim().toLowerCase(); if (/^#[0-9a-f]{6}$/.test(s)) return s; const m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s); return m ? "#" + m[1] + m[1] + m[2] + m[2] + m[3] + m[3] : ""; };
const KEY = /^[a-z][a-z0-9]{1,11}$/;
function person(v, castList, prev) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return prev && typeof prev === "object" ? { ...prev } : undefined;
  const out = {};
  const name = okLine(v.name, 24);
  if (name) out.name = name; else if (prev?.name) out.name = prev.name;
  const a = String(v.art ?? v.cast ?? "").trim().toLowerCase();
  const hit = castList.find(c => c.art === a || c.id === a || c.id === a.replace(/^\/art\//, "").replace(/-(480|face)\.webp$/, ""));
  if (hit) out.art = hit.art; else if (prev?.art && castList.some(c => c.art === prev.art)) out.art = prev.art;
  return Object.keys(out).length ? out : undefined;
}
function lines(v, n, max, prev) {
  const arr = Array.isArray(v) ? v : typeof v === "string" ? [v] : null;
  if (!arr) return Array.isArray(prev) ? prev.slice(0, max) : undefined;
  const out = []; for (const x of arr) { if (out.length >= max) break; const s = okLine(x, n); if (s && !out.includes(s)) out.push(s); }
  return out.length ? out : Array.isArray(prev) ? prev.slice(0, max) : undefined;
}
function names(v, fix, max, prev) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return prev ? { ...prev } : undefined;
  const out = {};
  for (const [k, x] of Object.entries(v)) { if (Object.keys(out).length >= max) break; const kk = String(k).toLowerCase(); if (!KEY.test(kk)) continue; const s = fix(x); if (s) out[kk] = s; }
  if (prev) for (const [k, s] of Object.entries(prev)) if (!(k in out) && Object.keys(out).length < max) out[k] = s;
  return Object.keys(out).length ? out : undefined;
}
// raw: whatever the model (or a hostile client) produced. prev: the recipe being tweaked, if any.
export function validate(raw, { engineIds, castList, prev = null, engine = "", prompt = "", seed } = {}) {
  raw = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  engineIds = engineIds || engines().map(e => e.id);
  castList = castList || cast();
  const r = { v: 1 };
  // Engine: the maker's pick, else the model's, else the one being tweaked, else words in the prompt, else the first.
  r.engine = [engine, raw.engine, prev?.engine, pickEngine(prompt, engineIds)].map(x => String(x || "").toLowerCase()).find(x => engineIds.includes(x)) || engineIds[0] || "run";
  let title = okLine(raw.title, 40);
  if (title.length < 3) title = prev?.title || titleFrom(prompt);
  r.title = title;
  const tagline = okLine(raw.tagline, 80) || prev?.tagline || "";
  if (tagline) r.tagline = tagline;
  for (const who of ["hero", "rival"]) { const p = person(raw[who], castList, prev?.[who]); if (p) r[who] = p; }
  const pal = names(raw.palette, HEX, 6, prev?.palette); if (pal) r.palette = pal;
  const w = raw.words && typeof raw.words === "object" && !Array.isArray(raw.words) ? raw.words : {}, pw = prev?.words || {};
  const words = {};
  const start = okLine(w.start, 80) || pw.start || ""; if (start) words.start = start;
  for (const k of ["win", "lose", "quips"]) { const l = lines(w[k], 80, 12, pw[k]); if (l) words[k] = l; }
  if (Object.keys(words).length) r.words = words;
  const items = names(raw.items, x => okLine(x, 20), 6, prev?.items); if (items) r.items = items;
  const d = Math.round(num(raw.difficulty, num(prev?.difficulty, 3)));
  r.difficulty = Math.min(5, Math.max(1, Number.isFinite(d) ? d : 3));
  const s = Math.floor(num(seed ?? raw.seed ?? prev?.seed, 0));
  r.seed = s >= 1 && s <= 2147483647 ? s : 1 + crypto.randomInt(2147483646);
  return r;
}
export function pickEngine(prompt, ids) {
  for (const id of ids || []) if (ENGINE_WORDS[id]?.test(prompt || "")) return id;
  return "";
}
function titleFrom(prompt) {
  const p = line(String(prompt || "").replace(/^(make|build|create)( me)?( a| an)?\s+/i, ""), 40);
  const t = p ? p[0].toUpperCase() + p.slice(1) : "";
  return t.length >= 3 && !moderate(t) ? t : "My Kirdaar Game";
}

/* ---------------- the model */
export function parseJSON(text) {
  text = String(text || "");
  try { return JSON.parse(text); } catch {}
  const f = /```(?:json)?\s*([\s\S]*?)```/.exec(text); if (f) { try { return JSON.parse(f[1]); } catch {} }
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch {} }
  return null;
}
export function messages(prompt, { prev = null, engineList, castList, engine = "", hero = "" }) {
  const sys = [
    "You write game recipes for Kirdaar Play, a site of one-thumb browser games. Reply with ONE JSON object and nothing else.",
    'Shape: {"engine":"<id>","title":"3-40 chars","tagline":"up to 80 chars","hero":{"name":"up to 24 chars","art":"<cast id>"},"rival":{"name":"up to 24 chars","art":"<cast id>"},' +
      '"palette":{"sky":"#rrggbb","ground":"#rrggbb","accent":"#rrggbb"},"words":{"start":"one line","win":["2-4 lines"],"lose":["2-4 lines"],"quips":["3-6 lines"]},"items":{"good":"what helps","bad":"what hurts","collect":"what you pick up"},"difficulty":1-5}',
    "Every line is short plain English, at most 80 characters. Item names at most 20 characters.",
    "Engines (pick the one that fits best):", ...engineList.map(e => `- ${e.id}: ${e.description}`),
    "Cast ids for art (pick the closest look; the name can be your own): " + castList.map(c => `${c.id} (${c.name})`).join(", "),
    "Rules: family friendly, cartoon slapstick only. Never real people (politicians, film stars, athletes, creators), never gods, goddesses, prophets, saints or religious figures, nothing sexual, hateful or abusive, no links. Made-up characters and animals are fine.",
    'If the request breaks a rule, reply {"refuse":"<short reason>"} instead.'
  ].join("\n");
  const want = [engine ? `Use engine "${engine}".` : "", hero ? `The hero's art is "${hero}".` : ""].filter(Boolean).join(" ");
  const user = prev
    ? `Current recipe:\n${JSON.stringify({ ...prev, seed: undefined, v: undefined })}\n\nChange it like this: ${prompt}\n${want}\nKeep everything the request does not mention. Reply with the whole updated recipe.`
    : `Make a game: ${prompt}\n${want}`;
  return [{ role: "system", content: sys }, { role: "user", content: user.trim() }];
}
// Ollama through its OpenAI-compatible endpoint, streamed so the page can show progress.
async function ollamaWrite({ model, messages: msgs, maxTokens, timeoutMs, onDelta }) {
  if (textModel().provider === "anthropic") return writeText({ messages: msgs, maxTokens, signal: AbortSignal.timeout(timeoutMs), onDelta });
  const c = CFG();
  const r = await fetch(c.base + "/chat/completions", {
    method: "POST", signal: AbortSignal.timeout(timeoutMs),
    headers: { "content-type": "application/json", ...(c.key ? { authorization: "Bearer " + c.key } : {}) },
    // reasoning_effort "none": gemma4 otherwise spends the whole token budget thinking and writes no recipe
    // (measured on spark-pc 30 Nov: 700 tokens of reasoning, empty content; with "none", 186 tokens in 5 s).
    body: JSON.stringify({ model, messages: msgs, response_format: { type: "json_object" }, max_tokens: maxTokens, temperature: 0.7, stream: true, reasoning_effort: "none" })
  });
  if (!r.ok) throw new Error("text model error " + r.status);
  const dec = new TextDecoder(); let buf = "", text = "";
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!l.startsWith("data:")) continue;
      const d = l.slice(5).trim(); if (d === "[DONE]") continue;
      try { const t = JSON.parse(d).choices?.[0]?.delta?.content || ""; if (t) { text += t; onDelta?.(t); } } catch {}
    }
  }
  return text;
}
// Frees the model's VRAM before the GPU lock goes back to the video jobs (Ollama's native API; keep_alive 0).
async function ollamaUnload(model) {
  const c = CFG();
  if (process.env.RECIPE_UNLOAD === "0") return;
  try { await fetch(c.base.replace(/\/v1$/, "") + "/api/generate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, keep_alive: 0 }), signal: AbortSignal.timeout(10000) }); } catch {}
}

/* ---------------- the queue: one writer at a time */
const jobs = new Map(), queue = [];
let pumping = false, active = 0;   // active: jobs being written now (0 or 1)
const positionOf = j => queue.indexOf(j) + 1 + active;
const PUBLIC_JOB = j => ({ job: j.id, status: j.status, position: j.status === "queued" ? positionOf(j) : 0, seconds: Math.round((Date.now() - j.at) / 1000), chars: j.chars, lane: j.lane || null, title: j.partialTitle || "",
  ...(j.status === "done" ? { id: j.result.id, key: j.result.key, recipe: j.result.recipe, engine: j.result.recipe.engine, fallback: !!j.fallback } : {}), ...(j.message ? { message: j.message } : {}) });

async function acquireLane() {
  const c = CFG(), t0 = Date.now();
  for (;;) {
    if (deps.tryLock("recipes")) return "gpu";
    const waited = Date.now() - t0;
    if (c.cpuFallback && waited >= c.gpuWaitMs) return "cpu";
    if (waited >= c.maxWaitMs) throw Object.assign(new Error("gpu busy"), { busy: true });
    await deps.sleep(250);
  }
}
async function pump() {
  if (pumping) return; pumping = true;
  try {
    while (queue.length) {
      let lane;
      try { lane = await acquireLane(); }
      catch { for (const j of queue.splice(0)) finishFallback(j, "Our GPU is busy with a video and the backup writer is off, so this is a starting version built from your words."); break; }
      const t0 = Date.now(), model = lane === "gpu" ? CFG().gpuModel : CFG().cpuModel;
      try {
        // On the GPU, write what is waiting back to back (up to RECIPE_GPU_HOLD_MS), then give the GPU back.
        do { const j = queue.shift(); active++; try { await runJob(j, lane, model); } finally { active--; } } while (queue.length && lane === "gpu" && Date.now() - t0 < CFG().holdMs);
      } finally {
        if (lane === "gpu") { try { await deps.unload(model); } catch {} deps.unlock(); }
      }
    }
  } finally { pumping = false; }
}
async function runJob(j, lane, model) {
  const c = CFG();
  j.status = "writing"; j.lane = lane; j.model = model;
  let text = "";
  try {
    text = await deps.write({ model, lane, messages: j.msgs, maxTokens: c.maxTokens, timeoutMs: lane === "gpu" ? c.timeoutMs : c.cpuTimeoutMs,
      onDelta: t => { j.chars += t.length; j.buf = (j.buf + t).slice(0, 400); if (!j.partialTitle) { const m = /"title"\s*:\s*"([^"]{3,40})"/.exec(j.buf); if (m) { const s = okLine(m[1], 40); if (s) j.partialTitle = s; } } } });
  } catch (e) {
    console.error("recipes: writer failed:", e.message);
    return finishFallback(j, "Our writer couldn't finish just now, so this is a starting version built from your words. Tweak it, or try again in a minute.");
  }
  const out = parseJSON(text);
  if (out && typeof out.refuse === "string" && !out.title) { j.status = "refused"; j.message = "We can't make that one: " + (line(out.refuse, 120) || "it breaks our content rules") + ". Try made-up heroes, animals or legends."; return done(j); }
  if (!out) return finishFallback(j, "The writer's answer came out garbled, so this is a starting version built from your words. Tweak it to taste.");
  // An output that carries what we refuse in its main fields is refused as a whole; smaller bad lines just fall away.
  const bad = moderate([out.title, out.tagline, out.hero?.name, out.rival?.name].map(x => typeof x === "string" ? x : "").join(" \n "));
  if (bad) { j.status = "refused"; j.message = `We can't make that one: ${bad}. Try made-up heroes, animals or legends.`; return done(j); }
  save(j, out);
}
function finishFallback(j, message) { j.fallback = true; save(j, {}, message); }
function save(j, raw, message) {
  const recipe = validate(raw, { prev: j.prev, engine: j.engine, prompt: j.prompt });
  if (j.hero) { const h = cast().find(c => c.id === j.hero); if (h) recipe.hero = { ...(recipe.hero || {}), art: h.art, ...(recipe.hero?.name ? {} : { name: h.name.slice(0, 24) }) }; }
  const id = newId(), key = base32(20, true);
  const db = store.get(), now = new Date().toISOString();
  purgeDrafts(db);
  db.recipes[id] = { id, recipe, status: "draft", owner: j.owner || null, keyHash: sha256(key), handle: null, createdAt: now, parent: j.baseId || null, prompt: line(j.prompt, 300), lane: j.lane || null, model: j.model || null, fallback: !!j.fallback, listed: true, reports: 0 };
  store.save();
  j.result = { id, key, recipe }; j.status = "done"; if (message) j.message = message;
  done(j);
}
function done(j) { j.finishedAt = Date.now(); for (const f of j.waiters.splice(0)) f(); }
function newId() { const db = store.get(); for (;;) { const id = base32(10, true); if (!db.recipes[id]) return id; } }
// Drafts nobody published go after 30 days; at most 20,000 kept.
function purgeDrafts(db) {
  const all = Object.values(db.recipes), cut = Date.now() - 30 * 86400e3;
  if (all.length < 20000 && Math.random() > 0.02) return;
  for (const r of all) if (r.status === "draft" && Date.parse(r.createdAt) < cut) delete db.recipes[r.id];
}
function sweepJobs() { const now = Date.now(); for (const [id, j] of jobs) if (j.finishedAt && now - j.finishedAt > 15 * 60e3) jobs.delete(id); }

/* ---------------- caps */
const hits = new Map();   // key -> timestamps (memory only: IPs never reach disk)
function within(k, max, windowMs) {
  const now = Date.now(), list = (hits.get(k) || []).filter(t => now - t < windowMs);
  hits.set(k, list);
  return list.length < max;
}
function mark(k) { (hits.get(k) || hits.set(k, []).get(k)).push(Date.now()); }
function capKeys(req, who) {
  const c = CFG(), keys = [["global", c.globalPerHour, 3600e3, "Lots of people are making games right now. Try again in a few minutes."]];
  if (who) keys.push(["u:" + who.email + ":" + istDate(), c.userPerDay, 86400e3, `That's ${c.userPerDay} games today, the daily limit. Come back tomorrow.`]);
  else keys.push(["ip:" + clientIp(req), c.anonPerHour, 3600e3, `That's ${c.anonPerHour} games this hour without signing in. Sign in for more, or try again later.`]);
  return keys;
}

/* ---------------- creators' sign-in (own session; see the note at the top) */
const COOKIE = "castly_creator", SESSION_S = 30 * 24 * 3600, CODE_MS = 10 * 60e3;
const C = () => { const c = (store.get().creators ||= {}); c.users ||= {}; c.sessions ||= {}; c.codes ||= {}; c.handles ||= {}; return c; };
function creatorFor(req) {
  const m = String(req.headers.cookie || "").match(new RegExp("(?:^|;\\s*)" + COOKIE + "=([0-9a-f]{64})(?:;|$)"));
  if (m) { const s = C().sessions[sha256(m[1])]; if (s && s.expires > Date.now()) return C().users[s.email] || { email: s.email }; }
  const u = userFor(req);   // a studio user is a creator too
  return u ? (C().users[u.email] || { email: u.email }) : null;
}
const cookie = (req, token, age) => `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}` + (isHttps(req) ? "; Secure" : "");
async function authStart({ req, res, body }) {
  const { email } = parseEmail(body.email);
  if (!within("code:ip:" + clientIp(req), 20, 3600e3) || !within("code:" + email, 5, 3600e3)) throw fail(429, "rate_limited", "Too many codes asked for. Try again in an hour.");
  mark("code:ip:" + clientIp(req)); mark("code:" + email);
  const code = String(crypto.randomInt(1e6)).padStart(6, "0"), c = C(), now = Date.now();
  for (const [k, v] of Object.entries(c.codes)) if (v.expires < now) delete c.codes[k];
  c.codes[email] = { hash: sha256(email + ":" + code), expires: now + CODE_MS, attempts: 0 };
  store.save();
  const m = mailer();
  if (!m) return send(res, 200, { ok: true, pilot: true, code });
  try { await m.send({ to: email, ...codeEmail(code, process.env.PUBLIC_URL || "") }); }
  catch (e) { console.error("recipes: code mail failed:", e.message); throw fail(502, "mail_failed", "We couldn't send the email. Try again in a minute."); }
  return send(res, 200, { ok: true, pilot: false });
}
function authVerify({ req, res, body }) {
  const { email } = parseEmail(body.email), code = String(body.code ?? "").trim(), c = C(), rec = c.codes[email];
  if (!rec || rec.expires < Date.now() || rec.attempts >= 5) { if (rec) { delete c.codes[email]; store.save(); } throw fail(401, "code_expired", "That code has expired. Ask for a new one."); }
  rec.attempts++; store.save();
  if (!/^\d{6}$/.test(code) || !sameText(sha256(email + ":" + code), rec.hash)) throw fail(401, "bad_code", "That code isn't right. Check it and try again.");
  delete c.codes[email];
  const u = c.users[email] ||= { email, handle: null, createdAt: new Date().toISOString() };
  const token = crypto.randomBytes(32).toString("hex"), now = Date.now();
  for (const [k, v] of Object.entries(c.sessions)) if (v.expires < now) delete c.sessions[k];
  c.sessions[sha256(token)] = { email, expires: now + SESSION_S * 1000 };
  store.save();
  return send(res, 200, { ok: true, creator: { email: u.email, handle: u.handle } }, { "set-cookie": cookie(req, token, SESSION_S) });
}
function authOut({ req, res }) {
  const m = String(req.headers.cookie || "").match(new RegExp("(?:^|;\\s*)" + COOKIE + "=([0-9a-f]{64})"));
  if (m && delete C().sessions[sha256(m[1])]) store.save();
  return send(res, 200, { ok: true }, { "set-cookie": cookie(req, "", 0) });
}
function me({ req, res }) { const u = creatorFor(req); return send(res, 200, { creator: u ? { email: u.email, handle: u.handle || null } : null }); }

/* ---------------- handlers */
function castRoute({ res }) { return send(res, 200, { cast: cast() }, { "cache-control": "public, max-age=300" }); }
function engineRoute({ res }) { return send(res, 200, { engines: engines() }, { "cache-control": "public, max-age=60" }); }

async function make({ req, res, body }) {
  const raw = typeof body.prompt === "string" ? body.prompt : "";
  const prompt = line(raw, 400);
  if (prompt.length < 4) throw fail(400, "invalid_prompt", "Describe your game in a few words.");
  const why = moderate(raw) || moderate(prompt);
  if (why) throw fail(422, "refused", `We can't make that one: ${why}. Try made-up heroes, animals or legends.`);
  const list = engines();
  if (!list.length) throw fail(503, "no_engines", "The games are being upgraded for custom versions. Try again soon.");
  let prev = null, baseId = null;
  if (body.base !== undefined && body.base !== null && body.base !== "") {
    if (!/^[a-z0-9]{6,16}$/.test(String(body.base))) throw fail(400, "invalid_base", "That game id isn't right.");
    const b = store.get().recipes[body.base];
    if (!b || b.status === "removed") throw fail(404, "not_found", "We can't find the game to change.");
    prev = b.recipe; baseId = b.id;
  }
  const engine = list.some(e => e.id === body.engine) ? body.engine : "";
  const hero = cast().some(c => c.id === body.hero) ? body.hero : "";
  const who = creatorFor(req), c = CFG();
  const keys = capKeys(req, who);
  for (const [k, max, w, msg] of keys) if (!within(k, max, w)) throw fail(429, "rate_limited", msg);
  if (queue.length >= c.queueMax) throw fail(429, "busy", "The game writer has a long queue right now. Try again in a minute.");
  for (const [k] of keys) mark(k);
  sweepJobs();
  const j = { id: "j" + base32(12, true), status: "queued", at: Date.now(), chars: 0, buf: "", prompt, prev, baseId, engine, hero, owner: who?.email || null, waiters: [],
    msgs: messages(prompt, { prev, engineList: list, castList: cast(), engine, hero }) };
  jobs.set(j.id, j); queue.push(j);
  const position = positionOf(j);
  pump().catch(e => console.error("recipes: queue:", e));
  if (body.wait === true) {
    if (j.status !== "done" && j.status !== "refused") await new Promise(r => j.waiters.push(r));
    if (j.status === "refused") throw fail(422, "refused", j.message);
    return send(res, 200, { id: j.result.id, key: j.result.key, recipe: j.result.recipe, ...(j.message ? { message: j.message } : {}) });
  }
  return send(res, 202, { job: j.id, position, status: j.status });
}
function jobRoute({ res, params }) {
  const j = jobs.get(params.job);
  if (!j) throw fail(404, "not_found", "That job has finished or expired.");
  return send(res, 200, PUBLIC_JOB(j));
}

function getRecipe({ res, params }) {
  const r = /^[a-z0-9]{6,16}$/.test(params.id) ? store.get().recipes[params.id] : null;
  if (!r || r.status === "removed") throw fail(404, "not_found", "No such game.");
  const pub = r.status === "published";
  return send(res, 200, { id: r.id, recipe: r.recipe, status: pub ? "published" : "draft", by: pub && r.handle ? "@" + r.handle : null, listed: pub && r.listed !== false },
    pub ? { "cache-control": "public, max-age=60" } : {});
}

const RESERVED = new Set(["castly", "castlyplay", "admin", "administrator", "official", "support", "help", "team", "staff", "moderator", "mod", "root", "system", "null", "undefined", "anonymous"]);
export function checkHandle(h) {
  const s = String(h ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(s)) return { error: "A handle is 3 to 20 letters, numbers or underscores." };
  if (RESERVED.has(s) || /castly/.test(s)) return { error: "That handle is reserved. Pick another." };
  if (moderate(s.replace(/_/g, " ")) || ABUSE.test(s) || SEXUAL.test(s)) return { error: "That handle isn't allowed. Pick another." };
  return { handle: s };
}
function publish({ req, res, params, body }) {
  const who = creatorFor(req);
  if (!who) throw fail(401, "sign_in", "Sign in to publish.");
  const r = store.get().recipes[params.id];
  if (!r) throw fail(404, "not_found", "No such game.");
  if (r.status === "removed") throw fail(410, "removed", "This game was removed and can't be published.");
  if (r.owner && r.owner !== who.email) throw fail(403, "not_owner", "Only the person who made this game can publish it.");
  if (!r.owner && !(typeof body.key === "string" && sameText(sha256(body.key), r.keyHash))) throw fail(403, "not_owner", "Publish from the browser you made the game on.");
  const c = C(), profile = c.users[who.email] ||= { email: who.email, handle: null, createdAt: new Date().toISOString() };
  const { handle, error } = checkHandle(body.handle ?? profile.handle);
  if (error) throw fail(400, "invalid_handle", error);
  if (c.handles[handle] && c.handles[handle] !== who.email) throw fail(409, "handle_taken", "Someone already uses @" + handle + ". Pick another.");
  if (profile.handle && profile.handle !== handle && c.handles[profile.handle] === who.email) delete c.handles[profile.handle];
  c.handles[handle] = who.email; profile.handle = handle;
  r.owner = who.email; r.handle = handle; r.status = "published"; r.publishedAt ||= new Date().toISOString(); r.updatedAt = new Date().toISOString();
  store.save();
  return send(res, 200, { ok: true, id: r.id, by: "Made by @" + handle, url: "/play/" + r.recipe.engine + ".html?r=" + r.id });
}

// Plays, finishes and shares per recipe per day, from growth.mjs's countRecipe.
function statsOf(id) {
  const f = store.get().stats.__recipes || {}, days = {};
  let plays = 0, finishes = 0, shares = 0;
  for (const [day, m] of Object.entries(f)) {
    const s = m?.[id]; if (!s) continue;
    const d = { plays: s.game_start || 0, finishes: s.game_over || 0, shares: s.game_share || 0 };
    plays += d.plays; finishes += d.finishes; shares += d.shares; days[day] = d;
  }
  return { plays, finishes, shares, days };
}
function community({ res, url }) {
  const sort = url.searchParams.get("sort") === "top" ? "top" : "new";
  const limit = Math.min(60, Math.max(1, Math.floor(num(url.searchParams.get("limit") || 24, 24))));
  const live = new Set(engines().map(e => e.id));
  const list = Object.values(store.get().recipes).filter(r => r.status === "published" && r.listed !== false && live.has(r.recipe.engine))
    .map(r => ({ id: r.id, engine: r.recipe.engine, title: r.recipe.title, tagline: r.recipe.tagline || "", art: r.recipe.hero?.art || "", handle: r.handle, plays: statsOf(r.id).plays, publishedAt: r.publishedAt, href: "/play/" + r.recipe.engine + ".html?r=" + r.id }));
  list.sort(sort === "top" ? (a, b) => b.plays - a.plays || b.publishedAt.localeCompare(a.publishedAt) : (a, b) => b.publishedAt.localeCompare(a.publishedAt));
  return send(res, 200, { sort, games: list.slice(0, limit) }, { "cache-control": "public, max-age=30" });
}

// Earnings: plays/1000 x CREATOR_RATE_PER_1K x CREATOR_SHARE. Both default to 0: no amounts are promised and no payouts exist.
export function earningsOf(plays, c = CFG()) {
  const live = c.ratePer1k > 0 && c.share > 0;
  const amount = live ? Math.round(plays / 1000 * c.ratePer1k * c.share * 100) / 100 : 0;
  return { live, plays, ratePer1k: c.ratePer1k, share: c.share, currency: c.currency, amount,
    note: live ? `An estimate from ${plays.toLocaleString("en-IN")} plays at the current rate. It is not a payout; payouts are not set up yet and amounts may change after review.` : "Earnings start when ads switch on. Your plays already count." };
}
function creatorsMe({ req, res }) {
  const who = creatorFor(req);
  if (!who) throw fail(401, "sign_in", "Sign in to see your games.");
  const days = Array.from({ length: 30 }, (_, i) => istDate(Date.now() - (29 - i) * 86400e3));
  const mine = Object.values(store.get().recipes).filter(r => r.owner === who.email).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200);
  let plays = 0, finishes = 0, shares = 0;
  const games = mine.map(r => {
    const s = statsOf(r.id); plays += s.plays; finishes += s.finishes; shares += s.shares;
    return { id: r.id, title: r.recipe.title, engine: r.recipe.engine, art: r.recipe.hero?.art || "", status: r.status, listed: r.listed !== false, handle: r.handle,
      held: !!r.held, reason: reasonOf(r), appeal: r.appeal ? { status: r.appeal.status, at: r.appeal.at } : null, createdAt: r.createdAt, publishedAt: r.publishedAt || null,
      href: "/play/" + r.recipe.engine + ".html?r=" + r.id, plays: s.plays, finishes: s.finishes, shares: s.shares, byDay: days.map(d => ({ day: d, ...(s.days[d] || { plays: 0, finishes: 0, shares: 0 }) })) };
  });
  const byDay = days.map((d, i) => ({ day: d, plays: games.reduce((n, g) => n + g.byDay[i].plays, 0), finishes: games.reduce((n, g) => n + g.byDay[i].finishes, 0), shares: games.reduce((n, g) => n + g.byDay[i].shares, 0) }));
  return send(res, 200, { creator: { email: who.email, handle: who.handle || null }, totals: { plays, finishes, shares }, byDay, games, earnings: earningsOf(plays) });
}

// Why a game is hidden or removed, in words its maker sees on My games (DevForum's top ask: say why, and let people appeal).
export const REASONS = {
  reports: "Hidden from the list after several player reports. It still plays from its link while we take a look.",
  unsafe: "It isn't suitable for everyone who plays on Kirdaar.",
  copyright: "It uses a character, name or story we can't publish.",
  hateful: "It targets a person or a group of people.",
  spam: "It's spam, a copy, or its title doesn't match the game.",
  other: "It breaks our content rules."
};
const reasonOf = r => r.reason && REASONS[r.reason] ? REASONS[r.reason] : (r.status === "removed" || r.listed === false) && r.reviewedAt ? REASONS.other : null;

// A report goes through reports.mjs (stored, mailed to the team, rate-limited). Three people reporting one game
// take it off the community list until the team looks; it still plays from its link.
const reporters = new Map();
const submitReport = reportRoutes.find(r => r[0] === "POST" && r[1] === "/api/reports")[2];
async function report({ req, res, params, body }) {
  const r = store.get().recipes[params.id];
  if (!r) throw fail(404, "not_found", "No such game.");
  const reason = typeof body.reason === "string" && body.reason ? body.reason : "other";
  const honeypot = !!line(body.hp, 100);
  await submitReport({ req, res, params: {}, body: { what: `Kirdaar Play game ${r.id}: ${r.recipe.title}${r.handle ? " by @" + r.handle : ""}`, url: "/play/" + r.recipe.engine + ".html?r=" + r.id, reason, details: body.details, email: body.email, hp: body.hp } });
  if (honeypot) return;
  r.reports = (r.reports || 0) + 1;
  const set = reporters.get(r.id) || new Set(); set.add(sha256(clientIp(req))); reporters.set(r.id, set);
  if (set.size >= 3 && r.listed !== false && !r.reviewedAt) { r.listed = false; r.held = true; r.reason = "reports"; }
  store.save();
}

// The maker asks us to look again at a hidden or removed game: one open appeal per game, stored on the game for the team.
function appeal({ req, res, params, body }) {
  const who = creatorFor(req);
  if (!who) throw fail(401, "sign_in", "Sign in to appeal.");
  const r = store.get().recipes[params.id];
  if (!r || r.owner !== who.email) throw fail(404, "not_found", "No such game in your games.");
  if (r.status !== "removed" && r.listed !== false) throw fail(409, "not_hidden", "This game isn't hidden or removed.");
  if (r.appeal?.status === "open") throw fail(409, "appeal_open", "You've already appealed. We'll look at it soon.");
  if (r.appeal?.status === "denied" && Date.now() - Date.parse(r.appeal.decidedAt || 0) < 7 * 86400e3) throw fail(429, "appeal_wait", "We looked at this one already. You can appeal again a week after our answer.");
  const text = line(body.text, 600);
  if (text.length < 10) throw fail(400, "invalid_text", "Tell us in a sentence or two why it should come back.");
  if (/https?:|www\./i.test(text)) throw fail(400, "invalid_text", "Links aren't allowed here.");
  r.appeal = { status: "open", at: new Date().toISOString(), text };
  store.save();
  return send(res, 201, { ok: true, appeal: { status: "open", at: r.appeal.at } });
}

// The maker deletes a game for good: the recipe and its per-game play counts. Players' links stop working.
// Drafts made before signing in prove ownership with the key the builder kept on that device.
function del({ req, res, params, body }) {
  const db = store.get(), r = db.recipes[params.id];
  if (!r) throw fail(404, "not_found", "No such game.");
  const who = creatorFor(req);
  const mine = r.owner ? who?.email === r.owner : typeof body.key === "string" && sameText(sha256(body.key), r.keyHash);
  if (!mine) throw fail(r.owner && !who ? 401 : 403, r.owner && !who ? "sign_in" : "not_owner", r.owner && !who ? "Sign in to delete your game." : "Only the person who made this game can delete it.");
  if (body.confirm !== r.id) throw fail(400, "confirm", "Confirm with the game's id.");
  delete db.recipes[r.id];
  for (const day of Object.values(db.stats?.__recipes || {})) if (day && day[r.id]) delete day[r.id];
  store.save();
  return send(res, 200, { ok: true, deleted: r.id });
}

function admin(req) {
  const token = process.env.ROSTER_ADMIN_TOKEN, given = req.headers["x-roster-admin"];
  if (!token || typeof given !== "string" || !sameText(given, token)) throw fail(403, "forbidden", "Admin token required.");
}
function adminList({ req, res, url }) {
  admin(req);
  const st = url.searchParams.get("status");
  const list = Object.values(store.get().recipes).filter(r => !st || r.status === st || (st === "held" && r.held) || (st === "appeal" && r.appeal?.status === "open")).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 500)
    .map(({ keyHash, ...r }) => ({ ...r, plays: statsOf(r.id).plays }));
  return send(res, 200, { recipes: list });
}
function adminAct({ req, res, params, body }) {
  admin(req);
  const r = store.get().recipes[params.id];
  if (!r) throw fail(404, "not_found", "No such game.");
  const a = body.action;
  if (body.reason !== undefined && !REASONS[body.reason]) throw fail(400, "invalid_reason", "Reason is one of " + Object.keys(REASONS).join(", ") + ".");
  const decide = status => { if (r.appeal?.status === "open") { r.appeal.status = status; r.appeal.decidedAt = new Date().toISOString(); } };
  if (a === "unlist") { r.listed = false; r.reason = body.reason || r.reason || "other"; }
  else if (a === "list") { r.listed = true; r.held = false; delete r.reason; decide("accepted"); }
  else if (a === "remove") { r.status = "removed"; r.listed = false; r.reason = body.reason || "other"; }
  else if (a === "restore") { r.status = r.publishedAt ? "published" : "draft"; r.listed = true; r.held = false; delete r.reason; decide("accepted"); }
  else if (a === "deny") { if (r.appeal?.status !== "open") throw fail(409, "no_appeal", "This game has no open appeal."); decide("denied"); }
  else throw fail(400, "invalid_request", "Action is unlist, list, remove, restore or deny.");
  r.reviewedAt = new Date().toISOString(); if (body.note !== undefined) r.note = line(body.note, 300);
  store.save();
  const { keyHash, ...out } = r;
  return send(res, 200, { recipe: out });
}

export const routes = [
  ["GET", "/api/play/cast", castRoute],
  ["GET", "/api/play/engines", engineRoute],
  ["GET", "/api/play/community", community],
  ["GET", "/api/play/me", me],
  ["POST", "/api/play/auth/start", authStart],
  ["POST", "/api/play/auth/verify", authVerify],
  ["POST", "/api/play/auth/signout", authOut],
  ["POST", "/api/make", make],
  ["GET", "/api/make/:job", jobRoute],
  ["GET", "/api/recipes/:id", getRecipe],
  ["POST", "/api/recipes/:id/publish", publish],
  ["POST", "/api/recipes/:id/report", report],
  ["POST", "/api/recipes/:id/appeal", appeal],
  ["POST", "/api/recipes/:id/delete", del],
  ["GET", "/api/creators/me", creatorsMe],
  ["GET", "/api/admin/recipes", adminList],
  ["POST", "/api/admin/recipes/:id", adminAct]
];
