// The prepaid rupee wallet: one balance per org (design section 8). Every studio sign-in gets org = its own email, so
// each person has their own wallet; shared company wallets come later, with invites.
//   GET  /api/wallet           signed in: {org, balance, topups (this org's), termsAccepted, termsVersion, upiId, amounts, configured}
//   POST /api/wallet/terms     {version}                 accept the wallet terms (public/terms.html)
//   POST /api/wallet/topup     {amountInr, state, gstin?} -> {ref, amountInr, gstInr, payInr, upiId}: pay by UPI with ref as the note
//   POST /api/wallet/paid      {ref}                     the buyer's "I've paid"; the admin is emailed once
//   With Razorpay keys (env, else DATA_DIR/razorpay.env) the top-up also opens a Razorpay order and the wallet is
//   credited automatically, exactly once, by whichever arrives first:
//   POST /api/wallet/razorpay/verify  {ref, razorpay_order_id, razorpay_payment_id, razorpay_signature} -> {topup, balance}
//                                     (202 {pending} while the payment is only authorized; the webhook credits it)
//   POST /api/wallet/razorpay/webhook X-Razorpay-Signature over the raw body; payment.captured / order.paid
//   A buyer outside India sends {country} (ISO-2) instead of a state: an export of services, zero-rated with
//   CASTLY_LUT_ARN in business.env, else IGST 18%. If Razorpay says the payment wasn't international, it becomes a
//   domestic IGST supply (credit = paid / 1.18) and the desk flags it.
//   GET  /api/admin/wallet     (x-roster-admin): pending top-ups with the suggested Higgsfield top-up, the float, open holds
//                              ({jobId, org, heldInr, at, ageMin}) and the provider's name, for the wallet desk (index.html #wallet)
//   POST /api/admin/wallet     (x-roster-admin): {ref} credits a top-up and emails the GST invoice; {hfUsd} records a Higgsfield top-up
//   POST /api/admin/wallet/release (x-roster-admin): {jobId} closes that job's open hold(s) -> {jobId, releasedInr}
//   POST /api/admin/wallet/comp    (x-roster-admin): {org, amountInr, reason} grants free credit outside any prize pool
// Rules: hold the estimate before any provider call; charge each step at Higgsfield cost x ROSTER_USD_INR x ROSTER_MARGIN
// rounded up to the rupee; release what wasn't used. The house never fronts money: a hold also needs the "float" (what
// the owner has added on Higgsfield's side, minus the provider cost of every charge, minus the provider share of open
// holds) to cover the hold's provider share; otherwise it waits as "queued, starts shortly" and the admin is emailed.
// Money is integer paise inside; the API takes and gives rupees with 2 decimals. Wallet money is never refunded and never
// expires. Kept in DATA_DIR/wallet.json {ledger, topups, terms, invoices:{seq}}. The ledger is append-only: entries are
// never edited, balances are always recomputed from it, and a hold's state comes from its charge and release entries.
//   ledger entry: {id, n, at, kind, ...}
//     credit  {org, paise, ref, invoiceNo, by}                  a top-up credited by the admin
//     hold    {org, job, paise, lines:[{label, paise}]}         an estimate held before rendering
//     charge  {org, job, hold, paise, usd, label, overPaise, genId?, part?, shot?}  one step actually spent (hold null if
//             none was open; overPaise = how much of it went past the hold; genId = provider idempotency key)
//     release {org, job, hold, paise}                           the hold closed; paise is what went back to available
//     hf      {usd, by}                                         money the owner added on Higgsfield's side
//     comp    {org, paise, by, reason, round, pool}              free credit from Kirdaar: a contest prize (pool: true, with its
//             round) or an ad-hoc grant. Spendable like any credit; no invoice, no GST, no top-up, no effect on the float
//     lost    {org, job, requestId, genId?, cancelled, what}     a provider job given up on (timeout or lost status); it
//             moves no money, but Higgsfield may still bill the house for it, so the admin is told
// Every money write is flushed before the call returns. If the flush fails the change is undone in memory and the call
// throws 500 wallet_write_failed (release only logs: what it frees is freed again at the next start). A wallet.json
// that exists but can't be read refuses every call with 500 wallet_unreadable; it is never replaced by an empty one.
// Business details (CASTLY_LEGAL_NAME, CASTLY_GSTIN, CASTLY_STATE, CASTLY_UPI_ID) come from the environment or
// DATA_DIR/business.env; without them top-ups answer 503 not_configured.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { send, fail, sameText, base32 } from "./http.mjs";
import { userFor, mailer, take } from "./accounts.mjs";
import { usdInr } from "./plans.mjs";
import { jsonFile } from "./jsonfile.mjs";

export const TERMS_VERSION = "2026-12-03";
export const TOPUPS = [500, 2000, 5000, 10000];          // placeholders to test
const GST_PCT = 18, FLOAT_LOW_USD = 5, HF_MAX_USD = 10000;
export const margin = () => Number(process.env.ROSTER_MARGIN || 1.6);
export const priceInr = costUsd => Math.ceil(+(costUsd * usdInr() * margin()).toFixed(6));

// ---- persistence
const file = jsonFile("wallet.json", () => ({ ledger: {}, topups: {}, terms: {}, invoices: { seq: {} } }));
let loudAt = 0;
function unreadable(e) {
  if (Date.now() - loudAt > 60e3) { loudAt = Date.now(); console.error("wallet: !!! REFUSING TO USE wallet.json:", e?.message || e); }
  return fail(500, "wallet_unreadable", "The wallet is unavailable right now. Nothing was charged.");
}
function db() { try { return file.db(); } catch (e) { throw unreadable(e); } }
// Money changes are written at once (fsync + rename). `fn` changes the document; if the write then fails, the document
// goes back to what it was before `fn` and the call throws, so nothing is believed that isn't on disk.
function transact(fn) {
  const before = JSON.stringify(db());
  const out = fn();
  try { file.flush(); }
  catch (e) {
    file.replace(JSON.parse(before));
    console.error("wallet: !!! could not save wallet.json, the change was undone:", e.message);
    throw fail(500, "wallet_write_failed", "The wallet couldn't be saved, so nothing changed. Try again in a minute.");
  }
  return out;
}
export function resetWallet(dir) { lastAlert.clear(); try { return file.reset(dir); } catch (e) { throw unreadable(e); } }
// At startup: read wallet.json now, so a bad file is reported at once (throws 500 wallet_unreadable).
export function load() { db(); return true; }

