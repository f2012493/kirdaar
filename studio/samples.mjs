// Sample reels: one short example for every format, trend and calendar moment, shown on the cards in the
// builder and the Trending tab so a brand manager sees what they will get before they pick it.
// The scripts are written by hand (not by the local text model) because these are the product's shop window.
// Brands here are made up, so the samples can go on the public site.
//
// Render on spark-pc:  node samples.mjs [id ...]      Output: data/samples/<id>.mp4, .jpg, .webp
// Cost: about 8 minutes of the home GPU per sample (three ~5 s shots, no holdout); all of them is ~3 hours.
// Already-made samples are skipped and finished shots are cached, so a stopped run resumes.
//
// GET /api/samples -> { format: {id: {video, poster, who, brand, product, cta, hook, setting, shots}}, trend: {...}, moment: {slug: {...}} }
// (entries borrowed from the showcase carry only video and poster; the page has the showcase data)
import fs from "node:fs";
import path from "node:path";

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
export const SAMPLE_DIR = path.join(ROOT, "data", "samples");
const SHOW = path.join(ROOT, "public", "show");

// Formats already shown by a showcase reel; the rest get a sample below.
const FORMAT_FROM_SHOW = { "pov": "sherlock-chai", "micro-drama": "dracula-spf", "street-interview": "wukong-zipp", "unboxing": "alice-burrow" };
// Calendar moments already shown by a showcase reel.
const MOMENT_FROM_SHOW = { "black-friday": "tenali-blackfriday" };

export const slug = s => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const P = {
  zipp: { brand: "Zipp", product: "10-minute grocery delivery app" },
  lumen: { brand: "Lumen Chai", product: "no-sugar masala chai premix" },
  dewdrop: { brand: "Dewdrop", product: "vitamin C face serum" },
  sprout: { brand: "Little Sprout", product: "millet breakfast porridge for kids" },
  crunch: { brand: "Crunchwise", product: "roasted peri-peri makhana, a high-protein snack" },
  kora: { brand: "Kora", product: "lightweight running shoes" },
  snooz: { brand: "Snoozly", product: "silk blackout sleep mask" },
  nimbu: { brand: "Nimbu Fizz", product: "sugar-free lemon soda" }
};
const s = (action, line) => ({ action, line });

