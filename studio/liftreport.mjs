// The lift report: what a campaign's test showed, as one page a brand can share, and the Character
// Index that completed tests add up to.
//   POST /api/campaigns/:id/report/share   signed in, own campaign -> {code, url}
//   GET  /api/report/:code                 public: the report for a shared campaign
//   GET  /api/index                        public: completed tests in total, and by character and category
// No fee depends on a result. A report shows spend, clicks, conversions and CPA per arm as the brand entered them from its ad account.
// The Index never names a brand, and shows a character-and-category row only once MIN_ORGS
// companies have a completed test there, so one brand's result cannot be read off it.
import * as store from "./store.mjs";
import { userFor } from "./accounts.mjs";
import { statsFor } from "./track.mjs";
import { winRuleText, earlyRuleText } from "./offer.mjs";
import { send, fail, base32, originOf } from "./http.mjs";

export const MIN_ORGS = 3;
const conversionsOf = v => v.reported?.conversions ?? v.purchases ?? 0;

export function reportOf(c) {
  const st = statsFor(c), v = st.verdict;
  const arms = st.variants.map(a => {
    const spend = a.reported?.spend ?? null, conversions = conversionsOf(a), impressions = a.reported?.impressions ?? null, clicks = a.reported?.clicks ?? null;
    return { label: a.label, kind: a.kind, spend, conversions, cpa: spend > 0 && conversions > 0 ? +(spend / conversions).toFixed(2) : null,
      impressions, clicks, ctr: impressions > 0 && clicks != null ? +(clicks / impressions).toFixed(5) : null };
  });
  const lift = v.state === "won" || v.state === "lost" ? +((v.plainCpa - v.characterCpa) / v.plainCpa).toFixed(4) : null;
  return {
    name: c.name, character: c.character, brand: c.brand, category: c.category, market: c.market, startedAt: c.createdAt,
    rule: c.test?.rule || winRuleText(), earlyRule: c.test?.earlyRule || earlyRuleText(),
    verdict: v, lift, early: st.early, arms
  };
}

const median = xs => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function indexOf(campaigns = Object.values(store.get().campaigns)) {
  const total = { completed: 0, won: 0, lost: 0, running: 0 }, cells = new Map();
  for (const c of campaigns) {
    if (!["live", "paused", "ended", "ready"].includes(c.status)) continue;
    const r = reportOf(c);
    if (r.verdict.state === "running") { if (c.status !== "ready") total.running++; continue; }
    if (r.verdict.state !== "won" && r.verdict.state !== "lost") continue;
    total.completed++; total[r.verdict.state]++;
    const key = (c.character || "") + "\n" + (c.category || "");
    const cell = cells.get(key) || { character: c.character, category: c.category, orgs: new Set(), tests: 0, wins: 0, lifts: [] };
    cell.orgs.add(c.org); cell.tests++; if (r.verdict.state === "won") cell.wins++; cell.lifts.push(r.lift);
    cells.set(key, cell);
  }
  const rows = [...cells.values()].filter(x => x.orgs.size >= MIN_ORGS)
    .map(x => ({ character: x.character, category: x.category, brands: x.orgs.size, tests: x.tests, wins: x.wins, medianLift: +median(x.lifts).toFixed(4) }))
    .sort((a, b) => b.medianLift - a.medianLift);
  return { ...total, minBrands: MIN_ORGS, rows, withheld: cells.size - rows.length };
}

function share({ req, res, params }) {
  const user = userFor(req);
  if (!user) throw fail(401, "signed_out", "Sign in with your work email first.");
  const c = store.get().campaigns[params.id];
  if (!c || c.org !== user.org) throw fail(404, "not_found", "No such campaign.");
  if (!c.reportCode) { c.reportCode = base32(12, true); store.save(); }
  return send(res, 200, { code: c.reportCode, url: `${process.env.PUBLIC_URL || originOf(req)}/#report/${c.reportCode}` });
}
function read({ res, params }) {
  const c = Object.values(store.get().campaigns).find(x => x.reportCode && x.reportCode === params.code);
  if (!c) throw fail(404, "not_found", "No such report.");
  return send(res, 200, { report: reportOf(c) }, { "cache-control": "no-store" });
}

export const routes = [
  ["POST", "/api/campaigns/:id/report/share", share],
  ["GET", "/api/report/:code", read],
  ["GET", "/api/index", ({ res }) => send(res, 200, indexOf())]
];