const paiseOf = inr => Math.round(Number(inr) * 100);
const rupees = p => Math.round(p) / 100;
const fmt = p => "₹" + (p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function append(entry) {
  const L = db().ledger, n = Object.keys(L).length + 1, id = "L" + n;
  L[id] = { id, n, at: new Date().toISOString(), ...entry };
  return L[id];
}
const entries = () => Object.values(db().ledger).sort((a, b) => a.n - b.n);

// Every hold with what has been charged against it and whether it is still open.
function holds() {
  const all = new Map();
  for (const e of entries()) {
    if (e.kind === "hold") all.set(e.id, { id: e.id, org: e.org, job: e.job, paise: e.paise, at: e.at, charged: 0, open: true });
    else if (e.kind === "charge" && all.has(e.hold)) all.get(e.hold).charged += e.paise;
    else if (e.kind === "release" && all.has(e.hold)) all.get(e.hold).open = false;
  }
  return [...all.values()].map(h => ({ ...h, left: Math.max(0, h.paise - h.charged) }));
}
const openHolds = () => holds().filter(h => h.open);

function tally(org) {
  let paise = 0;
  for (const e of entries()) if (e.org === org) { if (e.kind === "credit" || e.kind === "comp") paise += e.paise; else if (e.kind === "charge") paise -= e.paise; }
  const held = openHolds().filter(h => h.org === org).reduce((n, h) => n + h.left, 0);
  return { paise, held, available: paise - held };
}
export function balance(org) {
  const t = tally(org);
  return { balanceInr: rupees(t.paise), heldInr: rupees(t.held), availableInr: rupees(t.available) };
}

// ---- the house float on Higgsfield
export function floatUsd() {
  let usd = 0;
  for (const e of entries()) { if (e.kind === "hf") usd += e.usd; else if (e.kind === "charge") usd -= e.usd || 0; }
  return +usd.toFixed(6);
}
// Rupee value of the provider-cost share of what open holds may still spend.
const openShareInr = () => openHolds().reduce((n, h) => n + h.left, 0) / 100 / margin();
// The admin emails open with a link to the wallet desk, where each step is one click.
export const deskUrl = () => (process.env.PUBLIC_URL || "https://kirdaar-studio.netlify.app").replace(/\/+$/, "") + "/#wallet";
// Called after every recorded Higgsfield top-up, so reels waiting on the float can start (studio.mjs).
const floatListeners = new Set();
export function onFloat(fn) { floatListeners.add(fn); return () => floatListeners.delete(fn); }
export function hfTopup(usd, { by = "admin" } = {}) {
  const n = Number(usd);
  if (!Number.isFinite(n) || n <= 0 || n > HF_MAX_USD) throw fail(400, "invalid_request", `hfUsd must be between 0 and ${HF_MAX_USD}.`);
  transact(() => append({ kind: "hf", usd: n, by: String(by).slice(0, 80) }));
  for (const fn of floatListeners) { try { fn(); } catch (e) { console.error("wallet: a float listener failed:", e?.message || e); } }
  return floatUsd();
}
// ---- prize credits
const COMP_MAX_INR = 100000;
// `once` (prizes): a pool credit for the same org and round that is already in the ledger is returned, not written again.
export function grantComp(org, inr, { by = "admin", reason = "", round = null, pool = false, once = false } = {}) {
  org = String(org || "").trim().slice(0, 200);
  const n = Number(inr), paise = paiseOf(n);
  // The cap guards the desk's one-off grants; a pool prize is bounded by its round's frozen pool instead.
  if (!org || !Number.isFinite(n) || paise <= 0 || (!pool && n > COMP_MAX_INR)) throw fail(400, "invalid_request", `A credit needs an org and an amount from ₹0.01 to ₹${COMP_MAX_INR.toLocaleString("en-IN")}.`);
  if (once) { const seen = entries().find(e => e.kind === "comp" && e.pool && e.org === org && e.round === String(round)); if (seen) return { ok: true, compId: seen.id, balance: balance(org), existing: true }; }
  const e = transact(() => append({ kind: "comp", org, paise, by: String(by).slice(0, 80), reason: String(reason || "").slice(0, 120), round: round ? String(round).slice(0, 20) : null, pool: !!pool }));
  return { ok: true, compId: e.id, balance: balance(org) };
}
// Paise ever given to `org` as free credit (prizes and grants).
export const compsOf = org => entries().filter(e => e.kind === "comp" && e.org === String(org)).reduce((n, e) => n + e.paise, 0);
// Paise charged for one job (what its reel actually cost the buyer).
export const jobSpendPaise = jobId => entries().filter(e => e.kind === "charge" && e.job === String(jobId)).reduce((n, e) => n + e.paise, 0);
// The org's money history, newest first: top-ups, free credit and charges.
export function history(org) {
  const label = e => e.kind === "credit" ? `Top-up ${e.ref || ""}`.trim() : e.kind === "comp" ? (e.pool ? `Prize credit (round ${e.round})` : `Credit from Kirdaar: ${e.reason}`) : e.label || "Render";
  return entries().filter(e => e.org === String(org) && (e.kind === "credit" || e.kind === "comp" || e.kind === "charge")).slice(-50).reverse()
    .map(e => ({ at: e.at, kind: e.kind === "credit" ? "topup" : e.kind, label: label(e), inr: rupees(e.kind === "charge" ? -e.paise : e.paise) }));
}
function checkFloatLow() {
  const shareUsd = openShareInr() / usdInr(), f = floatUsd();
  if (f < shareUsd + FLOAT_LOW_USD) alertOnce("low", "Kirdaar: Higgsfield float low",
    `Record it on the wallet desk: ${deskUrl()}\n\nThe Higgsfield float is $${f.toFixed(2)}; open holds may still spend $${shareUsd.toFixed(2)} of it.\nAdd at least $${Math.max(FLOAT_LOW_USD, Math.ceil(shareUsd + FLOAT_LOW_USD - f))} on Higgsfield first, then record it on the desk.`);
}

// ---- holds, charges, releases
function cleanLines(lines) {
  return (Array.isArray(lines) ? lines : []).slice(0, 50).map(l => ({ label: String(l?.label || "").slice(0, 160), paise: paiseOf(Number(l?.inr) || 0) }));
}
// Synchronous on purpose: the check and the write happen with nothing in between, so concurrent holds can't overdraw.
// A job with an open hold gets that hold back (holding twice for one job would double the estimate).
export function hold(org, jobId, inr, lines = []) {
  org = String(org || ""); jobId = String(jobId || "");
  const paise = paiseOf(inr);
  if (!org || !jobId || !Number.isFinite(Number(inr)) || paise <= 0) throw fail(400, "invalid_request", "A hold needs an org, a job and a positive amount.");
  const open = openHolds().find(h => h.job === jobId && h.org === org);
  if (open) return { ok: true, holdId: open.id, existing: true };
  const t = tally(org);
  if (t.available < paise) return { ok: false, status: 402, code: "top_up", needInr: rupees(paise - t.available) };
  const room = floatUsd() * usdInr() - openShareInr(), need = paise / 100 / margin();
  if (room + 1e-9 < need) {
    alertOnce("blocked", "Kirdaar: render waiting on the Higgsfield float",
      `Record it on the wallet desk: ${deskUrl()}\n\nA ${fmt(paise)} hold for ${org} (job ${jobId}) is waiting: it needs $${(need / usdInr()).toFixed(2)} of Higgsfield balance and $${Math.max(0, room / usdInr()).toFixed(2)} is free.\nAdd money on Higgsfield first, then record it on the desk.`);
    return { ok: false, status: 503, code: "float", message: "queued, starts shortly" };
  }
  const e = transact(() => append({ kind: "hold", org, job: jobId, paise, lines: cleanLines(lines) }));
  checkFloatLow();
  return { ok: true, holdId: e.id };
}

// One step actually spent. Recorded even without an open hold (the provider has been paid either way).
// `genId` (optional) is the provider generation's idempotency key: a charge whose genId is already in the ledger,
// under any org or job, returns that first charge's result and writes nothing. Without a genId every call charges.
// `priceInr` (optional, rupees) is what the buyer was quoted for this step; it replaces priceInr(costUsd) on the buyer's
// line, while `costUsd` (what the provider charged) still comes off the float.
const chargeResult = e => ({ ok: true, chargeId: e.id, inr: rupees(e.paise), overHoldInr: rupees(e.overPaise || 0) });
export function charge(org, jobId, { label = "", costUsd, part, shot, genId, priceInr: quoted } = {}) {
  org = String(org || ""); jobId = String(jobId || "");
  const gid = genId === undefined || genId === null || genId === "" ? null : String(genId).slice(0, 200);
  if (gid) { const seen = entries().find(e => e.kind === "charge" && e.genId === gid); if (seen) return chargeResult(seen); }
  const usd = Number(costUsd);
  if (!Number.isFinite(usd) || usd < 0) throw fail(400, "invalid_request", "costUsd must be a number of dollars.");
  const h = openHolds().filter(x => x.job === jobId && x.org === org).pop();
  if (!h) console.error(`wallet: charge for job ${jobId} (${org}) with no open hold; recorded anyway`);
  const q = quoted === undefined || quoted === null || quoted === "" ? NaN : Number(quoted);
  const paise = Number.isFinite(q) && q >= 0 ? paiseOf(q) : priceInr(usd) * 100, overPaise = h ? Math.max(0, Math.min(paise, h.charged + paise - h.paise)) : paise;
  let e;
  try {
    e = transact(() => append({ kind: "charge", org, job: jobId, hold: h?.id || null, paise, usd, label: String(label).slice(0, 160), overPaise,
      ...(gid ? { genId: gid } : {}), ...(part !== undefined ? { part } : {}), ...(shot !== undefined ? { shot } : {}) }));
  } catch (err) {
    // The provider has been paid; this line is what the owner needs to charge it by hand.
    console.error(`wallet: !!! UNRECORDED CHARGE org=${org} job=${jobId} usd=${usd} paise=${paise} genId=${gid || "-"} label=${JSON.stringify(String(label).slice(0, 160))}`);
    throw err;
  }
  checkFloatLow();
  return chargeResult(e);
}

// Close the job's open hold(s): whatever wasn't charged goes back to available. Safe to call twice.
// Never throws (it runs in render clean-up): a release that can't be saved is logged and undone, and the hold is
// released again at the next start (releaseStale) or by the admin.
export function release(jobId) {
  try {
    const open = openHolds().filter(x => x.job === String(jobId));
    if (open.length) transact(() => { for (const h of open) append({ kind: "release", org: h.org, job: h.job, hold: h.id, paise: h.left }); });
    return { releasedInr: rupees(open.reduce((n, h) => n + h.left, 0)) };
  } catch (e) {
    console.error(`wallet: could not release job ${jobId}:`, e.message);
    return { releasedInr: 0, error: e.code || "wallet_write_failed" };
  }
}
// At startup: close every open hold whose job isn't queued or rendering any more (`live` holds the ids that are), stills
// included. A restart ends every still in flight, so their holds would otherwise stay held for ever.
export function releaseStale(live = new Set()) {
  const stale = [...new Set(openHolds().filter(h => !live.has(h.job)).map(h => h.job))], out = [];
  for (const job of stale) {
    const r = release(job);
    console.log(`wallet: released the stale hold on job ${job} at startup (${fmt(Math.round(r.releasedInr * 100))})${r.error ? " FAILED: " + r.error : ""}`);
    out.push({ jobId: job, ...r });
  }
  return out;
}
// A provider job given up on: it may still finish and be billed to the house. Recorded and the admin is told; never throws.
export function lost(org, jobId, { requestId = "", genId, cancelled = false, what = "" } = {}) {
  console.error(`wallet: !!! lost provider job org=${org} job=${jobId} request=${requestId} cancelled=${cancelled} ${what}`);
  try {
    transact(() => append({ kind: "lost", org: String(org || ""), job: String(jobId || ""), requestId: String(requestId).slice(0, 120), ...(genId ? { genId: String(genId).slice(0, 200) } : {}), cancelled: !!cancelled, what: String(what).slice(0, 120) }));
  } catch (e) { console.error("wallet: could not record the lost job:", e.message); }
  alertOnce("lost:" + requestId, "Kirdaar: a Higgsfield job was given up on",
    `Job ${jobId} (${org}) stopped waiting for Higgsfield request ${requestId} (${what || "timed out"}). ${cancelled ? "A cancel was accepted." : "The cancel did NOT go through: if it finishes, Higgsfield bills the house and the buyer is not charged."}\nCheck it on Higgsfield's side.`);
}

// What a job cost, line by line in the order it happened. `estimate` is the held lines, for the before/after view.
export function receipt(jobId) {
  const rows = entries().filter(e => e.job === String(jobId));
  const lines = rows.filter(e => e.kind === "charge" || (e.kind === "release" && e.paise > 0))
    .map(e => ({ label: e.kind === "charge" ? e.label : "Unused estimate back in your wallet", inr: rupees(e.paise), kind: e.kind }));
  const total = rows.filter(e => e.kind === "charge").reduce((n, e) => n + e.paise, 0), org = rows[0]?.org;
  const open = openHolds().filter(h => h.job === String(jobId));
  return {
    // leftInr: the balance; availableInr: what is free to spend (the balance minus open holds).
    lines, totalInr: rupees(total), leftInr: org ? balance(org).balanceInr : 0, availableInr: org ? balance(org).availableInr : 0,
    estimate: rows.filter(e => e.kind === "hold").flatMap(e => e.lines.map(l => ({ label: l.label, inr: rupees(l.paise) }))),
    heldInr: rupees(open.reduce((n, h) => n + h.left, 0)), open: open.length > 0
  };
}

// ---- business details, GST and invoices
const STATES = new Set("AN AP AR AS BR CH CG DN DD DL GA GJ HR HP JK JH KA KL LA LD MP MH MN ML MZ NL OD PY PB RJ SK TN TG TR UP UK WB".split(" "));
const STATE_ALIAS = { CT: "CG", OR: "OD", TS: "TG", UT: "UK" };
function stateCode(s) { const c = String(s || "").trim().toUpperCase(); const k = STATE_ALIAS[c] || c; return STATES.has(k) ? k : null; }
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
// A GSTIN's first two digits are its state's GST code. Old and merged codes are accepted too (AP 28/37, DD/DN 25/26).
const GST_STATE = { JK: ["01"], HP: ["02"], PB: ["03"], CH: ["04"], UK: ["05"], HR: ["06"], DL: ["07"], RJ: ["08"], UP: ["09"], BR: ["10"], SK: ["11"],
  AR: ["12"], NL: ["13"], MN: ["14"], MZ: ["15"], TR: ["16"], ML: ["17"], AS: ["18"], WB: ["19"], JH: ["20"], OD: ["21"], CG: ["22"], MP: ["23"],
  GJ: ["24"], DD: ["25", "26"], DN: ["25", "26"], MH: ["27"], AP: ["28", "37"], KA: ["29"], GA: ["30"], LD: ["31"], KL: ["32"], TN: ["33"], PY: ["34"],
  AN: ["35"], TG: ["36"], LA: ["38"] };

function readEnvFile(f) {
  const out = {};
  try {
    for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && !line.trim().startsWith("#")) out[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
    }
  } catch {}
  return out;
}
// Read on every call, so the owner can add business.env without a restart.
function business() {
  const env = readEnvFile(path.join(file.dir(), "business.env")), get = k => process.env[k] || env[k] || "";
  const b = { legalName: get("CASTLY_LEGAL_NAME"), gstin: get("CASTLY_GSTIN").toUpperCase(), state: stateCode(get("CASTLY_STATE")), upiId: get("CASTLY_UPI_ID") };
  return Object.values(b).every(Boolean) ? { ...b, lutArn: get("CASTLY_LUT_ARN").trim() || null } : null;
}

