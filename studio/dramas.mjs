// Short drama API: a series per brand brief, from bible to finished episodes (drama.mjs does the writing and rendering).
//   GET    /api/drama/options                    styles, languages, episode counts (public)
//   GET    /api/drama/sample                     a finished example series (public)
//   GET    /api/dramas                           this company's series
//   POST   /api/dramas {brief}                   start a series; the bible is written in the background (status "writing")
//   GET    /api/dramas/:id
//   PATCH  /api/dramas/:id {title, logline, cast[], locations[], episodes[]}   edit the bible, portraits and stills
//   DELETE /api/dramas/:id                       when nothing is rendering
//   POST   /api/dramas/:id/episodes/:n/write     write the episode's shots (background)
//   PATCH  /api/dramas/:id/episodes/:n {shots}   edit them
//   POST   /api/dramas/:id/episodes/:n/approve   render it on the studio GPU; one episode counts as one video
//   POST   /api/dramas/:id/episodes/:n/cancel    take a waiting render out of the queue (refunded)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "./store.mjs";
import { send, fail } from "./http.mjs";
import { userFor } from "./accounts.mjs";
import { BY_ID } from "./characters.mjs";
import { kitOf, REFUSED, uploadExists } from "./brandkit.mjs";
import { eligible } from "./match.mjs";
import * as D from "./drama.mjs";
import * as studio from "./studio.mjs";
import { count } from "./growth.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const dataDir = () => process.env.DATA_DIR || path.join(ROOT, "data");
export const MAX_SERIES = 20, MAX_WRITING = 2;
const IMG = /^img\/[a-f0-9]{20}\.png$/;
const BANNED = /\b(blood|bloody|gore|nude|naked|nsfw|sex|kill|killing|murder|gun|guns|pistol|knife|knives|cigarette|smoking|vape|alcohol|beer|whisky|whiskey|wine|vodka|drunk|drugs?|cocaine)\b/i;
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const all = () => (store.get().dramas ||= {});
const mine = org => Object.values(all()).filter(d => d.org === org);
const now = () => new Date().toISOString();
function me(req) { const u = userFor(req); if (!u) throw fail(401, "signed_out", "Sign in with your work email first."); return u; }
function own(req, id) { const u = me(req), d = all()[id]; if (!d || d.org !== u.org) throw fail(404, "not_found", "No such series."); return { u, d }; }
function episode(d, n) { const e = d.bible?.episodes?.[Number(n) - 1]; if (!e) throw fail(404, "not_found", "No such episode."); return e; }
const busy = e => e.status === "queued" || e.status === "rendering" || e.status === "writing";

// Keeps each episode in step with its render.
function sync(d) {
  for (const e of d.bible?.episodes || []) {
    if (!e.reel) continue;
    const r = studio.reelOf(e.reel);
    if (!r) continue;
    if (r.status === "cancelled") { e.status = "draft"; e.reel = ""; e.notice = r.message; }
    else if (["queued", "rendering", "done", "failed"].includes(r.status)) { e.status = r.status; if (r.status === "failed") e.notice = r.message; }
  }
  return d;
}
studio.onDramaDone(j => { const d = all()[j.spec.drama]; if (d) { sync(d); d.updatedAt = now(); store.save(); } });

export function view(d) {
  sync(d);
  const b = d.bible;
  return { id: d.id, status: d.status, brief: d.brief, templated: !!d.templated, notice: d.notice || "", createdAt: d.createdAt, updatedAt: d.updatedAt,
    bible: b ? { ...b,
      cast: b.cast.map(c => ({ ...c, art: c.kind === "legend" ? `art/${c.who}-480.webp` : "", portraitPrompt: c.kind === "original" ? D.portraitPrompt(d, c) : "" })),
      locations: b.locations.map(l => ({ ...l, stillPrompt: D.locationPrompt(d, l) })),
      episodes: b.episodes.map(e => { const r = e.reel ? studio.reelOf(e.reel) : null; return { ...e, reel: r ? { id: r.id, status: r.status, minutesLeft: r.minutesLeft, position: r.position, progress: r.progress, video: r.video, poster: r.poster, seconds: r.seconds, message: r.message, cancellable: r.cancellable } : null }; })
    } : null };
}

