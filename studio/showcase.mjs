// Produces the showreel: seven finished example ads, one per audience and style.
// Run on the production machine:  node showcase.mjs
// Shots are rendered once and kept in data/show-src; videos land in public/show with show.json.
import fs from "node:fs";
import path from "node:path";
import { generate } from "./comfy.mjs";
import { render } from "./media.mjs";

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const ART = f => path.join(ROOT, "public", "art", f);
const SRC = path.join(ROOT, "data", "show-src"), OUT = path.join(ROOT, "public", "show"), VID = path.join(ROOT, "data", "vid"), TMP = path.join(ROOT, "data", "tmp");
for (const d of [SRC, OUT, VID, TMP]) fs.mkdirSync(d, { recursive: true });

const ST = {
  cinematic: "cinematic advertising film still, dramatic rim light, rich colour grade, shallow depth of field, photorealistic, highly detailed, no text",
  "3d": "stylised 3D animated feature film render, soft global illumination, big expressive eyes, rounded friendly shapes, vibrant saturated colours, no text",
  pixel: "16-bit pixel art, crisp hard square pixels, limited vibrant palette, retro video game scene, clean dark outlines, no text",
  clay: "stop-motion claymation, handmade plasticine figures with visible fingerprint texture, miniature handmade set, soft studio lighting, no text",
  romance: "romantic painterly illustration, soft golden light, delicate visible brushwork, elegant, dreamy warm pastel palette, no text",
  etching: "detailed black ink engraving with fine crosshatching on cream paper, subtle gold wash, classical book illustration, no text"
};
const LOOK = {
  dracula: "a claymation puppet of a tall thin old vampire count with a long white moustache, bald pale head, pointed ears, dressed all in black",
  wukong: "a pixel art golden-furred monkey king with a thin golden headband and red and gold robes",
  eliza: "a lively young Regency-era Englishwoman with dark curls pinned up, sage-green empire-line muslin dress and cream spencer jacket",
  alice: "a 3D animated ten-year-old girl with long straight fair hair and a black ribbon, mustard-yellow dress with puffed sleeves and a white pinafore",
  quixote: "a tall, very thin elderly Spanish knight with a long grey beard, dented armour and a brass barber's basin as a helmet",
  tenali: "a witty South Indian court poet in his thirties with a plain clean forehead, thin moustache, tall red and gold turban, white angavastram, gold earrings"
};
const TNEG = "tilak, bindi, forehead mark, forehead paint, red dot on forehead, vibhuti, religious mark, deity, idol";
const LABEL = "AI-generated · Licensed character via Roster";

