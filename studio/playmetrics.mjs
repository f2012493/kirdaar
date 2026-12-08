// Kirdaar Play's player numbers: who comes back, where players drop, how long they play, whether shares bring new players.
// No personal data: a device is a random id the browser made (play/kit.js, localStorage "castly_did"). No IP, no cookie.
//   stats.__devices[did] = {f: first day, m: bitmask of days played since f (bit 0 = f ... bit 30), s: "share"|"direct", g: first game}
//   stats.__guniq[day][game][step] = devices that did that step in that game that day (the kit sends u:1 once per device, game, step, day)
//   stats.__gtime[day][game] = [<30 s, 30-60 s, 1-3 min, 3-10 min, >10 min] play-time buckets, one per visit
//   stats.__gshare[day] = {sharers, arrivals, newFromShare}
// metrics(stats, today) turns those into next-day and next-week return, the funnel, session length and the share loop.
export const MAX_DEVICES = 50000;
export const FUNNEL = ["load", "start", "over", "retry", "share"];
const BUCKETS = [30, 60, 180, 600];
// When a player leaves in the middle of a run (play/kit.js sends "quit" with t = seconds into that run).
export const QUIT = [10, 30, 60, 180];
export const QUIT_LABELS = ["<10 s", "10-30 s", "30-60 s", "1-3 min", ">3 min"];
const DAY = 86400e3;
const dayNum = d => Math.round(Date.parse(d + "T00:00:00Z") / DAY);
const dayStr = n => new Date(n * DAY).toISOString().slice(0, 10);
export const validDevice = d => /^[a-z0-9]{10,16}$/.test(String(d || ""));

// One event from the kit: {d, g, step ("load", "start"...), u (first time today for this device, game and step), src, t (seconds, for "time")}
export function record(stats, { d, g, step, u, src, t }, day) {
  if (!validDevice(d) || !/^[a-z0-9-]{2,24}$/.test(String(g || ""))) return false;
  const devs = (stats.__devices ||= {});
  let dev = devs[d];
  const share = (stats.__gshare ||= {});
  const sh = (share[day] ||= { sharers: 0, arrivals: 0, newFromShare: 0 });
  if (!dev) {
    if (Object.keys(devs).length >= MAX_DEVICES) return false;
    dev = devs[d] = { f: day, m: 1, s: src === "share" ? "share" : "direct", g };
    if (src === "share") sh.newFromShare++;
  } else {
    const off = dayNum(day) - dayNum(dev.f);
    if (off >= 0 && off <= 30) dev.m |= (1 << off) >>> 0;
  }
  if (step === "arrive" && src === "share" && u) sh.arrivals++;
  if (step === "share" && u) sh.sharers++;
  if (u && FUNNEL.includes(step)) {
    const gu = (((stats.__guniq ||= {})[day] ||= {}));
    if (!(g in gu) && Object.keys(gu).length >= 60) return true;
    const row = (gu[g] ||= {});
    row[step] = (row[step] || 0) + 1;
  }
  if (step === "quit") {
    const s = Math.max(0, Math.min(7200, Number(t) || 0)), i = QUIT.findIndex(x => s < x);
    const gq = ((stats.__gquit ||= {})[day] ||= {});
    if (!(g in gq) && Object.keys(gq).length >= 60) return true;
    (gq[g] ||= [0, 0, 0, 0, 0])[i === -1 ? 4 : i]++;
  }
  if (step === "time") {
    const s = Math.max(0, Math.min(7200, Number(t) || 0));
    if (s >= 3) {
      const gt = ((stats.__gtime ||= {})[day] ||= {});
      if (!(g in gt) && Object.keys(gt).length >= 60) return true;
      const b = (gt[g] ||= [0, 0, 0, 0, 0]);
      b[BUCKETS.findIndex(x => s < x) === -1 ? 4 : BUCKETS.findIndex(x => s < x)]++;
    }
  }
  return true;
}

