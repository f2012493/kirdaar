// Trend edits: the organic format. Each shot is one MiniMax H3 clip of the character (their licensed
// art as <Picture 1>, the brand's product photo as <Picture 2> when a shot shows the product), with
// natural sound and no speech. The clips are then cut to the beat grid of the audio the brand will add
// in the app: shot i lasts exactly beats_i × 60 / bpm seconds, so every cut lands on a beat when the
// sound is started at the format's `startAt`. An end card closes it.
//
// We never put the song in the file. The delivery is the picture with its natural sound, kept quiet
// (about -24 LUFS) so the trending sound added in the app sits on top, plus a cue: the sound's name,
// where to start it and the tempo the cut follows.
//
// Cost: one GPU clip (about MINUTES_PER_CLIP) per shot; formats have 5 to 8 shots.
import { fontFile } from "./fonts.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { clip as renderClip, key, CLIP_SECONDS } from "./reels.mjs";
import { CHARACTERS } from "./characters.mjs";

const FFMPEG = process.env.FFMPEG || "ffmpeg";
const BY = Object.fromEntries(CHARACTERS.map(c => [c.id, c]));
export const LEAD_IN = 0.3;          // the first frames of an H3 clip often settle; skip them
export const MAX_SLOW = 1.6;         // slow a clip down at most this much to fill a long shot
export const END_SECONDS = 3;

const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

// Fills a template: {C} character, {P} product, {he}/{his}/{him}, {brand}, {name}, {n}, {episode}, {riddle}.
export function fill(text, ctx = {}) {
  const her = !!ctx.her;
  const map = { C: ctx.character || "the character", P: ctx.product || "the product", he: her ? "she" : "he", his: her ? "her" : "his", him: her ? "her" : "him",
    brand: ctx.brand || "", name: ctx.name || ctx.character || "", n: String(ctx.n || 1), episode: ctx.episode || "", riddle: ctx.riddle || "" };
  return String(text || "").replace(/\{(C|P|he|his|him|brand|name|n|episode|riddle)\}/g, (_, k) => map[k]);
}

// Where every cut falls. Shot i runs `beats_i` beats; the end card holds for END_SECONDS (rounded to whole beats).
export function beatPlan(shots, bpm) {
  const beat = 60 / Math.max(40, Math.min(200, Number(bpm) || 100));
  let t = 0;
  const cuts = shots.map(s => { const d = Math.max(1, Math.round(Number.isFinite(+s.beats) ? +s.beats : 4)) * beat; const c = { from: +t.toFixed(3), to: +(t + d).toFixed(3), seconds: +d.toFixed(3) }; t += d; return c; });
  const end = Math.max(2, Math.round(END_SECONDS / beat)) * beat;
  return { beat: +beat.toFixed(4), cuts, body: +t.toFixed(3), end: +end.toFixed(3), total: +(t + end).toFixed(3) };
}

// How to fill `need` seconds from a clip of `have` seconds: skip the lead-in, slow it down a little if
// it is too short, and hold the last frame for whatever is still missing.
export function fitClip(have, need) {
  const usable = Math.max(0.5, have - LEAD_IN);
  if (need <= usable) return { start: LEAD_IN, take: +need.toFixed(3), slow: 1, hold: 0 };
  const slow = Math.min(MAX_SLOW, need / usable);
  const hold = Math.max(0, need - usable * slow);
  return { start: LEAD_IN, take: +usable.toFixed(3), slow: +slow.toFixed(4), hold: +hold.toFixed(3) };
}

// Never name the character to the video or image model: a famous name pulls it toward film and TV
// versions of that character (and their actors), away from our licensed art. Prompts describe the
// look and point at <Picture 1> instead. Plain storyboard sentences ("Sherlock Holmes walks…") are
// rewritten the same way.
const STOP = new Set(["count", "king", "queen", "the", "and", "mr", "dr", "sir", "lord", "lady", "captain", "professor", "father", "big", "bad"]);
export function unnamed(text, c, subject) {
  if (!c?.name) return String(text || "");
  let t = String(text || ""), first = true;
  const swap = re => { t = t.replace(re, () => { const s = first ? subject : (c.he || "the character"); first = false; return s; }); };
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  swap(new RegExp(esc(c.name) + "(?:'s)?", "g"));
  for (const w of c.name.split(/[\s&]+/).filter(w => w.length >= 4 && !STOP.has(w.toLowerCase()))) swap(new RegExp("\\b" + esc(w) + "\\b", "g"));
  return t;
}
export const lookOf = c => clean(String(c?.look || "").replace(/^[^:]{1,60}:\s*/, ""), 400);

