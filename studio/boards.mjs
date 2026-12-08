// Storyboards for trend edits. Nothing renders until a person has seen the shot list and approved it:
// one GPU makes about one video an hour, so no render should start on a guess.
//
//   GET    /api/boards                  this company's boards, newest first
//   POST   /api/boards {format, who, product, riddle?}   a draft from a format, the brand kit and a character
//   GET    /api/boards/:id
//   PATCH  /api/boards/:id {shots:[{does, still}], riddle}   edit a draft (the shot count and beats stay: they are the cut)
//   POST   /api/boards/:id/approve      queue the render; counts against the plan; says the honest wait
//   POST   /api/boards/:id/cancel       take a waiting render out of the queue; the board is a draft again
//   POST   /api/boards/:id/copy         a new draft from this one (the next episode, or a retake)
//   DELETE /api/boards/:id              a board that is not in the queue
//   GET    /api/queue                   public: is the studio busy, and how long would a new video wait
// Stills are optional: the page asks /api/image for each shot's `stillPrompt` and saves the address here.
// A series episode is numbered when it is approved, not when drafted, so abandoned drafts use no number.
import crypto from "node:crypto";
import * as store from "./store.mjs";
import { send, fail } from "./http.mjs";
import { userFor } from "./accounts.mjs";
import { EDIT, isLive } from "./formats.mjs";
import { BY_ID, STYLE } from "./characters.mjs";
import { kitOf, missing, REFUSED, uploadExists } from "./brandkit.mjs";
import { eligible, formatOf } from "./match.mjs";
import { fill, endCardLines, beatPlan, unnamed, lookOf } from "./edit.mjs";
import * as studio from "./studio.mjs";
import { count } from "./growth.mjs";

export const MAX_OPEN = 30;          // drafts a company may keep
export const MAX_BOARDS = 300;       // boards a company may have in all
const STILL = /^img\/[a-f0-9]{20}\.png$/;
// Words a shot may not ask for. The format and the character rules keep the rest in line.
const BANNED = /\b(blood|bloody|gore|gory|nude|naked|nsfw|sex|sexy|kill|killing|murder|gun|guns|pistol|rifle|knife|knives|sword fight|cigarette|smoking|vape|alcohol|beer|whisky|whiskey|wine|vodka|rum|drunk|drugs?|cocaine|weed)\b/i;

const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const boards = () => (store.get().boards ||= {});
// A failed render leaves its board editable, so it can be fixed and approved again.
const editable = b => b.status === "draft" || b.status === "failed";
const mine = org => Object.values(boards()).filter(b => b.org === org);
function me(req) { const u = userFor(req); if (!u) throw fail(401, "signed_out", "Sign in with your work email first."); return u; }
function own(req, id) {
  const u = me(req), b = boards()[id];
  if (!b || b.org !== u.org) throw fail(404, "not_found", "No such storyboard.");
  return { u, b };
}

// The picture for one shot's storyboard still: the character's own art style, the format's look.
export function stillPrompt(b, s) {
  const c = BY_ID[b.who] || { name: b.who, look: "", style: "cinematic" };
  // No character name: it pulls the image model toward film versions of the character (edit.mjs).
  const who = lookOf(c) || "the character";
  const does = unnamed(fill(s.does, { character: who, product: `the ${b.product.name}`, her: c.her }), c, who);
  return `Vertical film still, ${s.camera}. ${does}.${s.product ? ` The product is a ${b.brand} ${b.product.name}, clearly visible.` : ""} ${b.look}. An original face, not any real actor. ${STYLE[c.style] || STYLE.cinematic}`.slice(0, 1900);
}

function episodeNumber(org, format, who) {
  return mine(org).filter(x => x.format === format && x.who === who && x.episodeNo).reduce((n, x) => Math.max(n, x.episodeNo), 0) + 1;
}
function titleOf(f, c, n) {
  const t = (f.kind === "series" && f.episodeName ? f.episodeName : f.name).replace("{name}", c.name).replace("{n}", String(n || 1));
  return t;
}

// Keeps a board in step with its render.
function sync(b) {
  if (!b.reel) return b;
  const r = studio.reelOf(b.reel);
  if (!r) return b;
  if (r.status === "cancelled") { b.status = "draft"; b.reel = ""; delete b.episodeNo; delete b.episode; b.notice = r.message; }
  else if (r.status !== b.status) { b.status = r.status; if (r.status === "failed") b.notice = r.message; }
  return b;
}
studio.onEditDone(j => { const b = boards()[j.spec.board]; if (b) { sync(b); b.updatedAt = new Date().toISOString(); store.save(); } });

