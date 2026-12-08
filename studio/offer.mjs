// What Kirdaar sells beyond the monthly plans, and how a lift test is read. Pure functions plus one route.
//   GET /api/offer   the locks, the licence fee, extras, pay-on-results, the win rule and the early read
//
// Direction (docs/revenue.md, the revenue note of 18 Nov 2026): three streams. The monthly plan pays for
// the studio (plans.mjs). Lock and licence fees pay for the character and its exclusivity; owners take
// 60% on licensed characters, Kirdaar keeps public-domain fees. An optional performance fee pays for
// results. The way in is the free plan (plans.mjs): two reels with no strings, then Starter. The lift
// test is a free tool on every campaign, because each finished test adds to the Character Index; no
// self-serve fee depends on its result (owner's decision, 20 Nov 2026). The one outcome-linked fee is the
// capped ROI pilot in pilot.mjs (owner's decision, 27 Nov 2026), judged by verdict() below. Every price is a TEST price: the first paying
// brands set the real one. Override with ROSTER_OFFER as JSON (merged per key).
import { send } from "./http.mjs";

export const DEFAULT_OFFER = {
  locks: {
    public:   { label: "Character lock", perQuarter: 50000, includedIn: ["growth", "brand"], ownerShare: 0,
                note: "Kirdaar's promise not to sell its rendition of the character to a rival in your category and market. It cannot stop a rival drawing its own." },
    licensed: { label: "Licensed lock", perQuarter: 200000, includedIn: [], ownerShare: 0.6, perReel: 1000,
                note: "An owner-approved character. The owner grants the exclusivity, so it holds against everyone." }
  },
  extras: { reel: 4000, still: 300, annualFreeMonths: 2, agencyDiscount: 0.2 },
  // Pay on results instead of the full Growth fee: a lower base plus a share of spend on winning ads.
  results: { plan: "growth", perMonth: 19999, spendShare: 0.04 },
  // 100 conversions an arm is the note's rule. A smaller brand can't reach it in 14 days, so after
  // maxDays a test is judged at lateConversions instead.
  winRule: { minConversions: 100, lateConversions: 50, maxDays: 28, budgetTolerance: 0.1, metric: "cpa" },
  // The early read: click-through, once each ad has this much spend and this many impressions in the
  // ad account. z is the two-proportion score a gap must reach to be called (1.645: about 9 in 10).
  earlyRule: { minSpend: 2000, minImpressions: 2000, z: 1.645, metric: "ctr" }
};

function over() { try { return JSON.parse(process.env.ROSTER_OFFER || "null") || {}; } catch { return {}; } }
export function offer() {
  const o = over(), d = DEFAULT_OFFER;
  return {
    locks: { public: { ...d.locks.public, ...o.locks?.public }, licensed: { ...d.locks.licensed, ...o.locks?.licensed } },
    extras: { ...d.extras, ...o.extras },
    results: { ...d.results, ...o.results },
    winRule: { ...d.winRule, ...o.winRule },
    earlyRule: { ...d.earlyRule, ...o.earlyRule }
  };
}

// Owner and Kirdaar shares of a licensed fee.
export function ownerSplit(inr, share = offer().locks.licensed.ownerShare) {
  const owner = Math.round(inr * share);
  return { owner, castly: Math.round(inr) - owner };
}

// The rule in words, as the page and every report show it.
export function winRuleText(r = offer().winRule) {
  return `Both arms get the same budget (within ${Math.round(r.budgetTolerance * 100)}%) and run until each has at least ${r.minConversions} conversions in the brand's ad account, or for ${r.maxDays} days with at least ${r.lateConversions} each. The arm with the lower cost per acquisition wins. A tie goes to the plain ad.`;
}

// ---- lock price. months is 1, 3 or 6; the quarterly fee is pro-rated by month. A public-domain lock
// is included in Growth and Brand. Licensed locks add the per-reel licence fee.
export function lockPrice({ tier = "public", months = 3, plan = "", perQuarter, reels = 0, extraReels = 0, extraStills = 0 } = {}) {
  const o = offer(), t = o.locks[tier];
  if (!t) throw new Error("no such lock tier: " + tier);
  const lockFee = t.includedIn.includes(plan) ? 0 : Math.round((perQuarter ?? t.perQuarter) * months / 3);
  const licenceFee = (t.perReel || 0) * reels;
  const extrasFee = extraReels * o.extras.reel + extraStills * o.extras.still;
  return { tier, months, lockFee, licenceFee, extrasFee, total: lockFee + licenceFee + extrasFee,
    ownerShare: t.ownerShare ? ownerSplit(lockFee + licenceFee, t.ownerShare).owner : 0, currency: "INR" };
}

