// Campaigns belong to an org (the email domain). Every route needs a signed-in user and
// answers 404 for another org's campaign, so ids cannot be probed.
import * as store from "./store.mjs";
import { userFor } from "./accounts.mjs";
import { snippet, statsFor, directUrl, urlTags } from "./track.mjs";
import { send, fail, base32, sameText, originOf } from "./http.mjs";
import { lockPrice, winRuleText, earlyRuleText } from "./offer.mjs";
import { planOf } from "./plans.mjs";

export const PLATFORMS = ["meta", "youtube"];
const LOCK_MONTHS = [1, 3, 6];
const FIRST_ORDER_NUMBER = 1001;
const CAPS = { name: 120, character: 120, brand: 120, category: 120, market: 120, channel: 120, label: 60, headline: 200, body: 1000, cta: 60, asset: 500, landingUrl: 2000 };
const MAX_REPORTED = 1e12;

// ---- payment adapter. `payments` is what the routes call; swap it with setPayments().
const invoice = {
  method: "invoice",
  describe() { return process.env.ROSTER_PAY_INSTRUCTIONS || "The Kirdaar team will email you an invoice with bank transfer and UPI details. Your campaign unlocks as soon as the payment is confirmed."; },
  create(order) { return { method: "invoice", instructions: this.describe() }; }
};
// RAZORPAY ADAPTER GOES HERE: same shape as `invoice`. create(order) would open a Razorpay order
// for order.amount (in paise) and return {method:"razorpay", checkout:{...}}; a webhook route would
// then call markPaid(order.id). No network calls are implemented for it yet.
export let payments = invoice;
export function setPayments(adapter) { payments = adapter; }

// ---- validation
function invalid(message) { return fail(400, "invalid_request", message); }

function text(v, field, { required = false } = {}) {
  if (v == null) v = "";
  if (typeof v !== "string") throw invalid(`${field} must be text.`);
  v = v.trim();
  const cap = CAPS[field.replace(/^.*\./, "")];
  if (v.length > cap) throw invalid(`${field} must be ${cap} characters or fewer.`);
  if (required && !v) throw invalid(`${field} is required.`);
  return v;
}

function number(v, field, min, max, { integer = false } = {}) {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) throw invalid(`${field} must be a${integer ? " whole" : ""} number from ${min} to ${max}.`);
  return v;
}

