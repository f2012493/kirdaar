// Done for you: a brand that wants a custom series or campaign sends a brief, and we quote per project.
// It is the same studio and formats, with us choosing the trend and directing; a custom job that works
// becomes next week's self-serve format.
//   POST /api/dfy {name, email, company, site, goal, budget, timeline, formats[], brief, hp}  -> {ok, id}
//   GET  /api/admin/briefs                     (x-roster-admin) newest first
//   POST /api/admin/briefs/:id {status, note}  (x-roster-admin) new | talking | quoted | won | lost | spam
// The form needs no account. A hidden field (`hp`) that people never fill catches simple bots; each
// address may send 3 briefs an hour and the same email 1 brief a day. Mail to the team is best effort:
// the brief is saved first, so a mail outage never loses it.
import crypto from "node:crypto";
import * as store from "./store.mjs";
import { send, fail, sameText, clientIp } from "./http.mjs";
import { isFreeMail, mailer } from "./accounts.mjs";
import { normalizeSite } from "./brandkit.mjs";
import { count } from "./growth.mjs";

export const GOALS = { awareness: "Get noticed: reach and followers", launch: "Launch a product or a season", performance: "Lower cost per sale on ads", series: "A recurring series on our own feed" };
export const BUDGETS = { "under-50k": "Under ₹50,000", "50k-2l": "₹50,000 to ₹2 lakh", "2l-5l": "₹2 lakh to ₹5 lakh", "5l-plus": "Over ₹5 lakh", "unsure": "Not sure yet" };
export const TIMELINES = { "2-weeks": "Within 2 weeks", "month": "This month", "quarter": "This quarter", "exploring": "Just exploring" };
export const STATUSES = ["new", "talking", "quoted", "won", "lost", "spam"];

const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim().slice(0, n);
const EMAIL = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/;
const byIp = new Map(), byEmail = new Map();
function limited(map, key, max, windowMs) {
  const now = Date.now(), list = (map.get(key) || []).filter(t => now - t < windowMs);
  if (list.length >= max) { map.set(key, list); return true; }
  list.push(now); map.set(key, list);
  if (map.size > 5000) for (const [k, l] of map) if (!l.some(t => now - t < windowMs)) map.delete(k);
  return false;
}
export function _resetLimits() { byIp.clear(); byEmail.clear(); }

