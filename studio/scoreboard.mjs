// The scoreboard: what each piece did once it was posted, next to the format and character that made it.
// A head of growth reports these numbers upward, so they are the brand's own, typed in or pasted from
// Instagram or YouTube Studio. We do not scrape anyone's account. Ads keep their own measured lift on
// the campaign page; the scoreboard shows the verdicts beside the organic numbers.
//
//   GET    /api/posts                         {posts, summary}
//   POST   /api/posts {url, title?, reel?, format?, who?, postedAt?, numbers?}
//   PATCH  /api/posts/:id {title?, postedAt?, format?, who?}
//   POST   /api/posts/:id/numbers {at?, views, likes, comments, shares, saves}   one snapshot per day; the same day replaces
//   DELETE /api/posts/:id
import crypto from "node:crypto";
import * as store from "./store.mjs";
import { send, fail } from "./http.mjs";
import { userFor } from "./accounts.mjs";
import { BY_ID } from "./characters.mjs";
import { EDIT } from "./formats.mjs";
import { TREND } from "./trends.mjs";
import { reportOf } from "./liftreport.mjs";
import * as studio from "./studio.mjs";
import { count } from "./growth.mjs";

export const MAX_POSTS = 500, MAX_SNAPSHOTS = 120, MAX_NUMBER = 1e10;
export const METRICS = ["views", "likes", "comments", "shares", "saves"];
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const today = (ms = Date.now()) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);
const posts = () => (store.get().posts ||= {});
function me(req) { const u = userFor(req); if (!u) throw fail(401, "signed_out", "Sign in with your work email first."); return u; }

// Which platform a link is on, and one address per post however it was copied (share links, tracking tags, m.).
export function parsePostUrl(raw) {
  let s = clean(raw, 500);
  if (!s) throw fail(400, "invalid_url", "Paste the link to the post.");
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  let u;
  try { u = new URL(s); } catch { throw fail(400, "invalid_url", "That link doesn't look right."); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".")) throw fail(400, "invalid_url", "That link doesn't look right.");
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  let platform = "other", canonical = host + "/" + parts.join("/");
  if (host === "instagram.com") {
    platform = "instagram";
    const i = parts.findIndex(p => ["reel", "reels", "p", "tv"].includes(p));
    if (i < 0 || !parts[i + 1]) throw fail(400, "invalid_url", "Paste the link to the reel or post itself, not the profile.");
    canonical = "instagram.com/reel/" + parts[i + 1];
  } else if (host === "youtube.com" || host === "youtu.be" || host === "music.youtube.com") {
    platform = "youtube";
    const id = host === "youtu.be" ? parts[0] : parts[0] === "shorts" || parts[0] === "live" ? parts[1] : u.searchParams.get("v");
    if (!id || !/^[A-Za-z0-9_-]{6,20}$/.test(id)) throw fail(400, "invalid_url", "Paste the link to the video or Short itself, not the channel.");
    canonical = "youtube.com/watch?v=" + id;
  } else if (host === "facebook.com" || host === "fb.watch") platform = "facebook";
  else if (host === "x.com" || host === "twitter.com") { platform = "x"; canonical = "x.com/" + parts.join("/"); }
  else if (host === "linkedin.com") platform = "linkedin";
  return { platform, canonical: canonical.replace(/\/$/, ""), url: u.origin + u.pathname + (platform === "youtube" && u.searchParams.get("v") ? "?v=" + u.searchParams.get("v") : "") };
}

function isoDay(raw, fallback, what) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const s = clean(raw, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + "T00:00:00Z")) || new Date(s + "T00:00:00Z").toISOString().slice(0, 10) !== s) throw fail(400, "invalid_date", `The ${what} date isn't a real date.`);
  if (s > today(Date.now() + 86400e3)) throw fail(400, "invalid_date", `The ${what} date is in the future.`);
  if (s < "2020-01-01") throw fail(400, "invalid_date", `The ${what} date is too far back.`);
  return s;
}