function writeBible(d) {
  d.status = "writing"; d.updatedAt = now();
  const cast = D.castFor(d.brief);
  studio.llmJSON(D.biblePrompt(d.brief, cast))
    .catch(e => { d.notice = e.status === 429 ? "The writer was at its hourly cap, so this series started from our template. Edit anything." : ""; return null; })
    .then(raw => {
      d.bible = D.normalizeBible(raw, d.brief, cast);
      d.templated = !raw;
      if (!raw && !d.notice) d.notice = "The writer is unavailable right now, so this series started from our template. Edit anything.";
      d.status = "ready"; d.updatedAt = now(); store.save();
      count("drama_written");
    });
}
function writeEpisode(d, e) {
  e.status = "writing"; e.notice = ""; d.updatedAt = now();
  studio.llmJSON(D.episodePrompt(d, e.n))
    .catch(() => null)
    .then(raw => {
      e.shots = D.normalizeShots(raw, d, e.n);
      if (!raw) e.notice = "Written from our template while the writer is unavailable. Edit the lines to make them yours.";
      e.status = "draft"; d.updatedAt = now(); store.save();
    });
}

function create({ req, res, body }) {
  const u = me(req);
  const kit = kitOf(u.org);
  const brief = D.readBrief(body || {}, kit);
  const gaps = D.briefProblems(brief);
  if (gaps.length) throw fail(400, "invalid_brief", `Add ${gaps.join(", ")}.`);
  if (REFUSED.includes(brief.category)) throw fail(400, "refused_category", `Kirdaar doesn't make series for ${brief.category.toLowerCase()}.`);
  if (BANNED.test(brief.about + " " + brief.product)) throw fail(400, "not_allowed", "The brief asks for something Kirdaar can't show.");
  if (brief.lead) {
    const c = BY_ID[brief.lead];
    if (!c) throw fail(400, "invalid_character", "Pick a character from the cast.");
    if (!eligible(c, { category: brief.category })) throw fail(400, "character_blocked", `${c.name} can't appear in ${(brief.category || "this").toLowerCase()} series.`);
  }
  const list = mine(u.org);
  if (list.length >= MAX_SERIES) throw fail(429, "too_many_series", `You have ${MAX_SERIES} series. Delete one you no longer need.`);
  if (list.filter(d => d.status === "writing").length >= MAX_WRITING) throw fail(429, "busy_writing", "Two series are being written already. Start this one when they are ready.");
  const product = (kit?.products || []).find(p => p.id === brief.productId) || (kit?.products || []).find(p => p.name.toLowerCase() === brief.product.toLowerCase()) || null;
  const d = { id: "S" + crypto.randomBytes(6).toString("hex").toUpperCase(), org: u.org, email: u.email, status: "writing", brief: { ...brief, productPhoto: product?.photo && uploadExists(product.photo) ? product.photo : "" }, createdAt: now(), updatedAt: now() };
  all()[d.id] = d;
  writeBible(d);
  store.save();
  count("drama_start");
  return send(res, 202, { drama: view(d) });
}
const list = ({ req, res }) => { const u = me(req); return send(res, 200, { dramas: mine(u.org).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(view) }); };
const get = ({ req, res, params }) => send(res, 200, { drama: view(own(req, params.id).d) });

function patch({ req, res, params, body }) {
  const { d } = own(req, params.id);
  if (!d.bible) throw fail(409, "not_ready", "The series is still being written.");
  const b = JSON.parse(JSON.stringify(d.bible));      // a refused edit changes nothing
  const text = (v, n, what) => { const t = clean(v, n); if (BANNED.test(t)) throw fail(400, "not_allowed", `The ${what} asks for something Kirdaar can't show.`); return t; };
  if (body.title !== undefined) b.title = text(body.title, 50, "title") || b.title;
  if (body.logline !== undefined) b.logline = text(body.logline, 240, "logline") || b.logline;
  for (const c of Array.isArray(body.cast) ? body.cast : []) {
    const t = b.cast.find(x => x.id === c?.id); if (!t) continue;
    if (c.name !== undefined && t.kind === "original") t.name = text(c.name, 40, "name") || t.name;
    if (c.role !== undefined) t.role = text(c.role, 60, "role") || t.role;
    if (c.look !== undefined && t.kind === "original") { const l = text(c.look, 300, "look"); if (l && l !== t.look) { t.look = l; t.portrait = ""; } }
    if (c.voice !== undefined) t.voice = text(c.voice, 100, "voice") || t.voice;
    if (c.portrait !== undefined && t.kind === "original") { const p = String(c.portrait || ""); if (p && !IMG.test(p)) throw fail(400, "invalid_image", "That portrait isn't one of ours."); t.portrait = p; }
  }
  for (const l of Array.isArray(body.locations) ? body.locations : []) {
    const t = b.locations.find(x => x.id === l?.id); if (!t) continue;
    if (l.look !== undefined) { const v = text(l.look, 240, "location"); if (v && v !== t.look) { t.look = v; t.still = ""; } }
    if (l.still !== undefined) { const s = String(l.still || ""); if (s && !IMG.test(s)) throw fail(400, "invalid_image", "That still isn't one of ours."); t.still = s; }
  }
  for (const e of Array.isArray(body.episodes) ? body.episodes : []) {
    const t = b.episodes[Number(e?.n) - 1]; if (!t) continue;
    if (busy(t) || t.status === "done") continue;
    if (e.title !== undefined) t.title = text(e.title, 50, "episode title") || t.title;
    if (e.synopsis !== undefined) t.synopsis = text(e.synopsis, 400, "synopsis") || t.synopsis;
    if (e.cliffhanger !== undefined) t.cliffhanger = text(e.cliffhanger, 200, "cliffhanger");
  }
  d.bible = b; d.updatedAt = now(); store.save();
  return send(res, 200, { drama: view(d) });
}
function remove({ req, res, params }) {
  const { d } = own(req, params.id);
  sync(d);
  if ((d.bible?.episodes || []).some(e => e.status === "queued" || e.status === "rendering")) throw fail(409, "in_queue", "An episode is in the queue. Cancel it first; one that has started has to finish.");
  delete all()[d.id]; store.save();
  return send(res, 200, { ok: true });
}

