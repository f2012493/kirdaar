// Tower difficulty from real hands: replays Tower's own logic (LOGIC block in public/play/tower.html) with the timing errors
// strangers actually made in playtests (Kit.mark "ms" in the trace), and predicts score, run length and near misses for each
// difficulty setting and for test "first" arm b. Until there are 200+ measured drops it says so and uses labelled priors.
//   node scripts/tower-calibrate.mjs [playtests dir] [--json]
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { dir as defaultDir } from "../playtest.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOGIC = fs.readFileSync(path.join(ROOT, "public", "play", "tower.html"), "utf8").match(/\/\/ LOGIC START([\s\S]*?)\/\/ LOGIC END/)[1];
const logic = d => { const c = {}; vm.runInNewContext(LOGIC + `\nTUNE.d = ${d}; this.L = { T, newGame, step, drop, easeFirst };`, c); return c.L; };

// From traces: aimed taps (within 600 ms of the right moment) and how often the first tap after Play came in under 0.4 s.
export function measured(traces) {
  const errs = [], first = [];
  for (const t of traces.filter(t => t.g === "tower")) {
    const ev = t.ev || [];
    for (const e of ev) if (e[1] === "m" && e[2] === "ms" && Math.abs(e[3]) <= 600) errs.push(e[3]);
    for (const st of ev.filter(e => e[1] === "c" && e[2] === "start")) { const mv = ev.find(e => (e[1] === "dn" || e[1] === "key") && e[0] > st[0]); if (mv) first.push(mv[0] - st[0] < 400); }
  }
  return { errs, eager: first.length ? first.filter(Boolean).length / first.length : null, starts: first.length };
}

let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
export function simulate({ d = 3, ease = false, err, eager = 0, runs = 3000 }) {
  const L = logic(d); seed = 11; const out = [];
  for (let i = 0; i < runs; i++) {
    const g = L.newGame(0); if (ease) L.easeFirst(g);
    let t = 0, next = rnd() < eager ? .12 + rnd() * .26 : null, near = false;
    while (!g.over && t < 900) {
      if (next == null) { const c = g.cur, top = g.pots[g.pots.length - 1], dist = (top.cx - c.cx) * Math.sign(c.v);
        const ideal = dist > 0 ? dist / Math.abs(c.v) : (2 * L.T.RANGE - Math.abs(c.cx) - Math.abs(top.cx)) / Math.abs(c.v);
        next = t + Math.max(.03, ideal + err() / 1000); }
      if (t >= next) { const ev = L.drop(g); if (ev?.type === "miss") near = !!ev.near; next = null; }
      L.step(g, 1 / 60); t += 1 / 60;
    }
    out.push({ score: g.score, secs: t, near });
  }
  const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.floor(p * (a.length - 1))];
  const sc = out.map(o => o.score), se = out.map(o => o.secs);
  return { medianScore: q(sc, .5), p90Score: q(sc, .9), medianRun: +q(se, .5).toFixed(1), over30s: Math.round(100 * se.filter(s => s > 30).length / out.length),
    zero: Math.round(100 * sc.filter(s => s === 0).length / out.length), nearMiss: Math.round(100 * out.filter(o => o.near).length / out.length) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), d = args.find(a => !a.startsWith("--")) || defaultDir();
  let traces = []; try { traces = fs.readdirSync(d).filter(f => f.endsWith(".json")).map(f => JSON.parse(fs.readFileSync(path.join(d, f), "utf8"))); } catch {}
  const m = measured(traces), real = m.errs.length >= 200;
  const hands = real
    ? [{ who: `measured: ${m.errs.length} drops, eager ${Math.round(100 * m.eager)}% of ${m.starts} starts`, err: () => m.errs[Math.floor(rnd() * m.errs.length)], eager: m.eager }]
    : [40, 70, 110].map(sd => ({ who: `PRIOR sd ${sd} ms, eager 20%`, err: () => gauss() * sd, eager: .2 }));
  if (!real) console.log(`Only ${m.errs.length} measured drops (need 200): these rows are priors, not players.\n`);
  const rows = [];
  for (const h of hands) for (const [label, o] of [["d2 easier", { d: 2 }], ["d3 live (a)", { d: 3 }], ["d3 + first (b)", { d: 3, ease: true }], ["d4 harder", { d: 4 }]])
    rows.push({ hands: h.who, setting: label, ...simulate({ ...o, err: h.err, eager: h.eager }) });
  if (args.includes("--json")) { console.log(JSON.stringify({ measured: { drops: m.errs.length, eager: m.eager }, rows }, null, 2)); process.exit(0); }
  console.log("hands                              setting          score p90  run s  >30s%  zero%  near-miss%");
  for (const r of rows) console.log(`${r.hands.padEnd(34)} ${r.setting.padEnd(16)} ${String(r.medianScore).padStart(5)} ${String(r.p90Score).padStart(3)} ${String(r.medianRun).padStart(6)} ${String(r.over30s).padStart(5)} ${String(r.zero).padStart(6)} ${String(r.nearMiss).padStart(10)}`);
}