export function view(b) {
  sync(b);
  const reel = b.reel ? studio.reelOf(b.reel) : null, f = EDIT[b.format];
  return { id: b.id, status: b.status, title: b.title, format: b.format, kind: b.kind, formatName: f?.name || b.title, who: b.who, character: BY_ID[b.who]?.name || b.who,
    product: b.product, brand: b.brand, riddle: b.riddle || "", needsRiddle: !!f?.needsRiddle, episode: b.episode || "",
    shots: b.shots.map((s, i) => ({ i, beats: s.beats, camera: s.camera, does: s.does, product: !!s.product, still: s.still || "", stillPrompt: stillPrompt(b, s), from: b.plan.cuts[i]?.from ?? 0, seconds: b.plan.cuts[i]?.seconds ?? 0 })),
    endCard: b.endCard, cue: b.cue, caption: b.caption, seconds: b.plan.total, notice: b.notice || "",
    reel: reel ? { id: reel.id, status: reel.status, minutesLeft: reel.minutesLeft, position: reel.position, progress: reel.progress, video: reel.video, poster: reel.poster, message: reel.message, cancellable: reel.cancellable } : null,
    createdAt: b.createdAt, updatedAt: b.updatedAt, approvedAt: b.approvedAt || null };
}

// Builds a draft. Throws a 4xx with a message the page shows.
export function draft(user, body) {
  const f = EDIT[clean(body.format, 60)];
  if (!f) throw fail(400, "invalid_format", "Pick a format from this week's board.");
  if (!isLive(f)) throw fail(410, "format_expired", "That format has left the board. Pick one from this week's board.");
  const kit = kitOf(user.org);
  const gaps = kit ? missing(kit) : ["brand name", "category", "one product"];
  if (gaps.length) throw fail(409, "kit_incomplete", `Finish your brand kit first: add ${gaps.join(", ")}.`);
  if (REFUSED.includes(kit.category)) throw fail(400, "refused_category", `Kirdaar doesn't make ads for ${kit.category.toLowerCase()}.`);
  const c = BY_ID[clean(body.who, 40)];
  if (!c) throw fail(400, "invalid_character", "Pick a character.");
  if (!eligible(c, { category: kit.category, format: formatOf(f.id) })) {
    if ((c.blocked || []).includes(kit.category)) throw fail(400, "character_blocked", `${c.name} can't appear in ${kit.category.toLowerCase()} ads.`);
    if (c.paused) throw fail(400, "character_paused", `${c.name} is paused.`);
    throw fail(400, "character_style", `${c.name}'s art doesn't suit this format's look. Pick one of the suggested characters.`);
  }
  const product = kit.products.find(p => p.id === clean(body.product, 20)) || (kit.products.length === 1 ? kit.products[0] : null);
  if (!product) throw fail(400, "invalid_product", "Pick one of your products.");
  const all = mine(user.org);
  if (all.length >= MAX_BOARDS) throw fail(429, "too_many_boards", `You have ${MAX_BOARDS} storyboards. Delete some you no longer need.`);
  if (all.filter(editable).length >= MAX_OPEN) throw fail(429, "too_many_drafts", `You have ${MAX_OPEN} drafts open. Approve or delete some first.`);
  const riddle = clean(body.riddle, 90);
  if (riddle && BANNED.test(riddle)) throw fail(400, "not_allowed", "The riddle asks for something Kirdaar can't show.");
  const n = f.kind === "series" ? episodeNumber(user.org, f.id, c.id) : 0;
  const ctx = { character: c.name, product: `the ${product.name}`, brand: kit.name, name: c.name, n, her: c.her };
  const b = {
    id: "B" + crypto.randomBytes(6).toString("hex").toUpperCase(), org: user.org, email: user.email, status: "draft",
    format: f.id, kind: f.kind, who: c.id, title: titleOf(f, c, n), brand: kit.name, product: { id: product.id, name: product.name, photo: product.photo || "" },
    // Shots are kept as the plain sentences people read and edit; the prompts tie the names to the pictures.
    look: f.look, riddle, shots: f.shots.map(s => ({ beats: s.beats, camera: s.camera, does: fill(s.does, { character: c.name, product: `the ${product.name}`, her: c.her }), product: !!s.product, still: "" })),
    endCardTemplate: f.endCard, caption: fill(f.caption, ctx), cue: { name: f.audio.name, bpm: f.audio.bpm, startAt: f.audio.startAt, note: f.audio.note },
    seed: crypto.randomInt(0, 1000), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  return finish(b);
}
// Derived parts: the cut and the end card follow the shots and the riddle.
function finish(b) {
  const c = BY_ID[b.who];
  b.plan = beatPlan(b.shots, b.cue.bpm);
  b.endCard = endCardLines(b.endCardTemplate, { brand: b.brand, name: c?.name, n: b.episodeNo || 1, episode: b.episode || b.title, riddle: b.riddle || "What am I?" });
  return b;
}

function list({ req, res }) {
  const u = me(req);
  const items = mine(u.org).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100).map(view);
  return send(res, 200, { boards: items });
}
function create({ req, res, body }) {
  const u = me(req);
  const b = draft(u, body);
  boards()[b.id] = b; store.save();
  count("board_create");
  return send(res, 201, { board: view(b) });
}
function get({ req, res, params }) { const { b } = own(req, params.id); return send(res, 200, { board: view(b) }); }