export const SAMPLES = [
  // ---- trends (kind "trend", id = trend id)
  { kind: "trend", id: "pov-2026", who: "sherlock", ...P.zipp, cta: "Order on Zipp", hook: "POV: your fridge is empty", setting: "a tiny Mumbai apartment kitchen at night", shots: [
    s("looks into the lens deadpan beside an open, almost empty fridge", "POV: it's 2026 and your fridge has one egg."),
    s("gestures at the bare fridge shelves, unimpressed", "Ten at night, three subscriptions, and still nothing to eat."),
    s("holds up a Zipp grocery bag full of vegetables beside his face", "Zipp. Groceries at the door in ten minutes. Elementary.") ] },
  { kind: "trend", id: "doc-confessional", who: "dracula", ...P.lumen, cta: "20% off", hook: "The afternoon I can't forget", setting: "a dark study lit by one lamp, a leather armchair", shots: [
    s("sits very still in the armchair with hands folded, remembering", "It started with one cup of sweet chai. Every single afternoon."),
    s("leans forward and lifts a glass of masala chai into the lamplight", "Then I found Lumen. All the masala. None of the sugar."),
    s("looks straight into the lens, holding the chai pack", "Lumen Chai. Twenty percent off your first order. I confess.") ] },
  { kind: "trend", id: "worth-the-money", who: "eliza", ...P.dewdrop, cta: "15% off", hook: "Worth every rupee", setting: "a sunlit Regency dressing room", shots: [
    s("holds up one finger as if counting, smiling at the viewer", "Things that were actually worth the money. Number one: this."),
    s("holds a small serum bottle beside her face and turns it to the lens", "Dewdrop vitamin C serum. Two weeks, and my skin glows."),
    s("taps the bottle and nods with a knowing smile", "Dewdrop. Fifteen percent off your first order. Worth every rupee.") ] },
  { kind: "trend", id: "grwm-loading", who: "alice", ...P.lumen, cta: "20% off", hook: "Loading: 0%", setting: "a cosy bedroom in soft morning light", shots: [
    s("yawns at the lens, hair messy, barely awake", "Zero percent. I fell down a rabbit hole of emails."),
    s("sips a glass of masala chai mid-routine, perking up", "Fifty percent. One cup of Lumen chai, no sugar crash."),
    s("turns to the lens fully ready, holding the chai pack", "A hundred percent. Lumen Chai, twenty percent off your first order.") ] },
  { kind: "trend", id: "ranking", who: "tenali", ...P.crunch, cta: "Buy 2 get 1", hook: "Ranking evening snacks", setting: "a grand stone court hall with a snack table", shots: [
    s("holds up a plain packet of oily chips and grimaces", "Worst evening snack? Oily chips. One minute of joy, one hour of regret."),
    s("weighs a handful of plain nuts, unconvinced", "Plain nuts? Fine. Boring by the third handful."),
    s("holds a pack of peri-peri makhana beside his face, grinning", "Number one: Crunchwise peri-peri makhana. Buy two, get one free.") ] },
  { kind: "trend", id: "street-interview", who: "wukong", ...P.kora, cta: "10% off", hook: "What's your secret?", setting: "a busy Bengaluru street in the evening", shots: [
    s("is stopped mid-walk for an interview, surprised, then grins", "My secret to speed? I once jumped across the world."),
    s("pulls a running shoe out of a bag and shows it off", "These days I just lace up my Kora running shoes."),
    s("leans toward the lens holding the shoe beside his face", "Kora. Light as a cloud. Ten percent off this week.") ] },
  { kind: "trend", id: "asmr-unbox", who: "dracula", ...P.snooz, cta: "Free shipping", hook: "Whisper unboxing", setting: "a gothic bedroom with heavy velvet curtains", shots: [
    s("taps a small parcel softly and leans close to the lens", "Shh. A parcel arrived. At noon. How rude."),
    s("slowly peels the tape and lifts out a silk sleep mask", "Snoozly silk sleep mask. Total darkness, even at midday."),
    s("puts the sleep mask on his forehead and closes his eyes, content", "Snoozly. Sleep through anything. Free shipping today.") ] },
  { kind: "trend", id: "three-of-me", who: "sherlock", ...P.nimbu, cta: "Half price", hook: "Me vs me vs me", setting: "a cosy London study", shots: [
    s("plays the sceptic, frowning at the lens with arms crossed", "A sugar-free soda that tastes good? Impossible."),
    s("plays the convert, eagerly holding up a can of lemon soda", "I tested Nimbu Fizz. Real lemon, zero sugar, proper fizz."),
    s("plays the expert, the can beside his face, one eyebrow raised", "Nimbu Fizz. Case closed. Your first pack at half price.") ] },
  { kind: "trend", id: "clap-reveal", who: "wukong", ...P.sprout, cta: "Free trial pack", hook: "Breakfast battle, solved", setting: "a bright family kitchen in the morning", shots: [
    s("stands at a kitchen table, exasperated, arms out wide", "Breakfast battles every morning? Even I can't win this one."),
    s("claps once sharply and holds out a box of millet porridge", "One clap! Little Sprout millet porridge, ready in three minutes."),
    s("beams, holding a clean empty bowl beside the porridge box", "Happy kids, happy parents. Little Sprout. Try a free trial pack.") ] },
  { kind: "trend", id: "counter-rule", who: "tenali", ...P.lumen, cta: "20% off", hook: "New house rule", setting: "a little roadside chai stall counter", shots: [
    s("stands behind the stall counter and points at a handwritten sign", "New rule at my stall: no chai after six. Too much sugar."),
    s("slides a chai pack across the counter toward the lens", "Unless it's Lumen. All the masala, none of the sugar."),
    s("gives a tiny knowing smile, holding a glass of chai", "Lumen Chai. Twenty percent off your first order. Rule changed.") ] },
  { kind: "trend", id: "bait-switch", who: "wukong", ...P.zipp, cta: "Free delivery", hook: "Free groceries forever?", setting: "a busy Delhi market street", shots: [
    s("leans in conspiratorially toward the lens", "Free groceries forever, for everyone watching this video!"),
    s("stops, catches himself and looks sheepish", "Okay, not free. Not forever. But very, very fast."),
    s("holds up a Zipp grocery bag beside his face with a grin", "Zipp. Groceries in ten minutes. Free delivery on your first order.") ] },
  { kind: "trend", id: "story-time", who: "quixote", ...P.kora, cta: "10% off", hook: "Okay, confession", setting: "a windy Spanish hillside with old windmills", shots: [
    s("glances away, then back at the lens, about to admit something", "Okay, confession: I fought a windmill and lost. Twice."),
    s("holds up a pair of lightweight running shoes, a little sheepish", "My squire said my old boots were the problem. He was right."),
    s("smiles at the lens, the shoes beside his face", "Kora running shoes. Charge at anything. Ten percent off this week.") ] },
  { kind: "trend", id: "first-try", who: "alice", ...P.crunch, cta: "Buy 2 get 1", hook: "First try", setting: "a whimsical garden tea-party table", shots: [
    s("inspects a pack of makhana doubtfully", "Makhana? It looks like popcorn that gave up."),
    s("tastes one for the first time and does a real double-take", "Oh! Spicy, crunchy. Curiouser and curiouser. That's delicious."),
    s("nods, won over, holding the pack beside her face", "Crunchwise peri-peri makhana. Buy two, get one free.") ] },
  { kind: "trend", id: "luxury-hero", who: "eliza", ...P.dewdrop, cta: "15% off", hook: "Some things are worth it", setting: "a candlelit Regency ballroom", shots: [
    s("steps out of shadow into warm candlelight", "Some things are worth waiting for. Like this glow."),
    s("raises a small serum bottle into the light and turns it slowly", "Dewdrop vitamin C serum. Light as silk, bright as morning."),
    s("looks into the lens with a hint of a smile, the bottle beside her face", "Dewdrop. Fifteen percent off your first order.") ] },
  { kind: "trend", id: "bullet-time", who: "alice", ...P.nimbu, cta: "Half price", hook: "Time stopped for this", setting: "a chaotic garden birthday party, everyone frozen mid-air", shots: [
    s("is the only one moving at a frozen birthday party, looking around", "The whole party froze, so I could grab the last cold drink."),
    s("plucks a can of lemon soda out of the frozen air", "Nimbu Fizz. Real lemon, zero sugar. Worth stopping time for."),
    s("holds the can beside her face and snaps her fingers", "Nimbu Fizz. Your first pack at half price. And go.") ] },

  // ---- formats without a showcase reel
  { kind: "format", id: "singing", format: "singing", who: "tenali", ...P.lumen, cta: "20% off", hook: "A chai song", setting: "a sunny village courtyard", shots: [
    s("sings to camera with feeling, swaying gently", "Masala in the morning, masala every day,"),
    s("sings happily, holding up a glass of chai", "Lumen keeps the sugar and the slump away!"),
    s("sings the final line with a big smile, the chai pack beside his face", "Lumen Chai! Twenty percent off your first cup today!") ] },

  // ---- calendar moments (id = slug of the moment name)
  { kind: "moment", id: "cyber-monday", format: "pov", who: "wukong", ...P.kora, cta: "10% off today", hook: "Cyber Monday speed test", setting: "a neon-lit city rooftop at night", shots: [
    s("looks into the lens, arms crossed, smug", "Cyber Monday? I was fast before computers existed."),
    s("holds up a running shoe beside his face, impressed", "But Kora's sale is faster. These shoes go in minutes."),
    s("points at the viewer with a grin", "Kora. Ten percent off, Cyber Monday only.") ] },
  { kind: "moment", id: "christmas", format: "micro-drama", who: "dracula", ...P.lumen, cta: "20% off gifts", hook: "Christmas at the castle", setting: "a snowy gothic castle hall with a tall Christmas tree", shots: [
    s("opens the great castle door to carol singers, startled", "Guests at my castle for Christmas? It's been centuries."),
    s("hands out glasses of steaming masala chai to the singers", "So I'm serving Lumen chai. All the masala, no sugar."),
    s("raises a Lumen gift box beside his face with a slow smile", "Lumen Chai gift boxes. Twenty percent off this Christmas.") ] },
  { kind: "moment", id: "new-year-s-eve", format: "pov", who: "eliza", ...P.nimbu, cta: "Half price", hook: "Midnight, no sugar crash", setting: "a glittering Regency ballroom at midnight", shots: [
    s("laughs at the lens as confetti falls around her", "Midnight, music, and no sugar crash to start the year."),
    s("raises a can of lemon soda like a toast", "Nimbu Fizz. Real lemon, zero sugar, all the sparkle."),
    s("smiles at the lens, the can beside her face", "Nimbu Fizz. Your first pack at half price. Happy New Year.") ] },
  { kind: "moment", id: "new-year-resolutions", format: "pov", who: "sherlock", ...P.kora, cta: "10% off", hook: "Your resolution, deduced", setting: "a cosy London study on New Year's Day", shots: [
    s("leans into the lens and studies the viewer's feet", "Your resolution lasted six days. I deduced it from your shoes."),
    s("holds up a lightweight running shoe beside his face", "Kora running shoes. Light enough that you actually go running."),
    s("points at the viewer, satisfied", "Kora. Ten percent off for the new year. Case closed.") ] },
  { kind: "moment", id: "makar-sankranti-and-pongal", format: "micro-drama", who: "tenali", ...P.crunch, cta: "Buy 2 get 1", hook: "Kites up, snacks out", setting: "a rooftop full of colourful kites at Sankranti", shots: [
    s("flies a kite on a sunny rooftop, laughing", "Kites in the sky and til laddoos in every hand."),
    s("pulls a pack of peri-peri makhana from his kurta, grinning", "But between laddoos? Crunchwise makhana. Crunchy, spicy, high protein."),
    s("holds the pack beside his face as kites fly behind him", "Crunchwise. Buy two, get one free this Sankranti.") ] }
];

