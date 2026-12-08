// One shot at a given step count, same prompt, reference and seed as the Sherlock showcase opener.
import fs from "node:fs";
import { video, upload } from "./comfy.mjs";
import { shotPrompt } from "./reels.mjs";
import { ADS } from "./showcase2.mjs";
const steps = Number(process.argv[2] || 6), ad = ADS.find(a => a.id === "sherlock-chai");
const prompt = shotPrompt({ format: ad.format, who: ad.who, shot: ad.shots[0], hasProduct: false, product: ad.product, index: 0 });
const ref = await upload(fs.readFileSync("public/art/sherlock.jpg"), "roster_steptest.jpg");
const t0 = Date.now();
const buf = await video({ prompt, refs: [ref], seed: 7100, steps, prefix: "roster_h3/steps" + steps });
fs.writeFileSync(`data/steptest-${steps}.mp4`, buf);
console.log(`steps ${steps}: ${((Date.now() - t0) / 1000).toFixed(0)} s wall (includes queue wait)`);
process.exit(0);
