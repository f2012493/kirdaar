// Plans, quotas and the cloud cost ledger.
//   GET  /api/plans               public: plans, prices, quotas, whether draft/HD cloud rendering is on
//   GET  /api/plan                signed in: this company's plan, what it has used and what is left
//   POST /api/admin/plan          {org, plan, months?, hdCredits?} (x-roster-admin): mark a plan paid by hand
//   GET  /api/admin/margins       (x-roster-admin): gross margin per plan from the price table
// Every cloud shot is written to the ledger (backend, model, seconds, estimated cost). A monthly
// cloud budget (ROSTER_CLOUD_BUDGET_INR, default 25000) stops cloud renders; they fall back to the
// studio GPU with a message saying so. Quotas are per company (org) per calendar month in IST;
// the free plan's are for the lifetime of the company. A reel counts against the plan wherever it
// renders; local GPU renders also keep the studio's own caps (ROSTER_CLIPS_PER_HOUR,
// ROSTER_REELS_PER_DAY). Past the quota a reel is refused with 402 "quota". Kept in DATA_DIR/billing.json.
//
// TODO(payments): Razorpay Subscriptions for starter/growth. Create the plans in the Razorpay
// dashboard, put their ids in RAZORPAY_PLAN_STARTER / RAZORPAY_PLAN_GROWTH, then add
// POST /v1/subscriptions {plan_id, total_count, notes:{org}} -> checkout with subscription_id, verify
// HMAC(payment_id + "|" + subscription_id) and handle the subscription.charged webhook by calling
// setPlan(). Until then the team marks a plan paid with POST /api/admin/plan after an invoice.
//
// Studio mode (ROSTER_SITE_MODE=studio, design section 8): no plans or quotas; every reel is paid from the company's
// wallet (wallet.mjs) and renders on Higgsfield, never on the studio GPU. choose() prices each shot from Higgsfield's
// estimate (priceInr), commit() holds the total on the wallet, each fresh clip is charged once as it lands (keyed by
// the provider idempotency key), and settle() releases what wasn't spent. Up to ROSTER_STUDIO_ACTIVE (2) reels per
// company render at once, ROSTER_CLOUD_CONCURRENCY (3) clips across the site, and the monthly ceiling
// ROSTER_CLOUD_BUDGET_INR pauses new renders ("busy", the admin is emailed) instead of falling back to the GPU.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { send, fail, sameText } from "./http.mjs";
import { userFor, mailer } from "./accounts.mjs";
import { available, backendOf, modelInfo, shotCostUsd, cloudShooter, estimateUsd, limiter, fairLimiter } from "./video.mjs";
import { mode } from "./playonly.mjs";
import * as wallet from "./wallet.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// ---- the price table: test prices from the revenue note of 18 Nov 2026 (docs/revenue.md).
// Override with ROSTER_PLANS as JSON, merged per plan. "drafts" are reels a month, "hd" how many of
// those may be HD; every reel includes its no-character version. Locks, licence fees, extras and the
// pay-on-results option are in offer.mjs.
const DEFAULT_PLANS = {
  free:    { label: "Free",    priceInr: 0,      drafts: 2,  hd: 0,  stills: 0,   period: "lifetime",
             blurb: "2 reels, each with its plain version. No card and no fee if they win; they are yours to run" },
  starter: { label: "Starter", priceInr: 14999,  drafts: 4,  hd: 1,  stills: 40,  period: "month",
             blurb: "4 reels and 40 stills a month, the public-domain cast, the holdout report" },
  growth:  { label: "Growth",  priceInr: 49999,  drafts: 12, hd: 4,  stills: 150, period: "month",
             blurb: "12 reels and 150 stills a month, the advanced brief, one public-domain category lock, Meta publishing" },
  brand:   { label: "Brand",   priceInr: 150000, drafts: 20, hd: 10, stills: 400, period: "month", from: true, sales: true,
             blurb: "Licensed characters, locks across categories and markets, invoice and PO, a clearance pack, named support. Licence fees extra" }
};
function jsonEnv(name) { try { return JSON.parse(process.env[name] || "null"); } catch { return null; } }
export function plans() {
  const over = jsonEnv("ROSTER_PLANS") || {};
  return Object.fromEntries(Object.entries({ ...DEFAULT_PLANS, ...over }).map(([k, v]) => [k, { ...DEFAULT_PLANS[k], ...v }]));
}
export const hdAddonInr = () => Number(process.env.ROSTER_HD_ADDON_INR || 999);
export const usdInr = () => Number(process.env.ROSTER_USD_INR || 90);            // conservative; check before pricing
export const gatewayFee = () => Number(process.env.ROSTER_GATEWAY_FEE || 0.0236); // Razorpay 2% + 18% GST on the fee
export const budgetInr = () => Number(process.env.ROSTER_CLOUD_BUDGET_INR || 25000);

