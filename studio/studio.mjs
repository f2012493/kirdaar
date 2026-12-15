// The reel studio's API: write a script (streamed as it is written), take a product photo,
// and render the reel and its holdout on the GPU as a queued job.
//   POST /api/script            {format, who, brand, product, offer, audience, moment, trend?} -> NDJSON stream:
//                               {type:"queued",ahead} {type:"delta",text} ... {type:"script",script} | {type:"error",message}
//   POST /api/uploads           {data:"data:image/...;base64,..."}       -> {id}          (signed in)
//   POST /api/reels             {format, who, brand, product, cta, hook, shots, holdout, upload} -> {reel} (signed in)
//   GET  /api/reels             -> {reels}  this company's reels, newest first
//   GET  /api/reels/:id         -> {reel}   status, progress, minutes left, video urls when done (+ receipt in studio mode)
//   POST /api/reels/quote       {shots, holdout, quality, who} -> {lines:[{label, inr}], totalInr, availableInr, needInr} (studio mode)
// Cost: one capped text-model call per script; MINUTES_PER_CLIP of GPU per shot, capped per hour
// (ROSTER_CLIPS_PER_HOUR, default 10) and per company per day (ROSTER_REELS_PER_DAY, default 4).
import { writeText, textModel } from "./textmodel.mjs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { FORMATS, CAST, scriptPrompt, normalizeScript, renderReel, MINUTES_PER_CLIP } from "./reels.mjs";
import { userFor, textGate, refundText } from "./accounts.mjs";
import { clientIp } from "./http.mjs";
import { count, setJobsView } from "./growth.mjs";
import { TREND, countTrend } from "./trends.mjs";
import * as plans from "./plans.mjs";
import * as wallet from "./wallet.mjs";
import { mode } from "./playonly.mjs";
import { spawn } from "node:child_process";
import { generateImage, DEFAULT_IMAGE_USD } from "./video.mjs";
import * as projectlog from "./projectlog.mjs";
import { createQueue } from "./queue.mjs";
import { renderEdit } from "./edit.mjs";
import { renderEpisode } from "./drama.mjs";
import * as fv from "./freevideo.mjs";
import * as ph from "./pih3.mjs";

const LLM = {
  base: (process.env.LLM_BASE_URL || "http://127.0.0.1:11434/v1").replace(/\/$/, ""),
  model: process.env.LLM_MODEL || "qwen2.5-14b-cpu",
  key: process.env.LLM_API_KEY || "",
  maxTokens: Number(process.env.ROSTER_LLM_MAX_TOKENS || 1600)
};
const CLIPS_PER_HOUR = Number(process.env.ROSTER_CLIPS_PER_HOUR || 10);
const REELS_PER_DAY = Number(process.env.ROSTER_REELS_PER_DAY || 4);
const LABEL = "Video created using AI · Made with Kirdaar";
// Wording follows ASCI's AI-labelling guideline ("Audio/Video created using AI"). Characters are public
// domain, so the label makes no licensing claim. Pooh is paused: Shepard's drawings are protected in India until 2037.
const PAUSED = new Set(["pooh"]);

let D = null;          // dirs, set by init
let deps = null;       // { llmCap, llmQueue, readBody, send }
const jobs = new Map();
// The studio GPU renders one job at a time: paid plans first, free reels never starved (queue.mjs).
const gpu = createQueue({ minutesPerClip: MINUTES_PER_CLIP, agingMs: Number(process.env.ROSTER_FREE_AGING_HOURS || 6) * 3600e3 });
// How many reels a company may have waiting or rendering at once, by plan.
const ACTIVE_CAPS = { free: 1, starter: 2, growth: 4, brand: 6, ...(() => { try { return JSON.parse(process.env.ROSTER_ACTIVE_CAPS || "{}"); } catch { return {}; } })() };
// A free reel is refused, with the reason, when the queue it would join is longer than this.
const FREE_HORIZON_MIN = Number(process.env.ROSTER_FREE_HORIZON_HOURS || 8) * 60;
export const queueState = () => gpu.state();
export const queueQuote = (clips, tier) => gpu.quote(clips, tier);

export function init(dirs, d) {
  D = dirs; deps = d;
  for (const k of ["uploads", "clips", "reels", "tmp"]) fs.mkdirSync(D[k], { recursive: true });
  projectlog.init(path.dirname(D.jobsFile));
  try { for (const j of JSON.parse(fs.readFileSync(D.jobsFile, "utf8"))) jobs.set(j.id, j); } catch {}
  // Studio mode: a hold whose job isn't queued or rendering any more (a still in flight, or a job that ended in a
  // crash before its release was saved) would stay held for ever, so it is released now. This also reads wallet.json
  // at startup: a file that can't be read is reported here, loudly, and the wallet then refuses every call.
  if (mode() === "studio") {
    try { wallet.load(); wallet.releaseStale(new Set([...jobs.values()].filter(j => active(j.status)).map(j => j.id))); }
    catch (e) { console.error("studio: !!! the wallet is not usable:", e.message); }
  }
  // Jobs cut off by a restart start again; finished clips are cached, so they resume where they stopped.
  for (const j of [...jobs.values()].sort((a, b) => a.createdAt - b.createdAt)) if (j.status === "queued" || j.status === "rendering") enqueue(j);
  // Reels waiting on the float start when the owner records a MaxFusion top-up, or now if it already covers them.
  if (mode() === "studio") { if (!floatHooked) { floatHooked = true; wallet.onFloat(retryWaiting); } retryWaiting(); }
  setJobsView(() => [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(j => ({ id: j.id, org: j.org, email: j.email, status: j.status, createdAt: new Date(j.createdAt).toISOString(), brand: j.spec.brand, character: CAST[j.spec.who]?.name, format: FORMATS[j.spec.format]?.label, video: j.result?.video || "", shared: !!j.shared })));
}

let saveTimer = null;
function saveJobs() {
  if (saveTimer || !D) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const tmp = D.jobsFile + ".tmp";
    try { fs.writeFileSync(tmp, JSON.stringify([...jobs.values()])); fs.renameSync(tmp, D.jobsFile); } catch (e) { console.error("studio: could not save jobs:", e.message); }
  }, 300);
}

const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
function brief(b) {
  // A trend picks its own base format; an unknown trend is ignored.
  const trend = typeof b.trend === "string" && Object.hasOwn(TREND, b.trend) ? b.trend : "";
  return {
    ...(trend ? { trend } : {}),
    format: trend ? TREND[trend].format : Object.hasOwn(FORMATS, b.format) ? b.format : "pov",
    who: Object.hasOwn(CAST, b.who) && !PAUSED.has(b.who) ? b.who : "sherlock",
    brand: clean(b.brand, 60), product: clean(b.product, 160), offer: clean(b.offer, 100),
    audience: clean(b.audience, 60), moment: clean(b.moment, 200)
  };
}

