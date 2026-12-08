// Short drama: a brand brief in, a whole vertical series out: the bible, the cast and world, and finished episodes.
//
// Kirdaar's edge over script-to-series tools: the leads are characters India already knows (public domain,
// with licensed art that keeps their face the same in every episode), and the brand's product is written
// into the story as a hero prop rather than bolted on as an ad.
//
// Stages, as the page shows them:
//   1. Script      a series bible from the brief: title, logline, characters, locations, and one line per episode
//                  with its cliffhanger. Written by the local text model; a template writes it when the model is down.
//   2. Cast & world the legends bring their own art; original characters and locations get a portrait or still
//                  (the page asks /api/image with the prompts here). The product uses the brand kit's photo.
//   3. Episodes    each episode's shot list is written on demand, edited, approved, then rendered on the studio GPU:
//                  one MiniMax H3 clip per shot, with the speaker's (and partner's) picture as references so
//                  faces hold, then cut to the speech with subtitles, a title card and a "to be continued" card.
//
// Never name a famous character to the video or image model (it pulls toward film versions and their actors);
// prompts describe the look and point at the reference picture (see edit.mjs).
import { fontFile } from "./fonts.mjs";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { BY_ID, CHARACTERS, CATEGORIES, STYLE } from "./characters.mjs";
import { clip as renderClip, key, speechSpan, trimWindow, CLIP_SECONDS } from "./reels.mjs";
import { unnamed, lookOf } from "./edit.mjs";
import { suggest, eligible } from "./match.mjs";

const FFMPEG = process.env.FFMPEG || "ffmpeg";
export const MIN_SHOTS = 5, MAX_SHOTS = 10, DEFAULT_SHOTS = 8;
export const EPISODE_COUNTS = [3, 5, 8];

export const STYLES = {
  "desi-soap": { label: "Desi soap", look: "Indian TV-serial drama, rich saturated colour, warm practical lights, dramatic push-ins on reactions, grand family home", tone: "high melodrama, family secrets, gasps and slow turns, played completely straight" },
  "thriller": { label: "Thriller", look: "tense cinematic thriller, cool teal shadows, handheld close-ups, rain-wet streets at night, shallow focus", tone: "suspense, a mystery that deepens every episode, sharp short lines" },
  "romcom": { label: "Rom-com", look: "bright romantic comedy, soft golden light, pastel cafes and city streets, playful framing", tone: "banter, misunderstandings, warmth and a slow-burn romance" },
  "period": { label: "Period epic", look: "lavish period epic, palace interiors, oil-lamp and candle light, silk and brass, painterly composition", tone: "royal intrigue, honour and betrayal, grand speeches" },
  "comedy": { label: "Sitcom", look: "bright naturalistic sitcom, a busy Indian neighbourhood, wide and medium shots, quick reaction cutaways", tone: "fast jokes, absurd situations, warm characters who never learn" }
};
export const LANGUAGES = { en: "English", hinglish: "Hinglish (everyday Hindi-English mix, written in Latin letters)" };

const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const PAUSED = new Set(["pooh"]);

// ---- the brief
export function readBrief(b = {}, kit = null) {
  const style = Object.hasOwn(STYLES, b.style) ? b.style : "desi-soap";
  const n = EPISODE_COUNTS.includes(Number(b.episodes)) ? Number(b.episodes) : 5;
  const brief = {
    brand: clean(b.brand || kit?.name, 60), product: clean(b.product || kit?.products?.[0]?.name, 120), about: clean(b.about, 1200),
    audience: clean(b.audience || kit?.audience, 60), offer: clean(b.offer || kit?.offer, 100), category: CATEGORIES.includes(b.category) ? b.category : (kit?.category || ""),
    style, episodes: n, language: Object.hasOwn(LANGUAGES, b.language) ? b.language : "en", lead: clean(b.lead, 40), productId: clean(b.productId, 20)
  };
  return brief;
}
export function briefProblems(b) {
  const m = [];
  if (!b.brand) m.push("the brand name");
  if (!b.product) m.push("what you sell");
  if (b.about.length < 20) m.push("a sentence or two about the brand");
  return m;
}

