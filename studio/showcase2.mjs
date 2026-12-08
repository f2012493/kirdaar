// The showreel, as real video: eight ads in the formats that travel on Reels, Shorts and TikTok.
// Run on the production machine:  node showcase2.mjs [id ...]
// About 16 minutes of GPU per ad (three 5-second shots). Clips are cached in data/clips, so a re-run is cheap.
import fs from "node:fs";
import path from "node:path";
import { renderReel, FORMATS, CAST } from "./reels.mjs";

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const DIRS = { clips: path.join(ROOT, "data", "clips"), out: path.join(ROOT, "data", "reels"), tmp: path.join(ROOT, "data", "tmp"), art: path.join(ROOT, "public", "art") };
const OUT = path.join(ROOT, "public", "show"), NEXT = path.join(ROOT, "data", "show-next");
const LABEL = "Video created using AI · Made with Kirdaar";

export const ADS = [
  { id: "sherlock-chai", who: "sherlock", format: "pov", brand: "Lumen Chai", product: "No-sugar masala chai premix", category: "Food & beverage", audience: "Professionals 25–45", cta: "20% off", hook: "He counted your chai", shots: [
    { action: "leans into the lens in a cosy London study and raises one eyebrow", line: "You've had four cups of chai today. I counted." },
    { action: "lifts a steaming glass of masala chai close to the lens and taps it", line: "The three o'clock crash? Not the chai. The sugar." },
    { action: "sips the chai, satisfied, then points at the viewer", line: "Lumen. All the masala, none of the sugar. Case closed." } ] },
  { id: "dracula-spf", who: "dracula", format: "micro-drama", brand: "Dune SPF 50", product: "Sunscreen", category: "Beauty", audience: "Gen Z 16–24", cta: "15% off", hook: "400 years. First beach day.", shots: [
    { action: "stands alone on a bright sunny beach under a black umbrella and waves off the sunshine with a dismissive flick of his hand", line: "Burn? My dear boy, I have not burned in weeks." },
    { action: "still on the sunny beach, pulls a white tube of sunscreen from inside his cape with a dramatic flourish", line: "Dune. S P F fifty. No white cast. Not that I can check." },
    { action: "lounges in a striped deckchair on the sunny beach wearing sunglasses, smug and relaxed, the sea behind him", line: "Four hundred years indoors. Never again. Dune, darling." } ] },
  { id: "wukong-zipp", who: "wukong", format: "street-interview", brand: "Zipp", product: "10-minute grocery delivery", category: "Quick commerce", audience: "Gen Z 16–24", cta: "Order now", hook: "Who's the fastest in the city?", shots: [
    { action: "is stopped on a busy city street for an interview, arms crossed, grinning", line: "Fastest thing alive? Me. Obviously. Well, until yesterday." },
    { action: "points in shock at a delivery scooter zooming past with a grocery box", line: "Groceries in ten minutes? Zipp beat my cloud!" },
    { action: "holds up a paper grocery bag full of fruit and winks", line: "Zipp. Free delivery on your first three orders." } ] },
  { id: "eliza-marigold", who: "eliza", format: "pov", brand: "Marigold Invest", product: "Monthly investing app", category: "Fintech", audience: "Women 25–40", cta: "Start now", hook: "Wrong question, mother.", shots: [
    { action: "sits by a sunlit window and raises an amused eyebrow at the viewer", line: "Everyone keeps asking when I will marry. Wrong question." },
    { action: "holds up a smartphone showing an investing app, delighted", line: "Marigold. I invest every month, and it takes four minutes." },
    { action: "smiles knowingly and folds her hands", line: "A plan, not a husband. Investments carry market risk." } ] },
  { id: "alice-burrow", who: "alice", format: "unboxing", brand: "Burrow", product: "Read-aloud story app", category: "Kids & edtech", audience: "Parents of kids 6–12", cta: "Try free", hook: "A parcel from the White Rabbit?", shots: [
    { action: "holds up a small parcel with a white rabbit sticker, eyes wide", line: "A parcel from the White Rabbit? Curiouser and curiouser." },
    { action: "opens it and lifts out a tablet glowing with an open storybook, and gasps", line: "A thousand stories, read aloud. And no ads at all!" },
    { action: "hugs the tablet in warm bedtime lamplight", line: "Burrow. Parents, your first month is free." } ] },
  { id: "quixote-saffron", who: "quixote", format: "micro-drama", brand: "Saffron Trails", product: "Small-group tours for over-55s", category: "Travel", audience: "Adults 55+", cta: "Book now", hook: "Dad. You're 70.", shots: [
    { action: "stands at his front door with a suitcase while his worried grown-up daughter blocks the way", line: "Too old for adventure? I was fifty when I started!" },
    { action: "sits contentedly at a little tea table overlooking a grand Rajasthan hill fort", line: "Saffron Trails. Small groups. Slow mornings. Nobody rushes me." },
    { action: "waves cheerfully from his old horse, a palace on a lake behind him", line: "Rajasthan, my dear. Windmills optional. Book by January." } ] },
  { id: "tenali-blackfriday", who: "tenali", format: "micro-drama", brand: "Kharcha", product: "Price-tracking app", category: "Fintech", audience: "Deal hunters 25–45", cta: "Check a price", hook: "He brought the king… an empty sack", moment: "Black Friday, 27 Nov", shots: [
    { action: "bows slyly in a grand stone court hall, holding an empty jute sack, as the king glares from his throne", line: "Your Majesty, the best deal is the one you skip." },
    { action: "holds up a smartphone in a busy bazaar, showing it with a grin", line: "Kharcha shows the real price, before Black Friday does." },
    { action: "taps his temple and grins at the viewer", line: "Kharcha. Check any price for free. Your treasury thanks me." } ] },
  { id: "pooh-oats", who: "pooh", format: "singing", brand: "Bee Good Oats", product: "Honey oat breakfast", category: "Food", audience: "Families", cta: "Try a box", hook: "A song about breakfast", shots: [
    { action: "a small golden-brown bear wearing no clothes at all sits under a big tree with a honey pot, swaying as he sings", line: "Oh my tummy's very rumbly, and it's only half past nine," },
    { action: "the bear, still wearing no clothes, holds up a bowl of golden honey oats under the same tree and sings happily", line: "Bee Good honey oats, and the morning feels just fine!" },
    { action: "the bear, wearing no clothes, sings with a big smile under the same tree, a spoon raised in the air", line: "Bee Good Oats. For bears, and people too." } ] }
];