// ---- credits top-up product (used by billing.mjs for the top-up purchase flow)
export const TOPUP = { credits: 1, priceInr: Number(process.env.ROSTER_TOPUP_PRICE || 999), label: "HD reel add-on" };
// One more reel, bought singly: the small first payment before a subscription. A test price.
export const reelPriceInr = () => Number(process.env.ROSTER_REEL_PRICE || 499);
export function addReels(org, n, by = "reel") {
  const rec = (db().plans ||= {})[org] ||= { org };
  rec.reelCredits = Math.max(0, (rec.reelCredits || 0) + Math.max(1, Math.round(n)));
  rec.updatedAt = new Date().toISOString(); rec.by = by;
  save();
}
export function addCredits(org, n, by = "topup") {
  const rec = (db().plans ||= {})[org] ||= { org };
  rec.hdCredits = Math.max(0, (rec.hdCredits || 0) + Math.max(1, Math.round(n)));
  rec.updatedAt = new Date().toISOString(); rec.by = by;
  save();
}
export const SHOT_SECONDS = 5;          // billed per shot; lines are 6-14 words, 3-4 s spoken
export const SHOTS_PER_REEL = 5;        // 3 character shots + 2 holdout shots

// Which cloud model renders each quality, best margin first; the first one with a key is used.
// Override with ROSTER_TIERS as JSON: {"draft":[{backend,model,resolution}], "hd":[...]}.
const DEFAULT_TIERS = {
  draft: [{ backend: "gemini", model: "gemini-omni-1.2-flash", resolution: "720p" },
          { backend: "fal", model: "google/gemini-omni-flash/v1.2/reference-to-video", resolution: "720p" }],
  hd:    [{ backend: "gemini", model: "gemini-omni-1.2-flash", resolution: "1080p" },
          { backend: "fal", model: "fal-ai/kling-video/o3/pro/reference-to-video", resolution: "1080p" }]
};
// Studio mode renders on Higgsfield only: Seedance 2.0 (or ROSTER_HF_VIDEO_MODEL) at 720p, unless ROSTER_TIERS says otherwise.
const studio = () => mode() === "studio";
// The plain version (holdout) renders on this same model: it is the control, so it may differ from the character version only by the character.
const studioTiers = () => ({ draft: [{ backend: "higgsfield", model: modelInfo("higgsfield").id, resolution: "720p" }] });
export function tiers() { return { ...(studio() ? studioTiers() : DEFAULT_TIERS), ...(jsonEnv("ROSTER_TIERS") || {}) }; }
export function tierRender(tier) {
  const r = (tiers()[tier] || []).find(c => (!studio() || backendOf(c.backend) === "higgsfield") && available(c.backend));
  return r ? { backend: backendOf(r.backend), model: modelInfo(r.backend, r.model).id, resolution: r.resolution, seconds: r.seconds || SHOT_SECONDS } : null;
}
// The render a tier would use if every key were present (for margins and the pricing page).
const planned = tier => { const r = (tiers()[tier] || [])[0]; return r && { ...r, seconds: r.seconds || SHOT_SECONDS }; };

