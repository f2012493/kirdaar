// Renders the reference portrait and wide shot for cast members from characters.mjs, through ComfyUI.
// node scripts/art-cast.mjs <outdir> [--seed-bump N] [id ...]
// Writes <id>.png and <id>-wide.png into outdir, skipping files that exist. Waits while a reel job is
// queued or rendering (data/reels.json), so the studio's own renders always go first.
import fs from "node:fs";
import path from "node:path";
import { CHARACTERS, LAUNCH_IDS } from "../characters.mjs";

const args = process.argv.slice(2);
const out = args.shift() || "art-new";
let bump = 0; const bi = args.indexOf("--seed-bump"); if (bi >= 0) { bump = Number(args[bi + 1]) || 0; args.splice(bi, 2); }
const only = new Set(args);
const comfyPath = process.env.COMFY_MODULE || path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "comfy.mjs");
const { generate } = await import(new URL("file:///" + path.resolve(comfyPath).replace(/\\/g, "/")).href);
const JOBS_FILE = process.env.REELS_JSON || path.join(process.cwd(), "data", "reels.json");
const busy = () => { try { return JSON.parse(fs.readFileSync(JOBS_FILE, "utf8")).some(j => j.status === "queued" || j.status === "rendering"); } catch { return false; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.mkdirSync(out, { recursive: true });
const list = CHARACTERS.filter(c => only.size ? only.has(c.id) : !LAUNCH_IDS.includes(c.id));
for (const c of list) {
  for (const [name, w, h, seed, p] of [[c.id, 832, 1216, c.art.seed, c.art.p], [c.id + "-wide", 1344, 768, c.art.wseed, c.art.w]]) {
    const file = path.join(out, name + ".png");
    if (fs.existsSync(file)) continue;
    const free = (() => { try { const s = fs.statfsSync(out); return s.bavail * s.bsize; } catch { return Infinity; } })();
    if (free < 350e6) { console.log("STOP: under 350 MB free on disk"); process.exit(2); }
    while (busy()) { console.log("reel job running; waiting"); await sleep(60e3); }
    const t = Date.now();
    try { fs.writeFileSync(file, await generate({ prompt: p, negative: c.art.neg || undefined, width: w, height: h, seed: seed + bump, prefix: "castly_new_" + name })); console.log("done", name, ((Date.now() - t) / 1000).toFixed(1) + "s"); }
    catch (e) { console.log("FAIL", name, e.message); }
  }
}
console.log("all done");
