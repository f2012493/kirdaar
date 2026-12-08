// The ROI pilot: Kirdaar as a creative factory, paid partly on what it saves the brand.
//   GET  /api/pilot                              the terms, in numbers and in words
//   GET  /api/pilot/estimate?spend&cpa&lift      what a month could cost and save (an illustration, not a promise)
//   POST /api/pilot/apply {name, role, email, company, site, category, spend, cpa, access, note, hp}  -> {ok, id, fit}
//   GET  /api/pilot/statement/:code              public: a shared monthly statement
//   GET  /api/admin/pilots                       (x-roster-admin) applications and statements, newest first
//   POST /api/admin/pilots/:id {status, note}    (x-roster-admin)
//   POST /api/admin/pilots/:id/statement {csv, from, to, castlyTag, controlTag}  (x-roster-admin) -> {statement}
//
// How the fee works (owner's decision, 27 Nov 2026, replacing the 20 Nov "no result fees" rule for this
// structure only): a fixed monthly base, plus a share of the money the brand saved, capped. The brand's
// current ads keep running as the control group, on the same budget as Kirdaar's ads. Savings for the month
// are (control CPA - Kirdaar CPA) x Kirdaar conversions, read from the brand's own ad account. They count
// only when the comparison passes the lift-test rule in offer.mjs (enough conversions in each arm, budgets
// within 10%). Otherwise, or if Kirdaar's ads cost more per sale, the brand pays the base and nothing else.
// The two arms are all of Kirdaar's ads against all of the brand's: picking our best ad after the fact
// would flatter us. Every price is a test price; override with ROSTER_PILOT as JSON.
import crypto from "node:crypto";
import * as store from "./store.mjs";
import { send, fail, sameText, clientIp, base32, readBody } from "./http.mjs";
import { isFreeMail, mailer } from "./accounts.mjs";
import { normalizeSite } from "./brandkit.mjs";
import { offer, verdict } from "./offer.mjs";
import { count } from "./growth.mjs";

export const DEFAULT_PILOT = {
  months: 1,
  base: 49999,            // per month, paid whatever the result
  share: 0.2,             // of measured savings
  cap: 100000,            // most the outcome fee can be in a month
  seats: 5,               // brands in this round
  minMonthlySpend: 300000, // below this a month rarely gets enough conversions to read
  adsPerMonth: 12,
  days: 28
};
function over() { try { return JSON.parse(process.env.ROSTER_PILOT || "null") || {}; } catch { return {}; } }
export function terms() { return { ...DEFAULT_PILOT, ...over() }; }

const inr = n => "₹" + Math.round(n).toLocaleString("en-IN");
export function termsText(t = terms()) {
  return [
    `${inr(t.base)} a month, paid whatever the result. It covers up to ${t.adsPerMonth} new ads a month, made, run, measured and replaced by us.`,
    `Your current ads keep running as the control group, on the same budget as ours.`,
    `If our ads bring sales for less than yours, you pay ${Math.round(t.share * 100)}% of what you saved, never more than ${inr(t.cap)} in a month.`,
    `If they don't, or the month doesn't have enough sales to tell, you pay the base and nothing more.`,
    `Every number comes from your own ad account. You can stop at the end of any month.`
  ];
}

// ---- the money. arms: {castly:{spend, conversions}, control:{spend, conversions}}
export function cpaOf(a) { return a && a.spend > 0 && a.conversions > 0 ? a.spend / a.conversions : null; }
export function savingsOf({ castly, control }) {
  const c = cpaOf(castly), k = cpaOf(control);
  if (c == null || k == null) return 0;
  return Math.max(0, (k - c) * castly.conversions);
}
export function feeOf(savings, t = terms(), counts = true) {
  const raw = counts ? Math.max(0, savings) * t.share : 0;
  const outcome = Math.round(Math.min(t.cap, raw));
  return { base: t.base, outcome, capped: raw > t.cap, total: t.base + outcome };
}

// The month's verdict, by the lift-test rule, on the two pooled arms.
export function judge(arms, days = terms().days) {
  const as = (a, kind, label, index) => ({ kind, label, index, reported: { spend: a.spend, conversions: a.conversions, impressions: a.impressions, clicks: a.clicks } });
  return verdict([as(arms.control, "holdout", "Your current ads", 0), as(arms.castly, "character", "Kirdaar's ads", 1)], offer().winRule, days);
}