export function reelCostInr(render, shots = SHOTS_PER_REEL) {
  if (!render || backendOf(render.backend) === "local") return 0;
  return +(shots * shotCostUsd(render.backend, render.model, render.resolution, render.seconds || SHOT_SECONDS) * usdInr()).toFixed(2);
}

// Gross margin of a plan if the company uses every reel it is given: (price - gateway fee - cloud cost) / price.
export function grossMargin(planId, { draft = planned("draft"), hd = planned("hd") } = {}) {
  const p = plans()[planId];
  if (!p) throw new Error("no such plan: " + planId);
  const cost = p.drafts * reelCostInr(draft) + p.hd * reelCostInr(hd);
  const price = p.priceInr, fee = price * gatewayFee();
  return { plan: planId, priceInr: price, cloudInr: +cost.toFixed(0), feeInr: +fee.toFixed(0), grossInr: +(price - fee - cost).toFixed(0), margin: price ? +((price - fee - cost) / price).toFixed(3) : null };
}
export function marginTable(opts) {
  const hdReel = reelCostInr(opts?.hd || planned("hd")), addon = hdAddonInr();
  return {
    usdInr: usdInr(), shotSeconds: SHOT_SECONDS, shotsPerReel: SHOTS_PER_REEL,
    draftReelInr: reelCostInr(opts?.draft || planned("draft")), hdReelInr: hdReel,
    plans: Object.keys(plans()).map(id => grossMargin(id, opts)),
    hdAddon: { priceInr: addon, cloudInr: hdReel, margin: +((addon * (1 - gatewayFee()) - hdReel) / addon).toFixed(3) }
  };
}

// ---- persistence: DATA_DIR/billing.json {plans, usage, ledger}, written 200 ms after a change through
// a fsynced .tmp and a rename (retried: on Windows an open file resists rename), last good copy kept as .bak.
let doc = null, dir = null, timer = null;
const billingFile = () => path.join(dir || process.env.DATA_DIR || path.join(ROOT, "data"), "billing.json");
function db() {
  if (doc) return doc;
  doc = { plans: {}, usage: {}, ledger: {} };
  for (const f of [billingFile(), billingFile() + ".bak"]) {
    try { const d = JSON.parse(fs.readFileSync(f, "utf8")); for (const k of Object.keys(doc)) if (d[k] && typeof d[k] === "object") doc[k] = d[k]; break; } catch {}
  }
  return doc;
}
function writeNow() {
  const file = billingFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(file + ".tmp", "w");
  try { fs.writeSync(fd, JSON.stringify(db())); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  for (let i = 0; ; i++) {
    try { if (fs.existsSync(file)) fs.copyFileSync(file, file + ".bak"); fs.renameSync(file + ".tmp", file); return; }
    catch (e) { if (i >= 4) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); }
  }
}
function save() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; try { writeNow(); } catch (e) { console.error("plans: could not save billing.json:", e.message); } }, 200);
  timer.unref?.();
}
export function flushBilling() { if (timer) { clearTimeout(timer); timer = null; } writeNow(); }
process.on("exit", () => { if (timer) { try { flushBilling(); } catch {} } });
// For tests: forget what is in memory and read `newDir` (or the current DATA_DIR) afresh.
export function resetBilling(newDir) { if (timer) { clearTimeout(timer); timer = null; } if (newDir) dir = newDir; doc = null; reserved.clear(); rendering.clear(); busyMailedAt = 0; return db(); }