const LABEL = "Video created using AI · Example by Kirdaar · Brands are made up";
const fileFor = id => path.join(SAMPLE_DIR, id);
const sampleKey = x => (x.kind === "trend" ? "trend-" : x.kind === "format" ? "format-" : "moment-") + x.id;

// What exists right now, as public URLs (relative, so they work on Netlify and on spark-pc).
export function listSamples() {
  const out = { format: {}, trend: {}, moment: {} };
  const shown = id => fs.existsSync(path.join(SHOW, id + ".mp4")) ? { video: `show/${id}.mp4`, poster: `show/${id}.webp` } : null;
  for (const [f, id] of Object.entries(FORMAT_FROM_SHOW)) { const v = shown(id); if (v) out.format[f] = v; }
  for (const [m, id] of Object.entries(MOMENT_FROM_SHOW)) { const v = shown(id); if (v) out.moment[m] = v; }
  for (const x of SAMPLES) {
    const k = sampleKey(x);
    // The viewer shows the brief and the script next to the video, like a recipe you can recreate.
    if (fs.existsSync(fileFor(k + ".mp4"))) out[x.kind][x.id] = { video: `sample/${k}.mp4`, poster: `sample/${k}.webp`,
      who: x.who, format: x.format || "", brand: x.brand, product: x.product, cta: x.cta, hook: x.hook, setting: x.setting, shots: x.shots };
  }
  return out;
}