// The prompt for one shot. `shot.does` may be a template ({C}, {P}, {he}) or the plain sentence a
// storyboard holds; either way the character is tied to <Picture 1> and the product to <Picture 2>.
export function shotPrompt({ look, shot, who, productName, brand, hasProduct, sound = "" }) {
  const c = BY[who] || {};
  const subject = `${c.he || "the character"} from <Picture 1>`;
  const pname = clean(productName, 60) || "product";
  const does = clean(unnamed(fill(shot.does, { character: subject, product: `the ${pname}`, her: c.her }), c, subject), 260);
  const productLine = !shot.product ? "" : hasProduct
    ? ` The ${pname} is the product from <Picture 2>: show it clearly, with its real shape, colours and label.`
    : ` The ${pname} is made by ${clean(brand, 40) || "the brand"}; show it clearly.`;
  return `Vertical 9:16 ${clean(look, 300)}. ${clean(shot.camera, 200)}. ${does.charAt(0).toUpperCase() + does.slice(1)}${/[.!?]$/.test(does) ? "" : "."} ` +
    `The character looks exactly like <Picture 1>${lookOf(c) ? ": " + lookOf(c) : ""}. Keep the exact face, outfit and art style of <Picture 1>; an original face, not any real actor.${productLine} ` +
    `Cinematic motion, natural hands, no on-screen text, no subtitles, no logos, no watermark.\n\nAudio: no speech, no dialogue, no singing, no music. Only quiet natural sound${sound ? ": " + clean(sound, 120) : " of the place"}.`;
}

// The end card's lines, filled in, without empty ones.
export function endCardLines(lines, ctx) { return (lines || []).map(l => clean(fill(l, ctx), 60)).filter(Boolean).slice(0, 3); }