// ---- who is on which plan
const month = (ms = Date.now()) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 7);   // IST
export function planOf(org) {
  const rec = (db().plans ||= {})[org], all = plans();
  const live = rec && all[rec.plan] && (!rec.until || Date.parse(rec.until) > Date.now());
  const id = live ? rec.plan : "free";
  return { id, ...all[id], until: live ? rec.until || null : null, hdCredits: rec?.hdCredits || 0, reelCredits: rec?.reelCredits || 0 };
}
export function setPlan(org, plan, { months = 1, hdCredits = 0, by = "admin" } = {}) {
  if (!plans()[plan]) throw fail(400, "invalid_request", "Unknown plan.");
  const now = new Date(), rec = (db().plans ||= {})[org] || { org };
  if (plan !== "free") {
    const from = rec.plan === plan && rec.until && Date.parse(rec.until) > now ? new Date(rec.until) : now;
    from.setMonth(from.getMonth() + Math.max(1, Math.min(24, Math.round(months))));
    rec.until = from.toISOString();
  } else rec.until = null;
  rec.plan = plan;
  rec.hdCredits = Math.max(0, (rec.hdCredits || 0) + Math.round(hdCredits));
  rec.updatedAt = now.toISOString(); rec.by = by;
  db().plans[org] = rec;
  save();
  return planOf(org);
}

export function usageOf(org, plan = planOf(org)) {
  const m = month(), used = { drafts: 0, hd: 0 };
  for (const u of Object.values(db().usage || {})) {
    if (u.org !== org || u.status === "refunded") continue;
    // Free reels made before upgrading are not taken out of the first paid month.
    if (plan.period !== "lifetime" && (u.month !== m || plans()[u.plan]?.period === "lifetime")) continue;
    if (plan.period === "lifetime" && u.plan !== plan.id) continue;
    if (u.charge === "draft") used.drafts++;
    else if (u.charge === "hd") used.hd++;
  }
  return used;
}
export function planView(org) {
  const p = planOf(org), used = usageOf(org, p);
  return { id: p.id, label: p.label, period: p.period, until: p.until, limits: { drafts: p.drafts, hd: p.hd }, used, hdCredits: p.hdCredits, reelCredits: p.reelCredits,
    left: { drafts: Math.max(0, p.drafts - used.drafts) + p.reelCredits, hd: Math.max(0, p.hd - used.hd) + p.hdCredits }, cloud: { draft: !!tierRender("draft"), hd: !!tierRender("hd") } };
}

// ---- the budget: what was spent this month, plus what queued cloud reels are expected to spend
const reserved = new Map();      // job id -> estimated INR, while it renders
export function monthSpendInr(m = month()) {
  return +Object.values(db().ledger || {}).filter(e => e.month === m).reduce((n, e) => n + (e.inr || 0), 0).toFixed(2);
}
const reservedInr = () => [...reserved.values()].reduce((n, x) => n + x, 0);