const ADS = [
  { id: "sherlock-chai", who: "sherlock", character: "Sherlock Holmes", brand: "Lumen Chai", product: "No-sugar masala chai premix", category: "Food & beverage", style: "Cinematic", audience: "Professionals 25–45", cta: "Shop now", headline: "It was the sugar.", beats: [
    { art: "ex-v1.jpg", caption: "Four cups. I counted.", vo: "You have had four cups of chai today. I counted." },
    { art: "ex-v3.jpg", caption: "The 3 p.m. crash", vo: "The stain on your cuff. The three o'clock slump. A man betrayed." },
    { art: "ex-v1-b2.jpg", caption: "It was the sugar.", vo: "The culprit was never the chai. It was the sugar." },
    { art: "ex-v1-b3.jpg", caption: "All masala. No sugar.", vo: "Lumen. All the masala. None of the accomplice." },
    { art: "ex-v1-b4.jpg", caption: "20% off. Case closed.", vo: "Twenty percent off your first order. Case closed." } ] },
  { id: "dracula-spf", who: "dracula", character: "Count Dracula", brand: "Dune SPF 50", product: "Sunscreen", category: "Apparel & beauty", style: "Claymation", audience: "Gen Z 16–24", cta: "Get 15% off", headline: "Even I go outside now.", st: "clay", beats: [
    { art: "dracula.jpg", caption: "400 years indoors", vo: "For four hundred years, I have avoided the sun." },
    { shot: "peeking sadly through a gap in heavy velvet curtains at a bright sunny beach outside the castle window", caption: "No brunch since 1597", vo: "No beaches. No brunch. No cricket. I missed all of it." },
    { shot: "proudly holding up a white tube of sunscreen while standing in front of a large ornate gold mirror that shows the empty room and no reflection of him", caption: "No white cast. He can't check.", vo: "Then I found Dune. S P F fifty. No white cast, I am told. I have no reflection." },
    { shot: "wearing sunglasses and a loud floral shirt, lounging happily in a striped deckchair on a sunny beach, a white tube of sunscreen on the sand beside him", caption: "Even I go outside now", vo: "Dune sunscreen. Even I go outside now." },
    { shot: "giving a cheerful thumbs up on a sunny beach, tiny sandcastle shaped like a gothic castle next to him", caption: "15% off your first tube", vo: "Fifteen percent off your first tube." } ] },
  { id: "wukong-zipp", who: "wukong", character: "Sun Wukong", brand: "Zipp", product: "10-minute grocery delivery", category: "Food & beverage", style: "Pixel art", audience: "Gen Z 16–24", cta: "Order now", headline: "Faster than a cloud.", st: "pixel", beats: [
    { art: "wukong.jpg", caption: "108,000 li. One jump.", vo: "I crossed the heavens in a single somersault." },
    { shot: "grinning and holding a giant glowing peach in a heavenly peach orchard among clouds", caption: "Also: the peaches.", vo: "I took the peaches of immortality before lunch." },
    { shot: "staring wide-eyed in shock as a delivery rider on a small scooter with a grocery box zooms past on a city street, speed lines", caption: "Ten minutes?!", vo: "But groceries, in ten minutes? Even I am impressed." },
    { shot: "riding a white cloud while carrying a paper grocery bag overflowing with vegetables and fruit, sparkles", caption: "Zipp. Faster than a cloud.", vo: "Zipp. Faster than a monkey on a cloud." },
    { art: "wukong-wide.jpg", caption: "Free delivery ×3", vo: "Free delivery on your first three orders." } ] },
  { id: "eliza-marigold", who: "eliza", character: "Elizabeth Bennet", brand: "Marigold Invest", product: "Monthly investing app", category: "Fintech & payments", style: "Painterly romance", audience: "Women 25–40", cta: "Start now", headline: "A plan. Not a husband.", st: "romance", beats: [
    { art: "eliza.jpg", caption: "A truth universally acknowledged", vo: "It is a truth universally acknowledged," },
    { shot: "seated at a writing desk by a sunny window with a quill, an open ledger and a small stack of gold coins, smiling knowingly at the viewer", caption: "A plan. Not a husband.", vo: "that a woman in possession of a good salary must be in want of a plan. Not a husband." },
    { art: "eliza-wide.jpg", caption: "I prefer to make my own", vo: "I once refused ten thousand a year. I prefer to make my own." },
    { shot: "standing in a sunlit Regency drawing room looking with amused delight at a modern smartphone in her hand", caption: "Start in four minutes", vo: "Marigold. Start a monthly investment in four minutes." },
    { shot: "no people: a vase of orange marigold flowers beside a closed leather ledger and a quill on a wooden desk by a window", caption: "Investments are subject to market risks", vo: "Investments are subject to market risks. Read all documents carefully." } ] },
  { id: "alice-burrow", who: "alice", character: "Alice", brand: "Burrow", product: "Read-aloud story app", category: "Edtech", style: "3D animated", audience: "Kids 6–12 (via parents)", cta: "Try free", headline: "One page and you're falling.", st: "3d", beats: [
    { art: "alice.jpg", caption: "Curiouser and curiouser", vo: "I followed a rabbit once. Things got curious very quickly." },
    { art: "alice-wide.jpg", caption: "One page and you're falling", vo: "That is what a good story does. One page, and you are falling." },
    { shot: "sitting cross-legged on a cosy rug reading an enormous glowing storybook, tiny storybook characters and stars floating up out of the pages", caption: "1,000 stories. No ads.", vo: "Burrow has a thousand stories, read aloud. No ads. No endless scrolling." },
    { shot: "no girl: a 3D animated white rabbit in a waistcoat holding a pocket watch, standing on a bedside table next to a tablet showing an open storybook, warm night lamp, cosy bedroom", caption: "Parents: first month free", vo: "Parents, the first month is free. The rabbit hole is optional." } ] },
  { id: "quixote-saffron", who: "quixote", character: "Don Quixote", brand: "Saffron Trails", product: "Small-group tours for over-55s", category: "Travel", style: "Ink engraving", audience: "Adults 55+", cta: "Book now", headline: "Windmills optional.", st: "etching", big: true, beats: [
    { art: "quixote.jpg", caption: "Too old? I was fifty.", vo: "They told me I was too old for adventure. I was fifty." },
    { art: "quixote-wide.jpg", caption: "I bought a horse anyway", vo: "I bought a horse anyway." },
    { shot: "resting contentedly with his short round squire at a small table under a tree, cups of tea, overlooking a grand Rajasthan hill fort", caption: "Small groups. Slow mornings.", vo: "Saffron Trails. Small groups, slow mornings, and nobody rushes you past the view." },
    { shot: "on his bony old horse waving cheerfully, an Indian palace on a lake and a distant windmill behind him", caption: "Windmills optional", vo: "Windmills are optional. Book the Rajasthan trail by January." } ] },
  { id: "tenali-blackfriday", who: "tenali", character: "Tenali Raman", brand: "Kharcha", product: "Price-tracking app", category: "Fintech & payments", style: "Cinematic", audience: "Parents of young kids", cta: "Check a price", headline: "The best deal is the one you skip.", st: "cinematic", neg: TNEG, moment: "Black Friday, 27 Nov", beats: [
    { art: "tenali.jpg", caption: "The best deal in the kingdom", vo: "The king asked me to find the best deal in the kingdom." },
    { shot: "bowing with a sly smile as he presents an empty jute sack to a dignified king seated on a golden throne in a grand stone court hall", caption: "I brought an empty sack", vo: "I brought him an empty sack." },
    { art: "tenali-wide.jpg", caption: "The best deal is the one you skip", vo: "Your Majesty, the best deal is the thing you did not need to buy." },
    { shot: "grinning slyly and holding up a modern smartphone in a busy Indian bazaar hung with colourful cloth and lanterns", caption: "Kharcha shows the real price", vo: "For everything else, Kharcha shows you the real price, before Black Friday does." } ] }
];

