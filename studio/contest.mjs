// Cast a Legend: the weekly creator contest (design: docs/superpowers/specs/2026-12-04-cast-a-legend-contest-design.md).
// Every entry is the entrant's own wallet-paid reel from the round; the pool is 40% of contributing entry spend plus
// any rollover, paid in prize credits (contestmath.mjs proves the house keeps >= 12.5%). No luck anywhere: the owner
// shortlists up to 10 and the group votes. Hidden until the owner opens a round on the desk.
//   GET  /api/contest            public: {open:false} | {open:true, round:{id, closesAt}, poolInr, rolloverInr, entries, shares, wall}
//   GET  /api/contest/mine       signed in: {reels:[{id, who, character, poster, finishedAt, spendInr}]} that can be entered now
//   POST /api/contest/enter      signed in: {jobId, postUrl, handle, adult, labelled, rules} -> 201 {entry, poolInr}
//   GET  /api/admin/contest      admin: {rounds:[...newest first, with entries and pool numbers]}
//   POST /api/admin/contest      admin: {action: open | close | shortlist {entryId, on} | winner {entryId} | payout}
// Kept in DATA_DIR/contest.json {rounds, entries, meta:{rolloverPaise}}; every change is flushed before the call returns.
import { send, fail, sameText } from "./http.mjs";
import { userFor, take } from "./accounts.mjs";
import { jsonFile } from "./jsonfile.mjs";
import { CHARACTERS } from "./characters.mjs";
import * as wallet from "./wallet.mjs";
import { contributions, poolOf, split } from "./contestmath.mjs";

const IST = 5.5 * 3600e3, DAY = 86400e3, SHORTLIST_MAX = 10, WALL_MAX = 50;
const HOSTS = ["instagram.com", "youtube.com", "youtu.be", "x.com", "twitter.com", "facebook.com", "fb.watch", "linkedin.com", "tiktok.com", "threads.net"];
const NAMES = Object.fromEntries(CHARACTERS.map(c => [c.id, c.name]));

const file = jsonFile("contest.json", () => ({ rounds: {}, entries: {}, meta: { rolloverPaise: 0 } }));
const db = () => { try { return file.db(); } catch (e) { console.error("contest: !!! contest.json unusable:", e.message); throw fail(500, "contest_unreadable", "The contest is unavailable right now."); } };
function transact(fn) {
  const before = JSON.stringify(db());
  const out = fn();
  try { file.flush(); }
  catch (e) { file.replace(JSON.parse(before)); console.error("contest: could not save contest.json:", e.message); throw fail(500, "contest_write_failed", "That couldn't be saved. Try again."); }
  cache = null;
  return out;
}
export function resetContest(dir) { cache = null; return file.reset(dir); }
export const rolloverPaise = () => db().meta.rolloverPaise || 0;

// Test seams: the clock, and where reels come from (studio.mjs by default, loaded on first use).
let clock = () => Date.now();
export const setClock = fn => { clock = fn; cache = null; };
let source = null;
export const setReelSource = s => { source = s; };
const reels = async () => source ||= await import("./studio.mjs").then(m => ({ reelOf: m.jobOf, reelsOf: m.jobsOf }));

// The IST week containing `ms`: Monday 00:00 IST to Sunday 23:59:59.999 IST, named by its ISO week ("2026-W50").
export function weekOf(ms) {
  const d = new Date(ms + IST), dow = (d.getUTCDay() + 6) % 7;
  const mondayIst = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow);
  // ISO 8601: a week belongs to the year of its Thursday and is numbered by that Thursday's day of the year.
  const thu = new Date(mondayIst + 3 * DAY), y = thu.getUTCFullYear();
  const week = 1 + Math.floor((thu - Date.UTC(y, 0, 1)) / DAY / 7);
  return { id: `${y}-W${String(week).padStart(2, "0")}`, opensAt: mondayIst - IST, closesAt: mondayIst - IST + 7 * DAY - 1 };
}