// ---- the text model, streamed
async function llmStream(prompt, onDelta, signal) {
  if (textModel().provider === "anthropic") return writeText({ prompt, maxTokens: LLM.maxTokens, signal, onDelta });
  const r = await fetch(LLM.base + "/chat/completions", {
    method: "POST", signal,
    headers: { "content-type": "application/json", ...(LLM.key ? { authorization: "Bearer " + LLM.key } : {}) },
    body: JSON.stringify({ model: LLM.model, messages: [{ role: "user", content: prompt }], response_format: { type: "json_object" }, max_tokens: LLM.maxTokens, temperature: 0.85, stream: true })
  });
  if (!r.ok) throw new Error("text model error " + r.status);
  const dec = new TextDecoder(); let buf = "", text = "";
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const d = line.slice(5).trim(); if (d === "[DONE]") continue;
      try { const t = JSON.parse(d).choices?.[0]?.delta?.content || ""; if (t) { text += t; onDelta(t); } } catch {}
    }
  }
  return text;
}
// For drama.mjs: one capped call to the text model, as JSON. Returns null when the model is down or
// its answer is not JSON; throws {status:429} when the hourly cap is used up.
export async function llmJSON(prompt) {
  if (!deps) return null;
  if (!deps.llmCap.take()) throw Object.assign(new Error("The writer is at its hourly cap. Try again in a few minutes."), { status: 429, code: "rate_limited" });
  try { return parseJSON(await deps.llmQueue.run(() => llmStream(prompt, () => {}))) || null; }
  catch { return null; }
}
export function parseJSON(text) {
  try { return JSON.parse(text); } catch {}
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch {} }
  return null;
}

// Scripts need no account, so each visitor (signed-in company, else address) gets a few an hour
// and nobody can use up the shared hourly cap alone.
const SCRIPTS_PER_VISITOR = Number(process.env.ROSTER_SCRIPTS_PER_VISITOR || 6);
const scriptStamps = new Map();
function visitorOf(req) {
  const u = userFor(req);
  if (u) return "org:" + u.org;
  return "ip:" + clientIp(req);
}
function takeScript(v) {
  const now = Date.now(), list = (scriptStamps.get(v) || []).filter(t => now - t < 3600e3);
  if (list.length >= SCRIPTS_PER_VISITOR) { scriptStamps.set(v, list); return false; }
  list.push(now); scriptStamps.set(v, list);
  if (scriptStamps.size > 5000) for (const [k, l] of scriptStamps) if (!l.some(t => now - t < 3600e3)) scriptStamps.delete(k);
  return true;
}

// A slot reserved by textGate goes back if the request is then refused or its body can't be read.
const giveBack = tu => { if (tu !== true) refundText(tu.email); };
async function readBrief(req, tu) {
  try { return brief(await deps.readBody(req)); } catch (e) { giveBack(tu); throw e; }
}
async function script(req, res) {
  const tu = textGate(req, res); if (!tu) return;
  const b = await readBrief(req, tu);
  if (!b.brand || !b.product) { giveBack(tu); return deps.send(res, 400, { code: "invalid_request", message: "Add the brand and what you're selling." }) }
  if (!takeScript(visitorOf(req))) { giveBack(tu); return deps.send(res, 429, { code: "rate_limited", message: `That's ${SCRIPTS_PER_VISITOR} scripts this hour. Edit the one you have, or try again later.` }) }
  if (!deps.llmCap.take()) { giveBack(tu); return deps.send(res, 429, { code: "rate_limited", message: "The script writer is at its hourly cap. Try again in a few minutes." }) }
  res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
  const out = o => { try { res.write(JSON.stringify(o) + "\n"); } catch {} };
  const ac = new AbortController();
  res.on("close", () => { if (!res.writableEnded) ac.abort(); });
  out({ type: "queued", ahead: deps.llmQueue.size() });
  try {
    const text = await deps.llmQueue.run(() => { out({ type: "writing" }); return llmStream(scriptPrompt(b), t => out({ type: "delta", text: t }), ac.signal); });
    out({ type: "script", script: normalizeScript(parseJSON(text) || {}, b) });
  } catch (e) {
    if (ac.signal.aborted) return res.end();
    // The writer is down: hand back the format's template so the brand can still edit and render.
    out({ type: "script", script: normalizeScript({}, b), fallback: true, message: "The script writer is unavailable, so this is a template to edit." });
  }
  res.end();
}

// ---- the same, as a job the page checks every second or two: works through proxies (Netlify)
// that cut a response which stays quiet for half a minute while the model reads the prompt.
//   POST /api/scripts {brief} -> {id}      GET /api/scripts/:id -> {status, ahead, text, script, fallback, message}
const scriptJobs = new Map();
async function startScript(req, res) {
  const tu = textGate(req, res); if (!tu) return;
  const b = await readBrief(req, tu);
  if (!b.brand || !b.product) { giveBack(tu); return deps.send(res, 400, { code: "invalid_request", message: "Add the brand and what you're selling." }) }
  if (!takeScript(visitorOf(req))) { giveBack(tu); return deps.send(res, 429, { code: "rate_limited", message: `That's ${SCRIPTS_PER_VISITOR} scripts this hour. Edit the one you have, or try again later.` }) }
  if (!deps.llmCap.take()) { giveBack(tu); return deps.send(res, 429, { code: "rate_limited", message: "The script writer is at its hourly cap. Try again in a few minutes." }) }
  const id = "S" + crypto.randomBytes(8).toString("hex");
  const j = { id, status: "queued", ahead: deps.llmQueue.size(), text: "", at: Date.now() };
  scriptJobs.set(id, j);
  for (const [k, o] of scriptJobs) if (Date.now() - o.at > 3600e3) scriptJobs.delete(k);
  deps.llmQueue.run(() => { j.status = "writing"; return llmStream(scriptPrompt(b), t => { j.text += t; }); })
    .then(text => { j.script = normalizeScript(parseJSON(text) || {}, b); })
    .catch(() => { j.script = normalizeScript({}, b); j.fallback = true; j.message = "The script writer is unavailable, so this is a template to edit."; })
    .finally(() => { j.status = "done"; });
  return deps.send(res, 202, { id });
}
function readScript(res, id) {
  const j = scriptJobs.get(id);
  if (!j) return deps.send(res, 404, { code: "not_found", message: "That script has expired. Write it again." });
  return deps.send(res, 200, { status: j.status, ahead: j.status === "queued" ? Math.max(0, deps.llmQueue.size() - 1) : 0, text: j.text, script: j.script || null, fallback: !!j.fallback, message: j.message || "" });
}