function patch({ req, res, params, body }) {
  const { b } = own(req, params.id);
  sync(b);
  if (!editable(b)) throw fail(409, "not_draft", b.status === "done" ? "This one is finished. Copy it to make changes." : "It's in the queue. Cancel it to make changes.");
  if (body.shots !== undefined) {
    if (!Array.isArray(body.shots) || body.shots.length !== b.shots.length) throw fail(400, "invalid_request", `Send all ${b.shots.length} shots; the number of shots is fixed by the format's cut.`);
    const next = body.shots.map((s, i) => {
      const does = s?.does === undefined ? b.shots[i].does : clean(s.does, 220);
      if (does.length < 8) throw fail(400, "invalid_shot", `Shot ${i + 1} needs a description of what we see.`);
      if (BANNED.test(does)) throw fail(400, "not_allowed", `Shot ${i + 1} asks for something Kirdaar can't show.`);
      let still = s?.still === undefined ? b.shots[i].still : String(s.still || "");
      if (still && !STILL.test(still)) throw fail(400, "invalid_still", `The still for shot ${i + 1} isn't one of ours.`);
      if (does !== b.shots[i].does && s?.still === undefined) still = "";        // the old still no longer shows this shot
      return { ...b.shots[i], does, still };
    });
    b.shots = next;
  }
  if (body.riddle !== undefined) {
    const r = clean(body.riddle, 90);
    if (r && BANNED.test(r)) throw fail(400, "not_allowed", "The riddle asks for something Kirdaar can't show.");
    b.riddle = r;
  }
  if (body.caption !== undefined) b.caption = clean(body.caption, 300);
  delete b.notice;
  b.updatedAt = new Date().toISOString();
  finish(b); store.save();
  return send(res, 200, { board: view(b) });
}

async function approve({ req, res, params }) {
  const { u, b } = own(req, params.id);
  sync(b);
  if (!editable(b)) throw fail(409, "not_draft", b.status === "done" ? "This one is already made." : "It's already in the queue.");
  const f = EDIT[b.format];
  if (f?.needsRiddle && !b.riddle) throw fail(400, "needs_riddle", "Write the riddle for the last card first.");
  const kit = kitOf(u.org);
  const product = kit?.products.find(p => p.id === b.product.id);
  if (!product) throw fail(409, "product_gone", `“${b.product.name}” is no longer in your brand kit. Copy this storyboard and pick another product.`);
  // The kit may have a newer photo or name for the product since the draft.
  b.product = { id: product.id, name: product.name, photo: product.photo && uploadExists(product.photo) ? product.photo : "" };
  b.brand = kit.name;
  if (b.kind === "series") { b.episodeNo = episodeNumber(u.org, b.format, b.who); b.title = titleOf(f || { kind: "series", episodeName: b.title, name: b.title }, BY_ID[b.who], b.episodeNo); b.episode = b.title; b.caption = b.caption.replace(/Part \d+/g, "Part " + b.episodeNo); }
  finish(b);
  const r = await studio.createEdit(u, b);
  if (!r.ok) { if (b.kind === "series") { delete b.episodeNo; delete b.episode; } throw fail(r.status, r.code, r.message); }
  b.status = r.reel.status; b.reel = r.reel.id; b.approvedAt = new Date().toISOString(); b.updatedAt = b.approvedAt; delete b.notice;
  store.save();
  count("board_approve");
  return send(res, 202, { board: view(b) });
}

function cancel({ req, res, params }) {
  const { u, b } = own(req, params.id);
  if (!b.reel) throw fail(409, "not_queued", "It isn't in the queue.");
  const r = studio.cancelReel(u.org, b.reel);
  if (!r.ok) throw fail(r.status, r.code, r.message);
  sync(b); b.updatedAt = new Date().toISOString(); store.save();
  return send(res, 200, { board: view(b) });
}

function copy({ req, res, params }) {
  const { u, b } = own(req, params.id);
  const n = draft(u, { format: b.format, who: b.who, product: b.product.id, riddle: b.riddle });
  n.shots = n.shots.map((s, i) => ({ ...s, does: b.shots[i]?.does || s.does, still: b.shots[i]?.still || "" }));
  n.caption = b.kind === "series" ? n.caption : b.caption;
  finish(n);
  boards()[n.id] = n; store.save();
  return send(res, 201, { board: view(n) });
}

function remove({ req, res, params }) {
  const { b } = own(req, params.id);
  sync(b);
  if (b.status === "queued" || b.status === "rendering") throw fail(409, "in_queue", "Cancel it before deleting; a render that has started has to finish.");
  delete boards()[b.id]; store.save();
  return send(res, 200, { ok: true });
}

function queue({ res }) {
  const s = studio.queueState();
  return send(res, 200, s, { "cache-control": "no-store" });
}

export const routes = [
  ["GET", "/api/boards", list], ["POST", "/api/boards", create],
  ["GET", "/api/boards/:id", get], ["PATCH", "/api/boards/:id", patch], ["DELETE", "/api/boards/:id", remove],
  ["POST", "/api/boards/:id/approve", approve], ["POST", "/api/boards/:id/cancel", cancel], ["POST", "/api/boards/:id/copy", copy],
  ["GET", "/api/queue", queue]
];