// ---- casting: a legend leads, a second legend is the rival; two original characters live in the brand's world
export function castFor(brief) {
  const ok = c => c && !PAUSED.has(c.id) && eligible(c, { category: brief.category });
  const picks = suggest({ category: brief.category, product: [brief.product, brief.about].join(" "), audience: brief.audience, limit: 6 }).picks.map(p => BY_ID[p.id]).filter(ok);
  const lead = ok(BY_ID[brief.lead]) ? BY_ID[brief.lead] : picks[0] || BY_ID.sherlock;
  const rival = picks.find(c => c.id !== lead.id && c.group !== lead.group) || picks.find(c => c.id !== lead.id) || CHARACTERS.find(c => ok(c) && c.id !== lead.id);
  const legend = (c, role) => ({ id: c.id, kind: "legend", who: c.id, name: c.name, role, look: lookOf(c), voice: c.voice, he: c.he, her: !!c.her, style: c.style });
  return [legend(lead, "Lead"), legend(rival, "Rival")];
}

// ---- the bible
export function biblePrompt(brief, cast) {
  const s = STYLES[brief.style];
  return `You write vertical short-drama series for Indian audiences (60-second episodes on Reels and Shorts) for brands.
Brand: ${brief.brand}. Product: ${brief.product}. About the brand: ${brief.about}. Audience: ${brief.audience || "general"}. ${brief.offer ? "Offer: " + brief.offer + "." : ""}
Genre and tone: ${s.label}: ${s.tone}. Language of the dialogue: ${LANGUAGES[brief.language]}.
The two leads are famous public-domain characters, dropped into a modern Indian story: ${cast.map(c => `${c.name} (${c.role}; ${c.look.slice(0, 160)})`).join("; ")}. Keep them in character.
Invent exactly two more characters who belong to the brand's world (for example the founder, a customer, a delivery rider, a rival shop owner): ordinary modern Indians, each with a name, a role, a one-line look (age, face, hair, clothes) and a voice.
The product is a hero prop: it appears naturally in most episodes and in the final episode it resolves the story. Never a hard sell, no prices or discounts that are not in the Offer, no health, medical or guaranteed-result claims, no competitor names.
Exactly ${brief.episodes} episodes. Every episode ends on a cliffhanger except the last, which pays everything off.
Reply with JSON only: {"title":"2 to 5 words","logline":"one sentence","characters":[{"name":"...","role":"...","look":"...","voice":"..."}],"locations":[{"name":"...","look":"one line"}],"episodes":[{"title":"2 to 5 words","synopsis":"two sentences","cliffhanger":"one sentence"}]}`;
}

