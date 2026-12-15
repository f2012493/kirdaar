// Growth: what the team needs to see whether Kirdaar is working, and the front door for pilots.
//   POST /api/events {e}                 count one funnel step for today (no cookies, no personal data)
//   POST /api/leads {brand, website, email, category, spend, note}  a free-pilot request; emails the team
//   GET  /api/admin/play-metrics          Kirdaar Play: return rates, funnel, play time, share loop (x-roster-admin)
//   GET  /api/admin/traction             funnel by day, leads, sign-ups, reels, campaigns (x-roster-admin)
// Funnel counts live in stats.json beside the ad counters; leads in db.json.
import crypto from "node:crypto";
import * as store from "./store.mjs";
import { send, fail, sameText, clientIp } from "./http.mjs";
import { isBot, istDate } from "./track.mjs";
import { isFreeMail, mailer } from "./accounts.mjs";
import { countTrend } from "./trends.mjs";
import { cloudSummary } from "./plans.mjs";
import * as playmetrics from "./playmetrics.mjs";

export const STEPS = [
  "castpage_view", "castpage_click",
  "visit", "showreel_play", "sample_play", "make_click", "instant_start", "brand_read", "script_start", "script_done", "render_click", "signin_code", "signin_done",
  "render_start", "render_done", "share_created", "share_view", "launch_open", "campaign_created", "pay_click",
  "pilot_open", "pilot_sent", "trend_pick", "roster_filter", "roster_open", "roster_book", "owners_view", "owner_apply",
  "board_view", "kit_saved", "board_create", "board_approve", "post_added", "dfy_open", "dfy_sent", "drama_view", "drama_start", "drama_written", "drama_approve", "roi_open", "roi_apply", "still_start", "still_done",
  "play_start", "play_done", "play_share", "remix_make", "remix_play", "remix_done", "remix_share",
  "run_start", "run_win", "run_lose", "run_share",
  "game_start", "game_over", "game_level", "game_share", "game_break", "game_load", "game_retry", "game_time", "game_arrive", "game_daily", "game_quit",
  "today_view", "today_reveal", "today_share", "today_play", "today_unlock", "free_view",
  "mcp_init", "mcp_trends", "mcp_find", "mcp_get", "mcp_check", "mcp_book"
];
const STEP = new Set(STEPS);
let jobsView = () => [];
export function setJobsView(fn) { jobsView = fn; }

// Plays of creators' recipes, by day: the basis for creator earnings (recipes.mjs reads this).
export function countRecipe(id, step) {
  const f = (store.get().stats.__recipes ||= {});
  const day = (f[istDate()] ||= {});
  if (!(id in day) && Object.keys(day).length >= 5000) return false;
  const r = (day[id] ||= {});
  r[step] = (r[step] || 0) + 1;
  store.saveStats();
  return true;
}

export function countGame(game, step) {
  const f = (store.get().stats.__games ||= {});
  const day = (f[istDate()] ||= {});
  if (!(game in day) && Object.keys(day).length >= 60) return false;   // a flood of made-up game ids stops here
  const g = (day[game] ||= {});
  g[step] = (g[step] || 0) + 1;
  store.saveStats();
  return true;
}

export function count(step, by = 1) {
  if (!STEP.has(step)) return false;
  const f = (store.get().stats.__funnel ||= {});
  const day = (f[istDate()] ||= {});
  day[step] = (day[step] || 0) + by;
  store.saveStats();
  return true;
}

// Today on Kirdaar (/today/): each device sends one today_view a day with a = days since its first visit.
// Views by that age, per day, give the return rate: day-7 returners over day-0 starters a week earlier.
export function countToday(age) {
  const a = Number(age);
  if (!Number.isInteger(a) || a < 0 || a > 3650) return false;
  const key = a > 30 ? "31+" : String(a);
  const f = (store.get().stats.__today ||= {});
  const day = (f[istDate()] ||= {});
  day[key] = (day[key] || 0) + 1;
  store.saveStats();
  return true;
}

