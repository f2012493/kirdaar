// Example reels for the Trending tab: one reel per trend, made with a generic product, so each
// trend card can get a real poster and preview later (set `poster` in trends.mjs once they exist).
// Run on spark-pc:  node trendreels.mjs [trend-id ...]      Output: data/trends/<id>.mp4, .jpg and .json (the script)
//
// Cost: about 8 minutes of the home GPU per reel (three ~5 s shots, no holdout), so all 15 trends
// are about 2 hours. Run it when the studio is quiet; one clip at a time, like the studio queue.
// The script for each comes from the same local text model and prompt the studio uses (one call per trend);
// when the model is unreachable the format's template lines are used instead.
// Already-made reels are skipped; finished clips are cached in data/clips, so a stopped run resumes.
import { writeText, textModel } from "./textmodel.mjs";
import fs from "node:fs";
import path from "node:path";
import { renderReel, scriptPrompt, normalizeScript } from "./reels.mjs";
import { TRENDS, TREND } from "./trends.mjs";

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const DIRS = { clips: path.join(ROOT, "data", "clips"), out: path.join(ROOT, "data", "reels"), tmp: path.join(ROOT, "data", "tmp"), art: path.join(ROOT, "public", "art") };
const OUT = path.join(ROOT, "data", "trends");
const LLM = { base: (process.env.LLM_BASE_URL || "http://127.0.0.1:11434/v1").replace(/\/$/, ""), model: process.env.LLM_MODEL || "qwen2.5-14b-cpu", key: process.env.LLM_API_KEY || "" };

// Made-up brands, so the examples can go on the public site.
const PRODUCTS = {
  "Apparel & beauty": { brand: "Dewdrop", product: "vitamin C face serum", offer: "15% off your first order" },
  "Health supplements": { brand: "Dewdrop", product: "vitamin C face serum", offer: "15% off your first order" },
  "Kids' products": { brand: "Little Sprout", product: "millet breakfast porridge for kids", offer: "Free trial pack" },
  default: { brand: "Lumen Chai", product: "no-sugar masala chai premix", offer: "20% off your first order" }
};
export const productFor = t => PRODUCTS[t.bestFor[0]] || PRODUCTS.default;
export const briefFor = t => ({ trend: t.id, format: t.format, who: t.cast[0], audience: "general", ...productFor(t) });

async function writeScript(b) {
  try {
    if (textModel().provider === "anthropic") {
      const text = await writeText({ prompt: scriptPrompt(b), signal: AbortSignal.timeout(300e3) });
      const a = text.indexOf("{"), z = text.lastIndexOf("}");
      return { script: normalizeScript(JSON.parse(text.slice(a, z + 1)), b), fallback: false };
    }
    const r = await fetch(LLM.base + "/chat/completions", {
      method: "POST", signal: AbortSignal.timeout(300e3),
      headers: { "content-type": "application/json", ...(LLM.key ? { authorization: "Bearer " + LLM.key } : {}) },
      body: JSON.stringify({ model: LLM.model, messages: [{ role: "user", content: scriptPrompt(b) }], response_format: { type: "json_object" }, max_tokens: 1600, temperature: 0.85 })
    });
    if (!r.ok) throw new Error("text model " + r.status);
    const text = (await r.json()).choices?.[0]?.message?.content || "";
    const a = text.indexOf("{"), z = text.lastIndexOf("}");
    return { script: normalizeScript(JSON.parse(text.slice(a, z + 1)), b), fallback: false };
  } catch (e) {
    console.log("  script writer unavailable (" + e.message + "); using the template lines");
    return { script: normalizeScript({}, b), fallback: true };
  }
}

if (process.argv[1] && process.argv[1].endsWith("trendreels.mjs")) {
  fs.mkdirSync(OUT, { recursive: true });
  const only = process.argv.slice(2);
  for (const id of only) if (!TREND[id]) { console.error("unknown trend:", id); process.exit(1); }
  for (const t of TRENDS) {
    if (only.length && !only.includes(t.id)) continue;
    if (fs.existsSync(path.join(OUT, t.id + ".mp4"))) { console.log("have", t.id); continue; }
    const t0 = Date.now(), b = briefFor(t);
    console.log(`${t.id}: ${t.name} · ${b.who} · ${b.brand}`);
    const { script, fallback } = await writeScript(b);
    fs.writeFileSync(path.join(OUT, t.id + ".json"), JSON.stringify({ trend: t.id, brief: b, script, fallback }, null, 2));
    const r = await renderReel({ trend: t.id, format: t.format, who: b.who, brand: b.brand, product: b.product, cta: script.cta, hook: script.hook, setting: script.setting, shots: script.shots, productInHand: true,
      label: "AI-generated · Example by Kirdaar" }, DIRS, (d, n) => console.log(`  ${t.id}: shot ${d}/${n} (${((Date.now() - t0) / 60000).toFixed(1)} min)`));
    fs.copyFileSync(r.file, path.join(OUT, t.id + ".mp4"));
    fs.copyFileSync(path.join(DIRS.out, r.key + ".jpg"), path.join(OUT, t.id + ".jpg"));
    console.log("done", t.id, r.seconds + "s", ((Date.now() - t0) / 60000).toFixed(1) + " min");
  }
  process.exit(0);
}