// ---- Razorpay: keys read on every call, so the owner can add razorpay.env without a restart
export function razorpayKeys() {
  const env = readEnvFile(path.join(file.dir(), "razorpay.env")), get = k => (process.env[k] || env[k] || "").trim();
  const keyId = get("RAZORPAY_KEY_ID"), keySecret = get("RAZORPAY_KEY_SECRET");
  return keyId && keySecret ? { keyId, keySecret, webhookSecret: get("RAZORPAY_WEBHOOK_SECRET") || null } : null;
}
const hmacHex = (secret, text) => crypto.createHmac("sha256", secret).update(text).digest("hex");
async function rzApi(keys, method, pathname, body) {
  const base = (process.env.RAZORPAY_BASE || "https://api.razorpay.com").replace(/\/$/, "");
  let r;
  try {
    r = await fetch(base + pathname, {
      method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
      headers: { authorization: "Basic " + Buffer.from(keys.keyId + ":" + keys.keySecret).toString("base64"), "content-type": "application/json" }
    });
  } catch { throw fail(502, "payment_unavailable", "We couldn't reach the payment service. Try again in a minute."); }
  let json = null;
  try { json = await r.json(); } catch {}
  if (!r.ok || !json) {
    console.error("wallet: razorpay", method, pathname, r.status, json?.error?.description || "");
    throw fail(502, "payment_failed", "The payment service couldn't start this payment. Try again in a minute.");
  }
  return json;
}
// The Indian financial year, 1 April to 31 March in IST: 3 Dec 2026 -> "2026-27".
export function fyOf(ms = Date.now()) {
  const d = new Date(ms + 5.5 * 3600e3), y = d.getUTCFullYear(), start = d.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}