// ---- product photo
const MAGIC = [["jpg", [0xff, 0xd8, 0xff]], ["png", [0x89, 0x50, 0x4e, 0x47]], ["webp", [0x52, 0x49, 0x46, 0x46]]];
async function uploadPhoto(req, res, user) {
  const body = await deps.readBody(req, 6 * 1024 * 1024);
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(body.data || ""));
  if (!m) return deps.send(res, 400, { code: "invalid_request", message: "Send a JPEG, PNG or WebP photo." });
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > 4 * 1024 * 1024) return deps.send(res, 413, { code: "too_large", message: "Keep the photo under 4 MB." });
  const kind = MAGIC.find(([, sig]) => sig.every((x, i) => buf[i] === x));
  if (!kind || (kind[0] === "webp" && buf.toString("latin1", 8, 12) !== "WEBP")) return deps.send(res, 400, { code: "invalid_request", message: "That file is not a photo." });
  const id = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 24) + "." + kind[0];
  const file = path.join(D.uploads, id);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
  return deps.send(res, 200, { id, by: user.org });
}

// ---- reels
const clipsOf = j => j.spec.shots.length + (j.spec.holdout || []).length;
const active = s => s === "queued" || s === "rendering";
function view(j) {
  const open = active(j.status), onGpu = !j.spec.render && open;
  // A studio reel none of whose shots has finished: how many waiting clips start before its first (fair queue).
  const aheadClips = open && j.spec.render && mode() === "studio" && !(j.progress?.done > 0) ? plans.studioQueue().aheadOf(j.id) : 0;
  const minutesLeft = !open ? 0 : j.spec.render ? plans.CLOUD_MINUTES * (1 + Math.floor(aheadClips / plans.studioSlots())) : gpu.has(j.id) ? gpu.etaMinutes(j.id) : Math.round((j.clipsLeft ?? 0) * MINUTES_PER_CLIP);
  const edit = j.spec.kind === "edit" || j.spec.kind === "drama";
  return { id: j.id, kind: edit ? "edit" : "ad", status: j.status, createdAt: j.createdAt, brand: j.spec.brand, product: j.spec.product, who: j.spec.who, character: CAST[j.spec.who]?.name, format: j.spec.format, formatLabel: edit ? j.spec.formatName : TREND[j.spec.trend]?.name || FORMATS[j.spec.format]?.label, trend: j.spec.trend || "",
    hook: j.spec.hook || "", cta: j.spec.cta || "", shots: j.spec.kind === "drama" ? j.spec.shots.map(x => ({ line: x.line })) : j.spec.shots, holdoutShots: j.spec.holdout || [],
    progress: j.progress, minutesLeft, ahead: Math.ceil(aheadClips / Math.max(1, clipsOf(j))), position: onGpu ? gpu.position(j.id) : open ? 0 : -1, priority: j.tier || "free", message: j.message || "", quality: j.spec.render ? j.spec.tier : "gpu", upgradeOf: j.spec.upgradeOf || "",
    video: j.result?.video || "", poster: j.result?.poster || "", seconds: j.result?.seconds || 0,
    holdoutVideo: j.holdoutResult?.video || "", holdoutPoster: j.holdoutResult?.poster || "", shareUrl: j.shared ? shareUrl(j) : "",
    ...(edit ? { board: j.spec.board || "", cue: j.spec.cue || null, caption: j.spec.caption || "", episode: j.spec.episode || "" } : {}),
    ...(j.spec.kind === "drama" ? { kind: "drama", drama: j.spec.drama, n: j.spec.n } : {}),
    cancellable: onGpu && j.status === "queued" };
}
function enqueue(j) {
  const n = clipsOf(j);
  // Cloud reels don't wait for the GPU; video.mjs bounds how many clips render at once.
  if (j.spec.render) { j.status = "queued"; j.clipsLeft = n; plans.resume(j.id, j.spec.estimateInr, j.org); renderJob(j).catch(e => crashed(j, e)); return; }
  j.status = "queued"; j.clipsLeft = n;
  gpu.add({ id: j.id, org: j.org, tier: j.tier || "free", clips: n, at: j.createdAt, run: () => renderJob(j).catch(e => crashed(j, e)) });
}
// A render that threw outside its own error handling: the job fails and is settled, so its wallet hold is released
// and its rendering slot freed (settle is safe to call twice).
function crashed(j, e) {
  console.error("studio: job", j.id, "crashed:", e?.message || e);
  if (j.status !== "failed") { j.status = "failed"; j.message ||= "The render failed. Try again; finished shots are kept, so it will be quicker."; }
  plans.settle(j.id, false);
  saveJobs();
  freed();
}
// A studio reel ended and its account's slot (and the float its hold reserved) is free: a waiting reel that was skipped
// for the two-reel limit, or for the float, may start now. Deferred so the ending reel's own bookkeeping finishes first.
function freed() { if (mode() === "studio") setImmediate(retryWaiting); }
async function renderJob(j) {
  if (j.status === "cancelled") return;
  if (j.spec.kind === "edit") return renderEditJob(j);
  if (j.spec.kind === "drama") return renderDramaJob(j);
  j.status = "rendering"; saveJobs();
  // Free reels end on a line that says where they were made; paid plans' reels do not.
  const madeWith = j.spec.madeWith ? { madeWith: j.spec.madeWith } : {};
  // productImage is read inside the try below, so a missing upload fails the job (and settles it) like any other error.
  const base = { ...madeWith, format: j.spec.format, who: j.spec.who, brand: j.spec.brand, product: j.spec.product, cta: j.spec.cta, hook: j.spec.hook, setting: j.spec.setting || "", productImage: null, productInHand: true, ...(j.spec.trend ? { trend: j.spec.trend } : {}) };
  const total = j.spec.shots.length + j.spec.holdout.length;
  const dirs = { clips: D.clips, out: D.reels, tmp: D.tmp, art: D.art }, cloud = j.spec.render;
  // On a cloud backend the character reel and its holdout render at the same time, the cache key carries the engine.
  if (cloud) base.engine = [cloud.backend, cloud.model, cloud.resolution].join(":");
  else if (ph.enabled()) base.engine = "pih3";
  const done = { character: 0, holdout: 0 };
  const tick = part => (n => { done[part] = n; const d = done.character + done.holdout; j.progress = { done: d, total, part: cloud ? (done.character < j.spec.shots.length ? "character" : "holdout") : part }; j.clipsLeft = total - d; gpu.progress(j.id, d); if (!cloud) clipTimer(j, d); saveJobs(); });
  const character = async () => {
    const r = await renderReel({ ...base, shots: j.spec.shots, label: LABEL }, dirs, tick("character"), cloud ? { shoot: plans.shooterFor(j, "character") } : ph.enabled() ? { shoot: ph.shoot } : {});
    j.result = { video: "reel/" + r.key + ".mp4", poster: "reel/" + r.poster, seconds: r.seconds };
    saveJobs();
  };
  const holdout = async () => {
    const h = await renderReel({ ...base, shots: j.spec.holdout, holdout: true, musicWho: "holdout", label: "Video created using AI" }, dirs, tick("holdout"), cloud ? { shoot: plans.shooterFor(j, "holdout") } : ph.enabled() ? { shoot: ph.shoot } : {});
    j.holdoutResult = { video: "reel/" + h.key + ".mp4", poster: "reel/" + h.poster, seconds: h.seconds };
  };
  try {
    if (j.spec.upload) base.productImage = fs.readFileSync(path.join(D.uploads, j.spec.upload));
    // Both parts are waited for, so nothing is still being paid for when the reel settles (and its hold is released).
    if (cloud) { const parts = await Promise.allSettled([character(), ...(j.spec.holdout.length ? [holdout()] : [])]), bad = parts.filter(p => p.status === "rejected").map(p => p.reason); if (bad.length) throw bad.find(e => e?.reelMessage) || bad[0]; }
    else { await character(); if (j.spec.holdout.length) await holdout(); }
    markDone(j);
    count("render_done");
  } catch (e) {
    console.error("studio: reel", j.id, "failed:", e.message);
    j.status = "failed"; j.message = e?.reelMessage || "The render failed. Try again; finished shots are kept, so it will be quicker.";
  }
  plans.settle(j.id, j.status === "done");
  saveJobs();
  freed();
}

