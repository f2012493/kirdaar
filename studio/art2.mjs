// Second art pass: each character in its own native style. node art2.mjs <outdir> [names...]
import { generate } from "./comfy.mjs";
import fs from "node:fs";
import path from "node:path";

const ST = {
  "3d": "stylised 3D animated feature film render, soft global illumination, subsurface skin, big expressive eyes, rounded friendly shapes, vibrant saturated colours, no text",
  pixel: "16-bit pixel art, crisp hard square pixels, limited vibrant palette, retro video game scene, clean dark outlines, no anti-aliasing, no text",
  comic: "bold ink-line comic book panel, flat bright colours, halftone shading, dynamic composition, no speech bubbles, no text",
  clay: "stop-motion claymation, handmade plasticine figures with visible fingerprint texture, miniature handmade set, soft studio lighting, shallow depth of field, no text",
  romance: "romantic painterly illustration, soft golden light, delicate visible brushwork, elegant, dreamy warm pastel palette, no text",
  etching: "detailed black ink engraving with fine crosshatching on cream paper, subtle gold wash, classical book illustration, no text"
};
const TNEG = "tilak, bindi, forehead mark, forehead paint, red dot on forehead, vibhuti, religious mark, deity, idol, temple gopuram, speech bubble";
const JOBS = [
  { name:"alice", w:832, h:1216, seed:71, p:`Alice from Lewis Carroll's 1865 book as a 3D animated film heroine: a ten-year-old girl with long straight fair hair and a black ribbon, mustard-yellow dress with puffed sleeves and a white pinafore, curious wide-eyed delighted expression, holding a tiny glass bottle, giant glowing toadstools and a winding rabbit hole of roots around her, ${ST["3d"]}` },
  { name:"alice-wide", w:1344, h:768, seed:72, p:`Wide shot, a ten-year-old girl with long fair hair and a black ribbon in a mustard-yellow dress and white pinafore tumbling gently down a magical rabbit hole full of floating teacups, clocks and books, joyful, ${ST["3d"]}` },
  { name:"wukong", w:832, h:1216, seed:73, p:`Sun Wukong the Monkey King as a hero sprite: golden-furred monkey warrior with a thin golden headband, red and gold robes, spinning a long iron staff with golden ends, standing on a swirling white cloud above green karst peaks, ${ST.pixel}` },
  { name:"wukong-wide", w:1344, h:768, seed:74, p:`Wide side-scrolling game level: the golden-furred Monkey King with a golden headband and red robes somersaulting on a white cloud across a sunset sky above misty karst mountains and pagoda rooftops, ${ST.pixel}` },
  { name:"tenali", w:832, h:1216, seed:75, neg:TNEG, p:`Tenali Raman, witty 16th-century court poet: a South Indian man with a plain clean forehead, sly clever grin, thin curled moustache, tall red and gold turban, white angavastram, one finger raised as he delivers a punchline, carved stone pavilion of Hampi behind, ${ST.comic}` },
  { name:"tenali-wide", w:1344, h:768, seed:76, neg:TNEG, p:`Wide comic panel: a witty court poet with a plain clean forehead in a red and gold turban grinning slyly while a pompous minister in fine silks looks baffled, grand stone hall of the Vijayanagara court, ${ST.comic}` },
  { name:"dracula", w:832, h:1216, seed:77, p:`Count Dracula as a stop-motion puppet: tall thin old aristocrat with a long white moustache, pale face, pointed ears, dressed all in black, holding a tiny silver lamp, standing in the arched doorway of a miniature crumbling gothic castle, playful spooky charm, ${ST.clay}` },
  { name:"dracula-wide", w:1344, h:768, seed:78, p:`Wide shot: a claymation old vampire count with a long white moustache dressed in black, tiptoeing away from a string of garlic in a miniature gothic castle kitchen at night, candlelight, comic, ${ST.clay}` },
  { name:"eliza", w:832, h:1216, seed:79, p:`Elizabeth Bennet from Jane Austen's Pride and Prejudice: a lively young Englishwoman of twenty with dark curls pinned up, bright intelligent amused eyes, sage-green empire-line Regency muslin dress and cream spencer jacket, holding a book, walking through an English country garden in early morning light, ${ST.romance}` },
  { name:"eliza-wide", w:1344, h:768, seed:80, p:`Wide shot: a young Regency-era woman with dark pinned-up curls in a sage-green muslin dress striding confidently across a dewy meadow toward a grand country house at sunrise, hem muddy, smiling, ${ST.romance}` },
  { name:"quixote", w:832, h:1216, seed:81, p:`Don Quixote: a tall, very thin elderly Spanish knight with a long grey beard, dented homemade armour and a barber's brass basin as a helmet, holding a lance, noble and hopeful expression, windmills on a hill behind him, ${ST.etching}` },
  { name:"quixote-wide", w:1344, h:768, seed:82, p:`Wide scene: a gaunt elderly knight with a long grey beard on a bony old horse and his short round squire on a donkey riding across the plains of La Mancha toward giant windmills under a vast sky, ${ST.etching}` }
];
const out = process.argv[2] || "art", only = process.argv.slice(3);
fs.mkdirSync(out, { recursive: true });
for (const j of JOBS) {
  if (only.length && !only.includes(j.name)) continue;
  const t = Date.now();
  try { const b = await generate({ prompt: j.p, negative: j.neg, width: j.w, height: j.h, seed: j.seed, prefix: "roster2_" + j.name }); fs.writeFileSync(path.join(out, j.name + ".png"), b); console.log("done", j.name, ((Date.now() - t) / 1000).toFixed(1) + "s"); }
  catch (e) { console.log("FAIL", j.name, e.message); }
}
