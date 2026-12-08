// Playtest traces (play/kit.js with ?pt=<tester code>): one JSON file per page visit in DATA_DIR/playtests, overwritten as the
// visit goes on. Strict shape, bounded size and count; nothing personal is accepted (no text, no IP, no user agent string).
//   POST /api/playtest   {pt, g, sid, d, x, w, h, touch, mobile, ev: [[ms, kind, ...], ...]}
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { send } from "./http.mjs";
import { isBot } from "./track.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const MAX_FILES = 300, MAX_EVENTS = 1500;
const KINDS = new Set(["boot", "dn", "up", "key", "hide", "show", "leave", "c", "s", "end", "m"]);
export const dir = () => path.join(process.env.DATA_DIR || path.join(ROOT, "data"), "playtests");

export function clean(b) {
  if (!b || typeof b !== "object") return null;
  const id = (v, re) => (re.test(String(v ?? "")) ? String(v) : null);
  const pt = id(b.pt, /^[a-z0-9]{2,12}$/), g = id(b.g, /^[a-z0-9-]{2,24}$/), sid = id(b.sid, /^[a-z0-9]{4,12}$/);
  if (!pt || !g || !sid || !Array.isArray(b.ev)) return null;
  const n = v => (Number.isFinite(+v) ? Math.max(0, Math.min(1e7, Math.round(+v))) : 0);
  const ev = [];
  for (const e of b.ev.slice(0, MAX_EVENTS)) {
    if (!Array.isArray(e) || !KINDS.has(e[1])) continue;
    const out = [n(e[0]), e[1]];
    if (e[1] === "dn" || e[1] === "up") out.push(Math.min(1000, n(e[2])), Math.min(1000, n(e[3])));
    else if (e[1] === "c" || e[1] === "s") { const w = id(e[2], /^[a-z]{1,12}$/); if (!w) continue; out.push(w); }
    else if (e[1] === "end") out.push(e[2] == null ? null : n(e[2]));
    else if (e[1] === "m") { const w = id(e[2], /^[a-z]{1,12}$/); if (!w || !Number.isFinite(+e[3])) continue; out.push(w, Math.max(-1e5, Math.min(1e5, Math.round(+e[3])))); }
    ev.push(out);
  }
  return { pt, g, sid, d: id(b.d, /^[a-z0-9]{10,16}$/), x: id(b.x, /^[a-z0-9]{1,10}-[a-z]$/), w: Math.min(10000, n(b.w)), h: Math.min(10000, n(b.h)),
    touch: b.touch === true, mobile: b.mobile === true, ev };
}

export function save(t, at = new Date()) {
  const d = dir(); fs.mkdirSync(d, { recursive: true });
  const file = path.join(d, `${t.pt}_${t.g}_${t.sid}.json`);
  if (!fs.existsSync(file) && fs.readdirSync(d).length >= MAX_FILES) return false;
  let first = at.toISOString();
  try { first = JSON.parse(fs.readFileSync(file, "utf8")).at || first; } catch {}
  fs.writeFileSync(file, JSON.stringify({ at: first, updated: at.toISOString(), ...t }));
  return true;
}

export const routes = [
  ["POST", "/api/playtest", ({ req, res, body }) => {
    const t = isBot(req) ? null : clean(body);
    if (t) { try { save(t); } catch (e) { console.error("playtest:", e.message); } }
    return send(res, 204);
  }]
];
