// Renders Roster's own character art and the example campaign once, through spark-pc's ComfyUI.
// node art.mjs <outdir> [only-name ...]
import { generate } from "./comfy.mjs";
import { CHARACTERS } from "./characters.mjs";
import fs from "node:fs";
import path from "node:path";

const HOLMES = "a gaunt Victorian gentleman about fifty years old, high receding hairline, short straight dark hair streaked with grey combed flat straight back against the head, clean-shaven, long thin face with deep-set grey eyes, sharp hawk-like nose, thin lips, charcoal frock coat with a high white collar and black cravat, no hat, not curly hair";
const STYLE = "cinematic film still, dramatic rim light, rich colour grade, shallow depth of field, highly detailed, no text, no watermark";

export const JOBS = [
  // every cast member's portrait (832x1216) and wide hero shot (1344x768), from characters.mjs
  ...CHARACTERS.flatMap(c => [{ name: c.id, w: 832, h: 1216, seed: c.art.seed, neg: c.art.neg, p: c.art.p }, { name: c.id + "-wide", w: 1344, h: 768, seed: c.art.wseed, neg: c.art.neg, p: c.art.p && c.art.w }]),
  // example campaign: Sherlock x Lumen Chai, 9:16
  { name:"ex-v1", w:768, h:1344, seed:43, p:`Vertical cinematic shot: Sherlock Holmes, ${HOLMES}, leaning toward camera across a modern Bengaluru co-working desk with a laptop, studying the viewer through a brass magnifying glass, a glass of masala chai beside him, warm lamp light and city lights through the window, ${STYLE}` },
  { name:"ex-v1-b2", w:768, h:1344, seed:32, p:`Vertical close-up: a brass magnifying glass hovering over a messy pile of torn white sugar sachets beside a glass of milky masala chai on a wooden office desk, dramatic lamp light, ${STYLE}` },
  { name:"ex-v1-b3", w:768, h:1344, seed:33, p:`Vertical cinematic close-up: a man's hand in a charcoal Victorian coat sleeve pouring steaming masala chai from a brass pot into a small glass, steam curling upward, cardamom pods and ginger on the desk, warm light, ${STYLE}` },
  { name:"ex-v1-b4", w:768, h:1344, seed:34, p:`Vertical product shot: a minimalist kraft-paper stand-up pouch printed with the single word LUMEN in bold black letters, next to a glass of masala chai and a brass magnifying glass on a dark wooden desk, soft warm light, premium packaging photography` },
  { name:"ex-v2", w:768, h:1344, seed:44, p:`Vertical cinematic shot: a stocky, round-faced Victorian doctor with a thick brown moustache and a brown tweed suit slumped over a modern laptop at an office desk in the afternoon, while Sherlock Holmes, ${HOLMES}, stands beside him sliding a glass of masala chai across the desk, wry expression, ${STYLE}` },
  { name:"ex-v3", w:768, h:1344, seed:36, p:`Vertical cinematic shot: three glasses of masala chai in a row on a dark wooden desk, a lean hand in a charcoal Victorian coat sleeve holding a brass magnifying glass over them, a crime-board of pinned notes behind, moody lamp light, ${STYLE}` },
  { name:"ex-hold", w:768, h:1344, seed:37, p:`Vertical product photography: a minimalist kraft-paper stand-up pouch printed with the single word LUMEN in bold black letters beside a glass of masala chai on a light oak desk next to a laptop, soft daylight, clean modern lifestyle shot` }
];

const out = process.argv[2] || "art";
const only = process.argv.slice(3);
fs.mkdirSync(out, { recursive: true });
for (const j of JOBS) {
  if (only.length && !only.includes(j.name)) continue;
  const file = path.join(out, j.name + ".png");
  if (fs.existsSync(file) && !only.length) { console.log("skip", j.name); continue; }
  const t = Date.now();
  try { const b = await generate({ prompt: j.p, negative: j.neg, width: j.w, height: j.h, seed: j.seed, prefix: "roster_" + j.name }); fs.writeFileSync(file, b); console.log("done", j.name, ((Date.now() - t) / 1000).toFixed(1) + "s"); }
  catch (e) { console.log("FAIL", j.name, e.message); }
}