let cache = { at: 0, body: "" };
export const routes = [
  ["GET", "/api/samples", ({ res }) => {
    if (Date.now() - cache.at > 60e3) cache = { at: Date.now(), body: JSON.stringify(listSamples()) };
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300" });
    res.end(cache.body);
  }]
];

if (process.argv[1] && process.argv[1].endsWith("samples.mjs")) {
  const { renderReel } = await import("./reels.mjs");
  const DIRS = { clips: path.join(ROOT, "data", "clips"), out: path.join(ROOT, "data", "reels"), tmp: path.join(ROOT, "data", "tmp"), art: path.join(ROOT, "public", "art") };
  fs.mkdirSync(SAMPLE_DIR, { recursive: true });
  const only = process.argv.slice(2);
  for (const x of SAMPLES) {
    const k = sampleKey(x);
    if (only.length && !only.includes(x.id) && !only.includes(k)) continue;
    if (fs.existsSync(fileFor(k + ".mp4"))) { console.log("have", k); continue; }
    const t0 = Date.now();
    const r = await renderReel({ ...(x.kind === "trend" ? { trend: x.id } : {}), format: x.format || "pov", who: x.who, brand: x.brand, product: x.product,
      cta: x.cta, hook: x.hook, setting: x.setting, shots: x.shots, productInHand: true, label: LABEL },
      DIRS, (d, n) => console.log(`  ${k}: shot ${d}/${n} (${((Date.now() - t0) / 60000).toFixed(1)} min)`));
    fs.copyFileSync(r.file, fileFor(k + ".mp4"));
    fs.copyFileSync(path.join(DIRS.out, r.key + ".jpg"), fileFor(k + ".jpg"));
    fs.copyFileSync(path.join(DIRS.out, r.poster), fileFor(k + ".webp"));
    console.log("done", k, r.seconds + "s", ((Date.now() - t0) / 60000).toFixed(1) + " min");
  }
  process.exit(0);
}