// A trend edit: the character's clips cut to the audio's beat grid (edit.mjs). No holdout.
async function renderEditJob(j) {
  j.status = "rendering"; saveJobs();
  const total = j.spec.shots.length;
  try {
    const productImage = j.spec.upload && fs.existsSync(path.join(D.uploads, j.spec.upload)) ? fs.readFileSync(path.join(D.uploads, j.spec.upload)) : null;
    const r = await renderEdit({ who: j.spec.who, look: j.spec.look, shots: j.spec.shots, bpm: j.spec.cue?.bpm || 100, brand: j.spec.brand, product: j.spec.product, productImage,
      endCard: j.spec.endCard, label: LABEL, seed: j.spec.seed || 0, ...(j.spec.madeWith ? { madeWith: j.spec.madeWith } : {}) },
      { clips: D.clips, out: D.reels, tmp: D.tmp, art: D.art },
      n => { j.progress = { done: n, total, part: "character" }; j.clipsLeft = total - n; gpu.progress(j.id, n); clipTimer(j, n); saveJobs(); }, clipOpts());
    j.result = { video: "reel/" + r.key + ".mp4", poster: "reel/" + r.poster, seconds: r.seconds };
    markDone(j);
    count("render_done");
  } catch (e) {
    console.error("studio: edit", j.id, "failed:", e.message);
    j.status = "failed"; j.message = "The render failed. Approve the storyboard again; finished shots are kept, so it will be quicker.";
  }
  plans.settle(j.id, j.status === "done");
  saveJobs();
  freed();
  onEditSettled(j);
}
let editOpts = {}, onEditSettled = () => {}, onDramaSettled = () => {};
// Drama and edit clips come from pi-H3 when ROSTER_VIDEO_ENGINE=pih3 (pih3.mjs), FreeVideo when it is freevideo, else ComfyUI.
// Tests replace the renderer with _setEditOpts.
const clipOpts = () => ({ ...(ph.enabled() ? { clip: ph.clip } : fv.enabled() ? { clip: fv.clip } : {}), ...editOpts });
// For dramas.mjs: told when an episode finishes, fails or is cancelled.
export function onDramaDone(fn) { onDramaSettled = fn; }

// A short-drama episode: one clip per shot with its people and product as references, cut to the speech.
async function renderDramaJob(j) {
  j.status = "rendering"; saveJobs();
  const total = j.spec.shots.length, base = { art: D.art, img: path.join(path.dirname(D.uploads), "img"), upload: D.uploads };
  try {
    const shots = j.spec.shots.map(s => ({ prompt: s.prompt, line: s.line, refs: s.refs.map(r => fs.readFileSync(path.join(base[r.kind], r.name))) }));
    const r = await renderEpisode({ title: j.spec.title, n: j.spec.n, episodeTitle: j.spec.episodeTitle, next: j.spec.next, shots, label: LABEL, seed: j.spec.seed || 0, ...(j.spec.madeWith ? { madeWith: j.spec.madeWith } : {}), ...(fv.enabled() || ph.enabled() ? { size: { w: 1080, h: 1920 } } : {}) },
      { clips: D.clips, out: D.reels, tmp: D.tmp },
      n => { j.progress = { done: n, total, part: "character" }; j.clipsLeft = total - n; gpu.progress(j.id, n); clipTimer(j, n); saveJobs(); }, clipOpts());
    j.result = { video: "reel/" + r.key + ".mp4", poster: "reel/" + r.poster, seconds: r.seconds };
    markDone(j);
    count("render_done");
  } catch (e) {
    console.error("studio: drama", j.id, "failed:", e.message);
    j.status = "failed"; j.message = "The episode failed to render. Approve it again; finished shots are kept, so it will be quicker.";
  }
  plans.settle(j.id, j.status === "done");
  saveJobs();
  freed();
  onDramaSettled(j);
}
// dramas.mjs calls this when an episode is approved. One episode counts as one video.
// Studio mode has no GPU and trend edits / dramas have no paid cloud path yet, so they are refused before any estimate.
const EDITS_OFFLINE = { ok: false, status: 503, code: "edits_offline", message: "Trend edits are coming back soon. Make a character reel instead." };
export async function createDramaJob(user, e) {
  if (mode() === "studio") return { ok: false, status: 503, code: "edits_offline", message: "Episode rendering is coming soon. Your series, script and cast are saved." };
  const today = new Date().toISOString().slice(0, 10);
  const mine = [...jobs.values()].filter(j => j.org === user.org && new Date(j.createdAt).toISOString().slice(0, 10) === today && j.status !== "failed" && j.status !== "cancelled");
  if (mine.length >= REELS_PER_DAY) return { ok: false, status: 429, code: "rate_limited", message: `Each company can make ${REELS_PER_DAY} videos a day.` };
  const a = await admit(user, e.shots.length, "draft");
  if (!a.ok) return a;
  const pick = { ...a.pick, render: null, tier: "local", estimateInr: 0 };
  const j = { id: "R" + crypto.randomBytes(5).toString("hex").toUpperCase(), org: user.org, email: user.email, createdAt: Date.now(), tier: a.tier, progress: { done: 0, total: e.shots.length }, message: "",
    spec: { kind: "drama", drama: e.drama, n: e.n, title: e.title, episodeTitle: e.episodeTitle, next: e.next, formatName: `${e.title}, episode ${e.n}`, who: e.who, brand: e.brand, product: e.product,
      shots: e.shots, holdout: [], ...(plans.planOf(user.org).id === "free" && a.pick.charge !== "reel_credit" ? { madeWith: "Made with Kirdaar · " + siteHost() } : {}) } };
  jobs.set(j.id, j); plans.commit(user.org, j.id, pick); enqueue(j); saveJobs();
  count("render_start");
  return { ok: true, reel: view(j) };
}
// Each finished GPU clip tells the queue how long a clip really takes, so waits stay honest.
// A clip found in the cache finishes in seconds; anything under 20 s is not a measurement.
const clipClock = new Map();
function clipTimer(j, done) {
  const last = clipClock.get(j.id), now = Date.now();
  if (last && done > last.done) { const each = (now - last.at) / 60000 / (done - last.done); if (each > 1 / 3) gpu.observe(each); }
  clipClock.set(j.id, { at: now, done });
  if (done >= (j.progress?.total || Infinity)) clipClock.delete(j.id);
}
// For boards.mjs: told when an edit finishes or fails. For tests: replace the GPU.
export function onEditDone(fn) { onEditSettled = fn; }
export function _setEditOpts(o) { editOpts = o || {}; }

