// Spec ads for outreach, v2: each target brand gets a legend ad holding ITS OWN product (from a product photo)
// and the plain version to test against. Private to that brand: labelled "Spec concept by Castly · Not affiliated".
//   node scripts\spec-ads.mjs [gtm\spec2\specs.json] [--only id,id] [--products dir]
// Needs <products>\<id>.jpg|png|webp for every brand (skips a brand without one, and says so).
// Renders on pi-H3 (pih3.mjs): 5 clips a brand, about 1 min each once warm. Output: data\spec2\<id>.mp4, <id>-plain.mp4, <id>.jpg
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderReel } from "../reels.mjs";
import * as ph from "../pih3.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : d; };
const file = args.find(a => a.endsWith(".json")) || path.join(ROOT, "gtm", "spec2", "specs.json");
const only = (opt("only", "") || "").split(",").filter(Boolean);
const PRODUCTS = opt("products", path.join(ROOT, "gtm", "spec2", "products"));
const OUT = path.join(ROOT, "data", "spec2");
const DIRS = { clips: path.join(ROOT, "data", "clips"), out: path.join(ROOT, "data", "reels"), tmp: path.join(ROOT, "data", "tmp"), art: path.join(ROOT, "public", "art") };
fs.mkdirSync(OUT, { recursive: true });
const specs = JSON.parse(fs.readFileSync(file, "utf8")).filter(s => !only.length || only.includes(s.id));
const photo = id => ["jpg", "png", "webp"].map(e => path.join(PRODUCTS, `${id}.${e}`)).find(f => fs.existsSync(f));
// A brand marked noPhoto (a service, an app, a site that refuses robots) renders without a product picture.
const todo = specs.filter(s => photo(s.id) || s.noPhoto);
for (const s of specs) if (!photo(s.id) && !s.noPhoto) console.log("SKIP", s.id, "no product photo in", PRODUCTS);
console.log(`PROGRESS 0/${todo.length} brands`);
let n = 0; const t00 = Date.now();
for (const s of todo) {
  const t0 = Date.now(), productImage = photo(s.id) ? fs.readFileSync(photo(s.id)) : null, label = `Spec concept by Castly · Not affiliated with ${s.brand}`;
  const base = { format: s.format, who: s.who, brand: s.brand, product: s.product, cta: s.cta, hook: s.hook, setting: s.setting, productImage, productInHand: true, engine: "pih3" };
  try {
    if (!fs.existsSync(path.join(OUT, s.id + ".mp4"))) {
      const r = await renderReel({ ...base, shots: s.shots, label }, DIRS, (d, t) => console.log(`  ${s.id}: legend shot ${d}/${t}`), { shoot: ph.shoot });
      fs.copyFileSync(r.file, path.join(OUT, s.id + ".mp4"));
      const jpg = path.join(DIRS.out, r.key + ".jpg"); if (fs.existsSync(jpg)) fs.copyFileSync(jpg, path.join(OUT, s.id + ".jpg"));
    }
    if (!fs.existsSync(path.join(OUT, s.id + "-plain.mp4"))) {
      const h = await renderReel({ ...base, shots: s.holdout, holdout: true, musicWho: "holdout", label }, DIRS, (d, t) => console.log(`  ${s.id}: plain shot ${d}/${t}`), { shoot: ph.shoot });
      fs.copyFileSync(h.file, path.join(OUT, s.id + "-plain.mp4"));
    }
    n++;
    const per = (Date.now() - t00) / n / 60000;
    console.log(`PROGRESS ${n}/${todo.length} ${s.id} ${((Date.now() - t0) / 60000).toFixed(1)} min eta=${(per * (todo.length - n)).toFixed(0)} min`);
  } catch (e) { console.log("FAILED", s.id, e.message); }
}
await ph.release();
console.log("ALL DONE", n, "of", todo.length);