const pct = (a, b) => b ? Math.round(1000 * a / b) / 10 : null;
// The bucket holding the median visit, as a label.
function medianBucket(b) {
  const n = b.reduce((x, y) => x + y, 0); if (!n) return null;
  let acc = 0; const labels = ["<30 s", "30-60 s", "1-3 min", "3-10 min", ">10 min"];
  for (let i = 0; i < 5; i++) { acc += b[i]; if (acc >= n / 2) return labels[i]; }
  return labels[4];
}

export function metrics(stats, today, days = 14) {
  const t = dayNum(today), devs = Object.values(stats.__devices || {});
  const cohorts = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = dayStr(t - i), c = devs.filter(x => x.f === d), age = i;
    cohorts.push({ day: d, newPlayers: c.length, fromShare: c.filter(x => x.s === "share").length,
      d1: age >= 1 ? pct(c.filter(x => x.m & 2).length, c.length) : null,
      d7: age >= 7 ? pct(c.filter(x => x.m & (1 << 7)).length, c.length) : null,
      week: age >= 7 ? pct(c.filter(x => x.m & 0xFE).length, c.length) : null });
  }
  const sum = (arr, k) => arr.reduce((n, x) => n + (x[k] || 0), 0);
  const ripe1 = cohorts.filter(c => c.d1 != null), ripe7 = cohorts.filter(c => c.d7 != null);
  const weighted = (arr, k) => { const n = sum(arr, "newPlayers"); return n ? Math.round(10 * arr.reduce((a, c) => a + c[k] * c.newPlayers, 0) / n) / 10 : null; };
  const games = {};
  const range = Array.from({ length: days }, (_, i) => dayStr(t - i));
  for (const d of range) for (const [g, row] of Object.entries(stats.__guniq?.[d] || {})) { const x = (games[g] ||= { time: [0, 0, 0, 0, 0] }); for (const s of FUNNEL) x[s] = (x[s] || 0) + (row[s] || 0); }
  for (const d of range) for (const [g, b] of Object.entries(stats.__gtime?.[d] || {})) { const x = (games[g] ||= { time: [0, 0, 0, 0, 0] }); b.forEach((v, i) => x.time[i] += v); }
  for (const d of range) for (const [g, b] of Object.entries(stats.__gquit?.[d] || {})) { const x = (games[g] ||= { time: [0, 0, 0, 0, 0] }); x.quit ||= [0, 0, 0, 0, 0]; b.forEach((v, i) => x.quit[i] += v); }
  const table = Object.entries(games).map(([g, x]) => ({ game: g, loads: x.load || 0, starts: x.start || 0, fails: x.over || 0, retries: x.retry || 0, shares: x.share || 0,
    startRate: pct(x.start || 0, x.load || 0), retryRate: pct(x.retry || 0, x.over || 0), shareRate: pct(x.share || 0, x.start || 0),
    over3min: pct(x.time[3] + x.time[4], x.time.reduce((a, b) => a + b, 0)), medianVisit: medianBucket(x.time),
    quits: (x.quit || []).reduce((a, b) => a + b, 0), quitAt: x.quit ? Object.fromEntries(QUIT_LABELS.map((l, i) => [l, x.quit[i]])) : null }))
    .sort((a, b) => b.starts - a.starts);
  const sh = range.map(d => stats.__gshare?.[d] || {});
  const sharers = sum(sh, "sharers"), newFromShare = sum(sh, "newFromShare");
  const allTime = Object.values(games).reduce((a, x) => (x.time.forEach((v, i) => a[i] += v), a), [0, 0, 0, 0, 0]);
  return {
    today, days, players: devs.length,
    newPlayers: sum(cohorts, "newPlayers"), newFromShare,
    d1: weighted(ripe1, "d1"), d7: weighted(ripe7, "d7"),
    medianVisit: medianBucket(allTime), over3min: pct(allTime[3] + allTime[4], allTime.reduce((a, b) => a + b, 0)),
    shareLoop: { sharers, arrivals: sum(sh, "arrivals"), newFromShare, newPerSharer: sharers ? Math.round(100 * newFromShare / sharers) / 100 : null },
    cohorts, games: table
  };
}
