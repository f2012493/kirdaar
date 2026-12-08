// Kirdaar Play: how many people played each game this week, so the home page can sort by "Most played"
// (DevForum: let players pick how games are sorted, and make discovery honest).
//   GET /api/play/stats -> {days: 7, games: {<game>: players}, at}
// A player is a device that started a run that day (play-metrics stats.__guniq[day][game].start, one per device per
// game per day), summed over the last 7 days. Counting devices, not taps, means one person replaying can't push a game up.
// Aggregates only: no device ids leave the server.
import * as store from "./store.mjs";
import { send } from "./http.mjs";
import { istDate } from "./track.mjs";

export const DAYS = 7;
let cache = null;   // {at, body}: the count is cheap, but the home page asks on every visit
export function _resetCache() { cache = null; }

export function weekly(stats, now = Date.now()) {
  const games = {};
  for (let i = 0; i < DAYS; i++) {
    const day = stats.__guniq?.[istDate(now - i * 86400e3)];
    for (const [g, row] of Object.entries(day || {})) if (row?.start) games[g] = (games[g] || 0) + row.start;
  }
  return games;
}

function stats({ res }) {
  if (!cache || Date.now() - cache.at > 5 * 60e3) cache = { at: Date.now(), body: { days: DAYS, games: weekly(store.get().stats || {}), at: new Date().toISOString() } };
  return send(res, 200, cache.body, { "cache-control": "public, max-age=300" });
}

export const routes = [["GET", "/api/play/stats", stats]];