function privateV4(host) {
  const p = host.split(".").map(Number);
  return p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224 || (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
}

export function landingUrl(raw) {
  const bad = invalid("landingUrl must be a public http(s) address, such as https://brand.example/offer.");
  if (typeof raw !== "string" || raw.length > CAPS.landingUrl) throw bad;
  let u;
  try { u = new URL(raw.trim()); } catch { throw bad; }
  // URL() has already folded numeric forms (0x7f.1, 2130706433) into dotted IPv4.
  const host = u.hostname.replace(/\.$/, "");
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw bad;
  if (host.startsWith("[") || !host.includes(".") || /(^|\.)(localhost|local|internal|lan|home|test|invalid|example)$/.test(host)) throw bad;
  if (/^[\d.]+$/.test(host) && privateV4(host)) throw bad;
  return u.href;
}

// Same-origin relative only: no scheme, no protocol-relative //host, no backslashes.
function asset(v, field) {
  if (v == null || v === "") return "";
  if (typeof v !== "string" || v.length > CAPS.asset || !/^[A-Za-z0-9_\-./%?=&~+,]+$/.test(v) || v.startsWith("//")) throw invalid(`${field} must be a relative URL on this site.`);
  return v;
}

function variant(v, i) {
  if (!v || typeof v !== "object") throw invalid(`variants[${i}] must be an object.`);
  if (v.kind !== "character" && v.kind !== "holdout") throw invalid(`variants[${i}].kind must be "character" or "holdout".`);
  const at = f => `variants[${i}].${f}`;
  return {
    label: text(v.label, at("label"), { required: true }), kind: v.kind,
    headline: text(v.headline, at("headline")), body: text(v.body, at("body")), cta: text(v.cta, at("cta")),
    video: asset(v.video, at("video")), image: asset(v.image, at("image"))
  };
}

function campaignFrom(b) {
  const c = {
    name: text(b.name, "name", { required: true }),
    character: text(b.character, "character"), brand: text(b.brand, "brand"), category: text(b.category, "category"),
    market: text(b.market, "market"), channel: text(b.channel, "channel"),
    landingUrl: landingUrl(b.landingUrl)
  };
  if (!Array.isArray(b.platforms) || !b.platforms.length || b.platforms.some(p => !PLATFORMS.includes(p))) throw invalid(`platforms must be a list from: ${PLATFORMS.join(", ")}.`);
  c.platforms = PLATFORMS.filter(p => b.platforms.includes(p));
  c.dailyBudget = number(b.dailyBudget, "dailyBudget", 500, 500000);
  c.days = number(b.days, "days", 1, 90, { integer: true });
  // The lock is optional. Without one a campaign is a free lift test: nothing to order or pay.
  if (b.lockMonths == null || b.lockMonths === 0) c.lockMonths = 0;
  else { if (!LOCK_MONTHS.includes(b.lockMonths)) throw invalid("lockMonths must be 0 (no lock), 1, 3 or 6."); c.lockMonths = b.lockMonths; }
  if (!Array.isArray(b.variants) || b.variants.length < 2 || b.variants.length > 6) throw invalid("A campaign needs 2 to 6 variants.");
  c.variants = b.variants.map(variant);
  if (c.variants.filter(v => v.kind === "holdout").length !== 1) throw invalid("Exactly one variant must be the holdout.");
  if (new Set(c.variants.map(v => v.label.toLowerCase())).size !== c.variants.length) throw invalid("Variant labels must be different from each other.");
  return c;
}

// A public-domain lock from offer.mjs: the quarterly fee pro-rated by month, nothing on a plan that
// includes it (Growth, Brand). The reels come from the brand's monthly plan, so the campaign's variants
// add nothing. mediaBudget is paid by the brand to the ad platform; Kirdaar never charges it.
export function price(c, plan = "") {
  if (!c.lockMonths) return { lockFee: 0, assetFee: 0, platformFee: 0, total: 0, currency: "INR", tier: "none" };
  const p = lockPrice({ tier: "public", months: c.lockMonths, plan });
  return { lockFee: p.lockFee, assetFee: 0, platformFee: 0, total: p.total, currency: "INR", tier: p.tier };
}

// ---- access
function signedIn(req) {
  const user = userFor(req);
  if (!user) throw fail(401, "signed_out", "Sign in with your work email first.");
  return user;
}
function own(req, id) {
  const user = signedIn(req), c = store.get().campaigns[id];
  if (!c || c.org !== user.org) throw fail(404, "not_found", "No such campaign.");
  return c;
}
function fresh(taken, make) { for (;;) { const id = make(); if (!taken[id]) return id; } }

function view(c) {
  const order = c.order ? store.get().orders[c.order] : null;
  return { ...c, order, stats: statsFor(c) };
}

// ---- routes
function create({ req, res, body }) {
  const user = signedIn(req), db = store.get();
  const c = campaignFrom(body);
  // A free test keeps the rules it was started under, so its report always shows them.
  const test = c.lockMonths ? null : { startedBy: user.email, rule: winRuleText(), earlyRule: earlyRuleText() };
  const id = fresh(db.campaigns, () => "C" + base32(6));
  c.variants.forEach((v, index) => {
    v.code = fresh(db.links, () => base32(8, true));
    v.reported = null;
    db.links[v.code] = { campaign: id, variant: index };
  });
  db.campaigns[id] = { id, org: user.org, createdBy: user.email, createdAt: new Date().toISOString(), status: test ? "ready" : "draft", ...c, ...(test ? { test } : {}), price: price(c, planOf(user.org)?.id || ""), mediaBudget: c.dailyBudget * c.days, order: null };
  store.save();
  return send(res, 201, { campaign: view(db.campaigns[id]) });
}

function list({ req, res }) {
  const user = signedIn(req);
  const campaigns = Object.values(store.get().campaigns).filter(c => c.org === user.org)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(c => ({ id: c.id, name: c.name, character: c.character, brand: c.brand, status: c.status, createdAt: c.createdAt, platforms: c.platforms, variants: c.variants.length, price: c.price, mediaBudget: c.mediaBudget, lock: c.lockMonths > 0 }));
  return send(res, 200, { campaigns });
}

function read({ req, res, params }) { return send(res, 200, { campaign: view(own(req, params.id)) }); }

// Order numbers come from a counter, never from a count of orders, so concurrent orders cannot
// share one. The counter is rebuilt from the highest saved number whenever db.meta is absent.
function nextOrderId(db) {
  const meta = db.meta ||= {};
  if (!Number.isInteger(meta.nextOrder)) {
    const used = Object.keys(db.orders).map(k => Number(/^RO-(\d+)$/.exec(k)?.[1])).filter(Number.isInteger);
    meta.nextOrder = Math.max(FIRST_ORDER_NUMBER - 1, ...used) + 1;
  }
  let id;
  do id = "RO-" + meta.nextOrder++; while (db.orders[id]);
  return id;
}

const ordering = new Set();   // campaign ids with an order being placed in this process

async function order({ req, res, params }) {
  const c = own(req, params.id), db = store.get();
  if (c.order && c.status === "awaiting_payment") return send(res, 200, { order: db.orders[c.order], campaign: view(c) });
  if (ordering.has(c.id)) throw fail(409, "ordering", "This campaign is being ordered. Try again in a moment.");
  // "ordering" left over from a process that stopped mid-order counts as a draft.
  if (c.status !== "draft" && c.status !== "ordering") throw fail(409, "bad_status", "This campaign has already been ordered.");
  // Claimed before the first await, so a second request cannot pass the check above meanwhile.
  ordering.add(c.id);
  c.status = "ordering";
  const o = { id: nextOrderId(db), campaign: c.id, org: c.org, amount: c.price.total, currency: "INR", status: "awaiting_payment", method: payments.method, createdAt: new Date().toISOString() };
  try { o.payment = await payments.create(o); }
  catch (e) { c.status = "draft"; throw e; }
  finally { ordering.delete(c.id); }
  db.orders[o.id] = o;
  c.order = o.id; c.status = "awaiting_payment";
  store.save();
  return send(res, 201, { order: o, campaign: view(c) });
}

let _firePaid = null;
export function setFirePaid(fn) { _firePaid = fn; }

export function markPaid(orderId) {
  const db = store.get(), o = db.orders[orderId];
  if (!o) return null;
  if (o.status !== "paid") {
    o.status = "paid"; o.paidAt = new Date().toISOString();
    const c = db.campaigns[o.campaign];
    if (c && c.status === "awaiting_payment") c.status = "ready";
    store.save();
    if (_firePaid) _firePaid(o);
  }
  return o;
}

function paid({ req, res, params }) {
  const token = process.env.ROSTER_ADMIN_TOKEN, given = req.headers["x-roster-admin"];
  if (!token || typeof given !== "string" || !sameText(given, token)) throw fail(403, "forbidden", "Admin token required.");
  const o = markPaid(params.id);
  if (!o) throw fail(404, "not_found", "No such order.");
  return send(res, 200, { order: o, campaign: { id: o.campaign, status: store.get().campaigns[o.campaign]?.status } });
}

function results({ req, res, params, body }) {
  const c = own(req, params.id);
  if (!Number.isInteger(body.variant) || !c.variants[body.variant]) throw invalid("variant must be the index of one of this campaign's variants.");
  const reported = { impressions: number(body.impressions, "impressions", 0, MAX_REPORTED), spend: number(body.spend, "spend", 0, MAX_REPORTED) };
  for (const k of ["clicks", "conversions", "revenue"]) if (body[k] != null) reported[k] = number(body[k], k, 0, MAX_REPORTED);
  reported.updatedAt = new Date().toISOString();
  c.variants[body.variant].reported = reported;
  store.save();
  return send(res, 200, { campaign: view(c) });
}

function status({ req, res, params, body }) {
  const c = own(req, params.id);
  if (!["live", "paused", "ended"].includes(body.status)) throw invalid('status must be "live", "paused" or "ended".');
  if (!["ready", "live", "paused"].includes(c.status)) throw fail(409, "bad_status", `A campaign that is ${c.status.replace("_", " ")} cannot be set ${body.status}.`);
  c.status = body.status;
  store.save();
  return send(res, 200, { campaign: view(c) });
}

function pack({ req, res, params }) {
  const c = own(req, params.id), origin = originOf(req);
  return send(res, 200, {
    campaign: { id: c.id, name: c.name, status: c.status, landingUrl: c.landingUrl, platforms: c.platforms, dailyBudget: c.dailyBudget, days: c.days },
    variants: c.variants.map((v, i) => ({
      label: v.label, kind: v.kind, video: v.video, image: v.image, primaryText: v.body, headline: v.headline, cta: v.cta,
      directUrl: directUrl(c, i), urlTags: urlTags(c, i), trackedUrl: `${origin}/r/${v.code}`
    })),
    notes: { directUrl: "Use this as the ad's destination URL.", urlTags: "For Meta's \"URL parameters\" field, when the ad's destination is the plain landing URL.", trackedUrl: "For organic posts, WhatsApp and email only. Do not use it as an ad destination." },
    snippet: snippet(origin)
  });
}

export const routes = [
  ["POST", "/api/campaigns", create],
  ["GET", "/api/campaigns", list],
  ["GET", "/api/campaigns/:id", read],
  ["POST", "/api/campaigns/:id/order", order],
  ["POST", "/api/campaigns/:id/results", results],
  ["POST", "/api/campaigns/:id/status", status],
  ["GET", "/api/campaigns/:id/pack", pack],
  ["POST", "/api/admin/orders/:id/paid", paid]
];