const TEMPLATE_PEOPLE = [
  // In the order the template's episodes use them: the founder, then the customer to win over.
  { name: "Meera Kapoor", role: "The founder", look: "a determined Indian woman in her early thirties, hair in a low bun, kurta over jeans, small gold earrings", voice: "a warm, quick, confident voice" },
  { name: "Mrs Malhotra", role: "The toughest customer", look: "a sharp Indian woman in her sixties, silver bob, cotton saree, reading glasses on a chain", voice: "a crisp, unimpressed voice" },
  { name: "Raju", role: "The delivery rider", look: "a cheerful Indian man in his twenties, short curly hair, a bright rider's jacket and helmet under one arm", voice: "a bright, cheeky voice" }
];
// Whatever the model returns, the bible has the right shape and number of episodes.
export function normalizeBible(raw, brief, cast) {
  const s = STYLES[brief.style];
  const people = (Array.isArray(raw?.characters) ? raw.characters : []).map(c => ({ name: clean(c?.name, 40), role: clean(c?.role, 60), look: clean(c?.look, 300), voice: clean(c?.voice, 100) }))
    .filter(c => c.name && c.look && !cast.some(l => l.name.toLowerCase() === c.name.toLowerCase())).slice(0, 2);
  for (const t of TEMPLATE_PEOPLE) if (people.length < 2 && !people.some(p => p.name === t.name)) people.push({ ...t, role: t.role });
  const originals = people.map((p, i) => ({ id: "o" + (i + 1), kind: "original", name: p.name, role: p.role || "Supporting", look: p.look, voice: p.voice || "a natural voice", he: "the person", portrait: "" }));
  const locations = (Array.isArray(raw?.locations) ? raw.locations : []).map(l => ({ name: clean(l?.name, 50), look: clean(l?.look, 240) })).filter(l => l.name && l.look).slice(0, 5);
  if (locations.length < 2) locations.push({ name: `${brief.brand} shop`, look: "a small bright modern Indian store with wooden shelves and the product on display" }, { name: "Family home", look: "a lived-in Indian middle-class home, sofa, framed photos, warm evening light" });
  const story = (Array.isArray(raw?.episodes) ? raw.episodes : []).map(e => ({ title: clean(e?.title, 50), synopsis: clean(e?.synopsis, 400), cliffhanger: clean(e?.cliffhanger, 200) })).filter(e => e.title && e.synopsis);
  const [lead, rival] = cast, o = originals;
  const fallback = [
    { title: "The Arrival", synopsis: `${lead.name} turns up at ${brief.brand}, where ${o[0].name} is one bad week from closing. ${rival.name} arrives too, with an offer that sounds too good.`, cliffhanger: `${rival.name} reveals a secret about ${o[0].name}'s first ${brief.product}.` },
    { title: "The Test", synopsis: `${o[1].name} is the customer nobody can please. ${lead.name} bets everything that the ${brief.product} will win her over.`, cliffhanger: `The batch meant for ${o[1].name} goes missing.` },
    { title: "The Betrayal", synopsis: `${lead.name} follows the clues to ${rival.name}. But ${rival.name} has a reason nobody saw coming.`, cliffhanger: `${o[0].name} has to choose who to trust.` },
    { title: "The Gamble", synopsis: `Everything rides on one launch day. ${rival.name} and ${lead.name} are forced to work together.`, cliffhanger: `On launch morning the shop's shutter will not open.` },
    { title: "The Last Sip", synopsis: `With the whole street watching, the ${brief.product} gets its moment, and ${o[1].name} finally gives her verdict.`, cliffhanger: "" },
    { title: "The Rumour", synopsis: `A rumour about ${brief.brand} spreads through the neighbourhood overnight. ${lead.name} hunts for where it began.`, cliffhanger: `The rumour leads back to someone inside the shop.` },
    { title: "The Rival's Move", synopsis: `${rival.name} opens a stall across the road. ${o[1].name} is seen there.`, cliffhanger: `${o[0].name} finds a note in ${rival.name}'s handwriting.` },
    { title: "The Reveal", synopsis: `${lead.name} brings everyone together and lays out the truth, piece by piece.`, cliffhanger: "" }
  ];
  const eps = [];
  for (let i = 0; i < brief.episodes; i++) {
    const e = story[i] || fallback[Math.min(i, fallback.length - 1)];
    // Every episode but the last ends on a hook, even when the writer forgot one.
    eps.push({ ...e, cliffhanger: e.cliffhanger || fallback[Math.min(i, fallback.length - 1)].cliffhanger || "And then the lights go out." });
  }
  eps[eps.length - 1] = { ...eps[eps.length - 1], cliffhanger: "" };
  return {
    title: clean(raw?.title, 50) || `${lead.name.split(" ").pop()} & the ${brief.brand} Secret`.slice(0, 50),
    logline: clean(raw?.logline, 240) || `${lead.name} and ${rival.name} collide in the world of ${brief.brand}, and only the ${brief.product} can settle it.`,
    style: brief.style, language: brief.language,
    cast: [...cast, ...originals], locations: locations.map((l, i) => ({ id: "l" + (i + 1), ...l, still: "" })),
    episodes: eps.map((e, i) => ({ n: i + 1, ...e, status: "outline", shots: [], reel: "" }))
  };
}