function run(args, cwd) {
  return new Promise((res, rej) => {
    const p = spawn(FFMPEG, args, { cwd, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", d => { err = (err + d).slice(-20000); });
    p.on("error", rej);
    p.on("exit", code => code === 0 ? res(err) : rej(new Error("ffmpeg failed: " + err.slice(-600))));
  });
}
async function duration(file, cwd) {
  const err = await run(["-hide_banner", "-i", file, "-f", "null", "-"], cwd).catch(e => String(e.message));
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(err);
  return d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : CLIP_SECONDS;
}

// spec: { who, look, shots:[{beats,camera,does,product}], bpm, brand, product, productImage(Buffer|null),
//         endCard:[lines], madeWith, label, seed, sound }
// dirs: { clips, out, tmp, art }   onProgress(done, total)   opts.clip: replaces the GPU (tests)
export async function renderEdit(spec, dirs, onProgress = () => {}, opts = {}) {
  for (const d of [dirs.clips, dirs.out, dirs.tmp]) fs.mkdirSync(d, { recursive: true });
  const c = BY[spec.who];
  if (!c) throw new Error("edit: unknown character " + spec.who);
  const art = fs.readFileSync(path.join(dirs.art, c.id + ".jpg"));
  const refs = [{ buf: art, hash: key(art.toString("base64")) }];
  if (spec.productImage) refs.push({ buf: spec.productImage, hash: key(spec.productImage.toString("base64")) });
  // The key carries the prompts themselves, so a change to how prompts are written never serves an old video.
  const prompts = spec.shots.map(s => shotPrompt({ look: spec.look, shot: s, who: spec.who, productName: spec.product, brand: spec.brand, hasProduct: !!spec.productImage, sound: spec.sound }));
  const outKey = key({ ...spec, productImage: refs.map(r => r.hash), prompts, kind: "edit", v: 2 });
  const outFile = path.join(dirs.out, outKey + ".mp4");
  if (fs.existsSync(outFile) && fs.existsSync(outFile + ".json")) return { key: outKey, file: outFile, cached: true, ...JSON.parse(fs.readFileSync(outFile + ".json", "utf8")) };

  const shoot = opts.clip || renderClip;
  const files = [];
  for (let i = 0; i < spec.shots.length; i++) {
    onProgress(i, spec.shots.length);
    const s = spec.shots[i];
    const prompt = shotPrompt({ look: spec.look, shot: s, who: spec.who, productName: spec.product, brand: spec.brand, hasProduct: !!spec.productImage, sound: spec.sound });
    // A shot that does not show the product does not need its photo: one reference keeps the face steadier.
    files.push(await shoot({ prompt, refs: s.product ? refs : refs.slice(0, 1), seed: 9100 + i * 37 + (spec.seed || 0) }, dirs));
  }
  onProgress(spec.shots.length, spec.shots.length);
  return assemble(spec, files, outKey, dirs);
}

async function assemble(spec, files, outKey, dirs) {
  const job = path.join(dirs.tmp, "edit-" + outKey);
  fs.mkdirSync(job, { recursive: true });
  fs.copyFileSync(fontFile("caption"), path.join(job, "cap.ttf"));
  fs.copyFileSync(fontFile("small"), path.join(job, "small.ttf"));
  const W = 720, H = 1280, plan = beatPlan(spec.shots, spec.bpm);
  const args = ["-y", "-hide_banner", "-loglevel", "error"], f = [];
  for (let i = 0; i < files.length; i++) {
    fs.copyFileSync(files[i], path.join(job, `c${i}.mp4`));
    const fit = fitClip(await duration(`c${i}.mp4`, job), plan.cuts[i].seconds), need = plan.cuts[i].seconds.toFixed(3);
    args.push("-i", `c${i}.mp4`);
    f.push(`[${i}:v]trim=${fit.start}:${(fit.start + fit.take).toFixed(3)},setpts=(PTS-STARTPTS)*${fit.slow},scale=738:1280:flags=lanczos,crop=${W}:${H},fps=24,setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=${(fit.hold + 0.2).toFixed(3)},trim=0:${need},setpts=PTS-STARTPTS[v${i}]`);
    // Natural sound only, quiet: the trending sound added in the app is the soundtrack.
    f.push(`[${i}:a]atrim=${fit.start}:${(fit.start + fit.take).toFixed(3)},asetpts=PTS-STARTPTS,atempo=${(1 / fit.slow).toFixed(4)},aresample=48000,aformat=channel_layouts=stereo,apad,atrim=0:${need},afade=t=in:d=0.05,afade=t=out:st=${Math.max(0, plan.cuts[i].seconds - 0.08).toFixed(3)}:d=0.08[a${i}]`);
  }
  const lines = (spec.endCard || []).slice(0, 3);
  // The brand's line is the big one; without it, the last line is.
  const bi = lines.findIndex(l => clean(l, 60).toLowerCase() === clean(spec.brand, 60).toLowerCase());
  const big = lines.length > 1 ? (bi >= 0 ? bi : lines.length - 1) : -1;
  lines.forEach((l, i) => fs.writeFileSync(path.join(job, `e${i}.txt`), l));
  fs.writeFileSync(path.join(job, "label.txt"), spec.label || "Video created using AI");
  if (spec.madeWith) fs.writeFileSync(path.join(job, "made.txt"), clean(spec.madeWith, 60));
  const T = plan.body.toFixed(3);
  f.push(files.map((_, i) => `[v${i}][a${i}]`).join("") + `concat=n=${files.length}:v=1:a=1[cv][ca]`);
  const card = lines.map((l, i) => `drawtext=fontfile=${i === big ? "cap.ttf" : "small.ttf"}:textfile=e${i}.txt:expansion=none:fontsize=${i === big ? Math.max(40, Math.min(76, Math.floor(630 / (Math.max(1, l.length) * 0.68)))) : 40}:fontcolor=white:x=(w-text_w)/2:y=h*${(0.40 + i * 0.08).toFixed(2)}:enable='gte(t\\,${T})'`);
  f.push(`[cv]tpad=stop_mode=clone:stop_duration=${plan.end.toFixed(3)},drawbox=x=0:y=0:w=iw:h=ih:color=black@0.86:t=fill:enable='gte(t\\,${T})'` +
    (card.length ? "," + card.join(",") : "") +
    (spec.madeWith ? `,drawtext=fontfile=small.ttf:textfile=made.txt:expansion=none:fontsize=24:fontcolor=white@0.85:x=(w-text_w)/2:y=h*0.70:enable='gte(t\\,${T})'` : "") +
    `,drawtext=fontfile=small.ttf:textfile=label.txt:expansion=none:fontsize=20:fontcolor=white@0.8:borderw=2:bordercolor=black@0.6:x=(w-text_w)/2:y=h*0.145[vout]`);
  f.push(`[ca]apad=whole_dur=${plan.total.toFixed(3)},loudnorm=I=-24:TP=-3:LRA=11,atrim=0:${plan.total.toFixed(3)}[aout]`);
  fs.writeFileSync(path.join(job, "graph.txt"), f.join(";\n"));
  args.push("-/filter_complex", "graph.txt", "-map", "[vout]", "-map", "[aout]", "-t", plan.total.toFixed(3),
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-maxrate", "3000k", "-bufsize", "6000k", "-g", "48", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart", "out.mp4");
  await run(args, job);
  const at = String(Math.min(1.5, plan.cuts[0]?.seconds / 2 || 1));
  await run(["-y", "-hide_banner", "-loglevel", "error", "-ss", at, "-i", "out.mp4", "-frames:v", "1", "-vf", "scale=540:-2", "-c:v", "libwebp", "-quality", "72", "poster.webp"], job);
  await run(["-y", "-hide_banner", "-loglevel", "error", "-ss", at, "-i", "out.mp4", "-frames:v", "1", "-q:v", "3", "poster.jpg"], job);
  const outFile = path.join(dirs.out, outKey + ".mp4");
  fs.renameSync(path.join(job, "poster.jpg"), path.join(dirs.out, outKey + ".jpg"));
  fs.renameSync(path.join(job, "poster.webp"), path.join(dirs.out, outKey + ".webp"));
  fs.renameSync(path.join(job, "out.mp4"), outFile);
  const meta = { seconds: +plan.total.toFixed(1), cuts: plan.cuts.map(c => c.from), poster: outKey + ".webp" };
  fs.writeFileSync(outFile + ".json", JSON.stringify(meta));
  try { fs.rmSync(job, { recursive: true, force: true }); } catch {}
  return { key: outKey, file: outFile, ...meta };
}
