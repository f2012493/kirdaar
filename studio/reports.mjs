// Misuse reports. Kirdaar lets people generate video with MiniMax H3, and its licence (section V.5) requires a
// reasonably accessible way to report suspected violations, prompt investigation, and removal where needed.
//   POST /api/reports {what, url, reason, details, email, hp}  -> {ok, id}     anyone; rate-limited; honeypot
//   GET  /api/admin/reports                                    (x-roster-admin) newest first
//   POST /api/admin/reports/:id {status, note}                 (x-roster-admin) new | reviewing | removed | no_action
// Saved first, then mailed to the team (REPORTS_TO, else LEADS_TO / SMTP_USER), so a mail outage loses nothing.
import crypto from "node:crypto";
import * as store from "./store.mjs";
import { send, fail, sameText, clientIp } from "./http.mjs";
import { mailer } from "./accounts.mjs";

export const REASONS = { likeness: "Looks like a real person", ip: "Uses someone's copyright or trademark", harmful: "Harmful, hateful or explicit", minors: "Involves or targets children", misleading: "Misleading or not labelled as AI", other: "Something else" };
export const STATUSES = ["new", "reviewing", "removed", "no_action"];
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim().slice(0, n);
const hits = new Map();
export function _resetLimits() { hits.clear(); }

async function submit({ req, res, body }) {
  if (clean(body.hp, 100)) return send(res, 201, { ok: true, id: "M" + crypto.randomBytes(4).toString("hex").toUpperCase() });
  const r = { what: clean(body.what, 200), url: clean(body.url, 500), reason: clean(body.reason, 20), details: clean(body.details, 2000), email: clean(body.email, 254).toLowerCase() };
  if (!Object.hasOwn(REASONS, r.reason)) throw fail(400, "invalid_reason", "Pick what's wrong.");
  if (!r.what && !r.url) throw fail(400, "invalid_request", "Tell us which video or page, or paste its link.");
  if (r.details.length < 10) throw fail(400, "invalid_details", "Add a sentence about what you saw.");
  if (r.email && !/^[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/.test(r.email)) throw fail(400, "invalid_email", "That email doesn't look right. Leave it empty to report anonymously.");
  const ip = clientIp(req), now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 3600e3);
  if (list.length >= 5) throw fail(429, "rate_limited", "That's a few reports from here already. We'll review the ones we have.");
  hits.set(ip, [...list, now]);
  const rec = { id: "M" + crypto.randomBytes(5).toString("hex").toUpperCase(), at: new Date().toISOString(), ...r, status: "new" };
  (store.get().reports ||= {})[rec.id] = rec;
  store.save();
  const m = mailer(), team = process.env.REPORTS_TO || process.env.LEADS_TO || process.env.SMTP_USER;
  if (m && team) m.send({ to: team, subject: `Misuse report ${rec.id}: ${REASONS[r.reason]}`, text: [`Reason: ${REASONS[r.reason]}`, `What: ${r.what || "-"}`, `Link: ${r.url || "-"}`, `From: ${r.email || "anonymous"}`, "", r.details, "", "Review it within two working days and record the outcome: POST /api/admin/reports/" + rec.id].join("\n") }).catch(e => console.error("reports: mail failed:", e.message));
  return send(res, 201, { ok: true, id: rec.id });
}
function admin(req) {
  const token = process.env.ROSTER_ADMIN_TOKEN, given = req.headers["x-roster-admin"];
  if (!token || typeof given !== "string" || !sameText(given, token)) throw fail(403, "forbidden", "Admin token required.");
}
function list({ req, res }) { admin(req); return send(res, 200, { reports: Object.values(store.get().reports || {}).sort((a, b) => b.at.localeCompare(a.at)) }); }
function status({ req, res, params, body }) {
  admin(req);
  const r = store.get().reports?.[params.id];
  if (!r) throw fail(404, "not_found", "No such report.");
  if (!STATUSES.includes(body.status)) throw fail(400, "invalid_request", "Unknown status.");
  r.status = body.status; if (body.note !== undefined) r.note = clean(body.note, 500); r.updatedAt = new Date().toISOString();
  store.save();
  return send(res, 200, { report: r });
}
export const routes = [["POST", "/api/reports", submit], ["GET", "/api/admin/reports", list], ["POST", "/api/admin/reports/:id", status]];