// The plan and queue checks every GPU job goes through. Returns {ok:false, status, code, message} or {ok:true, pick, tier}.
// `meta` {name, holdout} is passed to plans.choose for the studio-mode line items.
async function admit(user, shots, quality, meta) {
  const pick = await plans.choose(user.org, quality, shots, meta);
  if (!pick.ok) return pick;
  const plan = plans.planOf(user.org);
  const tier = plan.id !== "free" || pick.charge === "reel_credit" ? "paid" : "free";
  if (!pick.render) {
    const cap = ACTIVE_CAPS[plan.id] ?? 1;
    if (gpu.activeFor(user.org) >= cap) return { ok: false, status: 429, code: "too_many_active", message: cap === 1 ? "You already have a reel in the queue. Start the next one when it finishes, or cancel it." : `You have ${cap} reels in the queue, the most your plan allows at once. Start the next one when one finishes.` };
    const q = gpu.quote(shots, tier);
    if (tier === "free" && q.minutes > FREE_HORIZON_MIN) return { ok: false, status: 429, code: "queue_full", message: `The studio queue is about ${Math.round(q.minutes / 60)} hours long right now, so free reels are paused. Paid reels go first; try again later or upgrade.` };
  }
  return { ok: true, pick, tier };
}

// boards.mjs calls this when a storyboard is approved. Returns {ok:true, reel} or {ok:false, status, code, message}.
export async function createEdit(user, b) {
  if (mode() === "studio") return { ...EDITS_OFFLINE };
  const today = new Date().toISOString().slice(0, 10);
  const mine = [...jobs.values()].filter(j => j.org === user.org && new Date(j.createdAt).toISOString().slice(0, 10) === today && j.status !== "failed" && j.status !== "cancelled");
  if (mine.length >= REELS_PER_DAY) return { ok: false, status: 429, code: "rate_limited", message: `Each company can make ${REELS_PER_DAY} videos a day.` };
  const a = await admit(user, b.shots.length, "draft");
  if (!a.ok) return a;
  // Edits always render on the studio GPU: the cloud backends are set up for talking reels.
  const pick = { ...a.pick, render: null, tier: "local", estimateInr: 0 };
  const j = { id: "R" + crypto.randomBytes(5).toString("hex").toUpperCase(), org: user.org, email: user.email, createdAt: Date.now(), tier: a.tier, progress: { done: 0, total: b.shots.length }, message: "",
    spec: { kind: "edit", board: b.id, format: b.format, formatName: b.title, who: b.who, brand: b.brand, product: b.product.name, upload: b.product.photo || "", look: b.look,
      shots: b.shots.map(s => ({ beats: s.beats, camera: s.camera, does: s.does, product: !!s.product })), holdout: [], endCard: b.endCard, cue: b.cue, caption: b.caption, episode: b.episode || "", seed: b.seed || 0,
      ...(plans.planOf(user.org).id === "free" && a.pick.charge !== "reel_credit" ? { madeWith: "Made with Kirdaar · " + siteHost() } : {}) } };
  jobs.set(j.id, j); plans.commit(user.org, j.id, pick); enqueue(j); saveJobs();
  count("render_start");
  return { ok: true, reel: view(j) };
}
export function reelOf(id) { const j = jobs.get(id); return j ? view(j) : null; }
// Takes a reel that has not started out of the queue and gives its quota back.
export function cancelReel(org, id) {
  const j = jobs.get(id);
  if (!j || j.org !== org) return { ok: false, status: 404, code: "not_found", message: "No such reel." };
  if (j.status !== "queued" || !gpu.cancel(id)) return { ok: false, status: 409, code: "not_cancellable", message: j.status === "rendering" ? "It's already rendering, so it can't be cancelled. It finishes in about " + gpu.etaMinutes(id) + " minutes." : "Only a reel that is still waiting can be cancelled." };
  j.status = "cancelled"; j.message = "Cancelled before it started. It didn't count against your plan.";
  plans.settle(j.id, false);
  saveJobs();
  if (j.spec.kind === "edit") onEditSettled(j);
  if (j.spec.kind === "drama") onDramaSettled(j);
  return { ok: true, reel: view(j) };
}

