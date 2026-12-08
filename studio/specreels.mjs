// Spec reels for outreach: one character reel per target brand, made to send privately to that brand.
// They use real brands' names, so they never go on the public site and carry a "spec, not affiliated" label.
// Run on spark-pc:  node specreels.mjs [id ...]      Output: data/spec/<id>.mp4 and .jpg
// About 11 minutes of GPU each (three shots). No holdout here; make one on request through the studio.
import fs from "node:fs";
import path from "node:path";
import { renderReel } from "./reels.mjs";

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const DIRS = { clips: path.join(ROOT, "data", "clips"), out: path.join(ROOT, "data", "reels"), tmp: path.join(ROOT, "data", "tmp"), art: path.join(ROOT, "public", "art") };
const OUT = path.join(ROOT, "data", "spec");

export const SPECS = [
  { id: "planetspark-alice", who: "alice", format: "micro-drama", brand: "PlanetSpark", product: "live public speaking classes for kids", cta: "Book a free trial", hook: "She was scared of the stage", setting: "a bright school auditorium", shots: [
    { action: "stands on a small school stage holding a microphone, nervous, then takes a deep breath", line: "Curiouser and curiouser. Why is talking to a room so scary?" },
    { action: "speaks confidently into the microphone while a small audience of children claps", line: "Two classes with PlanetSpark, and now I simply can't stop." },
    { action: "smiles at the viewer, holding up a certificate", line: "Parents, book your child a free trial class today." } ] },
  { id: "jar-tenali", who: "tenali", format: "micro-drama", brand: "Jar", product: "daily digital gold savings app", cta: "Start with ₹10", hook: "The king lost to a chessboard", setting: "a grand stone court hall", shots: [
    { action: "presents a chessboard covered in rice grains to the astonished king on his golden throne", line: "Majesty, one grain today, two tomorrow. Small habits add up." },
    { action: "holds up a smartphone showing a gold savings app beside his face, grinning", line: "Now I save ten rupees of digital gold every day with Jar." },
    { action: "taps his temple and winks at the viewer", line: "Start saving with just ten rupees a day. Jar." } ] },
  { id: "sweetkaram-tenali", who: "tenali", format: "street-interview", brand: "Sweet Karam Coffee", product: "South Indian filter coffee powder", cta: "Order now", hook: "What's the best part of the morning?", setting: "a busy Chennai street corner in the morning", shots: [
    { action: "is stopped for an interview on a busy street corner, smiling slyly", line: "Filter coffee. Proper decoction. No shortcuts, no instant nonsense." },
    { action: "lifts a steaming steel tumbler of filter coffee beside his face", line: "Sweet Karam Coffee. Tastes like my grandmother's kitchen." },
    { action: "grins at the camera holding a coffee pack", line: "Order a pack today. Thank me tomorrow at six a.m." } ] },
  { id: "sleepyowl-dracula", who: "dracula", format: "micro-drama", brand: "Sleepy Owl", product: "cold brew coffee", cta: "Try Sleepy Owl", hook: "Caught at 3 a.m.", setting: "a dim open-plan office kitchen at 3 a.m., fridge light glowing", shots: [
    { action: "is caught by a startled young coworker while opening the office fridge, and turns around slowly", line: "Night shift? My dear, I invented the night shift." },
    { action: "holds a bottle of cold brew coffee up beside his face, delighted", line: "Sleepy Owl cold brew. Finally, a coffee that keeps my hours." },
    { action: "raises the bottle to the camera with a slow theatrical smirk", line: "Ready in seconds. Sleep is for the living." } ] },
  { id: "bareanatomy-eliza", who: "eliza", format: "pov", brand: "Bare Anatomy", product: "anti-frizz hair serum", cta: "Shop now", hook: "Three miles in the rain", setting: "a muddy English country lane on a windy day", shots: [
    { action: "walks along the muddy lane with wind blowing her dark curls, laughing at the viewer", line: "Three miles in the rain to see my sister. My hair did not survive." },
    { action: "holds a bottle of anti-frizz hair serum up beside her face, delighted", line: "Bare Anatomy anti-frizz serum. One pump, and the curls behave." },
    { action: "stops at a grand house gate with smooth curls, smiling knowingly", line: "Mud on my hem. Never in my hair." } ] },
  { id: "slurrpfarm-pooh", who: "pooh", format: "singing", brand: "Slurrp Farm", product: "millet breakfast porridge for kids", cta: "Try a pack", hook: "A song for breakfast", setting: "a cosy wooden kitchen in a forest cottage, morning sunlight", shots: [
    { action: "a small golden-brown bear wearing no clothes at all sits at a breakfast table, swaying as he sings", line: "When my tummy rumbles at the start of the day," },
    { action: "the bear, still wearing no clothes, holds up a bowl of millet porridge and sings happily", line: "Slurrp Farm millets keep the rumblies away!" },
    { action: "the bear, wearing no clothes, sings with a big smile, a spoon raised in the air", line: "Slurrp Farm. Good food for little bears." } ] },
  { id: "swish-wukong", who: "wukong", format: "street-interview", brand: "Swish", product: "10-minute food delivery app", cta: "Order now", hook: "Who's the fastest in the city?", setting: "a busy Bengaluru street in the evening", shots: [
    { action: "is stopped on the street for an interview, arms crossed, grinning", line: "Fastest thing in the city? Me. Obviously. Well, until Swish." },
    { action: "points in shock as a delivery rider zooms past with a hot food bag", line: "Hot food in ten minutes? That beats my cloud!" },
    { action: "holds up a steaming food box beside his face and winks", line: "Swish. Ten-minute food. Even I'm impressed." } ] },
  { id: "vahdam-sherlock", who: "sherlock", format: "pov", brand: "Vahdam", product: "whole-leaf Darjeeling tea", cta: "Shop now", hook: "He inspected your tea bag", setting: "a cosy London study", shots: [
    { action: "leans into the lens holding a torn tea bag and raises one eyebrow", line: "Most tea bags hide broken leaves. I checked." },
    { action: "lifts a glass teapot of whole-leaf tea beside his face, steam rising", line: "Vahdam. Whole leaves, packed fresh from the garden." },
    { action: "sips, satisfied, then points at the viewer", line: "The evidence is in the cup. Case closed." } ] }
];

if (process.argv[1] && process.argv[1].endsWith("specreels.mjs")) {
  fs.mkdirSync(OUT, { recursive: true });
  const only = process.argv.slice(2);
  for (const s of SPECS) {
    if (only.length && !only.includes(s.id)) continue;
    if (fs.existsSync(path.join(OUT, s.id + ".mp4"))) { console.log("have", s.id); continue; }
    const t0 = Date.now();
    const r = await renderReel({ format: s.format, who: s.who, brand: s.brand, product: s.product, cta: s.cta, hook: s.hook, setting: s.setting, shots: s.shots, productInHand: true,
      label: `Spec concept by Kirdaar · Not affiliated with ${s.brand}` }, DIRS, (d, n) => console.log(`  ${s.id}: shot ${d}/${n} (${((Date.now() - t0) / 60000).toFixed(1)} min)`));
    fs.copyFileSync(r.file, path.join(OUT, s.id + ".mp4"));
    fs.copyFileSync(path.join(DIRS.out, r.key + ".jpg"), path.join(OUT, s.id + ".jpg"));
    console.log("done", s.id, r.seconds + "s", ((Date.now() - t0) / 60000).toFixed(1) + " min");
  }
  process.exit(0);
}