// Character pages (/cast/<id>/) test button wordings from the offers config: views and clicks per wording, per day.
export function countCta(variant, step) {
  const f = (store.get().stats.__castcta ||= {});
  const day = (f[istDate()] ||= {});
  if (!(variant in day) && Object.keys(day).length >= 20) return false;
  const v = (day[variant] ||= {});
  v[step] = (v[step] || 0) + 1;
  store.saveStats();
  return true;
}

function event({ req, res, body }) {
  // Bots and link previews do not count; neither does anything but a known step.
  // A trend pick also counts against that trend, for the Trending tab's ranking.
  if (!isBot(req) && /^castpage_(view|click)$/.test(String(body.e)) && /^[a-z0-9_-]{1,24}$/.test(String(body.v || ""))) countCta(body.v, body.e.slice(9));
  if (!isBot(req) && body.e === "today_view") countToday(body.a);
  if (!isBot(req) && count(String(body.e || "")) && body.e === "trend_pick") countTrend(String(body.trend || ""), "trend_pick");
  // Kirdaar Play games also count per game (play/kit.js sends {e: "game_*", g: "<game id>"}).
  if (!isBot(req) && /^game_/.test(String(body.e)) && STEP.has(body.e) && /^[a-z0-9-]{2,24}$/.test(String(body.g || ""))) { countGame(body.g, body.e); if (/^[a-z0-9]{6,16}$/.test(String(body.r || ""))) countRecipe(body.r, body.e); if (playmetrics.record(store.get().stats, { d: body.d, g: /^[a-z0-9]{1,10}-[a-z]$/.test(String(body.x || "")) ? body.g + "-" + body.x : body.g, step: body.e.slice(5), u: body.u === 1, src: body.src === "share" ? "share" : "", t: body.t }, istDate())) store.saveStats(); }
  res.writeHead(204, { "cache-control": "no-store" }); res.end();
}

// ---- pilot requests
const leadStamps = new Map();
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
async function lead({ req, res, body }) {
  const ip = clientIp(req), now = Date.now();
  const recent = (leadStamps.get(ip) || []).filter(t => now - t < 3600e3);
  if (recent.length >= 5) throw fail(429, "rate_limited", "That's a few requests already. We'll be in touch.");
  leadStamps.set(ip, [...recent, now]);
  const email = clean(body.email, 254).toLowerCase();
  if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/.test(email)) throw fail(400, "invalid_email", "Enter a valid work email.");
  const brand = clean(body.brand, 80);
  if (!brand) throw fail(400, "invalid_request", "Which brand is this for?");
  const domain = email.slice(email.indexOf("@") + 1);
  const l = {
    id: "L" + crypto.randomBytes(5).toString("hex").toUpperCase(), at: new Date().toISOString(),
    brand, website: clean(body.website, 200), email, workEmail: !isFreeMail(domain), name: clean(body.name, 80), role: clean(body.role, 80),
    category: clean(body.category, 60), spend: clean(body.spend, 40), note: clean(body.note, 600), status: "new"
  };
  (store.get().leads ||= {})[l.id] = l;
  store.save();
  count("pilot_sent");
  const m = mailer();
  if (m) {
    const team = process.env.LEADS_TO || process.env.SMTP_USER;
    const lines = [`Brand: ${l.brand}`, `Website: ${l.website || "-"}`, `From: ${l.name || "-"}, ${l.role || "-"} <${l.email}>${l.workEmail ? "" : " (personal address)"}`, `Category: ${l.category || "-"}`, `Monthly ad spend: ${l.spend || "-"}`, `Note: ${l.note || "-"}`, ``, `Lead ${l.id}, ${l.at}`];
    if (team) m.send({ to: team, subject: `New Kirdaar pilot request: ${l.brand}`, text: lines.join("\n") }).catch(e => console.error("growth: lead mail to team failed:", e.message));
    m.send({ to: l.email, subject: "Your Kirdaar pilot request", text: `Thanks for asking about a Kirdaar pilot for ${l.brand}.\n\nWe'll reply within one working day with two character concepts for your product. Each comes with a no-character version, so you can see in your own ad account whether the character beats a generic ad.\n\nIn the meantime you can make a reel yourself at ${process.env.PUBLIC_URL || "Kirdaar"}.\n\nKirdaar · We represent legends. Book one.` }).catch(e => console.error("growth: lead confirmation failed:", e.message));
  }
  return send(res, 201, { ok: true, id: l.id });
}