export function statementOf(arms, { days = terms().days } = {}, t = terms()) {
  const v = judge(arms, days);
  const savings = Math.round(savingsOf(arms));
  const fee = feeOf(savings, t, v.state === "won");
  const why = v.state === "won" ? `Kirdaar's ads cost ${inr(v.characterCpa)} a sale against ${inr(v.plainCpa)} for your current ads. You saved ${inr(savings)}; the fee is ${Math.round(t.share * 100)}% of that${fee.capped ? `, capped at ${inr(t.cap)}` : ""}.`
    : v.state === "lost" ? "Your current ads were as cheap or cheaper per sale this month. You pay the base only."
    : v.state === "void" ? `The comparison isn't fair this month: ${v.reason} You pay the base only.`
    : `Not enough to tell yet: ${v.reason} You pay the base only.`;
  return {
    arms: Object.fromEntries(Object.entries(arms).map(([k, a]) => [k, { ...a, cpa: cpaOf(a) == null ? null : +cpaOf(a).toFixed(2) }])),
    verdict: v, savings: v.state === "won" ? savings : 0, fee, why,
    netToBrand: v.state === "won" ? savings - fee.outcome - fee.base : -fee.base
  };
}

// An illustration for the calculator: half the spend on each arm, Kirdaar's ads at `lift` lower CPA.
export function estimate({ spend, cpa, lift }, t = terms()) {
  spend = Number(spend); cpa = Number(cpa); lift = Number(lift);
  if (!(spend > 0 && spend <= 1e9)) throw fail(400, "invalid_spend", "Enter your monthly ad spend.");
  if (!(cpa > 0 && cpa <= 1e6)) throw fail(400, "invalid_cpa", "Enter your current cost per sale.");
  if (!(lift > -0.9 && lift < 0.9)) throw fail(400, "invalid_lift", "Pick a lift between -90% and 90%.");
  const half = spend / 2, ours = cpa * (1 - lift);
  const arms = { castly: { spend: half, conversions: Math.round(half / ours) }, control: { spend: half, conversions: Math.round(half / cpa) } };
  const savings = Math.round(savingsOf(arms)), fee = feeOf(savings, t, lift > 0);
  return { arms, savings: lift > 0 ? savings : 0, fee, netToBrand: (lift > 0 ? savings : 0) - fee.total, illustration: true,
    belowMinimum: spend < t.minMonthlySpend };
}

// ---- Ads Manager export. Reads a CSV as Meta exports it (Ads Manager → Reports → Export → CSV), at any level
// (campaign, ad set or ad). A row joins Kirdaar's arm when any of its campaign, ad set or ad names contains
// castlyTag, the control when it contains controlTag; other rows are left out and counted.
export function parseCsv(text) {
  text = String(text).replace(/^﻿/, "");
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ""));
}
const num = s => { const n = Number(String(s ?? "").replace(/[₹,\s]/g, "")); return Number.isFinite(n) ? n : 0; };
const findCol = (head, tests) => { for (const t of tests) { const i = head.findIndex(h => t.test(h)); if (i >= 0) return i; } return -1; };

export function armsFromCsv(text, { castlyTag = "castly", controlTag = "control" } = {}) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw fail(400, "invalid_csv", "The file has no rows. Export it from Ads Manager as CSV.");
  const head = rows[0].map(h => h.trim().toLowerCase());
  const names = ["campaign name", "ad set name", "ad name"].map(n => head.indexOf(n)).filter(i => i >= 0);
  const spendI = findCol(head, [/^amount spent/, /^spend/]);
  const convI = findCol(head, [/^purchases$/, /^website purchases$/, /^results$/, /^conversions$/]);
  const impI = findCol(head, [/^impressions$/]), clkI = findCol(head, [/^link clicks$/, /^clicks \(all\)$/, /^clicks$/]);
  const typeI = head.indexOf("result indicator") >= 0 ? head.indexOf("result indicator") : head.indexOf("result type");
  if (!names.length) throw fail(400, "invalid_csv", "Couldn't find a Campaign name, Ad set name or Ad name column.");
  if (spendI < 0) throw fail(400, "invalid_csv", "Couldn't find an Amount spent column.");
  if (convI < 0) throw fail(400, "invalid_csv", "Couldn't find a Purchases or Results column.");
  const ct = String(castlyTag || "").trim().toLowerCase(), kt = String(controlTag || "").trim().toLowerCase();
  if (!ct || !kt || ct === kt || ct.includes(kt) || kt.includes(ct)) throw fail(400, "invalid_tags", "Use two different name tags, neither inside the other.");
  const zero = () => ({ spend: 0, conversions: 0, impressions: 0, clicks: 0, rows: 0 });
  const arms = { castly: zero(), control: zero() }, types = new Set();
  let ignored = 0, both = 0;
  for (const r of rows.slice(1)) {
    const label = names.map(i => r[i] || "").join(" ").toLowerCase();
    if (/^total/.test((r[names[0]] || "").trim().toLowerCase()) || label.trim() === "") { ignored++; continue; }
    const isC = label.includes(ct), isK = label.includes(kt);
    if (isC && isK) { both++; ignored++; continue; }
    const a = isC ? arms.castly : isK ? arms.control : null;
    if (!a) { ignored++; continue; }
    a.spend += num(r[spendI]); a.conversions += num(r[convI]); a.rows++;
    if (impI >= 0) a.impressions += num(r[impI]);
    if (clkI >= 0) a.clicks += num(r[clkI]);
    if (typeI >= 0 && r[typeI]) types.add(r[typeI].trim());
  }
  for (const a of Object.values(arms)) { a.spend = +a.spend.toFixed(2); a.conversions = Math.round(a.conversions); }
  const warnings = [];
  if (!arms.castly.rows) warnings.push(`No rows had "${castlyTag}" in their name.`);
  if (!arms.control.rows) warnings.push(`No rows had "${controlTag}" in their name.`);
  if (both) warnings.push(`${both} row(s) had both tags and were left out.`);
  if (types.size > 1) warnings.push(`The rows count different results (${[...types].join(", ")}); the comparison needs one kind of conversion.`);
  return { arms, ignored, conversionColumn: rows[0][convI].trim(), warnings };
}