if (process.argv[1] && process.argv[1].endsWith("showcase2.mjs")) {
  const only = process.argv.slice(2);
  fs.mkdirSync(NEXT, { recursive: true });
  // Built aside in data/show-next, then swapped into public/show in one go, so the live reel never shows half a set.
  const manifestFile = path.join(NEXT, "show.json");
  let manifest = [];
  try { manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8")).filter(m => m.engine === "h3"); } catch {}
  for (const ad of ADS) {
    if (only.length && !only.includes(ad.id)) continue;
    const t0 = Date.now();
    const r = await renderReel({ format: ad.format, who: ad.who, brand: ad.brand, product: ad.product, cta: ad.cta, hook: ad.hook, shots: ad.shots, label: LABEL },
      DIRS, (d, n) => console.log(`  ${ad.id}: shot ${d}/${n} (${((Date.now() - t0) / 60000).toFixed(1)} min)`));
    fs.copyFileSync(r.file, path.join(NEXT, ad.id + ".mp4"));
    fs.copyFileSync(path.join(DIRS.out, r.poster), path.join(NEXT, ad.id + ".webp"));
    manifest = manifest.filter(m => m.id !== ad.id);
    manifest.push({ id: ad.id, engine: "h3", who: ad.who, character: CAST[ad.who].name, brand: ad.brand, product: ad.product, category: ad.category, format: ad.format, formatLabel: FORMATS[ad.format].label, audience: ad.audience, cta: ad.cta, headline: ad.hook, moment: ad.moment || "", seconds: r.seconds, video: `show/${ad.id}.mp4`, poster: `show/${ad.id}.webp`, script: ad.shots.map(s => ({ caption: s.line, vo: s.line })), shots: ad.shots });
    manifest.sort((a, b) => ADS.findIndex(x => x.id === a.id) - ADS.findIndex(x => x.id === b.id));
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 1));
    console.log("done", ad.id, r.seconds + "s video", ((Date.now() - t0) / 60000).toFixed(1) + " min");
  }
  if (process.env.PUBLISH === "1" || manifest.length === ADS.length) {
    for (const m of manifest) for (const ext of [".mp4", ".webp"]) fs.copyFileSync(path.join(NEXT, m.id + ext), path.join(OUT, m.id + ext));
    fs.writeFileSync(path.join(OUT, "show.json"), JSON.stringify(manifest, null, 1));
    console.log("published", manifest.length, "ads to public/show");
  }
  process.exit(0);
}