// ---- the team's view
function admin(req) {
  const token = process.env.ROSTER_ADMIN_TOKEN, given = req.headers["x-roster-admin"];
  if (!token || typeof given !== "string" || !sameText(given, token)) throw fail(403, "forbidden", "Admin token required.");
}
function traction({ req, res }) {
  admin(req);
  const db = store.get(), f = db.stats.__funnel || {};
  const days = Array.from({ length: 30 }, (_, i) => istDate(Date.now() - (29 - i) * 86400e3));
  const byDay = days.map(d => ({ day: d, ...Object.fromEntries(STEPS.map(s => [s, f[d]?.[s] || 0])) }));
  const total = Object.fromEntries(STEPS.map(s => [s, Object.values(f).reduce((n, d) => n + (d[s] || 0), 0)]));
  const users = Object.values(db.users || {}).map(u => ({ email: u.email, org: u.org, createdAt: u.createdAt })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const campaigns = Object.values(db.campaigns || {}).map(c => ({ id: c.id, name: c.name, org: c.org, status: c.status, createdAt: c.createdAt, total: c.order ? db.orders?.[c.order]?.amount : null }));
  const orders = Object.values(db.orders || {});
  const revenue = orders.filter(o => o.status === "paid").reduce((n, o) => n + (o.amount || 0), 0);
  const leads = Object.values(db.leads || {}).sort((a, b) => b.at.localeCompare(a.at));
  // The number to watch: reels finished each week, and how many campaigns actually ran as ads
  // (marked live, or with spend entered from the ad account). Weeks start on Monday, IST.
  const weekOf = iso => { const d = new Date(Date.parse(iso) + 5.5 * 3600e3); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); };
  const ran = c => ["live", "paused", "ended"].includes(c.status) || (c.variants || []).some(v => v.reported?.spend > 0);
  const weeks = Array.from({ length: 8 }, (_, i) => weekOf(new Date(Date.now() - (7 - i) * 7 * 86400e3).toISOString()));
  const north = weeks.map(w => ({ week: w,
    reels: jobsView().filter(r => r.status === "done" && weekOf(r.createdAt) === w).length,
    ranAsAds: Object.values(db.campaigns || {}).filter(c => ran(c) && weekOf(c.createdAt) === w).length }));
  // Today page: starters (age 0) and how many came back on day 1, day 7 and day 30, by start day.
  const td = db.stats.__today || {};
  const today = days.map(d => ({ day: d, starters: td[d]?.["0"] || 0,
    d1: td[istDate(Date.parse(d) + 1 * 86400e3)]?.["1"] || 0,
    d7: td[istDate(Date.parse(d) + 7 * 86400e3)]?.["7"] || 0,
    views: Object.values(td[d] || {}).reduce((n, v) => n + v, 0) }));
  return send(res, 200, { north, today, days: byDay, total, users, leads, reels: jobsView(), campaigns, revenue, cloud: cloudSummary(), orgs: [...new Set(users.map(u => u.org))].length });
}
function leadStatus({ req, res, params, body }) {
  admin(req);
  const l = store.get().leads?.[params.id];
  if (!l) throw fail(404, "not_found", "No such lead.");
  if (!["new", "contacted", "piloting", "won", "lost"].includes(body.status)) throw fail(400, "invalid_request", "Unknown status.");
  l.status = body.status; l.updatedAt = new Date().toISOString();
  store.save();
  return send(res, 200, { lead: l });
}

export const routes = [
  ["POST", "/api/events", event],
  ["POST", "/api/leads", lead],
  ["GET", "/api/admin/traction", traction],
  ["GET", "/api/admin/play-metrics", ({ req, res }) => { admin(req); return send(res, 200, playmetrics.metrics(store.get().stats, istDate())); }],
  ["POST", "/api/admin/leads/:id", leadStatus]
];