const only = process.argv.slice(2);
const manifest = [];
for (const ad of ADS) {
  if (only.length && !only.includes(ad.id)) continue;
  const t0 = Date.now();
  const beats = [];
  for (let i = 0; i < ad.beats.length; i++) {
    const b = ad.beats[i]; let file;
    if (b.art) file = ART(b.art);
    else {
      file = path.join(SRC, `${ad.id}-${i}.png`);
      if (!fs.existsSync(file)) {
        const subject = b.shot.startsWith("no ") ? b.shot.replace(/^no [a-z]+: /, "") : `${LOOK[ad.who]}, ${b.shot}`;
        fs.writeFileSync(file, await generate({ prompt: `Vertical shot: ${subject}, ${ST[ad.st]}`, negative: ad.neg, width: 768, height: 1344, seed: 300 + i, prefix: "roster_show" }));
        console.log("  shot", ad.id, i);
      }
    }
    beats.push({ file, caption: b.caption, vo: b.vo });
  }
  const r = await render({ who: ad.who, musicSeed: 1, big: !!ad.big, label: LABEL, beats }, { out: VID, tmp: TMP });
  fs.copyFileSync(path.join(VID, r.key + ".mp4"), path.join(OUT, ad.id + ".mp4"));
  manifest.push({ id: ad.id, who: ad.who, character: ad.character, brand: ad.brand, product: ad.product, category: ad.category, style: ad.style, audience: ad.audience, cta: ad.cta, headline: ad.headline, moment: ad.moment || "", seconds: r.seconds, video: `show/${ad.id}.mp4`, poster: `show/${ad.id}.jpg`, script: ad.beats.map(b => ({ caption: b.caption, vo: b.vo })) });
  console.log("done", ad.id, r.seconds + "s video", ((Date.now() - t0) / 1000).toFixed(0) + "s");
}
if (!only.length) fs.writeFileSync(path.join(OUT, "show.json"), JSON.stringify(manifest, null, 1));
process.exit(0);