const lineOK = s => s && typeof s.line === "string" && s.line.trim().split(/\s+/).length >= 2;
async function createReel(req, res, user, given) {
  const body = given || await deps.readBody(req);
  const b = brief(body);
  const shot = s => ({ action: clean(s?.action, 220), line: clean(s?.line, 140) });
  const shots = (Array.isArray(body.shots) ? body.shots : []).slice(0, 4).map(shot);
  const holdout = (Array.isArray(body.holdout) ? body.holdout : []).slice(0, 3).map(shot);
  if (!b.brand || !b.product) return deps.send(res, 400, { code: "invalid_request", message: "Add the brand and what you're selling." });
  if (shots.length < 2 || !shots.every(lineOK) || !shots.every(s => s.action)) return deps.send(res, 400, { code: "invalid_request", message: "Each shot needs what we see and what is said." });
  // In studio mode the plain version is the buyer's choice (it is paid per shot); elsewhere every reel has one.
  if ((holdout.length < 1 && mode() !== "studio") || !holdout.every(lineOK)) return deps.send(res, 400, { code: "invalid_request", message: "The holdout needs at least one shot." });
  const upload = body.upload ? String(body.upload) : "";
  if (upload && (!/^[a-f0-9]{24}\.(jpg|png|webp)$/.test(upload) || !fs.existsSync(path.join(D.uploads, upload)))) return deps.send(res, 400, { code: "invalid_request", message: "Upload the product photo again." });
  const today = new Date().toISOString().slice(0, 10);
  const mine = [...jobs.values()].filter(j => j.org === user.org && new Date(j.createdAt).toISOString().slice(0, 10) === today && j.status !== "failed");
  // A GPU-era cap. In studio mode buyers pay per shot, so the limits are the wallet, 2 renders at once and the site's concurrency.
  if (mode() !== "studio" && mine.filter(j => j.status !== "cancelled").length >= REELS_PER_DAY) return deps.send(res, 429, { code: "rate_limited", message: `Each company can make ${REELS_PER_DAY} reels a day.` });
  // Draft or HD by plan and budget (plans.mjs); with no cloud key a reel renders on the GPU and still counts against the plan.
  const a = await admit(user, shots.length + holdout.length, body.quality, { name: CAST[b.who]?.name || "", holdout: holdout.length });
  if (!a.ok) return deps.send(res, a.status, { code: a.code, message: a.message });
  const pick = a.pick;
  const studio = mode() === "studio";
  const j = { id: studio ? walletJobId() : "R" + crypto.randomBytes(5).toString("hex").toUpperCase(), org: user.org, email: user.email, createdAt: Date.now(), tier: a.tier, progress: { done: 0, total: shots.length + holdout.length }, message: pick.note,
    spec: { ...b, cta: clean(body.cta, 24) || "Shop now", hook: clean(body.hook, 48), setting: clean(body.setting, 120), shots, holdout, upload,
      // Studio-mode buyers have paid from their wallet, so their reels carry no "Made with Kirdaar" stamp.
      ...(!studio && plans.planOf(user.org).id === "free" && pick.charge !== "reel_credit" ? { madeWith: "Made with Kirdaar · " + siteHost() } : {}),
      ...(pick.render ? { render: pick.render, tier: pick.tier, estimateInr: pick.estimateInr } : {}), ...(pick.quotedInr ? { quotedInr: pick.quotedInr } : {}), ...(given?.upgradeOf ? { upgradeOf: given.upgradeOf } : {}) } };
  // In studio mode this holds the estimate on the wallet; a 402 top_up goes back as it is, and no job is made. Short of
  // the MaxFusion float (the owner adds it only after buyers pay), the reel waits as a job with nothing held, and
  // starts when the owner records the top-up (retryWaiting).
  const waitingNow = studio ? [...jobs.values()].filter(x => x.org === user.org && x.status === "waiting").length : 0;
  if (waitingNow >= WAIT_CAP()) return deps.send(res, 429, { code: "one_at_a_time", message: `You have ${waitingNow} reels waiting to start. Start the next one when one is under way.` });
  const held = plans.commit(user.org, j.id, pick);
  if (held && held.ok === false && held.code === "float" && studio) {
    Object.assign(j, { status: "waiting", message: WAITING, wait: { costInr: pick.costInr, lines: pick.lines || [] } });
    jobs.set(j.id, j); saveJobs();
    given?.onCreated?.(j);
    count("render_wait");
    return deps.send(res, 202, { reel: view(j) });
  }
  if (held && held.ok === false) { const { ok, status, ...out } = held; return deps.send(res, status, out); }
  jobs.set(j.id, j); enqueue(j); saveJobs();
  given?.onCreated?.(j);
  count("render_start");
  if (j.spec.trend) countTrend(j.spec.trend, "render_start");
  return deps.send(res, 202, { reel: view(j) });
}

// The wallet keys holds and charges by job id alone, so a wallet-paid reel's id must never have been used before.
function walletJobId() {
  let id;
  do id = "R" + crypto.randomBytes(5).toString("hex").toUpperCase();
  while (jobs.has(id) || wallet.receipt(id).estimate.length || wallet.receipt(id).lines.length);
  return id;
}
// Studio mode: what a board will cost before it is approved, line by line, and what the wallet is short.
async function quoteReel(req, res, user) {
  const body = await deps.readBody(req);
  const n = (x, max) => Math.min(max, Array.isArray(x) ? x.length : Math.max(0, Math.round(Number(x) || 0)));
  const who = Object.hasOwn(CAST, body.who) && !PAUSED.has(body.who) ? body.who : "";
  const q = await plans.quote(user.org, { name: who ? CAST[who].name : "", shots: n(body.shots, 4), holdout: n(body.holdout, 3), quality: body.quality });
  const { ok, status, ...out } = q;
  return deps.send(res, ok ? 200 : status, out);
}