const istDate = (ms = Date.now()) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);
function gstSplit(amountPaise, sameState) {
  const gst = Math.round(amountPaise * GST_PCT / 100);
  if (!sameState) return { igst: gst, gst };
  const cgst = Math.round(gst / 2);
  return { cgst, sgst: gst - cgst, gst };
}

// ---- terms
export function termsAccepted(user) { return db().terms[user?.email]?.version === TERMS_VERSION; }
export function acceptTerms(user, version) {
  if (!user?.email) throw fail(401, "signed_out", "Sign in with your work email first.");
  if (version !== TERMS_VERSION) throw fail(400, "terms_version", "These terms have changed. Reload the page and read them again.");
  transact(() => { db().terms[user.email] = { version, org: user.org, at: new Date().toISOString() }; });
  return { termsAccepted: true, version };
}

// ---- top-ups: manual UPI
function topupView(t) {
  return { ref: t.ref, email: t.email, amountInr: rupees(t.amountPaise), gstInr: rupees(t.tax.gst), payInr: rupees(t.payPaise), state: t.state, country: t.country || null, gstin: t.gstin,
    requestedAt: t.requestedAt, paidAt: t.paidAt || null, creditedAt: t.creditedAt || null, invoiceNo: t.invoiceNo || null, online: !!t.razorpay };
}
export function requestTopup(user, { amountInr, state, gstin, country } = {}) {
  if (!user?.email || !user?.org) throw fail(401, "signed_out", "Sign in with your work email first.");
  const biz = business();
  if (!biz) throw fail(503, "not_configured", "Top-ups aren't switched on yet. Try again soon.");
  if (!termsAccepted(user)) throw fail(409, "terms", "Read and accept the wallet terms before your first top-up.");
  const amount = Number(amountInr);
  if (!TOPUPS.includes(amount)) throw fail(400, "invalid_request", `Choose one of ${TOPUPS.map(a => "₹" + a.toLocaleString("en-IN")).join(", ")}.`);
  if (country !== undefined && country !== null && country !== "") return exportTopup(user, amount, biz, country);
  const st = stateCode(state);
  if (!st) throw fail(400, "invalid_request", "Which Indian state or union territory is your business registered in?");
  const g = gstin ? String(gstin).trim().toUpperCase() : "";
  if (g && !GSTIN.test(g)) throw fail(400, "invalid_request", "That GSTIN doesn't look right. It has 15 characters, like 27ABCDE1234F1Z5.");
  if (g && !(GST_STATE[st] || []).includes(g.slice(0, 2))) throw fail(400, "gstin_state_mismatch", "That GSTIN is registered in another state. Choose the state on your GST certificate.");
  const amountPaise = amount * 100, tax = gstSplit(amountPaise, st === biz.state);
  let ref;
  do ref = "CS-" + base32(6); while (db().topups[ref]);
  transact(() => { db().topups[ref] = { ref, org: user.org, email: user.email, amountPaise, state: st, gstin: g || null, tax, payPaise: amountPaise + tax.gst, upiId: biz.upiId, requestedAt: new Date().toISOString() }; });
  return { ref, amountInr: amount, gstInr: rupees(tax.gst), payInr: rupees(amountPaise + tax.gst), upiId: biz.upiId };
}
// A buyer outside India: an export of services. Zero-rated under the owner's LUT, else IGST 18%. Paid by card only,
// so it needs the gateway.
function exportTopup(user, amount, biz, country) {
  const c = String(country).trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) throw fail(400, "invalid_request", "Choose your country from the list.");
  if (c === "IN") throw fail(400, "invalid_request", "In India? Choose your state instead, for your GST invoice.");
  if (!razorpayKeys()) throw fail(409, "abroad_off", "Paying from outside India isn't switched on yet. Try again soon.");
  const amountPaise = amount * 100, igst = biz.lutArn ? 0 : Math.round(amountPaise * GST_PCT / 100);
  const tax = { export: true, igst, gst: igst, ...(biz.lutArn ? { lutArn: biz.lutArn } : {}) };
  let ref;
  do ref = "CS-" + base32(6); while (db().topups[ref]);
  transact(() => { db().topups[ref] = { ref, org: user.org, email: user.email, amountPaise, state: null, country: c, gstin: null, tax, payPaise: amountPaise + igst, upiId: null, requestedAt: new Date().toISOString() }; });
  return { ref, amountInr: amount, gstInr: rupees(igst), payInr: rupees(amountPaise + igst), upiId: null };
}
// The buyer's top-up: with Razorpay keys it also opens a Razorpay order for exactly what they pay, receipt = the ref.
export async function startTopup(user, opts = {}) {
  const t = requestTopup(user, opts), keys = razorpayKeys();
  if (!keys) return t;
  const top = topupOf(t.ref);
  const o = await rzApi(keys, "POST", "/v1/orders", { amount: top.payPaise, currency: "INR", receipt: t.ref, notes: { ref: t.ref } });
  if (typeof o?.id !== "string") throw fail(502, "payment_failed", "The payment service didn't return an order. Try again in a minute.");
  transact(() => { top.razorpay = { orderId: o.id, createdAt: new Date().toISOString() }; });
  return { ...t, payment: { keyId: keys.keyId, razorpayOrderId: o.id, amount: top.payPaise, currency: "INR", name: "Kirdaar", description: "Kirdaar wallet credit", prefill: { email: user.email } } };
}
// Own keys only, so a ref like "__proto__" finds nothing.
const topupOf = ref => { const r = String(ref || ""); return Object.hasOwn(db().topups, r) ? db().topups[r] : null; };
export function markPaid(user, ref) {
  const t = topupOf(ref);
  if (!t || t.org !== user?.org) throw fail(404, "not_found", "No such top-up.");
  if (!t.paidAt) {
    transact(() => { t.paidAt = new Date().toISOString(); t.paidBy = user.email; });
    if (!t.invoiceNo) tellAdmin(`Kirdaar: top-up ${t.ref} marked paid (${fmt(t.payPaise)})`,
      `Credit it on the wallet desk: ${deskUrl()}\n\n${t.email} (${t.org}) says they paid ${fmt(t.payPaise)} by UPI with reference ${t.ref}.\nCheck the bank, add the suggested $${suggestedHfTopupUsd(t.ref)} on Higgsfield, then credit it and record the Higgsfield top-up on the desk.`);
  }
  return topupView(topupOf(ref));
}
export function suggestedHfTopupUsd(ref) {
  const t = topupOf(ref);
  if (!t) throw fail(404, "not_found", "No such top-up.");
  return Math.max(5, Math.ceil(+(t.amountPaise / 100 / margin() / usdInr()).toFixed(6)));
}