const rounds = () => Object.values(db().rounds).sort((a, b) => b.opensAt - a.opensAt);
const openRound = () => rounds().find(r => r.status === "open") || null;
const entriesOf = id => Object.values(db().entries).filter(e => e.round === id).sort((a, b) => a.at - b.at);
const rupees = p => Math.round(p) / 100;

// The pool numbers of a round: frozen once closed, computed from the ledger while open.
function poolNumbers(r) {
  if (r.frozen) return r.frozen;
  const earlier = rounds().filter(x => x.opensAt < r.opensAt && x.frozen);
  const prior = {}, priorSpend = {};
  for (const x of earlier) {
    for (const [o, p] of Object.entries(x.frozen.contributions)) prior[o] = (prior[o] || 0) + p;
    for (const e of entriesOf(x.id)) priorSpend[e.org] = (priorSpend[e.org] || 0) + e.spendPaise;
  }
  const es = entriesOf(r.id), comps = Object.fromEntries([...new Set(es.map(e => e.org))].map(o => [o, wallet.compsOf(o)]));
  const c = contributions(es.map(e => ({ org: e.org, spendPaise: e.spendPaise })), comps, prior, priorSpend);
  const basePaise = Object.values(c).reduce((n, x) => n + x, 0), rolloverInPaise = rolloverPaise();
  return { basePaise, rolloverInPaise, poolPaise: poolOf(basePaise, rolloverInPaise), contributions: c };
}

// ---- public
let cache = null;   // {at, body}: the public state for 10 s, so polling pages don't rescan the ledger each time
function publicState() {
  const r = openRound();
  if (!r || clock() > r.closesAt + 7 * DAY) return { open: false };
  if (cache && clock() - cache.at < 10e3) return cache.body;
  const n = poolNumbers(r), es = entriesOf(r.id);
  const body = { open: true, round: { id: r.id, closesAt: r.closesAt, closed: clock() > r.closesAt }, poolInr: rupees(n.poolPaise), rolloverInr: rupees(n.rolloverInPaise),
    entries: es.length, shares: { winnerPct: 20, shortlistPct: 20 },
    wall: es.slice(-WALL_MAX).reverse().map(e => ({ character: e.character, handle: e.handle, postUrl: e.postUrl, poster: e.poster })) };
  cache = { at: clock(), body };
  return body;
}

function signedIn(req) { const u = userFor(req); if (!u) throw fail(401, "signed_out", "Sign in to enter."); return u; }
const inRound = (j, r) => j && j.status === "done" && Number.isFinite(j.finishedAt) && j.finishedAt >= r.opensAt && j.finishedAt <= r.closesAt;
const entered = jobId => Object.values(db().entries).some(e => e.jobId === jobId);

async function getMine({ req, res }) {
  const u = signedIn(req), r = openRound();
  if (!r || clock() > r.closesAt) return send(res, 200, { reels: [] });
  const list = (await reels()).reelsOf(u.org).filter(j => inRound(j, r) && !entered(j.id))
    .map(j => ({ id: j.id, who: j.spec?.who || "", character: NAMES[j.spec?.who] || "", poster: j.result?.poster || "", finishedAt: j.finishedAt, spendInr: rupees(wallet.jobSpendPaise(j.id)) }))
    .filter(x => x.spendInr > 0).sort((a, b) => b.finishedAt - a.finishedAt);
  return send(res, 200, { reels: list });
}

