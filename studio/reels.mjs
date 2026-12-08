// Reels: real moving video for an ad, in the short-form formats that work on Reels, Shorts and TikTok.
// Each shot is one MiniMax H3 clip (picture + the character's own voice, in one pass), with the
// character's licensed art as <Picture 1> so the face stays the same, and the brand's product photo
// as <Picture 2> when there is one. ffmpeg then trims each clip to its speech, burns in creator-style
// captions, ducks a music bed under the voice, and adds an end card with the offer.
//
// Cost: about 5 minutes of the GPU per 5-second shot. A 3-shot ad and its 2-shot holdout is ~25 minutes.
// Capped by ROSTER_CLIPS_PER_HOUR (default 10) in server.mjs; one clip at a time.
import { fontFile } from "./fonts.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { video, upload, music } from "./comfy.mjs";
import { MUSIC } from "./media.mjs";
import { TREND } from "./trends.mjs";
import { CHARACTERS } from "./characters.mjs";
import { mode } from "./playonly.mjs";
import { fileURLToPath } from "node:url";

const FFMPEG = process.env.FFMPEG || "ffmpeg";
export const CLIP_SECONDS = 5.2;          // 124 frames at 24 fps
export const MINUTES_PER_CLIP = 5;

// Who they are on screen and how they sound. The art file is their licensed look.
export const CAST = Object.fromEntries(CHARACTERS.filter(c => c.tier !== "red").map(c => [c.id, { name: c.name, art: c.id + ".jpg", he: c.he, ...(c.her ? { her: true } : {}), voice: c.voice, persona: c.persona }]));
const EVERYPERSON = { name: "Presenter", he: "the presenter", voice: "a friendly, natural, upbeat voice", look: "an ordinary friendly person in their late twenties in a plain grey hoodie" };

// The formats. `shots` tells the writer what each beat must do; `camera` goes into every prompt.
export const FORMATS = {
  "micro-drama": {
    label: "Micro drama", blurb: "Soap-opera hook, twist, the product saves the day",
    camera: "Vertical micro-drama, cinematic handheld camera, dramatic soap-opera lighting, tight reaction close-ups",
    shots: ["the hook: a confrontation or a shocking moment in the first second", "the twist: the product is revealed as the reason", "the payoff: the character delivers the punchline holding the product to camera"],
    sound: "Tense dramatic room tone.", music: true },
  "pov": {
    label: "POV to camera", blurb: "Creator-style selfie talk, product in hand",
    camera: "Vertical selfie video, phone held at arm's length, handheld sway, natural light, the character talks straight into the lens like a creator",
    shots: ["a bold claim or callout to the viewer", "shows the product in use, close to the lens", "the verdict and the offer"],
    sound: "Natural room tone.", music: true },
  "street-interview": {
    label: "Street interview", blurb: "Mic in the face on a busy street",
    camera: "Vertical street-interview video, a hand holds a fuzzy black microphone into frame from the right, busy city street behind, natural daylight, slight handheld movement",
    shots: ["the interviewer's off-screen question and the character's surprising answer", "the character explains, gesturing at the product", "the character's one-line sign-off to camera"],
    sound: "Street ambience, distant traffic.", music: false, question: "Quick one: what can't you live without?" },
  "unboxing": {
    label: "Unboxing", blurb: "Parcel, reveal, honest reaction",
    camera: "Vertical medium close-up unboxing video, top light, the character seated at a table with face and shoulders in frame from the first moment, a parcel in their hands at chest height, handheld",
    shots: ["the character, face to camera, holds up a parcel beside their face and teases what's inside", "opens it and reacts to the product", "tries it and gives the verdict and offer"],
    sound: "Cardboard rustle, tape tearing.", music: true },
  "singing": {
    label: "Singing ad", blurb: "A two-line jingle, sung to camera",
    camera: "Vertical music-video shot, warm stage light, the character sings to camera with feeling",
    shots: ["sings the first line of a catchy jingle about the problem", "sings the second line about the product, holding it up", "sings the final line with the brand name"],
    sound: "A simple acoustic guitar accompanies the singing.", music: false }
};