function invoiceText(t, biz) {
  const inv = t.invoice, tax = t.tax;
  return [
    `TAX INVOICE ${inv.no}`,
    `Date: ${inv.date}`,
    ``,
    `From: ${biz.legalName}`,
    `GSTIN: ${biz.gstin}`,
    `State: ${biz.state}`,
    ``,
    `To: ${t.org} (${t.email})`,
    ...(t.gstin ? [`Buyer GSTIN: ${t.gstin}`] : []),
    `Place of supply: ${tax.export ? `outside India (${t.country})` : t.state || "India"}`,
    ``,
    `Kirdaar wallet credit (prepaid): ${fmt(t.amountPaise)}`,
    ...(tax.export && tax.lutArn ? [`IGST 0%: ${fmt(0)}`, `Supply meant for export under LUT without payment of IGST (ARN ${tax.lutArn})`]
      : tax.igst !== undefined ? [`IGST 18%: ${fmt(tax.igst)}`] : [`CGST 9%: ${fmt(tax.cgst)}`, `SGST 9%: ${fmt(tax.sgst)}`]),
    `Total paid: ${fmt(t.payPaise)}`,
    t.payment ? `Payment: Razorpay (${t.payment.method}), ${t.payment.id}` : `Payment: UPI, reference ${t.ref}`,
    ``,
    `${fmt(t.amountPaise)} is now in your Kirdaar wallet. Wallet money is non-refundable and never expires.`
  ].join("\n");
}
// Admin: credit a top-up exactly once, number its invoice and email it.
export function credit(ref, { by = "admin" } = {}) {
  let t = topupOf(ref);
  if (!t) throw fail(404, "not_found", "No such top-up.");
  if (t.invoiceNo) return { invoiceNo: t.invoiceNo, balance: balance(t.org) };
  const biz = business();
  if (!biz) throw fail(503, "not_configured", "Add data/business.env before crediting top-ups.");
  // The number, the ledger entry and the top-up change are one write; the invoice is mailed only once it is on disk.
  const invoiceNo = transact(() => {
    const seqs = (db().invoices ||= {}).seq ||= {}, fy = fyOf(), n = (seqs[fy] || 0) + 1;
    seqs[fy] = n;
    const no = `CS/${fy}/${String(n).padStart(4, "0")}`;
    append({ kind: "credit", org: t.org, paise: t.amountPaise, ref: t.ref, invoiceNo: no, by: String(by).slice(0, 80) });
    t.invoiceNo = no; t.creditedAt = new Date().toISOString(); t.creditedBy = String(by).slice(0, 80);
    t.invoice = { no, date: istDate(), seller: { legalName: biz.legalName, gstin: biz.gstin, state: biz.state } };
    return no;
  });
  t = topupOf(ref);
  const text = invoiceText(t, biz), m = mailer();
  if (m) mailSafely(m, { to: t.email, subject: `Kirdaar tax invoice ${invoiceNo}`, text }, `invoice ${invoiceNo}`);
  else console.log(`wallet: invoice ${invoiceNo} for ${t.email} not emailed (no mailer configured)`);
  return { invoiceNo, balance: balance(t.org) };
}

