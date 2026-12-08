// Castly Play's numbers from data/stats.json: return rates, the funnel per game, play time and the share loop.
//   node scripts/play-metrics.mjs [days] [--json]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { metrics } from "../playmetrics.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const days = Number(process.argv.find(a => /^\d+$/.test(a)) || 14);
let stats = {};
try { stats = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "stats.json"), "utf8")).stats || {}; } catch {}
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const m = metrics(stats, today, days);
if (process.argv.includes("--json")) { console.log(JSON.stringify(m, null, 2)); process.exit(0); }
const f = v => v == null ? "–" : String(v);
console.log(`Castly Play, last ${days} days to ${today}`);
console.log(`players ${m.players} · new ${m.newPlayers} (${m.newFromShare} from shares) · back next day ${f(m.d1)}% · day 7 ${f(m.d7)}% · median visit ${f(m.medianVisit)} · visits over 3 min ${f(m.over3min)}%`);
console.log(`share loop: ${m.shareLoop.sharers} sharers -> ${m.shareLoop.arrivals} arrivals, ${m.shareLoop.newFromShare} new players (${f(m.shareLoop.newPerSharer)} per sharer)`);
console.log("\ngame        loads starts fails retry share  start% retry% share%  >3min%  median");
for (const g of m.games) console.log(`${g.game.padEnd(11)} ${String(g.loads).padStart(5)} ${String(g.starts).padStart(6)} ${String(g.fails).padStart(5)} ${String(g.retries).padStart(5)} ${String(g.shares).padStart(5)}  ${f(g.startRate).padStart(6)} ${f(g.retryRate).padStart(6)} ${f(g.shareRate).padStart(6)}  ${f(g.over3min).padStart(6)}  ${f(g.medianVisit)}`);
console.log("\nday          new  share  next-day%  day-7%");
for (const c of m.cohorts.filter(c => c.newPlayers)) console.log(`${c.day}  ${String(c.newPlayers).padStart(4)}  ${String(c.fromShare).padStart(5)}  ${f(c.d1).padStart(9)}  ${f(c.d7).padStart(6)}`);
// One-change tests (Kit.ab): arms a and b side by side. Judged by retry rate once each arm has 100+ fails (docs/playtest.md).
const arms = m.games.filter(g => /-[a-z0-9]{1,10}-[ab]$/.test(g.game));
const tests = [...new Set(arms.map(g => g.game.replace(/-[ab]$/, "")))];
if (tests.length) console.log("\ntest                 arm  loads  fails  retry%  start%  verdict");
for (const t of tests) {
  const a = arms.find(g => g.game === t + "-a"), b = arms.find(g => g.game === t + "-b");
  const ready = a && b && a.fails >= 100 && b.fails >= 100;
  const verdict = !ready ? "wait (100+ fails per arm)" : b.retryRate - a.retryRate >= 5 ? "b wins: ship b" : a.retryRate - b.retryRate >= 5 ? "a wins: drop b" : "no clear difference: keep a";
  for (const g of [a, b].filter(Boolean)) console.log(`${t.padEnd(20)} ${g.game.slice(-1).padStart(3)}  ${String(g.loads).padStart(5)}  ${String(g.fails).padStart(5)}  ${f(g.retryRate).padStart(6)}  ${f(g.startRate).padStart(6)}  ${g === a ? verdict : ""}`);
}