// ---- studio mode: the wallet pays
const rendering = new Map();     // job id -> org, while a studio reel holds wallet money and renders
let busyMailedAt = 0;
const activeCap = () => Number(process.env.ROSTER_STUDIO_ACTIVE || 2);
const activeFor = org => [...rendering.values()].filter(o => o === org).length;
let studioLimit = null;           // clips rendering at once across the site in studio mode
// Accounts take turns for the site's clip slots (video.mjs fairLimiter), and each waiting reel can see its place.
const cloudLimitStudio = () => studioLimit ||= fairLimiter(Number(process.env.ROSTER_CLOUD_CONCURRENCY || 3));
export const studioQueue = cloudLimitStudio;
export const studioSlots = () => Number(process.env.ROSTER_CLOUD_CONCURRENCY || 3);
const OFFLINE = { ok: false, status: 503, code: "rendering_offline", message: "Rendering is offline for a moment. Your wallet wasn't charged." };
const BUSY = { ok: false, status: 503, code: "busy", message: "Rendering is paused for a short while. Your wallet wasn't charged." };
const modelLabel = r => modelInfo(r.backend, r.model).label.replace(/\s*\([^)]*\)\s*$/, "");
// The line items a reel is quoted, held and charged by: one per shot, character shots first, then the plain version.
function shotLines(render, eachInr, { name = "", shots = 0, holdout = 0 } = {}) {
  const tail = `${modelLabel(render)} · ${render.seconds} s`;
  return [
    ...Array.from({ length: shots }, (_, i) => ({ label: [`Shot ${i + 1}`, name, tail].filter(Boolean).join(" · "), inr: eachInr })),
    ...Array.from({ length: holdout }, (_, i) => ({ label: `Plain version · shot ${i + 1} of ${holdout}`, inr: eachInr }))
  ];
}
// What a studio reel of `shots` character shots and `holdout` plain shots costs, priced from Higgsfield's estimate.
const studioRender = quality => { const tier = quality === "hd" && tierRender("hd") ? "hd" : "draft"; return { tier, render: tierRender(tier) }; };
async function studioEstimate(quality, meta) {
  const { tier, render } = studioRender(quality);
  if (!render) return { ...OFFLINE };
  const usd = await estimateUsd(render.backend, render.model, { resolution: render.resolution, seconds: render.seconds, refs: 1 });
  const each = wallet.priceInr(usd), n = meta.shots + meta.holdout;
  // quotedInr: each shot's quoted price by part and index; the buyer is charged exactly this when the shot lands.
  return { ok: true, tier, render, lines: shotLines(render, each, meta), estimateInr: each * n, costInr: +(usd * n * usdInr()).toFixed(2),
    quotedInr: { character: Array(meta.shots).fill(each), holdout: Array(meta.holdout).fill(each) } };
}
const shotCounts = (shots, meta = {}) => {
  const n = Math.max(0, Math.round(Number(shots) || 0)), holdout = Math.min(n, Math.max(0, Math.round(Number(meta.holdout) || 0)));
  return { name: String(meta.name || "").slice(0, 60), shots: n - holdout, holdout };
};
function mailBusy(spentInr, estimateInr) {
  if (Date.now() - busyMailedAt < 3600e3) return;
  busyMailedAt = Date.now();
  const m = mailer(), to = process.env.LEADS_TO || process.env.SMTP_USER;
  const subject = "Kirdaar: renders paused at the monthly cloud ceiling";
  if (!m || !to) { console.log(`plans: ${subject} (no mailer configured)`); return; }
  const text = `This month's Higgsfield spend is ₹${spentInr.toFixed(2)} (with renders in progress); a new reel needing about ₹${estimateInr.toFixed(2)} would pass ROSTER_CLOUD_BUDGET_INR (₹${budgetInr()}).\nNew renders answer "busy" until the ceiling is raised or the month turns. Nothing falls back to the studio GPU.`;
  const oops = e => console.error("plans: busy mail failed:", e?.message || e);
  try { Promise.resolve(m.send({ to, subject, text })).catch(oops); } catch (e) { oops(e); }
}
async function chooseStudio(org, quality, shots, meta) {
  if (!studioRender(quality).render) return { ...OFFLINE };
  const cap = activeCap();
  if (activeFor(org) >= cap) return { ok: false, status: 429, code: "one_at_a_time", message: `You have ${cap} reels rendering. Start the next one when one finishes.` };
  const e = await studioEstimate(quality, shotCounts(shots, meta));
  if (!e.ok) return e;
  const spent = monthSpendInr() + reservedInr();
  if (spent + e.costInr > budgetInr()) { mailBusy(spent, e.costInr); return { ...BUSY }; }
  return { ok: true, tier: e.tier, render: e.render, charge: "wallet", estimateInr: e.estimateInr, costInr: e.costInr, lines: e.lines, quotedInr: e.quotedInr, note: "" };
}
// POST /api/reels/quote: the reel's line items before it is approved, and what is missing from the wallet.
export async function quote(org, { name = "", shots = 0, holdout = 0, quality } = {}) {
  const e = await studioEstimate(quality, shotCounts(shots + holdout, { name, holdout }));
  if (!e.ok) return e;
  const availableInr = wallet.balance(org).availableInr;
  return { ok: true, lines: e.lines, totalInr: e.estimateInr, availableInr, needInr: Math.max(0, +(e.estimateInr - availableInr).toFixed(2)) };
}
// A cloud reel's shots that the video service refused (not charged): the message the reel ends with.
function refusedMessage(part, shots = []) {
  const n = Math.min(...shots) + 1;
  return `${part === "holdout" ? "Plain version shot" : "Shot"} ${Number.isFinite(n) ? n : 1} was refused by the video service and wasn't charged. Edit that shot and approve again.`;
}

