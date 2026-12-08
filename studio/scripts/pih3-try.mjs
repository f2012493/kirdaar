// One test clip on pi-H3 with Castly's references, timed: node scripts\pih3-try.mjs <character> [product.jpg] [seed]
// Writes data\tmp\pih3-try\<character>-<seed>.mp4 and prints PROGRESS/DONE lines for the log watcher.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ph from "../pih3.mjs";
import { shotPrompt, key } from "../reels.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const [who = "sherlock", product, seedArg] = process.argv.slice(2);
const seed = Number(seedArg) || 7100;
const ref = p => { const buf = fs.readFileSync(p); return { buf, hash: key(buf.toString("base64")) }; };
const refs = [ref(path.join(ROOT, "public", "art", who + ".jpg")), ...(product ? [ref(product)] : [])];
const prompt = shotPrompt({ format: "pov", who, shot: { action: "holds the product up beside his face and raises one eyebrow", line: "Most people never look closely. I always do." }, hasProduct: !!product, product: "the product", setting: "a cosy study", index: 1, brand: "Test", productInHand: true });
const dirs = { clips: path.join(ROOT, "data", "tmp", "pih3-try") };
const t0 = Date.now();
console.log("PROGRESS start", who, product ? "with product" : "no product", "seed", seed);
try {
  const f = await ph.clip({ prompt, refs, seed: seed }, dirs);
  const out = path.join(dirs.clips, `${who}-${seed}.mp4`);
  fs.copyFileSync(f, out);
  console.log("DONE", out, ((Date.now() - t0) / 1000).toFixed(0) + " s");
} catch (e) { console.log("FAILED", e.message); process.exitCode = 1; }
finally { await ph.release(); }
