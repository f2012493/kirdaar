// Kirdaar Play: players tell us what to build next. A suggestion box on the home page and on every game's end screen,
// and one poll at a time ("what should we build next?") whose running totals everyone can see.
//   POST /api/play/feedback {text?, pick?, g?, d?, hp} -> {ok, poll?}   anyone; rate-limited; honeypot; no personal data
//        (under /api/play/ because the Netlify front door already proxies that prefix to this server)
//   GET  /api/play/poll                              -> {poll: {id, q, options: [{id, label, votes}]}}
//   GET  /api/admin/feedback                         (x-roster-admin) newest first, with counts by game and by poll option
// Stored in db.feedback {<id>: {...}} (newest MAX kept) and db.polls[<poll id>] = {votes: {<option>: n}, voters: {<device>: <option>}}.
import crypto from "node:crypto";
import * as store from "./store.mjs";
import { send, fail, sameText, clientIp } from "./http.mjs";

// Change POLL.id to start a new poll; the old one's totals stay in db.polls for the record.
export const POLL = {
  id: "next-2026-12",
  q: "What should we build next?",
  options: [
    { id: "pets", label: "Pets that help you in every game" },
    { id: "worlds", label: "New worlds for Vikram's Run" },
    { id: "legend", label: "A new legend's game" },
    { id: "multi", label: "Play against friends live" }
  ]
};
export const MAX = 5000;
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim().slice(0, n);
const hits = new Map();
export function _resetLimits() { hits.clear(); }
const validDevice = d => /^[a-z0-9]{10,16}$/.test(String(d || ""));

function pollView() {
  const p = store.get().polls?.[POLL.id];
  return { id: POLL.id, q: POLL.q, options: POLL.options.map(o => ({ ...o, votes: p?.votes?.[o.id] || 0 })) };
}

async function submit({ req, res, body }) {
  if (clean(body.hp, 100)) return send(res, 201, { ok: true });
  const text = clean(body.text, 600), pick = clean(body.pick, 20), g = /^[a-z0-9-]{2,24}$/.test(String(body.g || "")) ? body.g : "home";
  const d = validDevice(body.d) ? body.d : "";
  const option = POLL.options.find(o => o.id === pick);
  if (pick && !option) throw fail(400, "invalid_pick", "That isn't one of the choices.");
  if (!option && text.length < 3) throw fail(400, "invalid_text", "Write a few words, or pick one of the choices.");
  if (/https?:|www\./i.test(text)) throw fail(400, "invalid_text", "Links aren't allowed here.");
  const ip = clientIp(req), now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 3600e3);
  if (list.length >= 20) throw fail(429, "rate_limited", "Thanks, that's plenty from you for now. Try again in an hour.");
  hits.set(ip, [...list, now]);
  const db = store.get();
  if (option) {
    // One vote per device: a second pick moves the vote instead of adding one.
    const p = ((db.polls ||= {})[POLL.id] ||= { votes: {}, voters: {} });
    const key = d || "ip:" + crypto.createHash("sha256").update(ip + POLL.id).digest("hex").slice(0, 16);
    const prev = p.voters[key];
    if (prev !== option.id) {
      if (prev && p.votes[prev] > 0) p.votes[prev]--;
      p.votes[option.id] = (p.votes[option.id] || 0) + 1;
      p.voters[key] = option.id;
    }
  }
  if (text) {
    const all = (db.feedback ||= {}), id = "F" + crypto.randomBytes(5).toString("hex").toUpperCase();
    all[id] = { id, at: new Date().toISOString(), g, text, ...(option ? { pick: option.id } : {}) };
    const ids = Object.keys(all);   // insertion order: oldest first
    for (let i = 0; i < ids.length - MAX; i++) delete all[ids[i]];
  }
  store.save();
  return send(res, 201, { ok: true, ...(option ? { poll: pollView() } : {}) });
}

// Not cached: a player who just voted reloads and expects to see their vote in the totals.
function poll({ res }) { return send(res, 200, { poll: pollView() }); }

function admin({ req, res }) {
  const token = process.env.ROSTER_ADMIN_TOKEN, given = req.headers["x-roster-admin"];
  if (!token || typeof given !== "string" || !sameText(given, token)) throw fail(403, "forbidden", "Admin token required.");
  const list = Object.values(store.get().feedback || {}).reverse();
  const byGame = {};
  for (const f of list) byGame[f.g] = (byGame[f.g] || 0) + 1;
  return send(res, 200, { poll: pollView(), byGame, feedback: list.slice(0, 500) });
}

export const routes = [["POST", "/api/play/feedback", submit], ["GET", "/api/play/poll", poll], ["GET", "/api/admin/feedback", admin]];