// Decide how a new reel renders. Returns {ok:false, status, code, message} or
//   {ok:true, tier, render (null = studio GPU), charge ("draft"|"hd"|"hd_credit"|null), estimateInr, note}
// In studio mode `meta` {name, holdout} names the character and says how many of `shots` are the plain version (for the
// line items), the render is never the GPU and `charge` is "wallet"; see chooseStudio.
export async function choose(org, quality, shots = SHOTS_PER_REEL, meta = {}) {
  if (studio()) return chooseStudio(org, quality, shots, meta);
  const tier = quality === "hd" ? "hd" : "draft";
  const p = planOf(org), used = usageOf(org, p);
  let charge = "draft";
  // A reel counts against the plan wherever it renders. The one exception: an HD reel that falls
  // back to the studio GPU is not HD, so it is not charged as one.
  const gpu = note => ({ ok: true, tier: "local", render: null, charge: tier === "hd" ? null : charge, estimateInr: 0, note });
  if (tier === "hd") {
    if (used.hd < p.hd) charge = "hd";
    else if (p.hdCredits > 0) charge = "hd_credit";
    else return { ok: false, status: 402, code: "hd_quota", message: p.hd ? `You've used this month's ${p.hd} HD reel${p.hd > 1 ? "s" : ""}. Add an HD reel for ₹${hdAddonInr().toLocaleString("en-IN")} or render a draft.` : `HD reels come with the Starter and Growth plans, or as a ₹${hdAddonInr().toLocaleString("en-IN")} add-on.` };
  } else if (used.drafts >= p.drafts && p.reelCredits > 0) {
    charge = "reel_credit";
  } else if (used.drafts >= p.drafts) {
    const s = plans().starter, one = ` Or buy one more reel for ₹${reelPriceInr().toLocaleString("en-IN")}.`;
    return { ok: false, status: 402, code: "quota", message: p.period === "lifetime"
      ? `You've made your ${p.drafts} free reels. Starter gives you ${s.drafts} reels a month for ₹${s.priceInr.toLocaleString("en-IN")}.${one}`
      : `You've made this month's ${p.drafts} reels. More arrive on the 1st, or move up a plan.${one}` };
  }
  const render = tierRender(tier);
  if (!render) return tier === "hd" ? { ok: false, status: 409, code: "hd_unavailable", message: "HD rendering isn't switched on yet. Render a draft for now." } : gpu("");
  const estimateInr = reelCostInr(render, shots);
  if (monthSpendInr() + reservedInr() + estimateInr > budgetInr()) return gpu("Our cloud renderer is at its monthly limit, so this reel renders on the studio GPU instead (slower).");
  return { ok: true, tier, render, charge, estimateInr, note: "" };
}