// ---- the script
// A trend (trends.mjs) replaces the format's beats with its own three, each with framing, action and a job for the line.
const trendOf = id => (id && Object.hasOwn(TREND, id) ? TREND[id] : null);
const beatsLine = (t, c) => `Trend: ${t.name}: ${t.tagline} Exactly ${t.beats.length} shots, one per beat: ${t.beats.map((x, i) => `(${i + 1}) camera: ${x.camera}; ${c.name} ${x.does}; the line ${x.says}`).join("; ")}.`;
export function scriptPrompt(b) {
  const f = FORMATS[b.format] || FORMATS.pov, c = CAST[b.who] || CAST.sherlock, t = trendOf(b.trend);
  return `You write short-form video ads (Instagram Reels / TikTok) that feel native to the feed, not like ads.
Character: ${c.name}. Persona: ${c.persona}. Stay in character; never mention licensing or AI.
Brand: ${b.brand}. Product: ${b.product}. Audience: ${b.audience || "general"}. Offer: ${b.offer || "none"}. ${b.moment ? "Topical moment to ride: " + b.moment + "." : ""}
${t ? beatsLine(t, c) : `Format: ${f.label}. Exactly ${f.shots.length} shots: ${f.shots.map((s, i) => `(${i + 1}) ${s}`).join("; ")}.`}
Rules: each "line" is what ${c.name} SAYS aloud in that shot (never another person's words), 6 to 14 words, punchy, conversational, no emojis, no hashtags. The first line must hook in under two seconds. Name the brand at least once. "action" is one short visual sentence of what we SEE (who, what they do, where), no camera jargon. "hook" is on-screen text for the first two seconds, at most 6 words. "setting" is the one place the whole ad happens, in under 12 words, unless the format needs a move. Also write the same ad for a generic presenter (no character): "holdout", 2 shots with the same claim and offer.
Shape that sells: line 1 names the viewer's problem or a surprising claim about it (not a joke about who ${c.name} is, and not the brand yet); the middle line shows ${b.brand} solving it; the last line gives the offer and what to do. Every line must only make sense for this product: no "more than a snack", "magic", "game changer" or other lines that fit any brand.
Never: smoking, alcohol, weapons or blood; health, medical, weight-loss, before/after or guaranteed-result claims; returns or earnings promises; prices, discounts or deadlines that are not in the Offer; naming or mocking competitors.
Write lines with this level of wit and specificity. Example for Sherlock Holmes selling a no-sugar chai premix as POV to camera:
{"hook":"He counted your chai","setting":"a cosy London study","shots":[{"action":"leans into the lens and raises one eyebrow","line":"You've had four cups of chai today. I counted."},{"action":"lifts a steaming glass of masala chai close to the lens","line":"The three o'clock crash? Not the chai. The sugar."},{"action":"sips, satisfied, then points at the viewer","line":"Lumen. All the masala, none of the sugar. Case closed."}],"holdout":[{"action":"holds up a glass of chai","line":"Lumen chai premix: all the masala, no added sugar."},{"action":"smiles at the viewer","line":"Twenty percent off your first order."}],"cta":"20% off"}
Now write the real one. Reply with JSON only: {"hook":"...","setting":"...","shots":[{"action":"...","line":"..."}],"holdout":[{"action":"...","line":"..."}],"cta":"at most 4 words"}`;
}

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const clean = (s, n) => String(s || "").replace(/[\u{1F000}-\u{1FFFF}\u2600-\u27BF#*_`]/gu, "").replace(/\s+/g, " ").trim().slice(0, n);
// Whatever the model returns, the result has the right number of usable shots.
export function normalizeScript(raw, b) {
  const t = trendOf(b.trend), f = t ? { shots: t.beats } : (FORMATS[b.format] || FORMATS.pov);
  const shots = (Array.isArray(raw?.shots) ? raw.shots : []).map(s => ({ action: clean(s?.action, 220), line: clean(s?.line, 140) })).filter(s => s.line.split(" ").length >= 3);
  const fallback = [
    { action: `holds up ${b.product} and looks straight at the viewer`, line: `Stop scrolling. You need to hear about ${b.brand}.` },
    { action: `uses ${b.product}, clearly impressed`, line: `${b.brand}. ${clean(b.product, 60)}. It just works.` },
    { action: `points at the viewer with a knowing smile`, line: b.offer ? `${clean(b.offer, 60)}. Go on, try ${b.brand}.` : `Try ${b.brand}. You will thank me.` }
  ];
  while (shots.length < f.shots.length) shots.push(fallback[shots.length]);
  const holdout = (Array.isArray(raw?.holdout) ? raw.holdout : []).map(s => ({ action: clean(s?.action, 220), line: clean(s?.line, 140) })).filter(s => s.line.split(" ").length >= 3).slice(0, 2);
  while (holdout.length < 2) holdout.push({ action: fallback[holdout.length ? 2 : 1].action, line: holdout.length ? fallback[2].line : shots[1].line });
  return { hook: clean(raw?.hook, 48) || clean(b.brand, 30), setting: clean(raw?.setting, 120), shots: shots.slice(0, f.shots.length), holdout, cta: clean(raw?.cta, 24) || "Shop now" };
}

// ---- the prompt for one shot
export function shotPrompt({ format, who, shot, hasProduct, product, holdout, setting, index = 1, brand = "", productInHand = false, trend = "" }) {
  const t = trendOf(trend), base = FORMATS[(t && t.format) || format] || FORMATS.pov;
  // With a trend: its look for every shot; the character's shots add that beat's framing. The holdout keeps the
  // trend's look but not the beats, so it is the same format with an ordinary presenter, as before.
  const beat = t && !holdout ? t.beats[Math.min(index, t.beats.length - 1)] : null;
  const f = t ? { camera: t.camera + (beat ? ", " + beat.camera : ""), sound: t.sound || base.sound, question: t.question ?? base.question } : base;
  const c = holdout ? EVERYPERSON : (CAST[who] || CAST.sherlock);
  const subject = holdout ? c.look : `${c.he} from <Picture 1>`;
  const prod = hasProduct ? `the product from <Picture ${holdout ? 1 : 2}>` : `the ${clean(product, 80) || "product"}`;
  const action = clean(shot.action, 220).replace(/\b(the product|product)\b/i, prod);
  const line = clean(shot.line, 140).replace(/"/g, "'");
  return `${f.camera}. ${subject.charAt(0).toUpperCase() + subject.slice(1)} ${action.charAt(0).toLowerCase() + action.slice(1)}${/[.!?]$/.test(action) ? "" : "."} ${holdout ? "" : "Keep the exact face, outfit and art style of <Picture 1>."} ${setting ? "Setting for the whole ad: " + clean(setting, 160) + ". " : ""}${productInHand && index > 0 ? `${holdout ? "The presenter" : cap(c.he)} holds ${hasProduct ? `the product from <Picture ${holdout ? 1 : 2}>` : `the ${clean(brand, 40)} ${clean(product, 60)}`} up beside ${holdout ? "their" : (c.her ? "her" : "his")} face; medium shot, both the face and the product clearly visible. ` : ""}${holdout ? "The presenter's whole face is in frame, looking at the camera. " : ""}Realistic motion, natural hands, no on-screen text, no subtitles, no logos.

Audio: ${f.question && index === 0 ? `an off-camera interviewer quickly asks "${f.question}", then ` : ""}${holdout ? "the presenter" : c.he} says in ${c.voice}, "${line}" ${f.sound}`;
}

// ---- reading the clip's soundtrack: where the talking starts and stops
export function parseSilence(stderr, duration) {
  const starts = [...stderr.matchAll(/silence_start: (-?[\d.]+)/g)].map(m => Math.max(0, +m[1]));
  const ends = [...stderr.matchAll(/silence_end: ([\d.]+)/g)].map(m => +m[1]);
  // speech = the gaps between silences
  const spans = []; let t = 0;
  for (let i = 0; i < starts.length; i++) { if (starts[i] - t > 0.12) spans.push([t, starts[i]]); t = ends[i] ?? duration; }
  if (duration - t > 0.12) spans.push([t, duration]);
  if (!spans.length) return { start: 0, end: duration };
  return { start: spans[0][0], end: spans[spans.length - 1][1] };
}
// The part of the clip to keep: a beat before the first word, a beat after the last.
export function trimWindow(span, duration, first) {
  let a = Math.max(0, span.start - (first ? 0.15 : 0.35));
  let b = Math.min(duration, span.end + 0.45);
  if (b - a < 2.4) { b = Math.min(duration, a + 2.4); a = Math.max(0, b - 2.4); }
  return { a: +a.toFixed(2), b: +b.toFixed(2) };
}

// Creator-style captions: 1 to 3 words at a time, timed by length across the spoken part.
// Largest font size (up to max) at which `text` fits in `width` pixels of Montserrat Black capitals.
export function fitSize(text, max, width = 630) { return Math.max(26, Math.min(max, Math.floor(width / (Math.max(1, String(text).length) * 0.68)))); }
export function captionChunks(line, start, end) {
  const words = clean(line, 200).toUpperCase().split(" ").filter(Boolean);
  const chunks = []; let cur = [];
  for (const w of words) { cur.push(w); if (cur.length === 3 || /[.,!?;:]$/.test(w) || (cur.length === 2 && cur.join(" ").length > 13)) { chunks.push(cur.join(" ")); cur = []; } }
  if (cur.length) chunks.push(cur.join(" "));
  const total = chunks.reduce((n, c) => n + c.length + 4, 0);
  let t = start; const span = Math.max(0.6, end - start);
  return chunks.map(text => { const d = span * (text.length + 4) / total; const o = { text: text.replace(/[,;:]$/, ""), from: +t.toFixed(2), to: +(t + d).toFixed(2) }; t += d; return o; });
}

function run(args, cwd) {
  return new Promise((res, rej) => {
    const p = spawn(FFMPEG, args, { cwd, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", d => { err = (err + d).slice(-20000); });
    p.on("error", rej);
    p.on("exit", code => code === 0 ? res(err) : rej(new Error("ffmpeg failed: " + err.slice(-600))));
  });
}
export async function speechSpan(file, cwd) {
  const err = await run(["-hide_banner", "-nostats", "-i", file, "-af", "highpass=f=180,lowpass=f=3800,silencedetect=n=-34dB:d=0.28", "-f", "null", "-"], cwd);
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(err); const duration = d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : CLIP_SECONDS;
  return { ...parseSilence(err, duration), duration };
}

// The six music loops in public/audio/music, and the tag keywords that pick one. First match wins; no match falls
// back to a track chosen from a hash of the tags, so one character always gets the same bed.
const MUSIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "public", "audio", "music");
const LIBRARY = ["adventure", "calm", "quirky", "race", "tense", "upbeat"];
const LIBRARY_BY_TAG = [
  ["tense", /spooky|menac|villain|dark|sly|sneak|heist|mystery|eerie|theremin|tense/],
  ["race", /\brac(e|ing)\b|chase|rally|speed/],
  ["adventure", /orchestral|heroic|adventure|swashbuckl|fanfare|epic|brass|voyage|jungle|majestic|noble|hero|soaring/],
  ["quirky", /playful|quirky|mischiev|whimsical|cheeky|witty|comedy|bouncy/],
  ["upbeat", /upbeat|energetic|cheerful|pop|lively|bright|fast|exciting|joyful|fun\b/],
  ["calm", /calm|gentle|lullaby|soft|tender|romantic|elegant|warm|cosy|cozy|wistful|poetic|nostalgic|hopeful|storybook/],
];
export function libraryTrack(m) {
  const tags = String(m?.tags || "").toLowerCase();
  const hit = LIBRARY_BY_TAG.find(([, re]) => re.test(tags));
  const name = hit ? hit[0] : LIBRARY[parseInt(crypto.createHash("sha1").update(tags).digest("hex").slice(0, 8), 16) % LIBRARY.length];
  return path.join(MUSIC_DIR, name + ".mp3");
}

export const key = x => crypto.createHash("sha1").update(JSON.stringify(x)).digest("hex").slice(0, 20);

// One shot → one clip file, cached by everything that shapes it.
export async function clip({ prompt, refs, seed }, dirs) {
  const k = key({ prompt, refs: refs.map(r => r.hash), seed, v: 1 });
  const file = path.join(dirs.clips, k + ".mp4");
  if (fs.existsSync(file)) return file;
  const names = [];
  for (const r of refs) names.push(await upload(r.buf, "roster_" + r.hash + ".jpg"));
  const buf = await video({ prompt, refs: names, seed, prefix: "roster_h3/" + k });
  fs.writeFileSync(file + ".part", buf); fs.renameSync(file + ".part", file);
  return file;
}

// spec: { format, who, holdout, shots:[{action,line}], hook, brand, cta, product, productImage(Buffer|null), musicWho, label }
// dirs: { clips, out, tmp, art }    onProgress(done, total)
// opts.shoot(shots:[{prompt, refs, seed}], dirs, onProgress) -> files: renders the shots another way
// (video.mjs cloudShooter: all at once on a cloud backend). Without it, one at a time on the GPU.
export async function renderReel(spec, dirs, onProgress = () => {}, opts = {}) {
  for (const d of [dirs.clips, dirs.out, dirs.tmp]) fs.mkdirSync(d, { recursive: true });
  const refs = [];
  if (!spec.holdout) { const buf = fs.readFileSync(path.join(dirs.art, (CAST[spec.who] || CAST.sherlock).art)); refs.push({ buf, hash: key(buf.toString("base64")) }); }
  if (spec.productImage) refs.push({ buf: spec.productImage, hash: key(spec.productImage.toString("base64")) });
  const outKey = key({ ...spec, productImage: refs.map(r => r.hash), v: 8 });
  const outFile = path.join(dirs.out, outKey + ".mp4");
  if (fs.existsSync(outFile)) return { key: outKey, file: outFile, cached: true, ...JSON.parse(fs.readFileSync(outFile + ".json", "utf8")) };

  const shot = i => ({ prompt: shotPrompt({ format: spec.format, who: spec.who, shot: spec.shots[i], hasProduct: !!spec.productImage, product: spec.product, holdout: spec.holdout, setting: spec.setting, index: i, brand: spec.brand, productInHand: !!spec.productInHand, trend: spec.trend || "" }), refs, seed: 7100 + i * 31 + (spec.seed || 0) });
  if (opts.shoot) return assemble(spec, await opts.shoot(spec.shots.map((_, i) => shot(i)), dirs, onProgress), outKey, dirs);
  const files = [];
  for (let i = 0; i < spec.shots.length; i++) {
    onProgress(i, spec.shots.length);
    files.push(await clip(shot(i), dirs));
  }
  onProgress(spec.shots.length, spec.shots.length);
  return assemble(spec, files, outKey, dirs);
}

async function assemble(spec, files, outKey, dirs) {
  const job = path.join(dirs.tmp, "reel-" + outKey);
  fs.mkdirSync(job, { recursive: true });
  fs.copyFileSync(fontFile("caption"), path.join(job, "cap.ttf"));
  fs.copyFileSync(fontFile("small"), path.join(job, "small.ttf"));
  const W = 720, H = 1280, END = 1.8;
  const parts = [];
  for (let i = 0; i < files.length; i++) {
    fs.copyFileSync(files[i], path.join(job, `c${i}.mp4`));
    const s = await speechSpan(`c${i}.mp4`, job);
    const w = trimWindow(s, s.duration, i === 0);
    parts.push({ ...w, span: s, caps: captionChunks(spec.shots[i].line, Math.max(0, s.start - w.a), Math.min(w.b - 0.3, s.end) - w.a) });
  }
  const body = parts.reduce((n, p) => n + (p.b - p.a), 0), total = body + END;
  const args = ["-y", "-hide_banner", "-loglevel", "error"];
  const f = [];
  parts.forEach((p, i) => {
    args.push("-i", `c${i}.mp4`);
    let v = `[${i}:v]trim=${p.a}:${p.b},setpts=PTS-STARTPTS,scale=738:1280:flags=lanczos,crop=${W}:${H},unsharp=5:5:0.6,fps=24,setsar=1,format=yuv420p`;
    // Reels safe zones: Instagram's own buttons and caption cover about the top 14%, bottom 35% and 6% each side
    // of a 9:16 Reel (Meta Ads Guide), so captions sit at 56%, the hook bar below 14%, and the AI label just under the top band.
    p.caps.forEach((c, k) => {
      fs.writeFileSync(path.join(job, `t${i}_${k}.txt`), c.text);
      const last = k === p.caps.length - 1;
      v += `,drawtext=fontfile=cap.ttf:textfile=t${i}_${k}.txt:expansion=none:fontsize=${fitSize(c.text, 58)}:fontcolor=${last ? "0xFFE14D" : "white"}:borderw=5:bordercolor=black:x=(w-text_w)/2:y=h*0.56-6*max(0\\,1-(t-${c.from})/0.12):enable='between(t\\,${c.from}\\,${c.to})'`;
    });
    if (i === 0 && spec.hook && !spec.holdout) {
      fs.writeFileSync(path.join(job, "hook.txt"), clean(spec.hook, 48));
      v += `,drawbox=x=0:y=226:w=iw:h=104:color=black@0.55:t=fill:enable='lt(t\\,2.2)',drawtext=fontfile=cap.ttf:textfile=hook.txt:expansion=none:fontsize=${fitSize(clean(spec.hook, 48), 44, 630)}:fontcolor=white:x=(w-text_w)/2:y=258:enable='lt(t\\,2.2)'`;
    }
    f.push(v + `[v${i}]`);
    f.push(`[${i}:a]atrim=${p.a}:${p.b},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,afade=t=in:d=0.04,afade=t=out:st=${(p.b - p.a - 0.06).toFixed(2)}:d=0.06[a${i}]`);
  });
  fs.writeFileSync(path.join(job, "brand.txt"), clean(spec.brand, 28).toUpperCase());
  fs.writeFileSync(path.join(job, "cta.txt"), clean(spec.cta, 24).toUpperCase());
  fs.writeFileSync(path.join(job, "label.txt"), spec.label || "Video created using AI");
  if (spec.madeWith) fs.writeFileSync(path.join(job, "made.txt"), clean(spec.madeWith, 60));
  const T = body.toFixed(2);
  f.push(parts.map((_, i) => `[v${i}][a${i}]`).join("") + `concat=n=${parts.length}:v=1:a=1[cv][ca]`);
  f.push(`[cv]tpad=stop_mode=clone:stop_duration=${END},` +
    `drawbox=x=0:y=0:w=iw:h=ih:color=black@0.62:t=fill:enable='gte(t\\,${T})',` +
    `drawtext=fontfile=cap.ttf:textfile=brand.txt:expansion=none:fontsize=${fitSize(clean(spec.brand, 28), 78)}:fontcolor=white:x=(w-text_w)/2:y=h*0.40:enable='gte(t\\,${T})',` +
    `drawbox=x=(iw-460)/2:y=ih*0.52:w=460:h=96:color=0xFFE14D@1:t=fill:enable='gte(t\\,${T})',` +
    `drawtext=fontfile=cap.ttf:textfile=cta.txt:expansion=none:fontsize=42:fontcolor=black:x=(w-text_w)/2:y=h*0.52+27:enable='gte(t\\,${T})',` +
    (spec.madeWith ? `drawtext=fontfile=small.ttf:textfile=made.txt:expansion=none:fontsize=24:fontcolor=white@0.92:x=(w-text_w)/2:y=h*0.62:enable='gte(t\\,${T})',` : "") +
    `drawtext=fontfile=small.ttf:textfile=label.txt:expansion=none:fontsize=20:fontcolor=white@0.8:borderw=2:bordercolor=black@0.6:x=(w-text_w)/2:y=h*0.145[vout]`);
  const tr = trendOf(spec.trend);
  const useMusic = (tr && tr.music === false) ? false : (FORMATS[(tr && tr.format) || spec.format] || {}).music !== false;
  if (useMusic) {
    const m = MUSIC[spec.musicWho || spec.who] || MUSIC.holdout;
    // Studio mode never runs ACE-Step on the GPU: the bed is a library track chosen from the character's music tags.
    const mFile = mode() === "studio" ? libraryTrack(m) : path.join(dirs.out, "music-" + key([m, 1]).slice(0, 16) + ".mp3");
    if (!fs.existsSync(mFile)) fs.writeFileSync(mFile, await music({ ...m, seconds: 30, seed: 1 }));
    fs.copyFileSync(mFile, path.join(job, "music.mp3"));
    args.push("-i", "music.mp3");
    const mi = parts.length;
    f.push(`[ca]apad=whole_dur=${total.toFixed(2)},asplit=2[vo][side]`);
    f.push(`[${mi}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${total.toFixed(2)},volume=0.32,afade=t=in:d=0.3,afade=t=out:st=${(total - 0.8).toFixed(2)}:d=0.8[m0]`);
    f.push(`[m0][side]sidechaincompress=threshold=0.04:ratio=6:attack=10:release=300[m1]`);
    f.push(`[vo][m1]amix=inputs=2:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11,atrim=0:${total.toFixed(2)}[aout]`);
  } else {
    f.push(`[ca]apad=whole_dur=${total.toFixed(2)},loudnorm=I=-14:TP=-1.5:LRA=11,atrim=0:${total.toFixed(2)}[aout]`);
  }
  fs.writeFileSync(path.join(job, "graph.txt"), f.join(";\n"));
  args.push("-/filter_complex", "graph.txt", "-map", "[vout]", "-map", "[aout]", "-t", total.toFixed(2),
    "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-maxrate", "2500k", "-bufsize", "5000k", "-g", "48", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart", "out.mp4");
  await run(args, job);
  // a small poster from the first spoken frame
  await run(["-y", "-hide_banner", "-loglevel", "error", "-ss", String(Math.min(1.2, body / 2)), "-i", "out.mp4", "-frames:v", "1", "-vf", "scale=540:-2", "-c:v", "libwebp", "-quality", "72", "poster.webp"], job);
  await run(["-y", "-hide_banner", "-loglevel", "error", "-ss", String(Math.min(1.2, body / 2)), "-i", "out.mp4", "-frames:v", "1", "-q:v", "3", "poster.jpg"], job);
  const outFile = path.join(dirs.out, outKey + ".mp4");
  fs.renameSync(path.join(job, "poster.jpg"), path.join(dirs.out, outKey + ".jpg"));
  fs.renameSync(path.join(job, "out.mp4"), outFile);
  fs.renameSync(path.join(job, "poster.webp"), path.join(dirs.out, outKey + ".webp"));
  const meta = { seconds: +total.toFixed(1), shots: parts.map(p => +(p.b - p.a).toFixed(2)), poster: outKey + ".webp" };
  fs.writeFileSync(outFile + ".json", JSON.stringify(meta));
  try { fs.rmSync(job, { recursive: true, force: true }); } catch {}
  return { key: outKey, file: outFile, ...meta };
}