function write({ req, res, params }) {
  const { d } = own(req, params.id);
  if (!d.bible) throw fail(409, "not_ready", "The series is still being written.");
  const e = episode(d, params.n);
  sync(d);
  if (busy(e)) throw fail(409, "busy", "This episode is already being written or rendered.");
  if (e.status === "done") throw fail(409, "done", "This episode is finished.");
  writeEpisode(d, e); store.save();
  return send(res, 202, { drama: view(d) });
}
function patchEpisode({ req, res, params, body }) {
  const { d } = own(req, params.id), e = episode(d, params.n);
  sync(d);
  if (!["draft", "failed"].includes(e.status)) throw fail(409, "not_draft", e.status === "done" ? "This episode is finished." : "Write the episode first, or cancel its render.");
  if (!Array.isArray(body.shots) || body.shots.length < D.MIN_SHOTS || body.shots.length > D.MAX_SHOTS) throw fail(400, "invalid_request", `An episode has ${D.MIN_SHOTS} to ${D.MAX_SHOTS} shots.`);
  const ids = new Set(d.bible.cast.map(c => c.id)), locs = d.bible.locations.map(l => l.name);
  e.shots = body.shots.map((s, i) => {
    const speaker = clean(s?.speaker, 20), w = clean(s?.with, 20), line = clean(s?.line, 140), action = clean(s?.action, 220);
    if (!ids.has(speaker)) throw fail(400, "invalid_shot", `Shot ${i + 1}: pick who speaks.`);
    if (w && (!ids.has(w) || w === speaker)) throw fail(400, "invalid_shot", `Shot ${i + 1}: the second person must be someone else in the cast.`);
    if (line.split(" ").filter(Boolean).length < 2) throw fail(400, "invalid_shot", `Shot ${i + 1} needs a line to say.`);
    if (action.length < 6) throw fail(400, "invalid_shot", `Shot ${i + 1} needs what we see.`);
    if (BANNED.test(line + " " + action)) throw fail(400, "not_allowed", `Shot ${i + 1} asks for something Kirdaar can't show.`);
    return { speaker, with: w, location: locs.includes(s?.location) ? s.location : locs[0], camera: clean(s?.camera, 120) || "medium close-up", action, line, product: !!s?.product };
  });
  e.notice = ""; d.updatedAt = now(); store.save();
  return send(res, 200, { drama: view(d) });
}

const dirs = () => ({ art: path.join(ROOT, "public", "art"), img: path.join(dataDir(), "img"), uploads: path.join(dataDir(), "uploads") });
async function approve({ req, res, params }) {
  const { u, d } = own(req, params.id), e = episode(d, params.n);
  sync(d);
  if (!["draft", "failed"].includes(e.status) || !e.shots?.length) throw fail(409, "not_draft", e.status === "done" ? "This episode is finished." : "Write the episode's shots first.");
  const missing = [];
  // Originals render from their portrait, so their face holds; without one they are described in words.
  const refPath = c => c.kind === "legend" ? { kind: "art", name: c.who + ".jpg" } : c.portrait ? { kind: "img", name: c.portrait.slice(4) } : null;
  const shots = e.shots.map(s => {
    const refs = D.refsFor(d, s).map(refPath).filter(Boolean);
    const photo = s.product && d.brief.productPhoto ? { kind: "upload", name: d.brief.productPhoto } : null;
    for (const r of refs) if (!fs.existsSync(path.join(dirs()[r.kind], r.name))) missing.push(r.name);
    return { prompt: D.dramaShotPrompt(d, s, { hasProduct: !!photo }), refs: photo ? [...refs, photo] : refs, line: s.line };
  });
  if (missing.length) throw fail(409, "missing_picture", "A portrait has gone missing. Make the portraits again on the Cast & world tab.");
  const next = d.bible.episodes[e.n] || null;
  const r = await studio.createDramaJob(u, { drama: d.id, n: e.n, title: d.bible.title, episodeTitle: e.title, next: next ? next.title : "", shots, brand: d.brief.brand, who: d.bible.cast[0].who, product: d.brief.product });
  if (!r.ok) throw fail(r.status, r.code, r.message);
  e.reel = r.reel.id; e.status = r.reel.status; e.notice = ""; d.updatedAt = now(); store.save();
  count("drama_approve");
  return send(res, 202, { drama: view(d) });
}
function cancel({ req, res, params }) {
  const { u, d } = own(req, params.id), e = episode(d, params.n);
  if (!e.reel) throw fail(409, "not_queued", "It isn't in the queue.");
  const r = studio.cancelReel(u.org, e.reel);
  if (!r.ok) throw fail(r.status, r.code, r.message);
  sync(d); d.updatedAt = now(); store.save();
  return send(res, 200, { drama: view(d) });
}