// A captured Razorpay payment for top-up `ref`: credit it exactly once. Safe to call from the checkout reply and the
// webhook in any order, any number of times. Returns {topup} or {mismatch: true}.
export function settlePaid(ref, payment) {
  let t = topupOf(ref);
  if (!t) throw fail(404, "not_found", "No such top-up.");
  if (t.invoiceNo) return { topup: t };
  if (payment?.amount !== t.payPaise || payment?.currency !== "INR") {
    alertOnce("mismatch:" + t.ref, `Kirdaar: Razorpay payment mismatch on top-up ${t.ref}`,
      `Payment ${payment?.id} for top-up ${t.ref} (${t.email}) was ${payment?.amount} ${payment?.currency} (paise); the top-up asks ${t.payPaise} INR. Nothing was credited. Check it in Razorpay and credit or refund by hand: ${deskUrl()}`);
    return { mismatch: true };
  }
  if (!t.payment) transact(() => {
    t.payment = { id: String(payment.id || "").slice(0, 60), method: String(payment.method || "online").slice(0, 30), international: payment.international === true };
    t.paidAt ||= new Date().toISOString();
    // Declared abroad, but Razorpay says the money came from India: a domestic supply, so 18% IGST comes out of it.
    if (t.tax.export && payment.international === false) {
      const amountPaise = Math.round(t.payPaise / (1 + GST_PCT / 100)), igst = t.payPaise - amountPaise;
      t.amountPaise = amountPaise; t.tax = { igst, gst: igst }; t.flag = "declared_abroad_paid_domestic";
    }
  });
  credit(t.ref, { by: "razorpay" });
  t = topupOf(ref);
  tellAdmin(`Kirdaar: ${fmt(t.payPaise)} top-up paid online (${t.ref})`,
    `${t.email} (${t.org}) paid ${fmt(t.payPaise)} by Razorpay (${t.payment.method}, ${t.payment.id}); ${fmt(t.amountPaise)} is in their wallet.${t.flag ? "\nFlagged: declared outside India but paid from India, invoiced with IGST." : ""}\nAdd about $${suggestedHfTopupUsd(t.ref)} on Higgsfield, then record it on the desk: ${deskUrl()}`);
  return { topup: t };
}

