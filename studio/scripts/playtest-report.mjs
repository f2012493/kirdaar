// The stranger-playtest table from recorded traces (play/kit.js ?pt=<tester>, stored by playtest.mjs).
//   node scripts/playtest-report.mjs [--md] [--since YYYY-MM-DD] [dir]
// One row per tester and game. Times are seconds. Pass (docs/playtest.md): 4 of 5 testers make their first tap within 3 s of
// the page being ready, and retry after their first fail.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dir as defaultDir } from "../playtest.mjs";

export function session(t) {
  const ev = t.ev || [], at = (k, w) => ev.find(e => e[1] === k && (w === undefined || e[2] === w));
  const all = (k, w) => ev.filter(e => e[1] === k && (w === undefined || e[2] === w));
  const s = ms => ms == null || Number.isNaN(ms) ? null : +(ms / 1000).toFixed(1);
  const boot = at("boot")?.[0] ?? 0, input = ev.find(e => e[1] === "dn" || e[1] === "key"), starts = all("c", "start"), ends = all("end");
  const start0 = starts[0]?.[0];
  const firstEnd = ends[0];
  const nextStart = firstEnd ? starts.find(e => e[0] > firstEnd[0]) : null;
  // hidden time doesn't count as play
  let hidden = 0, hid = null; for (const e of ev) { if (e[1] === "hide") hid = e[0]; else if ((e[1] === "show" || e[1] === "leave") && hid != null) { hidden += e[0] - hid; hid = null; } }
  const last = ev.length ? ev[ev.length - 1][0] : 0;
  const runs = ends.map((e, i) => { const st = [...starts].reverse().find(x => x[0] <= e[0]); return { score: e[2], secs: st ? s(e[0] - st[0]) : null }; });
  return {
    tester: t.pt, game: t.g + (t.x ? " (" + t.x + ")" : ""), device: (t.mobile ? "phone" : t.touch ? "touch" : "desktop") + " " + t.w + "x" + t.h, at: t.at,
    readyToTap: input ? s(input[0] - boot) : null,
    readyToStart: start0 != null ? s(start0 - boot) : null,
    firstFail: firstEnd && start0 != null ? s(firstEnd[0] - start0) : null,
    // the first move after Play, and whether the first run was lost on it (a fail sound within 1 s of Play, score 0)
    firstMove: start0 != null ? s((ev.find(e => (e[1] === "dn" || e[1] === "key") && e[0] > start0)?.[0] ?? NaN) - start0) : null,
    instantLoss: runs.length ? runs[0].score === 0 && (ev.find(e => e[1] === "s" && e[2] === "bad" && e[0] > start0)?.[0] ?? Infinity) - start0 < 1000 : null,
    retried: !!nextStart, retryGap: nextStart && firstEnd ? s(nextStart[0] - firstEnd[0]) : null,
    runs: runs.length, scores: runs.map(r => r.score), best: runs.length ? Math.max(...runs.map(r => r.score ?? 0)) : null,
    played: start0 != null ? s(Math.max(0, last - start0 - hidden)) : 0,
    quitAfterEnd: ends.length && !nextStart ? true : ends.length ? starts.at(-1)[0] < ends.at(-1)[0] : null,
    shared: !!at("c", "share"), daily: !!at("c", "daily"), taps: all("dn").length
  };
}

export function report(traces) {
  const rows = traces.map(session).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const testers = [...new Set(rows.map(r => r.tester))];
  const byTester = testers.map(t => { const rs = rows.filter(r => r.tester === t), f = rs[0];
    return { tester: t, quickTap: f.readyToTap != null && f.readyToTap <= 3, retried: rs.some(r => r.retried), wouldPass: (f.readyToTap ?? 99) <= 3 && rs.some(r => r.retried) }; });
  const n = byTester.length, ok = byTester.filter(x => x.wouldPass).length;
  const verdict = n < 5 ? `${n} of 5 testers so far` : ok >= 4 ? `PASS: ${ok} of ${n} tapped within 3 s and retried` : `FAIL: only ${ok} of ${n} tapped within 3 s and retried`;
  return { rows, byTester, verdict };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), md = args.includes("--md"), si = args.indexOf("--since"), since = si >= 0 ? args[si + 1] : null;
  const d = args.find(a => !a.startsWith("--") && a !== since) || defaultDir();
  let files = []; try { files = fs.readdirSync(d).filter(f => f.endsWith(".json")); } catch {}
  const traces = files.map(f => { try { return JSON.parse(fs.readFileSync(path.join(d, f), "utf8")); } catch { return null; } }).filter(t => t && (!since || String(t.at) >= since));
  const { rows, verdict } = report(traces);
  const f = v => v == null ? "–" : String(v);
  if (md) {
    console.log("| date | tester | device | game | ready→tap s | ready→start s | first move s | first fail s | instant loss | retried | retry gap s | runs | scores | played s | shared |");
    console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const r of rows) console.log(`| ${String(r.at).slice(0, 10)} | ${r.tester} | ${r.device} | ${r.game} | ${f(r.readyToTap)} | ${f(r.readyToStart)} | ${f(r.firstMove)} | ${f(r.firstFail)} | ${r.instantLoss ? "yes" : "no"} | ${r.retried ? "y" : "n"} | ${f(r.retryGap)} | ${r.runs} | ${r.scores.join(" ")} | ${f(r.played)} | ${r.shared ? "y" : "n"} |`);
  } else {
    console.log("tester  game               device           tap  start  move  fail  inst  retry gap   runs best played  scores");
    for (const r of rows) console.log(`${r.tester.padEnd(7)} ${r.game.padEnd(18)} ${r.device.padEnd(16)} ${f(r.readyToTap).padStart(4)} ${f(r.readyToStart).padStart(5)} ${f(r.firstMove).padStart(5)} ${f(r.firstFail).padStart(5)} ${(r.instantLoss ? "yes" : "no").padStart(5)} ${(r.retried ? "y" : "n").padStart(5)} ${f(r.retryGap).padStart(4)} ${String(r.runs).padStart(5)} ${f(r.best).padStart(4)} ${f(r.played).padStart(6)}  ${r.scores.slice(0, 12).join(" ")}`);
  }
  console.log("\n" + verdict);
}
