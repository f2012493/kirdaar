// node --test: the contest's house math (contestmath.mjs). The property test is the proof that the house keeps at least
// 12.5% of contributing entry spend (8.9% after a 3.6% gateway fee) whatever the rounds, entries, shortlists and winners.
import test from "node:test";
import assert from "node:assert/strict";
import { contributions, poolOf, split, POOL_SHARE, MARGIN } from "../contestmath.mjs";

test("constants", () => { assert.equal(POOL_SHARE, 0.4); assert.equal(MARGIN, 1.6); });

test("split examples", () => {
  assert.deepEqual(split(1000, "a", ["a", "b", "c"]), { payees: [{ org: "a", paise: 500, role: "winner" }, { org: "b", paise: 250, role: "shortlist" }, { org: "c", paise: 250, role: "shortlist" }], rolloverPaise: 0 });
  assert.deepEqual(split(1001, "a", ["a"]), { payees: [{ org: "a", paise: 500, role: "winner" }], rolloverPaise: 501 });
  assert.deepEqual(split(1001, "z", ["a", "b"]), { payees: [], rolloverPaise: 1001 });
  assert.deepEqual(split(1001, null, ["a"]), { payees: [], rolloverPaise: 1001 });
  // An org on the shortlist twice (two entries) is paid once.
  assert.deepEqual(split(900, "a", ["a", "b", "b", "a"]), { payees: [{ org: "a", paise: 450, role: "winner" }, { org: "b", paise: 450, role: "shortlist" }], rolloverPaise: 0 });
  // Remainders of the shortlist share roll over.
  assert.deepEqual(split(1000, "a", ["a", "b", "c", "d"]), { payees: [{ org: "a", paise: 500, role: "winner" }, { org: "b", paise: 166, role: "shortlist" }, { org: "c", paise: 166, role: "shortlist" }, { org: "d", paise: 166, role: "shortlist" }], rolloverPaise: 2 });
});

test("poolOf floors 40% and adds the rollover", () => {
  assert.equal(poolOf(1001, 0), 400);
  assert.equal(poolOf(0, 77), 77);
  assert.equal(poolOf(62500, 10), 25010);
});

test("contributions exclude comps", () => {
  assert.deepEqual(contributions([{ org: "a", spendPaise: 1000 }], { a: 300 }, {}, {}), { a: 700 });
  assert.deepEqual(contributions([{ org: "a", spendPaise: 1000 }], { a: 2000 }, {}, {}), { a: 0 });
  // Earlier rounds: spend 1000 contributed 1000; a 400 comp later; this round 500 more -> 1500 - 400 - 1000 = 100.
  assert.deepEqual(contributions([{ org: "a", spendPaise: 500 }], { a: 400 }, { a: 1000 }, { a: 1000 }), { a: 100 });
  // Two entries by one org add up.
  assert.deepEqual(contributions([{ org: "a", spendPaise: 300 }, { org: "a", spendPaise: 200 }, { org: "b", spendPaise: 50 }], {}, {}, {}), { a: 500, b: 50 });
});

// mulberry32: a small seeded PRNG, so every run checks the same cases and a counterexample can be replayed.
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test("property: the house keeps at least 12.5% (8.9% after fees)", () => {
  const FEE = 0.036;
  for (let seed = 1; seed <= 500; seed++) {
    const r = rng(seed), int = (a, b) => a + Math.floor(r() * (b - a + 1));
    const nOrgs = int(1, 50), orgs = Array.from({ length: nOrgs }, (_, i) => "o" + i);
    const comps = {}, compLeft = {}, prior = {}, priorSpend = {};
    let paid = 0, compsGranted = 0, contributed = 0, rollover = 0;
    const rounds = int(1, 20);
    for (let k = 0; k < rounds; k++) {
      const entries = Array.from({ length: int(1, seed % 7 === 0 ? 1000 : 60) }, () => ({ org: orgs[int(0, nOrgs - 1)], spendPaise: int(100, 100000) }));
      // Entrants spend their unspent prize credit first: that part of their spend is free money, not revenue.
      for (const e of entries) { const fromComp = Math.min(compLeft[e.org] || 0, e.spendPaise); compLeft[e.org] = (compLeft[e.org] || 0) - fromComp; paid += e.spendPaise - fromComp; }
      const c = contributions(entries, comps, prior, priorSpend);
      const base = Object.values(c).reduce((n, x) => n + x, 0);
      for (const [o, x] of Object.entries(c)) prior[o] = (prior[o] || 0) + x;
      for (const e of entries) priorSpend[e.org] = (priorSpend[e.org] || 0) + e.spendPaise;
      contributed += base;
      const pool = poolOf(base, rollover);
      const shortlist = Array.from({ length: int(0, Math.min(10, entries.length)) }, () => entries[int(0, entries.length - 1)].org);
      const winner = shortlist.length && r() < 0.9 ? shortlist[int(0, shortlist.length - 1)] : null;
      const out = split(pool, winner, shortlist);
      const paidOut = out.payees.reduce((n, p) => n + p.paise, 0);
      assert.equal(paidOut + out.rolloverPaise, pool, `seed ${seed} round ${k}: the split must account for the whole pool`);
      for (const p of out.payees) { assert.ok(p.paise >= 0); comps[p.org] = (comps[p.org] || 0) + p.paise; compLeft[p.org] = (compLeft[p.org] || 0) + p.paise; compsGranted += p.paise; }
      rollover = out.rolloverPaise;
      // Worst case for the house: every prize credit is spent, and each spent rupee costs it 1/1.6 in provider money.
      const edge = paid * (1 - 1 / MARGIN), compCost = compsGranted / MARGIN;
      const ctx = `seed ${seed} round ${k}: paid ${paid}, contributed ${contributed}, comps ${compsGranted}`;
      assert.ok(edge - compCost >= 0.125 * contributed - 1e-6, "house below 12.5%: " + ctx);
      assert.ok(edge - FEE * paid - compCost >= 0.089 * contributed - 1e-6, "house below 8.9% after fees: " + ctx);
      assert.ok(contributed <= paid, "contributions above paid spend: " + ctx);
    }
  }
});