// ---- one episode's shots
export function episodePrompt(d, n) {
  const e = d.bible.episodes[n - 1], s = STYLES[d.bible.style];
  const cast = d.bible.cast.map(c => `${c.id}: ${c.name} (${c.role}${c.kind === "legend" ? ", speaks in character" : ""})`).join("; ");
  const prev = n > 1 ? d.bible.episodes[n - 2] : null;
  return `Write the shot list for episode ${n} of the vertical short drama "${d.bible.title}" (${s.label}: ${s.tone}). Series: ${d.bible.logline}
${prev ? `Last episode ended: ${prev.cliffhanger || prev.synopsis}` : "This is the first episode: hook the viewer in the first shot."}
This episode: "${e.title}". ${e.synopsis} ${e.cliffhanger ? "It must end on this cliffhanger: " + e.cliffhanger : "It is the finale: pay everything off."}
Cast (use these ids): ${cast}. Locations: ${d.bible.locations.map(l => l.name).join("; ")}. The brand's product, ${d.brief.product} by ${d.brief.brand}, appears in at least one shot.
Exactly ${DEFAULT_SHOTS} shots, each about 4 seconds. Each shot: "speaker" (a cast id who speaks), "with" (at most one other cast id in frame, or ""), "location" (one of the locations), "camera" (framing and move, short), "action" (what we see, one sentence), "line" (what the speaker says, 4 to 14 words, ${LANGUAGES[d.bible.language]}), "product" (true if the product is in frame).
Rules: the first shot is a hook; lines are spoken by the speaker only; no narration; no smoking, alcohol, weapons or blood; no medical claims.
Reply with JSON only: {"shots":[{"speaker":"","with":"","location":"","camera":"","action":"","line":"","product":false}]}`;
}
export function normalizeShots(raw, d, n, count = DEFAULT_SHOTS) {
  const ids = new Set(d.bible.cast.map(c => c.id)), locs = d.bible.locations.map(l => l.name);
  const pick = v => ids.has(clean(v, 20)) ? clean(v, 20) : "";
  const shots = (Array.isArray(raw?.shots) ? raw.shots : []).map(s => ({
    speaker: pick(s?.speaker) || d.bible.cast[0].id, with: pick(s?.with), location: locs.find(l => l.toLowerCase() === clean(s?.location, 50).toLowerCase()) || locs[0],
    camera: clean(s?.camera, 120) || "medium close-up", action: clean(s?.action, 220), line: clean(s?.line, 140), product: !!s?.product
  })).filter(s => s.action && s.line.split(" ").length >= 3).map(s => ({ ...s, with: s.with === s.speaker ? "" : s.with })).slice(0, MAX_SHOTS);
  const e = d.bible.episodes[n - 1], [lead, rival, o1, o2] = d.bible.cast;
  const P = d.brief.product;
  const fallback = [
    { speaker: lead.id, with: "", camera: "slow push-in to a close-up", action: "turns sharply toward the camera, eyes narrowing", line: n === 1 ? "Something in this shop is not what it seems." : "We are not finished. Not even close." },
    { speaker: o1?.id || lead.id, with: lead.id, camera: "two-shot, medium", action: "steps between them, worried", line: `Without the ${P}, we close by Friday.` },
    { speaker: rival.id, with: "", camera: "low angle, slow push-in", action: "smiles, holding all the cards", line: "Then sell to me. Before the street hears." },
    { speaker: lead.id, with: rival.id, camera: "over-the-shoulder close-up", action: "studies the rival without blinking", line: "You came here for something else. I can see it." },
    { speaker: o2?.id || o1?.id || lead.id, with: "", camera: "medium shot, the product in hand", action: `turns the ${P} over in her hands, suspicious`, line: "Fine. Convince me. One chance.", product: true },
    { speaker: lead.id, with: o2?.id || "", camera: "close-up on hands, then face", action: `offers the ${P} with total confidence`, line: `Try it. Then tell me I'm wrong.`, product: true },
    { speaker: o1?.id || lead.id, with: "", camera: "close-up, a gasp", action: "freezes, staring at something off-screen", line: "Wait. Where is it? It was right here." },
    { speaker: rival.id, with: "", camera: "slow push-in, a sly smile", action: "turns away into shadow", line: e.cliffhanger ? "You will find out soon enough." : "Fine. You win. This time." }
  ];
  while (shots.length < Math.min(count, DEFAULT_SHOTS)) { const f = fallback[shots.length]; shots.push({ ...f, location: locs[0], product: !!f.product }); }
  if (!shots.some(s => s.product)) shots[Math.min(4, shots.length - 1)].product = true;
  return shots;
}