// ---- admin email: once an hour per kind for alerts; one log line when there is no mailer
const lastAlert = new Map();
// Fire and forget: money code never waits on, or fails because of, email.
function mailSafely(m, msg, what) {
  const oops = e => console.error(`wallet: ${what} mail failed:`, e?.message || e);
  try { Promise.resolve(m.send(msg)).catch(oops); } catch (e) { oops(e); }
}
function tellAdmin(subject, text) {
  const m = mailer(), to = process.env.LEADS_TO || process.env.SMTP_USER;
  if (!m || !to) { console.log(`wallet: ${subject} (no mailer configured)`); return; }
  mailSafely(m, { to, subject, text }, "admin");
}
function alertOnce(kind, subject, text) {
  const now = Date.now();
  if (now - (lastAlert.get(kind) || 0) < 3600e3) return;
  lastAlert.set(kind, now);
  tellAdmin(subject, text);
}

// ---- routes
function signedIn(req) {
  const u = userFor(req);
  if (!u) throw fail(401, "signed_out", "Sign in with your work email first.");
  return u;
}
function admin(req) {
  const token = process.env.ROSTER_ADMIN_TOKEN, given = req.headers["x-roster-admin"];
  if (!token || typeof given !== "string" || !sameText(given, token)) throw fail(403, "forbidden", "Admin token required.");
}
function walletView(u) {
  const biz = business();
  return {
    org: u.org, balance: balance(u.org), termsAccepted: termsAccepted(u), termsVersion: TERMS_VERSION, upiId: biz?.upiId || null,
    amounts: TOPUPS, configured: !!biz, gateway: razorpayKeys() ? "razorpay" : "upi", exportGstPct: biz?.lutArn ? 0 : GST_PCT,
    topups: Object.values(db().topups).filter(t => t.org === u.org).sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)).slice(0, 20).map(topupView)
  };
}
// The contact page's details (public): business.env's CASTLY_CONTACT_EMAIL, CASTLY_CONTACT_PHONE and CASTLY_ADDRESS.
function getContact({ res }) {
  const env = readEnvFile(path.join(file.dir(), "business.env")), get = k => (process.env[k] || env[k] || "").trim();
  const c = { legalName: get("CASTLY_LEGAL_NAME") || "Kirdaar", email: get("CASTLY_CONTACT_EMAIL"), phone: get("CASTLY_CONTACT_PHONE"), address: get("CASTLY_ADDRESS") };
  if (!c.email) throw fail(404, "not_configured", "Contact details aren't added yet.");
  return send(res, 200, c);
}
function getWallet({ req, res }) { return send(res, 200, walletView(signedIn(req))); }
function postTerms({ req, res, body }) { const u = signedIn(req); acceptTerms(u, body.version); return send(res, 200, walletView(u)); }
async function postTopup({ req, res, body }) {
  const u = signedIn(req);
  if (!take("wallet-topup:" + u.email, 10)) throw fail(429, "rate_limited", "Too many top-up requests. Try again in an hour.");
  return send(res, 201, await startTopup(u, { amountInr: body.amountInr, state: body.state, gstin: body.gstin, country: body.country }));
}
const view = t => ({ topup: topupView(t), balance: balance(t.org) });
async function postRzVerify({ req, res, body }) {
  const u = signedIn(req), keys = razorpayKeys();
  if (!keys) throw fail(409, "payments_manual", "Online payment isn't switched on.");
  const t = topupOf(body.ref);
  if (!t || t.org !== u.org) throw fail(404, "not_found", "No such top-up.");
  const { razorpay_order_id: rzOrder, razorpay_payment_id: rzPay, razorpay_signature: sig } = body;
  if (![rzOrder, rzPay, sig].every(v => typeof v === "string" && v.length > 0 && v.length <= 200)) throw fail(400, "invalid_request", "razorpay_order_id, razorpay_payment_id and razorpay_signature are required.");
  // Signed over the order id WE created for this top-up, never one the browser sends.
  if (!t.razorpay || !sameText(rzOrder, t.razorpay.orderId) || !sameText(hmacHex(keys.keySecret, t.razorpay.orderId + "|" + rzPay), sig))
    throw fail(400, "bad_signature", "We couldn't verify this payment. If money left your account, write to us with the payment id.");
  if (t.invoiceNo) return send(res, 200, view(t));
  // The signature proves the buyer paid; if the lookup fails now, the webhook will credit it. Never invite a second payment.
  let p;
  try { p = await rzApi(keys, "GET", "/v1/payments/" + encodeURIComponent(rzPay)); }
  catch { throw fail(502, "payment_check_failed", "Your payment went through. We couldn't confirm it just yet: your credit appears within a few minutes. Don't pay again."); }
  if (p.order_id !== t.razorpay.orderId) throw fail(400, "bad_signature", "This payment belongs to another order.");
  if (p.status !== "captured") return send(res, 202, { ...view(t), pending: true });
  const r = settlePaid(t.ref, p);
  if (r.mismatch) throw fail(409, "payment_mismatch", "This payment doesn't match your top-up, so nothing was added yet. We've told the Kirdaar team and will sort it out.");
  return send(res, 200, view(r.topup));
}
const MAX_WEBHOOK = 256 * 1024;
async function rawBody(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > MAX_WEBHOOK) throw fail(413, "too_large", "Request is too large."); chunks.push(c); }
  return Buffer.concat(chunks);
}
async function postRzWebhook({ req, res }) {
  const raw = await rawBody(req), keys = razorpayKeys();
  if (!keys?.webhookSecret) throw fail(503, "webhook_off", "Webhook secret is not configured.");
  const sig = req.headers["x-razorpay-signature"];
  if (typeof sig !== "string" || !sameText(hmacHex(keys.webhookSecret, raw), sig)) throw fail(400, "bad_signature", "Signature does not match.");
  let event;
  try { event = JSON.parse(raw.toString("utf8")); } catch { throw fail(400, "invalid_request", "Body is not JSON."); }
  const ignored = why => send(res, 200, { ok: true, ignored: true, why });
  if (event?.event !== "payment.captured" && event?.event !== "order.paid") return ignored("event");
  const p = event.payload?.payment?.entity;
  if (!p || typeof p.order_id !== "string" || (p.status && p.status !== "captured")) return ignored("payment");
  // A 2xx for payments that aren't ours stops Razorpay retrying them.
  const byNote = p.notes && !Array.isArray(p.notes) && typeof p.notes.ref === "string" ? topupOf(p.notes.ref) : null;
  const t = byNote?.razorpay?.orderId === p.order_id ? byNote : Object.values(db().topups).find(x => x.razorpay?.orderId === p.order_id);
  if (!t) return ignored("unknown");
  const r = settlePaid(t.ref, p);
  return send(res, 200, { ok: true, credited: !r.mismatch, ...(r.mismatch ? { why: "amount" } : {}) });
}
function postPaid({ req, res, body }) { const u = signedIn(req); return send(res, 200, { topup: markPaid(u, body.ref) }); }
function adminWallet({ req, res }) {
  admin(req);
  const all = Object.values(db().topups).sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
  return send(res, 200, {
    provider: "Higgsfield", floatUsd: floatUsd(), openHoldsInr: rupees(openHolds().reduce((n, h) => n + h.left, 0)), openHoldsShareUsd: +(openShareInr() / usdInr()).toFixed(2),
    pending: all.filter(t => !t.invoiceNo && (!t.razorpay || t.paidAt)).map(t => ({ ...topupView(t), org: t.org, suggestedHfTopupUsd: suggestedHfTopupUsd(t.ref) })),
    credited: all.filter(t => t.invoiceNo).slice(-20).reverse().map(t => ({ ...topupView(t), org: t.org })),
    flagged: all.filter(t => t.flag).slice(-20).reverse().map(t => ({ ...topupView(t), org: t.org, flag: t.flag, payment: t.payment })),
    holds: openHolds().map(h => ({ jobId: h.job, org: h.org, heldInr: rupees(h.left), at: h.at, ageMin: Math.max(0, Math.floor((Date.now() - Date.parse(h.at)) / 60e3)) })),
    lost: entries().filter(e => e.kind === "lost").slice(-20).reverse().map(({ at, org, job, requestId, cancelled, what }) => ({ at, org, job, requestId, cancelled, what }))
  });
}
function adminComp({ req, res, body }) {
  admin(req);
  const r = grantComp(body.org, body.amountInr, { by: "admin", reason: body.reason, pool: false });
  console.log(`wallet: admin granted ${fmt(paiseOf(body.amountInr))} credit to ${String(body.org).slice(0, 80)}`);
  return send(res, 200, { compId: r.compId, balance: r.balance });
}
function adminRelease({ req, res, body }) {
  admin(req);
  const jobId = typeof body.jobId === "string" ? body.jobId.trim().slice(0, 80) : "";
  if (!jobId) throw fail(400, "invalid_request", "Send {jobId}.");
  const r = release(jobId);
  if (r.error) throw fail(500, r.error, "The release couldn't be saved. Try again.");
  console.log(`wallet: admin released job ${jobId} (${fmt(Math.round(r.releasedInr * 100))})`);
  return send(res, 200, { jobId, releasedInr: r.releasedInr });
}
function adminWalletPost({ req, res, body }) {
  admin(req);
  if (body.ref) { const r = credit(body.ref, { by: "admin" }); return send(res, 200, { org: topupOf(body.ref).org, ...r }); }
  if (body.hfUsd !== undefined) return send(res, 200, { floatUsd: hfTopup(body.hfUsd, { by: "admin" }) });
  throw fail(400, "invalid_request", "Send {ref} to credit a top-up or {hfUsd} to record a Higgsfield top-up.");
}

export const routes = [
  ["GET", "/api/business/contact", getContact],
  ["GET", "/api/wallet", getWallet],
  ["POST", "/api/wallet/terms", postTerms],
  ["POST", "/api/wallet/topup", postTopup],
  ["POST", "/api/wallet/paid", postPaid],
  ["POST", "/api/wallet/razorpay/verify", postRzVerify],
  ["POST", "/api/wallet/razorpay/webhook", postRzWebhook, { raw: true }],
  ["GET", "/api/admin/wallet", adminWallet],
  ["POST", "/api/admin/wallet", adminWalletPost],
  ["POST", "/api/admin/wallet/release", adminRelease],
  ["POST", "/api/admin/wallet/comp", adminComp]
];