function linkOK(s) {
  let u; try { u = new URL(String(s || "")); } catch { return false; }
  const h = u.hostname.toLowerCase();
  return u.protocol === "https:" && HOSTS.some(x => h === x || h.endsWith("." + x));
}
async function postEnter({ req, res, body }) {
  const u = signedIn(req), r = openRound();
  if (!r || clock() > r.closesAt) throw fail(409, "round_closed", "This round has closed. Enter your reel in the next round.");
  if (!take("contest:" + u.email, 20)) throw fail(429, "rate_limited", "Too many entries this hour. Try again later.");
  const jobId = String(body.jobId || "").slice(0, 40), j = (await reels()).reelOf(jobId);
  if (!j || j.org !== u.org) throw fail(404, "not_found", "That reel isn't one of yours.");
  if (!inRound(j, r)) throw fail(400, "not_this_round", "Enter a reel that finished during this round.");
  const spendPaise = wallet.jobSpendPaise(j.id);
  if (spendPaise <= 0) throw fail(400, "not_paid", "Only reels paid from your wallet can be entered.");
  if (!linkOK(body.postUrl)) throw fail(400, "bad_link", "Paste the https link to your public post on Instagram, YouTube, X, Facebook, LinkedIn, TikTok or Threads.");
  const handle = String(body.handle || "").trim();
  if (!handle || handle.length > 60) throw fail(400, "invalid_request", "Give your handle, up to 60 characters.");
  if (body.adult !== true || body.labelled !== true || body.rules !== true) throw fail(400, "boxes", "Tick all three boxes to enter.");
  if (entered(j.id)) throw fail(409, "already_entered", "That reel is already entered.");
  const entry = transact(() => {
    let id; do id = "E" + Math.random().toString(36).slice(2, 10).toUpperCase(); while (db().entries[id]);
    return db().entries[id] = { id, round: r.id, org: u.org, email: u.email, jobId: j.id, postUrl: new URL(body.postUrl).href, handle, at: clock(), spendPaise,
      character: NAMES[j.spec?.who] || "", poster: j.result?.poster || "" };
  });
  return send(res, 201, { entry: { id: entry.id, round: entry.round, jobId: entry.jobId, handle: entry.handle, postUrl: entry.postUrl }, poolInr: rupees(poolNumbers(r).poolPaise) });
}

// ---- admin
function admin(req) {
  const token = process.env.ROSTER_ADMIN_TOKEN, given = req.headers["x-roster-admin"];
  if (!token || typeof given !== "string" || !sameText(given, token)) throw fail(403, "forbidden", "Admin token required.");
}
function roundView(r) {
  const n = poolNumbers(r), es = entriesOf(r.id);
  const handles = {};
  for (const e of es) { const k = e.handle.toLowerCase().replace(/^@/, ""); (handles[k] ||= new Set()).add(e.org); }
  const orgOf = id => db().entries[id]?.org;
  return { id: r.id, status: r.status, opensAt: r.opensAt, closesAt: r.closesAt, frozen: !!r.frozen,
    basePaise: n.basePaise, poolInr: rupees(n.poolPaise), rolloverInInr: rupees(n.rolloverInPaise), shortlist: r.shortlist, winner: r.winner,
    preview: r.frozen ? split(n.poolPaise, orgOf(r.winner), r.shortlist.map(orgOf)) : null, payout: r.payout || null,
    entries: es.map(e => ({ id: e.id, org: e.org, email: e.email, handle: e.handle, postUrl: e.postUrl, jobId: e.jobId, character: e.character, poster: e.poster,
      spendInr: rupees(e.spendPaise), at: e.at, shortlisted: r.shortlist.includes(e.id), dupHandle: handles[e.handle.toLowerCase().replace(/^@/, "")].size > 1 })) };
}
function adminGet({ req, res }) { admin(req); return send(res, 200, { rounds: rounds().map(roundView) }); }