// ---- prompts for the models: never a famous name, always the reference picture
const person = (d, id) => d.bible.cast.find(c => c.id === id);
export function refsFor(d, shot) {
  // Who is in frame, speaker first; each person with a picture becomes <Picture n>.
  const people = [person(d, shot.speaker), shot.with ? person(d, shot.with) : null].filter(Boolean);
  return people.filter(p => p.kind === "legend" || p.portrait).slice(0, 2);
}
function describe(p, pic) {
  if (!p) return "a person";
  const he = p.kind === "legend" ? (BY_ID[p.who]?.he || "the character") : "the person";
  return pic ? `${he} from <Picture ${pic}>` : `${p.look ? clean(p.look, 160) : "a person"}`;
}
export function dramaShotPrompt(d, shot, { hasProduct = false } = {}) {
  const s = STYLES[d.bible.style], refs = refsFor(d, shot);
  const pic = p => { const i = refs.findIndex(r => r.id === p?.id); return i < 0 ? 0 : i + 1; };
  const sp = person(d, shot.speaker), other = shot.with ? person(d, shot.with) : null;
  const loc = d.bible.locations.find(l => l.name === shot.location) || d.bible.locations[0];
  const spWho = describe(sp, pic(sp)), otWho = other ? describe(other, pic(other)) : "";
  let action = clean(shot.action, 220);
  for (const p of [sp, other].filter(Boolean)) if (p.kind === "legend") action = unnamed(action, BY_ID[p.who] || p, p === sp ? spWho : otWho);
  const prodPic = refs.length + 1;
  const looks = refs.map((p, i) => `<Picture ${i + 1}> shows ${p.kind === "legend" ? "the character" : "the person"}: keep that exact face, hair and outfit${p.kind === "legend" ? ` and art style; ${clean(p.look, 200)}` : ""}.`).join(" ");
  return `Vertical 9:16 ${s.look}. ${clean(shot.camera, 120)}. In ${loc ? clean(loc.name + ", " + loc.look, 220) : "the scene"}: ${spWho}${other ? ` and ${otWho}` : ""}. ${spWho.charAt(0).toUpperCase() + spWho.slice(1)} ${action.charAt(0).toLowerCase() + action.slice(1)}${/[.!?]$/.test(action) ? "" : "."} ` +
    `Keep exactly the framing described; ${spWho}'s face is clearly visible to the camera, not turned away. ${looks} Original faces, not any real actor.${shot.product ? (hasProduct ? ` The ${clean(d.brief.product, 60)} from <Picture ${prodPic}> is clearly visible with its real shape, colours and label.` : ` The ${clean(d.brief.brand, 40)} ${clean(d.brief.product, 60)} is clearly visible.`) : ""} ` +
    `Realistic motion, natural hands, no on-screen text, no subtitles, no logos.\n\nAudio: ${spWho} says in ${clean(sp?.voice || "a natural voice", 100)}, "${clean(shot.line, 140).replace(/"/g, "'")}" Quiet room tone, no music.`;
}
export function portraitPrompt(d, c) {
  // A reference picture: one person, nothing behind them, so nobody else leaks into the shots it guides.
  return `Head-and-shoulders casting portrait of one person alone, looking into the camera: ${clean(c.look, 300)}. Plain neutral grey studio backdrop, soft even light, nobody else in frame. Photoreal, natural skin, an original face, not any real actor or celebrity. No text, no watermark.`;
}
export function locationPrompt(d, l) {
  return `Vertical establishing shot, no people: ${clean(l.name, 60)}, ${clean(l.look, 240)}. ${STYLES[d.bible.style].look}. Cinematic film still, no text, no watermark.`;
}