export function numbers(body) {
  const n = {};
  let any = false;
  for (const k of METRICS) {
    const v = body?.[k];
    if (v === undefined || v === null || v === "") { n[k] = null; continue; }
    const x = typeof v === "string" ? Number(v.replace(/[,\s_]/g, "")) : Number(v);
    if (!Number.isFinite(x) || x < 0 || !Number.isInteger(x)) throw fail(400, "invalid_number", `${k[0].toUpperCase() + k.slice(1)} must be a whole number, 0 or more.`);
    if (x > MAX_NUMBER) throw fail(400, "invalid_number", `${k[0].toUpperCase() + k.slice(1)} is larger than any post has had.`);
    n[k] = x; any = true;
  }
  if (!any) throw fail(400, "invalid_number", "Enter at least one number.");
  if (n.views === null) throw fail(400, "invalid_number", "Enter the views (plays).");
  return n;
}

// Rates are per view; a post whose likes or shares are above its views is flagged, since that is a typo far more often than real.
export function stats(p) {
  const last = p.snapshots[p.snapshots.length - 1] || null;
  if (!last) return { latest: null, engagement: null, shareRate: null, check: false };
  const v = last.views || 0, inter = ["likes", "comments", "shares", "saves"].reduce((n, k) => n + (last[k] || 0), 0);
  return { latest: last, engagement: v ? +(inter / v).toFixed(4) : null, shareRate: v && last.shares != null ? +(last.shares / v).toFixed(4) : null,
    check: ["likes", "shares", "saves", "comments"].some(k => (last[k] || 0) > v) };
}
const median = xs => { const s = xs.filter(x => x != null).sort((a, b) => a - b); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Views gained in the last 7 days: latest minus the last snapshot from before the window (0 for a newer post).
export function viewsSince(p, fromDay) {
  if (!p.snapshots.length) return 0;
  const latest = p.snapshots[p.snapshots.length - 1].views || 0;
  if (p.postedAt >= fromDay) return latest;
  const before = [...p.snapshots].reverse().find(s => s.at < fromDay);
  return before ? Math.max(0, latest - (before.views || 0)) : 0;
}

export function summary(list, campaigns = [], now = Date.now()) {
  const week = today(now - 6 * 86400e3), month = today(now - 29 * 86400e3);
  const rows = list.map(p => ({ p, s: stats(p) }));
  const group = key => {
    const m = new Map();
    for (const r of rows) { const k = r.p[key]; if (!k) continue; const g = m.get(k) || []; g.push(r); m.set(k, g); }
    return [...m.entries()].map(([k, g]) => ({ id: k, name: key === "who" ? BY_ID[k]?.name || k : formatName(k), posts: g.length, medianViews: median(g.map(r => r.s.latest?.views)), medianEngagement: median(g.map(r => r.s.engagement)) }))
      .sort((a, b) => (b.medianViews ?? -1) - (a.medianViews ?? -1));
  };
  const best = rows.filter(r => r.p.postedAt >= month && r.s.latest).sort((a, b) => b.s.latest.views - a.s.latest.views)[0];
  const verdicts = campaigns.map(c => { try { return reportOf(c).verdict.state; } catch { return "running"; } });
  return {
    posts: list.length, views: rows.reduce((n, r) => n + (r.s.latest?.views || 0), 0), views7d: list.reduce((n, p) => n + viewsSince(p, week), 0),
    medianEngagement: median(rows.map(r => r.s.engagement)), needsNumbers: rows.filter(r => !r.s.latest || r.s.latest.at < today(now - 6 * 86400e3)).length,
    bestThisMonth: best ? { id: best.p.id, title: best.p.title, views: best.s.latest.views, platform: best.p.platform } : null,
    byFormat: group("format"), byCharacter: group("who"),
    ads: { campaigns: campaigns.length, won: verdicts.filter(v => v === "won").length, lost: verdicts.filter(v => v === "lost").length, running: verdicts.filter(v => v !== "won" && v !== "lost").length }
  };
}
function formatName(id) {
  if (EDIT[id]) return EDIT[id].name.replace("{name}", "a legend");
  const t = String(id).replace(/^ad:/, "");
  return TREND[t]?.name || id;
}

function view(p) { return { ...p, ...stats(p), formatName: p.format ? formatName(p.format) : "", character: p.who ? BY_ID[p.who]?.name || p.who : "" }; }
function ownPost(req, id) { const u = me(req), p = posts()[id]; if (!p || p.org !== u.org) throw fail(404, "not_found", "No such post."); return { u, p }; }

function fields(body, p, org) {
  if (body.title !== undefined) p.title = clean(body.title, 120);
  if (body.format !== undefined) { const f = clean(body.format, 60); if (f && !EDIT[f] && !TREND[f.replace(/^ad:/, "")]) throw fail(400, "invalid_format", "Unknown format."); p.format = f; }
  if (body.who !== undefined) { const w = clean(body.who, 40); if (w && !BY_ID[w]) throw fail(400, "invalid_character", "Unknown character."); p.who = w; }
  if (body.postedAt !== undefined) p.postedAt = isoDay(body.postedAt, today(), "posted");
  if (body.reel !== undefined) {
    const id = clean(body.reel, 12);
    if (id) {
      const j = studio._jobs.get(id);
      if (!j || j.org !== org) throw fail(400, "invalid_reel", "That video isn't one of yours.");
      p.reel = id;
      if (!p.format) p.format = j.spec.kind === "edit" ? j.spec.format : j.spec.trend ? "ad:" + j.spec.trend : "";
      if (!p.who) p.who = j.spec.who;
      if (!p.title) p.title = j.spec.kind === "edit" ? j.spec.formatName || "" : `${BY_ID[j.spec.who]?.name || ""} × ${j.spec.brand}`;
    } else p.reel = "";
  }
}

function list({ req, res }) {
  const u = me(req);
  const mine = Object.values(posts()).filter(p => p.org === u.org).sort((a, b) => b.postedAt.localeCompare(a.postedAt) || b.createdAt.localeCompare(a.createdAt));
  const campaigns = Object.values(store.get().campaigns || {}).filter(c => c.org === u.org && c.status !== "draft");
  return send(res, 200, { posts: mine.map(view), summary: summary(mine, campaigns) });
}
function create({ req, res, body }) {
  const u = me(req);
  const where = parsePostUrl(body.url);
  const mine = Object.values(posts()).filter(p => p.org === u.org);
  if (mine.length >= MAX_POSTS) throw fail(429, "too_many_posts", `The scoreboard keeps ${MAX_POSTS} posts. Delete old ones first.`);
  if (mine.some(p => p.canonical === where.canonical)) throw fail(409, "duplicate_post", "That post is already on your scoreboard.");
  const p = { id: "P" + crypto.randomBytes(5).toString("hex").toUpperCase(), org: u.org, by: u.email, ...where, title: "", format: "", who: "", reel: "", postedAt: today(), snapshots: [], createdAt: new Date().toISOString() };
  fields(body, p, u.org);
  if (!p.title) p.title = where.platform === "other" ? where.canonical.split("/")[0] : `${where.platform[0].toUpperCase() + where.platform.slice(1)} post`;
  if (body.numbers) addSnapshot(p, body.numbers);
  posts()[p.id] = p; store.save();
  count("post_added");
  return send(res, 201, { post: view(p) });
}
function addSnapshot(p, body) {
  const n = numbers(body), at = isoDay(body.at, today(), "numbers");
  if (at < p.postedAt) throw fail(400, "invalid_date", "Those numbers are dated before the post went up.");
  p.snapshots = p.snapshots.filter(s => s.at !== at);
  p.snapshots.push({ at, ...n });
  p.snapshots.sort((a, b) => a.at.localeCompare(b.at));
  if (p.snapshots.length > MAX_SNAPSHOTS) p.snapshots = p.snapshots.slice(-MAX_SNAPSHOTS);
}
function addNumbers({ req, res, params, body }) {
  const { p } = ownPost(req, params.id);
  addSnapshot(p, body); store.save();
  return send(res, 200, { post: view(p) });
}
function edit({ req, res, params, body }) {
  const { u, p } = ownPost(req, params.id);
  // Work on a copy, so a refused edit changes nothing.
  const next = { ...p };
  fields(body, next, u.org);
  if (next.snapshots.some(s => s.at < next.postedAt)) throw fail(400, "invalid_date", "Some numbers are dated before that day. Check the date.");
  Object.assign(p, next);
  store.save();
  return send(res, 200, { post: view(p) });
}
function remove({ req, res, params }) { const { p } = ownPost(req, params.id); delete posts()[p.id]; store.save(); return send(res, 200, { ok: true }); }

export const routes = [
  ["GET", "/api/posts", list], ["POST", "/api/posts", create],
  ["PATCH", "/api/posts/:id", edit], ["DELETE", "/api/posts/:id", remove],
  ["POST", "/api/posts/:id/numbers", addNumbers]
];
