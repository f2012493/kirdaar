// IP owners: the supply side. An owner lists a character (a book, comic, film, game or mascot), sets the
// rules and the categories that stay closed, and earns 60% of every lock and licence fee (offer.mjs).
// Kirdaar's AI makes the reels; the owner never has to make content. Modelled on the rights-holder side of
// contentrewards.com (a campaign = source, rules, reference files, a price), with AI in the creator's seat.
//   POST /api/owners {name, email, role, character, kind, source, rights, links, rules, closed[], minQuarterInr, note}
//                                         a listing request; stored, emailed to the team, confirmed to the owner
//   GET  /api/admin/owners                the listing requests, newest first (x-roster-admin)
//   POST /api/admin/owners/:id {status}   new | talking | spec | live | declined (x-roster-admin)
import crypto from "node:crypto";
import * as store from "./store.mjs";
import { send, fail, sameText, clientIp } from "./http.mjs";
import { isFreeMail, mailer } from "./accounts.mjs";
import { CATEGORIES } from "./characters.mjs";
import { count } from "./growth.mjs";

export const KINDS = ["Book or comic", "Film or TV", "Game", "Podcast or channel", "Brand mascot", "Folk or myth (traditional)", "Other"];
export const RIGHTS = ["I own it", "I represent the owner", "Estate or heirs", "Publisher or studio"];
const STATUSES = ["new", "talking", "spec", "live", "declined"];

const stamps = new Map();
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const cleanLines = (s, n) => String(s ?? "").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);
const httpUrls = s => String(s ?? "").split(/[\s,]+/).filter(u => /^https?:\/\/[^\s<>"']{3,300}$/i.test(u)).slice(0, 8);

export function validate(body) {
  const email = clean(body.email, 254).toLowerCase();
  if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/.test(email)) throw fail(400, "invalid_email", "Enter a valid email.");
  const character = clean(body.character, 80);
  if (!character) throw fail(400, "invalid_request", "Which character is this?");
  const kind = KINDS.includes(body.kind) ? body.kind : "Other";
  const rights = RIGHTS.includes(body.rights) ? body.rights : "";
  if (!rights) throw fail(400, "invalid_request", "Tell us how you hold the rights.");
  const closed = [].concat(body.closed || []).filter(c => CATEGORIES.includes(c));
  const min = Math.round(Number(body.minQuarterInr) || 0);
  const domain = email.slice(email.indexOf("@") + 1);
  return {
    name: clean(body.name, 80), email, workEmail: !isFreeMail(domain), role: clean(body.role, 80),
    character, kind, rights, source: httpUrls(body.source)[0] || "", links: httpUrls(body.links),
    rules: cleanLines(body.rules, 1200), closed, minQuarterInr: min > 0 ? Math.min(min, 1e8) : 0, note: clean(body.note, 600)
  };
}

async function apply({ req, res, body }) {
  const ip = clientIp(req), now = Date.now();
  const recent = (stamps.get(ip) || []).filter(t => now - t < 3600e3);
  if (recent.length >= 5) throw fail(429, "rate_limited", "That's a few listings already. We'll be in touch.");
  const o = { id: "O" + crypto.randomBytes(5).toString("hex").toUpperCase(), at: new Date().toISOString(), status: "new", ...validate(body) };
  stamps.set(ip, [...recent, now]);
  (store.get().owners ||= {})[o.id] = o;
  store.save();
  count("owner_apply");
  const m = mailer();
  if (m) {
    const team = process.env.LEADS_TO || process.env.SMTP_USER;
    const lines = [`Character: ${o.character} (${o.kind})`, `Rights: ${o.rights}`, `From: ${o.name || "-"}, ${o.role || "-"} <${o.email}>`, `Source: ${o.source || "-"}`,
      `References: ${o.links.join(" ") || "-"}`, `Closed categories: ${o.closed.join(", ") || "none"}`, `Minimum a quarter: ${o.minQuarterInr ? "₹" + o.minQuarterInr.toLocaleString("en-IN") : "-"}`, `Rules:\n${o.rules || "-"}`, `Note: ${o.note || "-"}`];
    if (team) m.send({ to: team, subject: `New character listing: ${o.character}`, text: lines.join("\n") }).catch(e => console.error("owners: team mail failed:", e.message));
    m.send({ to: o.email, subject: `Your Kirdaar listing: ${o.character}`, text: `Thanks for listing ${o.character} with Kirdaar.\n\nNext, we check the rights with you, then write a Character Spec from your source and rules: how ${o.character} looks, speaks and never behaves. You approve it before any brand sees the character. Nothing is made or sold until you do.\n\nWe'll reply within two working days.\n\nKirdaar` }).catch(e => console.error("owners: owner mail failed:", e.message));
  }
  return send(res, 201, { ok: true, id: o.id });
}

function admin(req) {
  const token = process.env.ROSTER_ADMIN_TOKEN, given = req.headers["x-roster-admin"];
  if (!token || typeof given !== "string" || !sameText(given, token)) throw fail(403, "forbidden", "Admin token required.");
}
function list({ req, res }) {
  admin(req);
  return send(res, 200, { owners: Object.values(store.get().owners || {}).sort((a, b) => b.at.localeCompare(a.at)) });
}
function setStatus({ req, res, params, body }) {
  admin(req);
  const o = store.get().owners?.[params.id];
  if (!o) throw fail(404, "not_found", "No such listing.");
  if (!STATUSES.includes(body.status)) throw fail(400, "invalid_request", "Unknown status.");
  o.status = body.status; o.updatedAt = new Date().toISOString();
  store.save();
  return send(res, 200, { owner: o });
}

export const routes = [
  ["POST", "/api/owners", apply],
  ["GET", "/api/admin/owners", list],
  ["POST", "/api/admin/owners/:id", setStatus]
];
