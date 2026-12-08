// Turns rendered PNGs into the art files the site ships, same sizes as the launch cast:
//   <id>.jpg 832x1216, <id>.webp, <id>-480.webp, <id>-96.webp, <id>-wide.jpg 1344x768, <id>-wide.webp 960w, <id>-wide-640.webp
// node scripts/art-convert.mjs <png dir> [id ...]      (needs ffmpeg with libwebp)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [dir, ...only] = process.argv.slice(2);
const ART = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "public", "art");
const ff = (inp, out, vf, q) => { const r = spawnSync(process.env.FFMPEG || "ffmpeg", ["-y", "-loglevel", "error", "-i", inp, ...(vf ? ["-vf", vf] : []), ...q, out]); if (r.status) throw new Error(out + ": " + r.stderr); };
const jpg = ["-q:v", "3"], webp = n => ["-c:v", "libwebp", "-quality", String(n)];
const ids = fs.readdirSync(dir).filter(f => /^[a-z]+\.png$/.test(f)).map(f => f.slice(0, -4)).filter(id => !only.length || only.includes(id));
for (const id of ids) {
  const p = path.join(dir, id + ".png"), w = path.join(dir, id + "-wide.png");
  if (!fs.existsSync(w)) { console.log("skip", id, "(no wide yet)"); continue; }
  ff(p, path.join(ART, id + ".jpg"), "scale=832:1216", jpg);
  ff(p, path.join(ART, id + ".webp"), "scale=832:1216", webp(80));
  ff(p, path.join(ART, id + "-480.webp"), "scale=480:-2", webp(72));
  ff(p, path.join(ART, id + "-96.webp"), "scale=96:-2", webp(70));
  ff(w, path.join(ART, id + "-wide.jpg"), "scale=1344:768", jpg);
  ff(w, path.join(ART, id + "-wide.webp"), "scale=960:-2", webp(78));
  ff(w, path.join(ART, id + "-wide-640.webp"), "scale=640:-2", webp(72));
  console.log("art", id);
}