function adminPost({ req, res, body }) {
  admin(req);
  const a = body.action;
  if (a === "open") {
    if (openRound()) throw fail(409, "round_open", "A round is already open. Close it first.");
    const wk = weekOf(clock());
    if (db().rounds[wk.id]) throw fail(409, "round_exists", "This week's round has already run.");
    transact(() => { db().rounds[wk.id] = { ...wk, status: "open", shortlist: [], winner: null }; });
    return send(res, 200, roundView(db().rounds[wk.id]));
  }
  // The next round can open while the last one is still being judged (the spec: open Monday, pay Tuesday to Thursday),
  // so each action names its round: close the open one; shortlist and winner act on the entry's own round; payout
  // takes {roundId}, by default the oldest round that is closed and not paid.
  if (a === "close") {
    const r = openRound();
    if (!r) throw fail(409, "not_open", "No round is open.");
    transact(() => { r.frozen = poolNumbers(r); r.status = "closed"; r.closedAt = clock(); db().meta.rolloverPaise = 0; });
    return send(res, 200, roundView(r));
  }
  if (a === "shortlist" || a === "winner") {
    const id = String(body.entryId || ""), e = Object.hasOwn(db().entries, id) ? db().entries[id] : null, r = e && db().rounds[e.round];
    if (!e || !r) throw fail(404, "not_found", "No such entry.");
    if (r.status !== "closed") throw fail(409, "not_closed", r.status === "paid" ? "This round is paid out." : "Close the round first.");
    if (a === "shortlist") {
      const on = body.on === true;
      if (on && !r.shortlist.includes(e.id) && r.shortlist.length >= SHORTLIST_MAX) throw fail(409, "shortlist_full", `The shortlist holds ${SHORTLIST_MAX}.`);
      transact(() => { r.shortlist = on ? [...new Set([...r.shortlist, e.id])] : r.shortlist.filter(x => x !== e.id); if (!on && r.winner === e.id) r.winner = null; });
    } else {
      if (!r.shortlist.includes(e.id)) throw fail(409, "not_shortlisted", "Shortlist the entry before making it the winner.");
      transact(() => { r.winner = e.id; });
    }
    return send(res, 200, roundView(r));
  }
  if (a === "payout") {
    const rid = body.roundId === undefined || body.roundId === null || body.roundId === "" ? null : String(body.roundId);
    const r = rid ? (Object.hasOwn(db().rounds, rid) ? db().rounds[rid] : null) : [...rounds()].reverse().find(x => x.status === "closed") || rounds().find(x => x.status === "paid") || null;   // paid: a repeat click gets the same payout
    if (!r) throw fail(404, "no_round", rid ? "No such round." : "No round is waiting to be paid out.");
    if (r.payout) return send(res, 200, { payout: r.payout });
    if (r.status !== "closed" || !r.frozen) throw fail(409, "not_closed", "Close the round first.");
    // No winner: the whole pool rolls over, but only when the desk says so explicitly.
    if (!r.winner && body.noWinner !== true) throw fail(409, "no_winner", "Pick the winner first, or roll the whole pool over to the next round.");
    const orgOf = id => db().entries[id].org;
    const out = r.winner ? split(r.frozen.poolPaise, orgOf(r.winner), r.shortlist.map(orgOf)) : split(r.frozen.poolPaise, null, []);
    // Each grant is keyed by (org, round), so a payout cut short by a crash pays only the rest when clicked again.
    for (const p of out.payees) if (p.paise > 0) wallet.grantComp(p.org, p.paise / 100, { by: "admin", reason: "contest " + p.role, round: r.id, pool: true, once: true });
    const payout = { payees: out.payees, rolloverOutPaise: out.rolloverPaise, at: clock() };
    transact(() => { r.payout = payout; r.status = "paid"; db().meta.rolloverPaise = (db().meta.rolloverPaise || 0) + out.rolloverPaise; });
    return send(res, 200, { payout });
  }
  throw fail(400, "invalid_request", "Unknown action.");
}

function getContest({ res }) { return send(res, 200, publicState()); }

export const routes = [
  ["GET", "/api/contest", getContest],
  ["GET", "/api/contest/mine", getMine],
  ["POST", "/api/contest/enter", postEnter],
  ["GET", "/api/admin/contest", adminGet],
  ["POST", "/api/admin/contest", adminPost]
];