export function validate(body) {
  const b = {
    name: clean(body.name, 80), email: clean(body.email, 254).toLowerCase(), company: clean(body.company, 80), role: clean(body.role, 80),
    goal: clean(body.goal, 20), budget: clean(body.budget, 20), timeline: clean(body.timeline, 20),
    formats: (Array.isArray(body.formats) ? body.formats : []).map(f => clean(f, 60)).filter(Boolean).slice(0, 8),
    brief: clean(String(body.brief ?? "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n"), 2000)
  };
  if (!b.name) throw fail(400, "invalid_name", "Tell us your name.");
  if (!EMAIL.test(b.email)) throw fail(400, "invalid_email", "Enter a valid email address.");
  if (!b.company) throw fail(400, "invalid_company", "Which company is this for?");
  b.site = body.site ? normalizeSite(body.site) : "";
  if (!Object.hasOwn(GOALS, b.goal)) throw fail(400, "invalid_goal", "Pick what this should do for you.");
  if (!Object.hasOwn(BUDGETS, b.budget)) throw fail(400, "invalid_budget", "Pick a budget range, or “Not sure yet”.");
  if (!Object.hasOwn(TIMELINES, b.timeline)) throw fail(400, "invalid_timeline", "Pick when you need it.");
  if (b.brief.length < 20) throw fail(400, "invalid_brief", "Tell us a little more about what you have in mind (a sentence or two).");
  // Links in a brief are the commonest spam; a real brief rarely needs more than two.
  if ((b.brief.match(/https?:\/\//g) || []).length > 3) throw fail(400, "invalid_brief", "Keep links to the three that matter.");
  return b;
}

async function submit({ req, res, body }) {
  // Bots fill every field. Answer as if it worked, so they learn nothing, and keep nothing.
  if (clean(body.hp, 100)) return send(res, 201, { ok: true, id: "D" + crypto.randomBytes(4).toString("hex").toUpperCase() });
  const b = validate(body);
  if (limited(byIp, clientIp(req), 3, 3600e3)) throw fail(429, "rate_limited", "That's a few briefs from here already. We'll reply to the ones we have.");
  if (limited(byEmail, b.email, 1, 86400e3)) throw fail(429, "rate_limited", "We already have a brief from this address today. Reply to our email to add to it.");
  const d = saveBrief(b);
  return send(res, 201, { ok: true, id: d.id });
}

// Saves a validated brief, then mails the team and the sender (best effort). `extra` carries where it came from
// (source: "mcp") and anything that source adds, such as the licence answers for the characters asked for.
export function saveBrief(b, extra = {}) {
  const d = { id: "D" + crypto.randomBytes(5).toString("hex").toUpperCase(), at: new Date().toISOString(), ...b, ...extra, workEmail: !isFreeMail(b.email.split("@")[1]), status: "new" };
  (store.get().briefs ||= {})[d.id] = d;
  store.save();
  count("dfy_sent");
  const m = mailer();
  if (m) {
    const team = process.env.DFY_TO || process.env.LEADS_TO || process.env.SMTP_USER;
    const lines = [`From: ${d.name}${d.role ? ", " + d.role : ""} <${d.email}>${d.workEmail ? "" : " (personal address)"}`, `Company: ${d.company} ${d.site || ""}`,
      `Goal: ${GOALS[d.goal]}`, `Budget: ${BUDGETS[d.budget]}`, `Timeline: ${TIMELINES[d.timeline]}`, `Formats: ${d.formats.join(", ") || "-"}`, ``, d.brief, ``,
      ...(d.licence ? ["Licence check:", ...d.licence.map(l => `  ${l.character}: ${l.verdict}${l.reasons.length ? " (" + l.reasons.join("; ") + ")" : ""}`), ``] : []),
      `Brief ${d.id}, ${d.at}${d.source ? ", via " + d.source : ""}`];
    if (team) m.send({ to: team, subject: `${d.source === "mcp" ? "MCP booking" : "Done-for-you brief"}: ${d.company}`, text: lines.join("\n") }).catch(e => console.error("dfy: team mail failed:", e.message));
    m.send({ to: d.email, subject: `We have your Kirdaar brief (${d.id})`, text: `Hi ${d.name},\n\nThanks for the brief for ${d.company}. We'll read it and reply by email with questions or a quote for the project.\n\nYour reference is ${d.id}. Reply to this email to add anything.\n\nIn the meantime, this week's formats are on the board at ${process.env.PUBLIC_URL || "Kirdaar"}.\n\nKirdaar` })
      .catch(e => console.error("dfy: confirmation failed:", e.message));
  }
  return d;
}
// The MCP's booking tool shares the per-address daily limit with the form.
export const emailLimited = email => limited(byEmail, email, 1, 86400e3);

function admin(req) {
  const token = process.env.ROSTER_ADMIN_TOKEN, given = req.headers["x-roster-admin"];
  if (!token || typeof given !== "string" || !sameText(given, token)) throw fail(403, "forbidden", "Admin token required.");
}
function list({ req, res }) { admin(req); return send(res, 200, { briefs: Object.values(store.get().briefs || {}).sort((a, b) => b.at.localeCompare(a.at)) }); }
function status({ req, res, params, body }) {
  admin(req);
  const d = store.get().briefs?.[params.id];
  if (!d) throw fail(404, "not_found", "No such brief.");
  if (!STATUSES.includes(body.status)) throw fail(400, "invalid_request", "Unknown status.");
  d.status = body.status; if (body.note !== undefined) d.note = clean(body.note, 500); d.updatedAt = new Date().toISOString();
  store.save();
  return send(res, 200, { brief: d });
}
const options = ({ res }) => send(res, 200, { goals: GOALS, budgets: BUDGETS, timelines: TIMELINES }, { "cache-control": "public, max-age=3600" });

export const routes = [["POST", "/api/dfy", submit], ["GET", "/api/dfy/options", options], ["GET", "/api/admin/briefs", list], ["POST", "/api/admin/briefs/:id", status]];
