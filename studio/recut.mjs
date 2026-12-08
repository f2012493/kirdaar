// Re-cut finished showcase ads from their cached shots and put them on the live showreel now.
// node recut.mjs sherlock-chai wukong-zipp
import fs from "node:fs";
import path from "node:path";
import { renderReel, FORMATS, CAST } from "./reels.mjs";
import { ADS } from "./showcase2.mjs";
const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const DIRS = { clips: path.join(ROOT, "data", "clips"), out: path.join(ROOT, "data", "reels"), tmp: path.join(ROOT, "data", "tmp"), art: path.join(ROOT, "public", "art") };
const OUT = path.join(ROOT, "public", "show");
const ids = process.argv.slice(2), list = [];
for (const ad of ADS.filter(a => ids.includes(a.id))) {
  const want = ad.shots.length; let have = 0;
  const r = await renderReel({ format: ad.format, who: ad.who, brand: ad.brand, product: ad.product, cta: ad.cta, hook: ad.hook, shots: ad.shots, label: "Video created using AI · Made with Kirdaar" }, DIRS, d => { have = d; });
  fs.copyFileSync(r.file, path.join(OUT, ad.id + ".mp4"));
  fs.copyFileSync(path.join(DIRS.out, r.poster), path.join(OUT, ad.id + ".webp"));
  list.push({ id: ad.id, engine: "h3", who: ad.who, character: CAST[ad.who].name, brand: ad.brand, product: ad.product, category: ad.category, format: ad.format, formatLabel: FORMATS[ad.format].label, audience: ad.audience, cta: ad.cta, headline: ad.hook, moment: ad.moment || "", seconds: r.seconds, video: `show/${ad.id}.mp4?v=${r.key.slice(0, 8)}`, poster: `show/${ad.id}.webp?v=${r.key.slice(0, 8)}`, shots: ad.shots, script: ad.shots.map(s => ({ caption: s.line, vo: s.line })) });
  console.log("recut", ad.id, r.seconds + "s", r.cached ? "(already cut)" : "");
}
fs.writeFileSync(path.join(OUT, "show.json"), JSON.stringify(list, null, 1));
console.log("showreel now has", list.length);
process.exit(0);
