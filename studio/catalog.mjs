// The consumer drama app's catalogue: Kirdaar's own series, produced by scripts/produce-series.mjs into
// DATA_DIR/series/<id>/ (series.json + ep<n>.mp4/.jpg), and listed for viewers once published.
//   GET /api/watch/catalog            published series, newest first, with episode lists and which are free
//   GET /api/watch/series/:id         one published series
//   POST /api/admin/watch/publish {id, published, free?, rating?}   (x-roster-admin) show or hide a series
// Videos are served from /series/<id>/<file> (server.mjs). Paid episodes are listed with no video address
// until payments are switched on (WATCH_PAYMENTS=1) and the viewer is entitled; today they show the paywall.
// Publishing is the owner's call: nothing is listed until published, and the app itself is not linked anywhere.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { send, fail, sameText } from "./http.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const seriesDir = () => path.join(process.env.DATA_DIR || path.join(ROOT, "data"), "series");
const stateFile = () => path.join(seriesDir(), "catalog.json");
export const FREE_EPISODES = Number(process.env.WATCH_FREE_EPISODES || 8);
export const PLANS = [
  { id: "week", label: "Weekly", priceInr: 49, introInr: 9, note: "First week ₹9, then ₹49 a week. Cancel in one tap." },
  { id: "month", label: "Monthly", priceInr: 149, note: "₹149 a month." },
  { id: "year", label: "Yearly", priceInr: 999, note: "₹999 a year. About ₹83 a month." }
];
const ID = /^[a-z0-9-]{1,60}$/;

function readState() { try { return JSON.parse(fs.readFileSync(stateFile(), "utf8")); } catch { return { series: {} }; } }
function writeState(s) { fs.mkdirSync(seriesDir(), { recursive: true }); const t = stateFile() + ".tmp"; fs.writeFileSync(t, JSON.stringify(s, null, 1)); fs.renameSync(t, stateFile()); }
function readSeries(id) {
  if (!ID.test(id)) return null;
  try { return JSON.parse(fs.readFileSync(path.join(seriesDir(), id, "series.json"), "utf8")); } catch { return null; }
}

// What a viewer sees of one series. Free episodes carry their video; locked ones only their title and poster.
export function viewerSeries(s, meta, { paymentsOn = process.env.WATCH_PAYMENTS === "1" } = {}) {
  const free = Math.max(1, Math.min(100, meta.free ?? FREE_EPISODES));
  const ready = s.episodes.filter(e => e.video);
  return {
    id: s.id, title: s.title, logline: s.logline, rating: meta.rating || "U/A 13+", language: s.language === "hinglish" ? "Hinglish" : s.language === "hi" ? "Hindi" : "English",
    cover: ready[0] ? `series/${s.id}/${ready[0].poster}` : "", cast: (s.cast || []).filter(c => c.kind === "legend").map(c => ({ name: c.name, art: `art/${c.who}-480.webp` })),
    total: s.episodes.length, released: ready.length, free, publishedAt: meta.publishedAt || null,
    episodes: ready.map(e => {
      const locked = e.n > free;
      return { n: e.n, title: e.title, synopsis: e.synopsis, poster: `series/${s.id}/${e.poster}`, locked, ...(locked ? {} : { video: `series/${s.id}/${e.video}` }) };
    }),
    plans: PLANS, payments: paymentsOn
  };
}

export function catalog() {
  const st = readState();
  return Object.entries(st.series).filter(([, m]) => m.published).map(([id, m]) => { const s = readSeries(id); return s ? viewerSeries(s, m) : null; })
    .filter(x => x && x.released > 0).sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
}

// Whether a file under /series/ may be served: posters of published series always; an episode only when its
// series is published and the episode is free (paid episodes wait for payments and entitlements).
export function canServe(rel) {
  const m = /^([a-z0-9-]{1,60})\/ep(\d{1,3})\.(mp4|jpg|webp)$/.exec(rel);
  if (!m) return false;
  const meta = readState().series[m[1]];
  if (!meta?.published) return false;
  if (m[3] !== "mp4") return true;
  return Number(m[2]) <= (meta.free ?? FREE_EPISODES);
}

function admin(req) {
  const token = process.env.ROSTER_ADMIN_TOKEN, given = req.headers["x-roster-admin"];
  if (!token || typeof given !== "string" || !sameText(given, token)) throw fail(403, "forbidden", "Admin token required.");
}
function publish({ req, res, body }) {
  admin(req);
  const id = String(body.id || "");
  const s = readSeries(id);
  if (!s) throw fail(404, "not_found", "No produced series with that id.");
  if (body.published && !s.episodes.some(e => e.video)) throw fail(409, "no_episodes", "Produce at least one episode first.");
  const st = readState(), m = st.series[id] || {};
  m.published = !!body.published;
  if (m.published && !m.publishedAt) m.publishedAt = new Date().toISOString();
  if (body.free !== undefined) { const f = Number(body.free); if (!Number.isInteger(f) || f < 1 || f > 100) throw fail(400, "invalid_request", "free is 1 to 100 episodes."); m.free = f; }
  if (body.rating !== undefined) { if (!["U", "U/A 7+", "U/A 13+", "U/A 16+", "A"].includes(body.rating)) throw fail(400, "invalid_request", "Use an IT Rules rating: U, U/A 7+, U/A 13+, U/A 16+ or A."); m.rating = body.rating; }
  st.series[id] = m; writeState(st);
  return send(res, 200, { series: id, ...m });
}

export const routes = [
  ["GET", "/api/watch/catalog", ({ res }) => send(res, 200, { series: catalog(), plans: PLANS, payments: process.env.WATCH_PAYMENTS === "1" }, { "cache-control": "public, max-age=60" })],
  ["GET", "/api/watch/series/:id", ({ res, params }) => { const s = catalog().find(x => x.id === params.id); if (!s) throw fail(404, "not_found", "No such series."); return send(res, 200, { series: s }); }],
  ["POST", "/api/admin/watch/publish", publish]
];
