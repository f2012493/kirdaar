// The Cast a Legend contest's house math (design: docs/superpowers/specs/2026-12-04-cast-a-legend-contest-design.md).
// Pure functions, money in integer paise. Why the house always wins: the pool is at most 40% of contributing entry
// spend, paid in credits; a credit costs the house at most 1/MARGIN of its face, and only when spent; entries earned at
// least 1 - 1/MARGIN = 37.5%. So the house keeps >= 12.5% of contributing spend (test/contestmath.test.mjs proves it).
export const POOL_SHARE = 0.4;
export const MARGIN = 1.6;

// Each org's contribution to this round's pool base: its entry spend so far (earlier rounds plus this one), minus
// every prize credit it has ever been given, minus what it already contributed. Counting every comp as if it was
// spent on entries means no rupee of free credit ever feeds a pool.
export function contributions(entries, compsByOrg = {}, priorByOrg = {}, priorSpendByOrg = {}) {
  const spend = {};
  for (const e of entries) spend[e.org] = (spend[e.org] || 0) + Math.max(0, Math.floor(e.spendPaise) || 0);
  const out = {};
  for (const [org, s] of Object.entries(spend))
    out[org] = Math.max(0, (priorSpendByOrg[org] || 0) + s - (compsByOrg[org] || 0) - (priorByOrg[org] || 0));
  return out;
}

export const poolOf = (basePaise, rolloverPaise = 0) => Math.floor(basePaise * POOL_SHARE) + rolloverPaise;

// The payout: the winner (who must be on the shortlist) gets half the pool; the other shortlisted orgs share the other
// half equally; one payment per org; whatever isn't paid rolls over. No winner: the whole pool rolls over.
export function split(poolPaise, winnerOrg, shortlistOrgs = []) {
  const orgs = [...new Set(shortlistOrgs)];
  if (!winnerOrg || !orgs.includes(winnerOrg)) return { payees: [], rolloverPaise: poolPaise };
  const win = Math.floor(poolPaise / 2), others = orgs.filter(o => o !== winnerOrg);
  const each = others.length ? Math.floor((poolPaise - win) / others.length) : 0;
  const payees = [{ org: winnerOrg, paise: win, role: "winner" }, ...others.map(org => ({ org, paise: each, role: "shortlist" }))];
  return { payees, rolloverPaise: poolPaise - win - each * others.length };
}