// The reel was accepted: count it against the quota and hold its estimate against the budget.
// In studio mode: hold the estimate on the wallet. Returns {ok:true} or the wallet's refusal unchanged
// ({ok:false, status:402, code:"top_up", needInr} or {ok:false, status:503, code:"float", message}), and then no job may
// be created. Outside studio mode it returns nothing, as before.
export function commit(org, jobId, c) {
  if (studio()) return commitStudio(org, jobId, c);
  if (!c.charge) return;
  const p = planOf(org);
  (db().usage ||= {})[jobId] = { org, job: jobId, plan: p.id, charge: c.charge, tier: c.tier, backend: c.render?.backend, model: c.render?.model, month: month(), at: new Date().toISOString(), status: "active" };
  if (c.charge === "hd_credit") db().plans[org].hdCredits = Math.max(0, (db().plans[org].hdCredits || 0) - 1);
  if (c.charge === "reel_credit") db().plans[org].reelCredits = Math.max(0, (db().plans[org].reelCredits || 0) - 1);
  reserved.set(jobId, c.estimateInr || 0);
  save();
}
function commitStudio(org, jobId, c) {
  if (!c.render) return { ok: true };    // GPU work isn't paid from the wallet (and can't run in studio mode)
  // Checked again here, with nothing async in between, so two approvals at once can't both slip past choose().
  const cap = activeCap();
  if (activeFor(org) >= cap) return { ok: false, status: 429, code: "one_at_a_time", message: `You have ${cap} reels rendering. Start the next one when one finishes.` };
  const h = wallet.hold(org, jobId, c.estimateInr, c.lines || []);
  if (!h.ok) return h;
  rendering.set(jobId, org);
  reserved.set(jobId, c.costInr ?? +(c.estimateInr / wallet.margin()).toFixed(2));
  return { ok: true, holdId: h.holdId };
}
// The render finished (ok) or failed: release the hold; a failed reel gives its quota back.
// In studio mode the wallet hold is released too: what wasn't charged goes back to the company's available balance.
export function settle(jobId, ok) {
  if (studio()) { rendering.delete(jobId); wallet.release(jobId); }
  reserved.delete(jobId);
  const u = db().usage?.[jobId];
  if (!u || ok || u.status === "refunded") return;
  u.status = "refunded";
  if (u.charge === "hd_credit" && db().plans[u.org]) db().plans[u.org].hdCredits = (db().plans[u.org].hdCredits || 0) + 1;
  if (u.charge === "reel_credit" && db().plans[u.org]) db().plans[u.org].reelCredits = (db().plans[u.org].reelCredits || 0) + 1;
  save();
}
// Re-hold a job's estimate after a restart (its quota is already counted).
// In studio mode the wallet hold lives on in wallet.json, so nothing is held again; the job counts as rendering for
// `org` again, and its provider-cost share is re-reserved against the monthly ceiling.
export function resume(jobId, estimateInr, org) {
  if (studio()) {
    if (org) rendering.set(jobId, org);
    if (estimateInr) reserved.set(jobId, +(estimateInr / wallet.margin()).toFixed(2));
    return;
  }
  if (estimateInr) reserved.set(jobId, estimateInr);
}

// One paid cloud clip.
export function record({ org, job, part, backend, model, resolution, seconds, costUsd }) {
  const id = "C" + crypto.randomBytes(6).toString("hex");
  (db().ledger ||= {})[id] = { id, at: new Date().toISOString(), month: month(), org, job, part, backend, model, resolution, seconds, usd: costUsd, inr: +(costUsd * usdInr()).toFixed(2) };
  save();
  return id;
}

// renderReel's `shoot` option for a studio job on its cloud render; each paid clip goes in the ledger.
export function shooterFor(j, part) {
  if (studio()) return studioShooter(j, part);
  return cloudShooter(j.spec.render, { onShot: r => record({ org: j.org, job: j.id, part, ...r }) });
}
// Studio mode: each fresh clip is charged to the wallet once, at the price quoted for that shot (j.spec.quotedInr);
// the provider's costUsd still comes off the float. A job without a quote (made before quotes were kept) pays priceInr(costUsd). The provider idempotency key is hash(clip key, job id):
// the same shot retried in the same job (after a restart, say) reuses it, so Higgsfield doesn't run it twice and the
// wallet, deduplicating by genId, doesn't charge it twice. A clip already on disk is never charged.
const genIdOf = (clipKey, jobId) => crypto.createHash("sha256").update(clipKey + ":" + jobId).digest("hex").slice(0, 40);
function studioShooter(j, part) {
  const first = part === "holdout" ? (j.spec.shots || []).length : 0;
  const labelOf = i => wallet.receipt(j.id).estimate[first + i]?.label || (part === "holdout" ? `Plain version · shot ${i + 1}` : `Shot ${i + 1}`);
  const shoot = cloudShooter(j.spec.render, {
    limit: cloudLimitStudio(),
    slot: { key: j.org, job: j.id },
    idem: k => genIdOf(k, j.id),
    // A shot whose Higgsfield job was given up on may still be billed to the house: recorded for the admin.
    onLost: x => wallet.lost(j.org, j.id, { ...x, what: `${part} ${x.what}` }),
    onShot: r => {
      wallet.charge(j.org, j.id, { label: labelOf(r.shot), costUsd: r.costUsd, priceInr: j.spec.quotedInr?.[part]?.[r.shot], part, shot: r.shot, genId: r.genId });
      record({ org: j.org, job: j.id, part, ...r });
    }
  });
  return async (jobs, dirs, onProgress) => {
    try { return await shoot(jobs, dirs, onProgress); }
    catch (e) { if (e?.code === "provider_failed") e.reelMessage = refusedMessage(part, e.shots); throw e; }
  };
}
// A cloud reel's shots render at once: about one clip's time (Omni Flash: 11 s to a few minutes).
export const CLOUD_MINUTES = Number(process.env.ROSTER_CLOUD_MINUTES || 3);