// Pay on results: the lower base plus a share of spend behind character ads that beat the holdout.
export function resultsFee(winningSpend = 0) {
  const r = offer().results, performance = Math.round(Math.max(0, winningSpend) * r.spendShare);
  return { base: r.perMonth, performance, total: r.perMonth + performance };
}

// ---- the verdict. variants come from track.statsFor(); spend and conversions are the ad account's
// (reported) where given, so neither side's own count decides it. days = how long the test has run.
const conversions = v => v.reported?.conversions ?? v.purchases ?? 0;
export function verdict(variants, r = offer().winRule, days = 0) {
  const plain = variants.find(v => v.kind === "holdout");
  const chars = variants.filter(v => v.kind === "character");
  if (!plain || !chars.length) return { state: "none", reason: "A test needs a character ad and a plain ad." };
  const need = days >= r.maxDays ? r.lateConversions : r.minConversions;
  const short = [plain, ...chars].filter(v => conversions(v) < need);
  if (short.length) return { state: "running", reason: `Each arm needs ${need} conversions${need === r.minConversions ? ` (or ${r.lateConversions} after ${r.maxDays} days)` : ""}; ${short.map(v => `${v.label} has ${conversions(v)}`).join(", ")}.` };
  const spend = v => v.reported?.spend;
  if ([plain, ...chars].some(v => !(spend(v) > 0))) return { state: "running", reason: "Spend from the ad account is needed for every arm." };
  const lopsided = chars.find(v => Math.abs(spend(v) - spend(plain)) / spend(plain) > r.budgetTolerance);
  if (lopsided) return { state: "void", reason: `${lopsided.label} spent ${Math.round(spend(lopsided))} against ${Math.round(spend(plain))} on the plain ad; budgets must match within ${Math.round(r.budgetTolerance * 100)}%.` };
  const cpa = v => spend(v) / conversions(v);
  const best = chars.reduce((a, b) => cpa(b) < cpa(a) ? b : a);
  const won = cpa(best) < cpa(plain);
  return {
    state: won ? "won" : "lost", variant: best.index, label: best.label,
    characterCpa: +cpa(best).toFixed(2), plainCpa: +cpa(plain).toFixed(2),
    reason: won ? `${best.label} beat the plain ad on CPA.` : "The plain ad was as cheap or cheaper per acquisition."
  };
}

export function earlyRuleText(r = offer().earlyRule) {
  return `An early read on click-through, once each ad has ₹${r.minSpend.toLocaleString("en-IN")} of spend and ${r.minImpressions.toLocaleString("en-IN")} impressions in the ad account. It says which ad is ahead only when the gap is larger than chance would usually give. It is a signal, not the verdict.`;
}

// ---- the early read: click-through from the ad account, long before there are enough conversions.
// A two-proportion z-test of the best character ad against the plain ad.
export function earlyRead(variants, r = offer().earlyRule) {
  const plain = variants.find(v => v.kind === "holdout"), chars = variants.filter(v => v.kind === "character");
  if (!plain || !chars.length) return { state: "none", reason: "A test needs a character ad and a plain ad." };
  const imp = v => v.reported?.impressions || 0, clk = v => v.reported?.clicks, spend = v => v.reported?.spend || 0;
  const short = [plain, ...chars].filter(v => clk(v) == null || imp(v) < r.minImpressions || spend(v) < r.minSpend);
  if (short.length) return { state: "waiting", reason: `Each ad needs ₹${r.minSpend.toLocaleString("en-IN")} of spend, ${r.minImpressions.toLocaleString("en-IN")} impressions and its clicks from the ad account; ${short.map(v => v.label).join(" and ")} ${short.length > 1 ? "are" : "is"} not there yet.` };
  const ctr = v => clk(v) / imp(v);
  const best = chars.reduce((a, b) => ctr(b) > ctr(a) ? b : a);
  const p1 = ctr(best), p2 = ctr(plain), n1 = imp(best), n2 = imp(plain), p = (clk(best) + clk(plain)) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2)), z = se > 0 ? (p1 - p2) / se : 0;
  const state = z >= r.z ? "ahead" : z <= -r.z ? "behind" : "close";
  return { state, variant: best.index, label: best.label, characterCtr: +p1.toFixed(5), plainCtr: +p2.toFixed(5), lift: p2 > 0 ? +((p1 - p2) / p2).toFixed(4) : null, z: +z.toFixed(2),
    reason: state === "ahead" ? `${best.label} is getting more clicks per impression than the plain ad.` : state === "behind" ? "The plain ad is getting more clicks per impression." : "Too close to call on click-through so far." };
}

export function publicOffer() { return { ...offer(), winRuleText: winRuleText(), earlyRuleText: earlyRuleText(), testPrices: true }; }
export const routes = [["GET", "/api/offer", ({ res }) => send(res, 200, publicOffer())]];