// ---- share pages: a finished reel a brand chose to share, at /s/<id>, with a preview card
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const siteHost = () => (process.env.PUBLIC_URL || "kirdaar-studio.netlify.app").replace(/^https?:\/\//, "").replace(/\/$/, "");
function shareUrl(j) { return (process.env.PUBLIC_URL || "").replace(/\/$/, "") + "/s/" + j.id; }
function sharePage(res, id) {
  const j = jobs.get(id);
  if (!j || !j.shared || j.status !== "done") { res.writeHead(404, { "content-type": "text/html; charset=utf-8" }); return res.end('<!doctype html><meta charset="utf-8"><title>Kirdaar</title><p style="font:16px system-ui;padding:24px">This reel isn\'t shared. <a href="/">Make your own on Kirdaar</a></p>'); }
  count("share_view");
  const site = (process.env.PUBLIC_URL || "").replace(/\/$/, ""), c = CAST[j.spec.who]?.name || "", edit = j.spec.kind === "edit", f = edit ? (j.spec.formatName || "Trend edit") : FORMATS[j.spec.format]?.label || "";
  const title = `${c} × ${j.spec.brand}`, desc = edit ? `${f}: a trend edit starring ${c}, made on Kirdaar.` : `A ${f.toLowerCase()} reel made on Kirdaar, with a no-character version to measure the lift.`;
  const v = j.result.video, poster = j.result.poster.replace(/\.webp$/, ".jpg"), hv = j.holdoutResult?.video;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Kirdaar</title><meta name="description" content="${esc(desc)}">
<meta property="og:type" content="video.other"><meta property="og:site_name" content="Kirdaar"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(site + "/s/" + j.id)}"><meta property="og:image" content="${esc(site + "/" + poster)}"><meta property="og:video" content="${esc(site + "/" + v)}"><meta property="og:video:type" content="video/mp4"><meta property="og:video:width" content="720"><meta property="og:video:height" content="1280">
<meta name="twitter:card" content="summary_large_image"><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>:root{color-scheme:dark}body{margin:0;background:#070708;color:#F4F1EA;font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}main{max-width:760px;margin:0 auto;padding:20px 16px 40px}a{color:#FFB21A}
.top{display:flex;align-items:center;gap:9px;font-weight:900;letter-spacing:.04em;text-decoration:none;color:#F4F1EA}.top i{width:20px;height:20px;border-radius:5px;background:#FFB21A;display:inline-block}
h1{font-size:clamp(26px,6vw,40px);line-height:1.05;margin:18px 0 6px}.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin:16px 0}
video{width:100%;aspect-ratio:9/16;border-radius:16px;background:#000}.cap{color:#9C9AA5;font-size:13px;margin-top:4px}.cta{display:inline-block;margin-top:10px;background:#FFB21A;color:#1A1100;font-weight:700;padding:12px 18px;border-radius:10px;text-decoration:none;border:0;font-size:15px;cursor:pointer}
.own{margin-top:22px;padding:18px;border:1px solid #26262E;border-radius:16px;background:#0F0F12}.own h2{margin:0 0 4px;font-size:22px}.own p{margin:0 0 12px;color:#9C9AA5}
.own form{display:flex;gap:10px;flex-wrap:wrap}.own input{flex:1 1 220px;min-width:0;background:#17171C;border:1px solid #26262E;border-radius:10px;padding:12px;color:#F4F1EA;font-size:15px}</style></head>
<body><main><a class="top" href="/"><i></i>KIRDAAR</a><h1>${esc(title)}</h1><p class="cap">${esc(f)} · made on Kirdaar. Tap to play with sound.</p>
<div class="pair"><div><video src="/${esc(v)}" poster="/${esc(j.result.poster)}" controls playsinline preload="metadata"></video><div class="cap"><b>${esc(c)}</b> version</div></div>${hv ? `<div><video src="/${esc(hv)}" poster="/${esc(j.holdoutResult.poster)}" controls playsinline preload="none"></video><div class="cap"><b>Holdout</b>: same offer, no character. Run both and the gap is the character's lift.</div></div>` : ""}</div>
<p>Kirdaar casts characters people already love in real video ads for Reels and Shorts, and ships each one with a holdout so you can prove it works in your own ad account.</p>
<div class="own"><h2>See ${esc(c)} sell your product</h2><p>Paste your product page. You get the script and a storyboard in about a minute, with no sign-in. Your first 2 reels are free.</p>
<form id="own"><input id="u" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="yourbrand.in/products/best-seller" aria-label="Your product page"><button class="cta" style="margin-top:0">Show me my ad</button></form></div>
<script>document.getElementById("own").addEventListener("submit",function(e){e.preventDefault();var v=document.getElementById("u").value.trim();location.href="/?ref=share-${esc(j.id)}"+(v?"&u="+encodeURIComponent(v):"")+"#make/${esc(j.spec.who)}";});</script>
</main></body></html>`;
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" });
  res.end(html);
}
function share(res, user, id) {
  const j = jobs.get(id);
  if (!j || j.org !== user.org) return deps.send(res, 404, { code: "not_found", message: "No such reel." });
  if (j.status !== "done") return deps.send(res, 409, { code: "not_ready", message: "Share it once it has finished rendering." });
  if (!j.shared) { j.shared = true; saveJobs(); count("share_created"); if (j.spec.trend) countTrend(j.spec.trend, "share_created"); }
  return deps.send(res, 200, { url: shareUrl(j) });
}

// A storyboard still in studio mode: a paid MaxFusion image, saved as img/<20-hex>.png (what boards.mjs's STILL expects).
// Each still is its own tiny job: hold the quoted price, generate, charge it (idempotent per cache key), release the rest.
// The buyer must have seen the price: a request without confirmPriceInr equal to today's per-still price is refused with
// 409 price_changed and that price, before anything is held. (The studio page offers no stills while edits are off.)
function toPng(buf) {
  if (buf.length > 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return Promise.resolve(buf);
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.FFMPEG || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "pipe:1"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const out = [], err = [];
    p.stdout.on("data", d => out.push(d)); p.stderr.on("data", d => err.push(d));
    p.on("error", reject);
    p.on("close", code => { const b = Buffer.concat(out); code === 0 && b.length ? resolve(b) : reject(Object.assign(new Error("could not convert the still to PNG: " + Buffer.concat(err).toString().slice(-200)), { code: "provider_failed" })); });
    p.stdin.on("error", () => {}); p.stdin.end(buf);
  });
}
async function studioImage(req, res, user) {
  const b = await deps.readBody(req);
  const prompt = String(b.prompt || "").slice(0, 2000);
  if (!prompt.trim()) return deps.send(res, 400, { code: "invalid_request", message: "prompt is empty" });
  const w = Math.min(1344, Math.max(512, Math.round((Number(b.w) || 768) / 64) * 64));
  const h = Math.min(1344, Math.max(512, Math.round((Number(b.h) || 1344) / 64) * 64));
  const seed = Math.abs(Number(b.seed) | 0) || 1;
  const negative = String(b.negative || "").slice(0, 600);
  const shot = Math.max(1, Math.min(99, Math.round(Number(b.shot)) || 1));
  const k = crypto.createHash("sha1").update([prompt, w, h, seed, negative].join("|")).digest("hex").slice(0, 20);
  const dir = D.img || path.join(path.dirname(D.uploads), "img");
  const file = path.join(dir, k + ".png"), rel = "img/" + k + ".png";
  if (fs.existsSync(file)) return deps.send(res, 200, { url: rel, cached: true });
  const usd = Number(process.env.ROSTER_MF_IMAGE_USD) || DEFAULT_IMAGE_USD;   // what generateImage will report as its cost
  const inr = wallet.priceInr(usd), label = `Storyboard still · shot ${shot}`;
  if (Number(b.confirmPriceInr) !== inr) return deps.send(res, 409, { code: "price_changed", priceInr: inr, message: `A still costs ₹${inr}. Confirm that price to make it.` });
  const jobId = "S" + crypto.randomBytes(8).toString("hex");
  let hold;
  try { hold = wallet.hold(user.org, jobId, inr, [{ label, inr }]); }
  catch (e) { return deps.send(res, e.status || 500, { code: e.code || "server_error", message: "The still couldn't be started. Your wallet wasn't charged." }); }
  if (!hold.ok) return deps.send(res, hold.status, { code: hold.code, ...(hold.needInr !== undefined ? { needInr: hold.needInr } : {}), message: hold.code === "top_up" ? "Top up your wallet to make this still." : "Stills are queued for a short while. Your wallet wasn't charged." });
  try {
    const img = await generateImage({ prompt, aspect: w > h ? "16:9" : "9:16", idempotencyKey: "still-" + k });
    const png = await toPng(img.buf);
    wallet.charge(user.org, jobId, { label, costUsd: img.costUsd, priceInr: inr, shot, genId: "still-" + k });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file + ".part", png); fs.renameSync(file + ".part", file);
    return deps.send(res, 200, { url: rel });
  } catch (e) {
    if (e.code === "provider_timeout") wallet.lost(user.org, jobId, { requestId: e.requestId, genId: "still-" + k, cancelled: e.cancelled, what: label });
    if (e.code === "wallet_write_failed") return deps.send(res, 500, { code: e.code, message: "The still couldn't be saved to your wallet. It wasn't charged." });
    return deps.send(res, e.code === "backend_unavailable" ? 503 : 502, { code: e.code === "backend_unavailable" ? "rendering_offline" : "upstream_error", message: "The still couldn't be made. Your wallet wasn't charged." });
  } finally { wallet.release(jobId); }
}

export async function handleStudio(req, res, url) {
  if (url.pathname === "/api/image" && req.method === "POST" && mode() === "studio") {
    const user = userFor(req);
    if (!user) { deps.send(res, 401, { code: "signed_out", message: "Sign in with your work email first." }); return true; }
    await studioImage(req, res, user); return true;
  }
  const shareMatch = /^\/s\/(R[0-9A-F]{10})$/.exec(url.pathname);
  if (shareMatch && (req.method === "GET" || req.method === "HEAD")) { sharePage(res, shareMatch[1]); return true; }
  if (url.pathname === "/api/script" && req.method === "POST") { await script(req, res); return true; }
  if (url.pathname === "/api/scripts" && req.method === "POST") { await startScript(req, res); return true; }
  const sm = /^\/api\/scripts\/(S[0-9a-f]{16})$/.exec(url.pathname);
  if (sm && req.method === "GET") { readScript(res, sm[1]); return true; }
  if (!url.pathname.startsWith("/api/uploads") && !url.pathname.startsWith("/api/reels") && !url.pathname.startsWith("/api/projects")) return false;
  const user = userFor(req);
  if (!user) { deps.send(res, 401, { code: "signed_out", message: "Sign in with your work email first." }); return true; }
  if (url.pathname.startsWith("/api/projects")) {
    return projectlog.handleProjects(req, res, url, { user, send: deps.send, readBody: deps.readBody,
      createReel: (body, onCreated) => createReel(req, res, user, { ...body, onCreated }),
      estimateInr: n => plans.reelCostInr(plans.tierRender("draft"), n) });
  }
  if (url.pathname === "/api/uploads" && req.method === "POST") { await uploadPhoto(req, res, user); return true; }
  if (url.pathname === "/api/reels" && req.method === "POST") { await createReel(req, res, user); return true; }
  if (url.pathname === "/api/reels/quote" && req.method === "POST" && mode() === "studio") { await quoteReel(req, res, user); return true; }
  if (url.pathname === "/api/reels" && req.method === "GET") {
    deps.send(res, 200, { reels: [...jobs.values()].filter(j => j.org === user.org).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map(view) }); return true;
  }
  // A finished draft, rendered again from the same script on the HD backend.
  const hdm = /^\/api\/reels\/(R[0-9A-F]{10})\/hd$/.exec(url.pathname);
  if (hdm && req.method === "POST") {
    const o = jobs.get(hdm[1]);
    // Studio mode prices each reel shot by shot before it renders; an HD re-render has no quote, so it is off.
    if (mode() === "studio") deps.send(res, 503, { code: "edits_offline", message: "HD re-renders aren't available. Make a new reel instead." });
    else if (!o || o.org !== user.org) deps.send(res, 404, { code: "not_found", message: "No such reel." });
    else await createReel(req, res, user, { ...o.spec, quality: "hd", upgradeOf: o.id });
    return true;
  }
  const cxm = /^\/api\/reels\/(R[0-9A-F]{10})\/cancel$/.exec(url.pathname);
  if (cxm && req.method === "POST") { const r = cancelReel(user.org, cxm[1]); deps.send(res, r.ok ? 200 : r.status, r.ok ? { reel: r.reel } : { code: r.code, message: r.message }); return true; }
  const shm = /^\/api\/reels\/(R[0-9A-F]{10})\/share$/.exec(url.pathname);
  if (shm && req.method === "POST") { share(res, user, shm[1]); return true; }
  const m = /^\/api\/reels\/(R[0-9A-F]{10})$/.exec(url.pathname);
  if (m && req.method === "GET") {
    const j = jobs.get(m[1]);
    if (!j || j.org !== user.org) deps.send(res, 404, { code: "not_found", message: "No such reel." });
    else deps.send(res, 200, { reel: mode() === "studio" ? { ...view(j), receipt: wallet.receipt(j.id) } : view(j) });
    return true;
  }
  return false;
}

// For tests.
export const _jobs = jobs;
// ---- reels waiting on the MaxFusion float
const WAITING = "Starting shortly. Your wallet hasn't been charged.";
const WAIT_CAP = () => Number(process.env.ROSTER_STUDIO_ACTIVE || 2);
let floatHooked = false;
// Oldest first: hold and start each waiting reel the float now covers; stop at the first it doesn't.
function retryWaiting() {
  if (mode() !== "studio") return;
  let changed = false;
  for (const j of [...jobs.values()].filter(x => x.status === "waiting").sort((a, b) => a.createdAt - b.createdAt)) {
    let c;
    try { c = plans.commit(j.org, j.id, { render: j.spec.render, estimateInr: j.spec.estimateInr, costInr: j.wait?.costInr, lines: j.wait?.lines || [] }); }
    catch (e) { console.error("studio: waiting reel", j.id, "couldn't be held:", e.message); break; }
    if (c && c.ok === false) {
      if (c.code === "float") break;
      if (c.code === "one_at_a_time") continue;
      j.status = "failed"; j.message = c.code === "top_up" ? "Your wallet no longer covers this reel. Top up and approve it again." : (c.message || "This reel couldn't start. Approve it again.");
      changed = true; continue;
    }
    j.message = ""; delete j.wait; enqueue(j); count("render_start"); changed = true;
  }
  if (changed) saveJobs();
}
// A reel that finished: the contest counts it in the round in which it finished (contest.mjs).
export function markDone(j) { j.status = "done"; j.clipsLeft = 0; j.finishedAt = Date.now(); }
// Read-only views of the reels for the contest.
export const jobOf = id => jobs.get(String(id)) || null;
export const jobsOf = org => [...jobs.values()].filter(j => j.org === org);