export function cloudSummary() {
  const m = month(), rows = Object.values(db().ledger || {}).filter(e => e.month === m), by = {};
  for (const e of rows) { const k = e.backend + ":" + e.model; by[k] ||= { clips: 0, seconds: 0, inr: 0 }; by[k].clips++; by[k].seconds += e.seconds || 0; by[k].inr = +(by[k].inr + e.inr).toFixed(2); }
  const reels = new Set(rows.map(e => e.job)).size;
  return { month: m, spentInr: monthSpendInr(m), reservedInr: +reservedInr().toFixed(2), budgetInr: budgetInr(), reels, clips: rows.length, byModel: by, live: { draft: tierRender("draft"), hd: tierRender("hd") } };
}

// ---- routes
function admin(req) {
  const token = process.env.ROSTER_ADMIN_TOKEN, given = req.headers["x-roster-admin"];
  if (!token || typeof given !== "string" || !sameText(given, token)) throw fail(403, "forbidden", "Admin token required.");
}
function publicPlans({ res }) {
  // Studio mode sells no plans: the wallet pays per shot. A shot's price here is from the table (no provider call per page view).
  if (studio()) {
    const r = tierRender("draft");
    return send(res, 200, { currency: "INR", wallet: true, plans: [], topups: wallet.TOPUPS,
      shot: r ? { model: modelLabel(r), seconds: r.seconds, estimateInr: wallet.priceInr(shotCostUsd(r.backend, r.model, r.resolution, r.seconds)) } : null,
      cloud: { draft: !!r, hd: !!tierRender("hd") } });
  }
  const all = plans();
  return send(res, 200, {
    currency: "INR", hdAddonInr: hdAddonInr(), reelPriceInr: reelPriceInr(),
    plans: Object.entries(all).map(([id, p]) => ({ id, label: p.label, priceInr: p.priceInr, period: p.period, drafts: p.drafts, hd: p.hd, stills: p.stills,
      from: !!p.from, sales: !!p.sales, blurb: p.blurb })),
    cloud: { draft: !!tierRender("draft"), hd: !!tierRender("hd") }
  });
}
function myPlan({ req, res }) {
  const u = userFor(req);
  if (!u) throw fail(401, "signed_out", "Sign in with your work email first.");
  return send(res, 200, { org: u.org, plan: planView(u.org) });
}
function adminPlan({ req, res, body }) {
  admin(req);
  const org = String(body.org || "").trim().toLowerCase();
  if (!/^[a-z0-9.-]{3,253}$/.test(org)) throw fail(400, "invalid_request", "Which company (org domain)?");
  return send(res, 200, { org, plan: setPlan(org, String(body.plan || ""), { months: Number(body.months) || 1, hdCredits: Number(body.hdCredits) || 0 }), usage: planView(org) });
}
function adminMargins({ req, res }) { admin(req); return send(res, 200, { ...marginTable(), cloud: cloudSummary() }); }

export const routes = [
  ["GET", "/api/plans", publicPlans],
  ["GET", "/api/plan", myPlan],
  ["POST", "/api/admin/plan", adminPlan],
  ["GET", "/api/admin/margins", adminMargins]
];
