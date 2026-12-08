// Castly's own series, produced end to end on spark-pc: reference portraits for the original characters,
// then every episode rendered shot by shot (FreeVideo by default) and assembled at 1080×1920.
// Resumable: finished clips and episodes are cached; run it again and it carries on.
//
//   node scripts\produce-series.mjs <series.json> [--episodes 1-3] [--engine pih3|freevideo|comfy] [--out <dir>]
//
// series.json: { id, title, logline, style, language, cast:[{id, kind:"legend"|"original", who?, name, role, look, voice}],
//   locations:[{id, name, look}], episodes:[{n, title, synopsis, cliffhanger, shots:[{speaker, with, location, camera, action, line}]}] }
// Output in <out>/<id>/: cast/<castId>.png, ep<n>.mp4 + .jpg + .webp, series.json (the catalogue entry, with videos).
//
// Customer renders come first: before each shot it waits while Roster's GPU queue is busy, and FreeVideo
// itself waits for ComfyUI's queue to empty. Never run a CPU text-model job alongside (spark-pc froze on 24 Nov).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as D from "../drama.mjs";
import * as fv from "../freevideo.mjs";
import * as ph from "../pih3.mjs";
import { clip as comfyClip } from "../reels.mjs";
import { generate } from "../comfy.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf("--" + name); return i >= 0 ? argv[i + 1] : def; };
const file = argv.find(a => a.endsWith(".json"));
if (!file) { console.error("usage: produce-series.mjs <series.json> [--episodes 1-3] [--engine pih3|freevideo|comfy] [--out dir]"); process.exit(2); }
const S = JSON.parse(fs.readFileSync(file, "utf8"));
const OUT = path.join(opt("out", path.join(ROOT, "data", "series")), S.id);
const engine = opt("engine", "pih3");
const [from, to] = String(opt("episodes", `1-${S.episodes.length}`)).split("-").map(Number);
const DATA = process.env.DATA_DIR || path.join(ROOT, "data");
const dirs = { clips: path.join(DATA, "clips"), tmp: path.join(DATA, "tmp"), out: OUT };
for (const d of [OUT, path.join(OUT, "cast"), dirs.clips, dirs.tmp]) fs.mkdirSync(d, { recursive: true });
const t0 = Date.now(), log = m => console.log(`${m} ${Math.round((Date.now() - t0) / 1000)}s`);

// The structure drama.mjs's prompts expect.
const d = { brief: { brand: "", product: "" }, bible: { title: S.title, logline: S.logline, style: S.style || "thriller", language: S.language || "en", cast: S.cast, locations: S.locations, episodes: S.episodes } };
if (!D.STYLES[d.bible.style]) throw new Error("unknown style " + d.bible.style);

async function rosterBusy() {
  try { const q = await (await fetch("http://127.0.0.1:8093/api/queue", { signal: AbortSignal.timeout(5000) })).json(); return q.busy || q.waiting > 0; } catch { return false; }
}
async function waitTurn() { while (await rosterBusy()) { log("WAIT customer renders first"); await new Promise(r => setTimeout(r, 60000)); } }

// 1. Reference portraits for the original characters: one person on a plain backdrop.
for (const c of S.cast.filter(c => c.kind === "original")) {
  const f = path.join(OUT, "cast", c.id + ".png");
  if (!fs.existsSync(f)) { await waitTurn(); fs.writeFileSync(f, await generate({ prompt: D.portraitPrompt(d, c), width: 768, height: 1024, seed: c.seed || 11, prefix: "roster_series" })); log("PORTRAIT " + c.id); }
  c.portrait = "img/" + c.id; c._file = f;
}
const refBuf = c => c.kind === "legend" ? fs.readFileSync(path.join(ROOT, "public", "art", c.who + ".jpg")) : fs.readFileSync(c._file);
const shoot = engine === "pih3" ? ph.clip : engine === "freevideo" ? fv.clip : comfyClip;
const clipWithTurn = async (s, dd) => { await waitTurn(); return shoot(s, dd); };

// 2. Episodes.
const made = [];
for (const e of S.episodes.filter(e => e.n >= from && e.n <= to)) {
  const out = path.join(OUT, `ep${e.n}.mp4`);
  if (fs.existsSync(out)) { log(`SKIP ep${e.n}`); made.push(e.n); continue; }
  const next = S.episodes.find(x => x.n === e.n + 1);
  const spec = { title: S.title, n: e.n, episodeTitle: e.title, next: next ? next.title : "", label: "Video created using AI", size: { w: 1080, h: 1920 }, seed: S.seed || 0,
    shots: e.shots.map(sh => ({ prompt: D.dramaShotPrompt(d, { product: false, ...sh }, { hasProduct: false }), line: sh.line, refs: D.refsFor(d, sh).map(c => refBuf(S.cast.find(x => x.id === c.id))) })) };
  log(`EPISODE ${e.n} ${e.shots.length} shots`);
  const r = await D.renderEpisode(spec, dirs, (n, t) => log(`PROGRESS ep${e.n} ${n}/${t}`), { clip: clipWithTurn });
  for (const ext of [".mp4", ".jpg", ".webp"]) fs.copyFileSync(path.join(OUT, r.key + ext), path.join(OUT, `ep${e.n}${ext}`));
  e.video = `ep${e.n}.mp4`; e.poster = `ep${e.n}.jpg`; e.seconds = r.seconds;
  made.push(e.n);
  log(`DONE ep${e.n} ${r.seconds}s`);
}
// 3. The catalogue entry.
const entry = { id: S.id, title: S.title, logline: S.logline, style: S.style, language: S.language, cast: S.cast.map(({ _file, portrait, ...c }) => c),
  episodes: S.episodes.map(e => ({ n: e.n, title: e.title, synopsis: e.synopsis, cliffhanger: e.cliffhanger || "", ...(fs.existsSync(path.join(OUT, `ep${e.n}.mp4`)) ? { video: `ep${e.n}.mp4`, poster: `ep${e.n}.jpg` } : {}) })) };
fs.writeFileSync(path.join(OUT, "series.json"), JSON.stringify(entry, null, 1));
log(`FINISHED episodes ${made.join(",") || "none"}`);