// ---- applications
export const SPEND = { "under-3l": "Under ₹3 lakh a month", "3l-10l": "₹3 lakh to ₹10 lakh", "10l-50l": "₹10 lakh to ₹50 lakh", "50l-plus": "Over ₹50 lakh" };
export const ACCESS = { read: "Yes, read access to our ad account", export: "We'd rather send an Ads Manager export each week", unsure: "Need to check internally" };
export const STATUSES = ["new", "call", "accepted", "running", "done", "declined", "spam"];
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
    name: clean(body.name, 80), role: clean(body.role, 80), email: clean(body.email, 254).toLowerCase(), company: clean(body.company, 80),
    category: clean(body.category, 60), spend: clean(body.spend, 20), access: clean(body.access, 20),
    note: clean(String(body.note ?? "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n"), 1000)
  };
  if (!b.name) throw fail(400, "invalid_name", "Tell us your name.");
  if (!EMAIL.test(b.email)) throw fail(400, "invalid_email", "Enter a valid email address.");
  if (!b.company) throw fail(400, "invalid_company", "Which brand is this for?");
  b.site = body.site ? normalizeSite(body.site) : "";
  if (!Object.hasOwn(SPEND, b.spend)) throw fail(400, "invalid_spend", "Pick your monthly ad spend.");
  if (!Object.hasOwn(ACCESS, b.access)) throw fail(400, "invalid_access", "Tell us how we'd see the numbers.");
  const cpa = body.cpa === "" || body.cpa == null ? null : num(body.cpa);
  if (cpa != null && !(cpa > 0 && cpa <= 1e6)) throw fail(400, "invalid_cpa", "Enter your cost per sale in rupees, or leave it empty.");
  b.cpa = cpa;
  if ((b.note.match(/https?:\/\//g) || []).length > 3) throw fail(400, "invalid_note", "Keep links to the three that matter.");
  return b;
}
export const fitOf = b => b.spend === "under-3l" ? "small" : "fit";

const pilots = () => (store.get().pilots ||= {});
const statements = () => (store.get().pilotStatements ||= {});
const newId = p => p + crypto.randomBytes(5).toString("hex").toUpperCase();

async function apply({ req, res, body }) {
  if (clean(body.hp, 100)) return send(res, 201, { ok: true, id: newId("P"), fit: "fit" });
  const b = validate(body);
  if (limited(byIp, clientIp(req), 3, 3600e3)) throw fail(429, "rate_limited", "That's a few applications from here already. We'll reply to the ones we have.");
  if (limited(byEmail, b.email, 1, 86400e3)) throw fail(429, "rate_limited", "We already have an application from this address today. Reply to our email to add to it.");
  const p = { id: newId("P"), at: new Date().toISOString(), ...b, workEmail: !isFreeMail(b.email.split("@")[1]), fit: fitOf(b), status: "new" };
  pilots()[p.id] = p; store.save();
  count("roi_apply");
  const m = mailer(), t = terms();
  if (m) {
    const team = process.env.PILOT_TO || process.env.DFY_TO || process.env.LEADS_TO || process.env.SMTP_USER;
    if (team) m.send({ to: team, subject: `ROI pilot application: ${p.company}${p.fit === "small" ? " (small spend)" : ""}`, text: [
      `From: ${p.name}${p.role ? ", " + p.role : ""} <${p.email}>${p.workEmail ? "" : " (personal address)"}`, `Brand: ${p.company} ${p.site || ""}`, `Category: ${p.category || "-"}`,
      `Spend: ${SPEND[p.spend]}`, `Current cost per sale: ${p.cpa ? inr(p.cpa) : "-"}`, `Data: ${ACCESS[p.access]}`, ``, p.note || "(no note)", ``, `Application ${p.id}, ${p.at}`].join("\n") })
      .catch(e => console.error("pilot: team mail failed:", e.message));
    m.send({ to: p.email, subject: `Your Kirdaar ROI pilot application (${p.id})`, text: p.fit === "small"
      ? `Hi ${p.name},\n\nThanks for applying for ${p.company}. The pilot needs about ${inr(t.minMonthlySpend)} a month of ad spend for a month's sales to show which ads are cheaper per sale, so we'll start you on the self-serve studio instead: two videos free, no card. We'll write if a smaller pilot opens.\n\nYour reference is ${p.id}.\n\nKirdaar`
      : `Hi ${p.name},\n\nThanks for applying for ${p.company}. We'll reply within two working days to set up a 30-minute call: your current ads, your cost per sale, and how the control group would run.\n\nThe terms, so nothing surprises you later:\n- ${termsText(t).join("\n- ")}\n\nYour reference is ${p.id}. Reply to this email to add anything.\n\nKirdaar` })
      .catch(e => console.error("pilot: confirmation failed:", e.message));
  }
  return send(res, 201, { ok: true, id: p.id, fit: p.fit });
}

function admin(req) {
  const token = process.env.ROSTER_ADMIN_TOKEN, given = req.headers["x-roster-admin"];
  if (!token || typeof given !== "string" || !sameText(given, token)) throw fail(403, "forbidden", "Admin token required.");
}
function list({ req, res }) {
  admin(req);
  const st = Object.values(statements());
  return send(res, 200, { pilots: Object.values(pilots()).sort((a, b) => b.at.localeCompare(a.at)).map(p => ({ ...p, statements: st.filter(s => s.pilot === p.id).map(s => s.code) })) });
}
function setStatus({ req, res, params, body }) {
  admin(req);
  const p = pilots()[params.id];
  if (!p) throw fail(404, "not_found", "No such application.");
  if (!STATUSES.includes(body.status)) throw fail(400, "invalid_request", "Unknown status.");
  p.status = body.status; if (body.note !== undefined) p.teamNote = clean(body.note, 500); p.updatedAt = new Date().toISOString();
  store.save();
  return send(res, 200, { pilot: p });
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;
async function makeStatement({ req, res, params }) {
  admin(req);
  const body = await readBody(req, 2.5e6);
  const p = pilots()[params.id];
  if (!p) throw fail(404, "not_found", "No such application.");
  if (typeof body.csv !== "string" || body.csv.length > 2e6) throw fail(400, "invalid_csv", "Paste the Ads Manager CSV (up to 2 MB).");
  if (!DAY.test(body.from || "") || !DAY.test(body.to || "") || body.from > body.to) throw fail(400, "invalid_dates", "Give the period as from and to dates, YYYY-MM-DD.");
  const days = Math.round((Date.parse(body.to) - Date.parse(body.from)) / 864e5) + 1;
  const read = armsFromCsv(body.csv, { castlyTag: body.castlyTag || "castly", controlTag: body.controlTag || "control" });
  const s = { id: newId("S"), code: base32(10, true), pilot: p.id, brand: p.company,
    from: body.from, to: body.to, days, createdAt: new Date().toISOString(), terms: terms(), conversionColumn: read.conversionColumn, ignoredRows: read.ignored, warnings: read.warnings,
    ...statementOf(stripRows(read.arms), { days }) };
  statements()[s.code] = s; store.save();
  return send(res, 201, { statement: s });
}
const stripRows = arms => Object.fromEntries(Object.entries(arms).map(([k, { rows, ...a }]) => [k, a]));
function statement({ res, params }) {
  const s = statements()[params.code];
  if (!s) throw fail(404, "not_found", "No such statement.");
  const { pilot, ...pub } = s;
  return send(res, 200, { statement: pub });
}
function estimateRoute({ res, url }) {
  const q = url.searchParams;
  return send(res, 200, estimate({ spend: q.get("spend"), cpa: q.get("cpa"), lift: q.get("lift") }));
}
const publicTerms = ({ res }) => { count("roi_open"); return send(res, 200, { terms: terms(), text: termsText(), spend: SPEND, access: ACCESS, rule: offer().winRule, testPrices: true }); };

export const routes = [
  ["GET", "/api/pilot", publicTerms], ["GET", "/api/pilot/estimate", estimateRoute], ["POST", "/api/pilot/apply", apply],
  ["GET", "/api/pilot/statement/:code", statement],
  ["GET", "/api/admin/pilots", list], ["POST", "/api/admin/pilots/:id", setStatus], ["POST", "/api/admin/pilots/:id/statement", makeStatement, { raw: true }]
];