// ---- assembly: cut each clip to its speech, subtitles, a title card, a "to be continued" card
function run(args, cwd) {
  return new Promise((res, rej) => {
    const p = spawn(FFMPEG, args, { cwd, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", x => { err = (err + x).slice(-20000); });
    p.on("error", rej);
    p.on("exit", c => c === 0 ? res(err) : rej(new Error("ffmpeg failed: " + err.slice(-600))));
  });
}
// Subtitle lines of at most ~34 characters, timed across the spoken part.
export function subtitleLines(line, start, end, width = 34) {
  const words = clean(line, 200).split(" ").filter(Boolean), out = [];
  let cur = "";
  for (const w of words) { if ((cur + " " + w).trim().length > width && cur) { out.push(cur); cur = w; } else cur = (cur + " " + w).trim(); }
  if (cur) out.push(cur);
  const groups = [];
  for (let i = 0; i < out.length; i += 2) groups.push(out.slice(i, i + 2).join("\n"));
  const total = groups.reduce((n, g) => n + g.length, 0) || 1, span = Math.max(0.8, end - start);
  let t = start;
  return groups.map(g => { const dlen = span * g.length / total; const o = { text: g, from: +t.toFixed(2), to: +(t + dlen).toFixed(2) }; t += dlen; return o; });
}

// spec: {title, n, episodeTitle, next, shots:[{prompt, refs(Buffer[]), line}], madeWith, label, seed}
export async function renderEpisode(spec, dirs, onProgress = () => {}, opts = {}) {
  for (const x of [dirs.clips, dirs.out, dirs.tmp]) fs.mkdirSync(x, { recursive: true });
  const refsOf = s => s.refs.map(b => ({ buf: b, hash: key(b.toString("base64")) }));
  const outKey = key({ ...spec, shots: spec.shots.map(s => ({ prompt: s.prompt, line: s.line, refs: refsOf(s).map(r => r.hash) })), kind: "drama", v: 1 });
  const outFile = path.join(dirs.out, outKey + ".mp4");
  if (fs.existsSync(outFile) && fs.existsSync(outFile + ".json")) return { key: outKey, file: outFile, cached: true, ...JSON.parse(fs.readFileSync(outFile + ".json", "utf8")) };
  const shoot = opts.clip || renderClip, files = [];
  for (let i = 0; i < spec.shots.length; i++) {
    onProgress(i, spec.shots.length);
    files.push(await shoot({ prompt: spec.shots[i].prompt, refs: refsOf(spec.shots[i]), seed: 5300 + i * 41 + (spec.seed || 0) }, dirs));
  }
  onProgress(spec.shots.length, spec.shots.length);
  return assemble(spec, files, outKey, dirs, opts);
}

async function assemble(spec, files, outKey, dirs, opts) {
  const job = path.join(dirs.tmp, "drama-" + outKey);
  fs.mkdirSync(job, { recursive: true });
  fs.copyFileSync(fontFile("caption"), path.join(job, "cap.ttf"));
  fs.copyFileSync(fontFile("small"), path.join(job, "small.ttf"));
  // 720×1280 by default; 1080×1920 (the platform standard) when the clips are sharp enough to carry it.
  const W = spec.size?.w || 720, H = spec.size?.h || 1280, k = W / 720, END = 2.6, spanOf = opts.speechSpan || speechSpan;
  const fs_ = n => Math.round(n * k);
  const parts = [];
  for (let i = 0; i < files.length; i++) {
    fs.copyFileSync(files[i], path.join(job, `c${i}.mp4`));
    const s = await spanOf(`c${i}.mp4`, job);
    const w = trimWindow(s, s.duration ?? CLIP_SECONDS, i === 0);
    parts.push({ ...w, subs: subtitleLines(spec.shots[i].line, Math.max(0, s.start - w.a), Math.min(w.b - 0.25, s.end) - w.a) });
  }
  const body = parts.reduce((n, p) => n + (p.b - p.a), 0), total = body + END;
  const args = ["-y", "-hide_banner", "-loglevel", "error"], f = [];
  parts.forEach((p, i) => {
    args.push("-i", `c${i}.mp4`);
    let v = `[${i}:v]trim=${p.a}:${p.b},setpts=PTS-STARTPTS,scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},fps=24,setsar=1,format=yuv420p`;
    p.subs.forEach((c, k) => {
      fs.writeFileSync(path.join(job, `s${i}_${k}.txt`), c.text);
      v += `,drawtext=fontfile=small.ttf:textfile=s${i}_${k}.txt:expansion=none:fontsize=${fs_(34)}:line_spacing=${fs_(8)}:fontcolor=white:borderw=${fs_(3)}:bordercolor=black@0.85:x=(w-text_w)/2:y=h*0.74:enable='between(t\\,${c.from}\\,${c.to})'`;
    });
    if (i === 0) {
      fs.writeFileSync(path.join(job, "ep.txt"), `EPISODE ${spec.n}`);
      fs.writeFileSync(path.join(job, "eptitle.txt"), clean(spec.episodeTitle, 40).toUpperCase());
      v += `,drawtext=fontfile=small.ttf:textfile=ep.txt:expansion=none:fontsize=${fs_(24)}:fontcolor=white@0.9:x=(w-text_w)/2:y=h*0.20:enable='lt(t\\,2.2)'`;
      v += `,drawtext=fontfile=cap.ttf:textfile=eptitle.txt:expansion=none:fontsize=${fs_(48)}:fontcolor=white:borderw=${fs_(4)}:bordercolor=black@0.7:x=(w-text_w)/2:y=h*0.20+${fs_(36)}:enable='lt(t\\,2.2)'`;
    }
    f.push(v + `[v${i}]`);
    f.push(`[${i}:a]atrim=${p.a}:${p.b},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,afade=t=in:d=0.04,afade=t=out:st=${(p.b - p.a - 0.06).toFixed(2)}:d=0.06[a${i}]`);
  });
  fs.writeFileSync(path.join(job, "series.txt"), clean(spec.title, 40).toUpperCase());
  fs.writeFileSync(path.join(job, "tbc.txt"), spec.next ? "TO BE CONTINUED" : "THE END");
  fs.writeFileSync(path.join(job, "next.txt"), spec.next ? `Next: ${clean(spec.next, 44)}` : " ");
  fs.writeFileSync(path.join(job, "label.txt"), spec.label || "Video created using AI");
  if (spec.madeWith) fs.writeFileSync(path.join(job, "made.txt"), clean(spec.madeWith, 60));
  const T = body.toFixed(2);
  f.push(parts.map((_, i) => `[v${i}][a${i}]`).join("") + `concat=n=${parts.length}:v=1:a=1[cv][ca]`);
  f.push(`[cv]tpad=stop_mode=clone:stop_duration=${END},drawbox=x=0:y=0:w=iw:h=ih:color=black@0.82:t=fill:enable='gte(t\\,${T})',` +
    `drawtext=fontfile=cap.ttf:textfile=tbc.txt:expansion=none:fontsize=${fs_(50)}:fontcolor=0xFFB21A:x=(w-text_w)/2:y=h*0.42:enable='gte(t\\,${T})',` +
    `drawtext=fontfile=small.ttf:textfile=series.txt:expansion=none:fontsize=${fs_(30)}:fontcolor=white:x=(w-text_w)/2:y=h*0.50:enable='gte(t\\,${T})',` +
    `drawtext=fontfile=small.ttf:textfile=next.txt:expansion=none:fontsize=${fs_(26)}:fontcolor=white@0.85:x=(w-text_w)/2:y=h*0.56:enable='gte(t\\,${T})',` +
    (spec.madeWith ? `drawtext=fontfile=small.ttf:textfile=made.txt:expansion=none:fontsize=${fs_(22)}:fontcolor=white@0.8:x=(w-text_w)/2:y=h*0.66:enable='gte(t\\,${T})',` : "") +
    `drawtext=fontfile=small.ttf:textfile=label.txt:expansion=none:fontsize=${fs_(20)}:fontcolor=white@0.8:borderw=${fs_(2)}:bordercolor=black@0.6:x=(w-text_w)/2:y=h*0.145[vout]`);
  f.push(`[ca]apad=whole_dur=${total.toFixed(2)},loudnorm=I=-16:TP=-1.5:LRA=11,afade=t=out:st=${(total - 0.6).toFixed(2)}:d=0.6,atrim=0:${total.toFixed(2)}[aout]`);
  fs.writeFileSync(path.join(job, "graph.txt"), f.join(";\n"));
  args.push("-/filter_complex", "graph.txt", "-map", "[vout]", "-map", "[aout]", "-t", total.toFixed(2),
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-maxrate", W > 720 ? "6000k" : "3000k", "-bufsize", W > 720 ? "12000k" : "6000k", "-g", "48", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart", "out.mp4");
  await run(args, job);
  const at = String(Math.min(2.6, body / 3));
  await run(["-y", "-hide_banner", "-loglevel", "error", "-ss", at, "-i", "out.mp4", "-frames:v", "1", "-vf", "scale=540:-2", "-c:v", "libwebp", "-quality", "72", "poster.webp"], job);
  await run(["-y", "-hide_banner", "-loglevel", "error", "-ss", at, "-i", "out.mp4", "-frames:v", "1", "-q:v", "3", "poster.jpg"], job);
  const outFile = path.join(dirs.out, outKey + ".mp4");
  fs.renameSync(path.join(job, "poster.jpg"), path.join(dirs.out, outKey + ".jpg"));
  fs.renameSync(path.join(job, "poster.webp"), path.join(dirs.out, outKey + ".webp"));
  fs.renameSync(path.join(job, "out.mp4"), outFile);
  const meta = { seconds: +total.toFixed(1), poster: outKey + ".webp" };
  fs.writeFileSync(outFile + ".json", JSON.stringify(meta));
  try { fs.rmSync(job, { recursive: true, force: true }); } catch {}
  return { key: outKey, file: outFile, ...meta };
}

export const publicOptions = () => ({ styles: Object.fromEntries(Object.entries(STYLES).map(([k, v]) => [k, v.label])), languages: Object.fromEntries(Object.entries(LANGUAGES).map(([k, v]) => [k, v.split(" (")[0]])), episodes: EPISODE_COUNTS, shots: DEFAULT_SHOTS });