// The public example: written by hand, with a rendered pilot when one has been made (public/drama/).
export function sample() {
  const brief = { brand: "Lumen Chai", product: "No-sugar masala chai premix", about: "A two-year-old Pune brand making masala chai premix with no added sugar, for people who drink four cups a day.", audience: "pros", style: "desi-soap", episodes: 5, language: "en", category: "Food & beverage" };
  const cast = [
    { id: "sherlock", kind: "legend", who: "sherlock", name: "Sherlock Holmes", role: "Lead", look: lookOfId("sherlock") },
    { id: "tenali", kind: "legend", who: "tenali", name: "Tenali Raman", role: "Rival", look: lookOfId("tenali") },
    { id: "o1", kind: "original", name: "Meera Kapoor", role: "The founder", look: "a determined Indian woman in her early thirties, hair in a low bun, kurta over jeans" },
    { id: "o2", kind: "original", name: "Mrs Malhotra", role: "The toughest customer", look: "a sharp Indian woman in her sixties, silver bob, cotton saree, reading glasses on a chain" }
  ];
  const pilot = fs.existsSync(path.join(ROOT, "public", "drama", "sample-ep1.mp4"));
  return { brief, bible: { title: "The Sugar Conspiracy", logline: "Sherlock Holmes arrives in Pune to find out why a no-sugar chai is being sabotaged, and the prime suspect is the cleverest man in the city.", style: "desi-soap",
    cast: cast.map(c => ({ ...c, art: c.kind === "legend" ? `art/${c.who}-480.webp` : "" })),
    episodes: [
      { n: 1, title: "Four Cups", synopsis: "Meera's chai stall is a week from closing when a gaunt Englishman orders four cups and declares the city's chai is poisoned with sugar.", cliffhanger: "Tenali Raman buys her entire stock, and smiles.", video: pilot ? "drama/sample-ep1.mp4" : "", poster: pilot ? "drama/sample-ep1.jpg" : "" },
      { n: 2, title: "The Missing Batch", synopsis: "Mrs Malhotra, who has never liked a single chai, agrees to one tasting. The batch disappears overnight.", cliffhanger: "Sherlock finds a clove in Tenali's pocket." },
      { n: 3, title: "The Clove", synopsis: "Tenali has an alibi and a better question: who gains if Meera fails?", cliffhanger: "Meera's own supplier is on the CCTV." },
      { n: 4, title: "Launch Morning", synopsis: "The two rivals work together to save the launch. The shutter will not open.", cliffhanger: "Mrs Malhotra is at the door, early." },
      { n: 5, title: "The Last Sip", synopsis: "With the street watching, Mrs Malhotra drinks. Her verdict ends the conspiracy.", cliffhanger: "" }
    ] } };
}
function lookOfId(id) { const c = BY_ID[id]; return c ? String(c.look).replace(/^[^:]{1,60}:\s*/, "").slice(0, 200) : ""; }

export const routes = [
  ["GET", "/api/drama/options", ({ res }) => send(res, 200, D.publicOptions(), { "cache-control": "public, max-age=3600" })],
  ["GET", "/api/drama/sample", ({ res }) => send(res, 200, sample(), { "cache-control": "public, max-age=300" })],
  ["GET", "/api/dramas", list], ["POST", "/api/dramas", create],
  ["GET", "/api/dramas/:id", get], ["PATCH", "/api/dramas/:id", patch], ["DELETE", "/api/dramas/:id", remove],
  ["POST", "/api/dramas/:id/episodes/:n/write", write], ["PATCH", "/api/dramas/:id/episodes/:n", patchEpisode],
  ["POST", "/api/dramas/:id/episodes/:n/approve", approve], ["POST", "/api/dramas/:id/episodes/:n/cancel", cancel]
];
