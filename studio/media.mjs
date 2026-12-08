// Turns an ad (shots, captions, voice-over lines) into a finished 9:16 MP4:
// character voice from Kokoro, an instrumental bed from ACE-Step, cut and mixed by ffmpeg.
// Everything runs on this machine. One render at a time.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { music } from "./comfy.mjs";
import { CHARACTERS } from "./characters.mjs";

const CFG = {
  python: process.env.KOKORO_PY || "C:\\fourth-estate\\.venv-tts\\Scripts\\python.exe",
  voices: process.env.KOKORO_DIR || "C:\\fourth-estate\\voices",
  ffmpeg: process.env.FFMPEG || "ffmpeg",
  font: process.env.ROSTER_FONT || "C:\\Windows\\Fonts\\impact.ttf",
  smallFont: process.env.ROSTER_FONT_SMALL || "C:\\Windows\\Fonts\\arialbd.ttf"
};
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

// Who sounds like what. Blends are "voice:weight+voice:weight"; pitch is in semitones.
export const VOICES = { ...Object.fromEntries(CHARACTERS.map(c => [c.id, c.tts])), holdout: { voice: "af_heart", lang: "en-us", speed: 1.0, pitch: 0 } };
export const MUSIC = { ...Object.fromEntries(CHARACTERS.map(c => [c.id, c.music])), holdout: { tags: "modern upbeat pop advert bed, clean electric guitar, claps, bright synth, instrumental, no vocals", bpm: 118, key: "C major" } };

// ---- Kokoro: one long-lived worker, one request at a time
let worker = null, ready = null, pending = new Map(), nextId = 1, buf = "";
function startWorker() {
  if (worker) return ready;
  const p = spawn(CFG.python, ["-I", path.join(HERE, "tts", "kokoro_worker.py"), CFG.voices], { stdio: ["pipe", "pipe", "pipe"] });
  worker = p;
  ready = new Promise((res, rej) => {
    const fail = e => { worker = null; rej(e); for (const [, w] of pending) w.rej(e); pending.clear(); };
    p.on("error", fail);
    p.on("exit", code => fail(new Error("speech worker stopped (" + code + ")")));
    p.stderr.on("data", () => {});
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", chunk => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.ready) { res(m.voices || []); continue; }
        const w = pending.get(m.id); if (!w) continue;
        pending.delete(m.id);
        m.error ? w.rej(new Error("speech: " + m.error)) : w.res(m.seconds);
      }
    });
  });
  return ready;
}
async function speak(text, v, out) {
  await startWorker();
  const id = nextId++;
  const done = new Promise((res, rej) => pending.set(id, { res, rej }));
  worker.stdin.write(JSON.stringify({ id, text, voice: v.voice, lang: v.lang, speed: v.speed, out: out.replace(/\\/g, "/") }) + "\n");
  return done;
}

function run(cmd, args, cwd) {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args, { cwd, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", d => { err = (err + d).slice(-3000); });
    p.on("error", rej);
    p.on("exit", code => code === 0 ? res() : rej(new Error(cmd + " failed: " + err.slice(-700))));
  });
}

export function wrapCaption(text, max = 17) {
  const words = String(text || "").toUpperCase().replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines = []; let cur = "";
  for (const w of words) { if (cur && (cur + " " + w).length > max) { lines.push(cur); cur = w; } else cur = cur ? cur + " " + w : w; }
  if (cur) lines.push(cur);
  return lines.slice(0, 5);
}
export function beatSeconds(voSeconds, caption, wps = 2.5) {
  const words = String(caption || "").split(/\s+/).filter(Boolean).length;
  return Math.round(Math.max((voSeconds || 0) + 0.55, words / wps + 0.7, 1.8) * 100) / 100;
}

let chain = Promise.resolve();
export function render(ad, dirs) {
  const job = chain.then(() => renderOnce(ad, dirs));
  chain = job.catch(() => {});
  return job;
}

// ad: { who, musicSeed, big, beats:[{file, caption, vo}], label }   dirs: { out, tmp }
async function renderOnce(ad, dirs) {
  const key = crypto.createHash("sha1").update(JSON.stringify(ad)).digest("hex").slice(0, 20);
  const outFile = path.join(dirs.out, key + ".mp4");
  const metaFile = path.join(dirs.out, key + ".json");
  if (fs.existsSync(outFile) && fs.existsSync(metaFile)) return { key, ...JSON.parse(fs.readFileSync(metaFile, "utf8")), cached: true };
  const job = path.join(dirs.tmp, key);
  fs.mkdirSync(job, { recursive: true });
  fs.copyFileSync(CFG.font, path.join(job, "font.ttf"));
  fs.copyFileSync(CFG.smallFont, path.join(job, "small.ttf"));
  const v = VOICES[ad.who] || VOICES.holdout, m = MUSIC[ad.who] || MUSIC.holdout;
  const wps = ad.big ? 2 : 2.5;

  // 1. voice
  const beats = [];
  for (let i = 0; i < ad.beats.length; i++) {
    const b = ad.beats[i]; let vo = 0;
    if (b.vo && b.vo.trim()) vo = await speak(b.vo.trim(), v, path.join(job, `vo${i}.wav`));
    beats.push({ ...b, vo: vo, dur: beatSeconds(vo, b.caption, wps), hasVo: vo > 0 });
  }
  const total = beats.reduce((a, b) => a + b.dur, 0);

  // 2. music, cached by preset so the same character keeps its theme
  const mKey = crypto.createHash("sha1").update(JSON.stringify([m, ad.musicSeed || 1])).digest("hex").slice(0, 16);
  const mFile = path.join(dirs.out, "music-" + mKey + ".mp3");
  if (!fs.existsSync(mFile)) fs.writeFileSync(mFile, await music({ ...m, seconds: 30, seed: ad.musicSeed || 1 }));
  fs.copyFileSync(mFile, path.join(job, "music.mp3"));

  // 3. picture: one slow move per shot, big caption, cut on the beat
  const W = 720, H = 1280, FPS = 30, size = ad.big ? 82 : 70, lh = Math.round(size * 1.12);
  const args = ["-y", "-hide_banner", "-loglevel", "error"];
  const filters = [];
  beats.forEach((b, i) => {
    fs.copyFileSync(b.file, path.join(job, `s${i}${path.extname(b.file)}`));
    args.push("-i", `s${i}${path.extname(b.file)}`);
    const n = Math.round(b.dur * FPS);
    const zin = i % 2 === 0, z = zin ? `1+0.10*on/${n}` : `1.10-0.10*on/${n}`;
    const px = ["iw/2-(iw/zoom/2)", `(iw-iw/zoom)*on/${n}*0.6`, "iw/2-(iw/zoom/2)", `(iw-iw/zoom)*(1-on/${n}*0.6)`][i % 4];
    let chain = `[${i}:v]scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},zoompan=z='${z}':x='${px}':y='ih/2-(ih/zoom/2)':d=${n}:s=${W}x${H}:fps=${FPS},setsar=1,format=yuv420p`;
    const lines = wrapCaption(b.caption, ad.big ? 15 : 17);
    const top = Math.round(H * 0.46 - (lines.length * lh) / 2);
    lines.forEach((ln, k) => {
      fs.writeFileSync(path.join(job, `c${i}_${k}.txt`), ln);
      chain += `,drawtext=fontfile=font.ttf:textfile=c${i}_${k}.txt:expansion=none:fontsize=${size}:fontcolor=white:borderw=6:bordercolor=black@0.9:x=(w-text_w)/2:y=${top + k * lh}+18*max(0\\,1-t/0.22):alpha='min(1\\,t/0.18)'`;
    });
    filters.push(chain + `[v${i}]`);
  });
  fs.writeFileSync(path.join(job, "label.txt"), ad.label || "AI-generated");
  filters.push(beats.map((_, i) => `[v${i}]`).join("") + `concat=n=${beats.length}:v=1:a=0,drawtext=fontfile=small.ttf:textfile=label.txt:expansion=none:fontsize=20:fontcolor=white@0.75:borderw=2:bordercolor=black@0.6:x=24:y=h-44[vout]`);

  // 4. sound: voice lines on their beats, music ducked under them
  let t = 0; const voLabels = [];
  const nv = beats.length;
  beats.forEach((b, i) => {
    if (b.hasVo) {
      args.push("-i", `vo${i}.wav`);
      const idx = nv + voLabels.length, r = Math.pow(2, (v.pitch || 0) / 12);
      const pitch = v.pitch ? `asetrate=${Math.round(24000 * r)},aresample=48000,atempo=${(1 / r).toFixed(4)},` : "aresample=48000,";
      const echo = v.echo ? ",aecho=0.8:0.5:55:0.22" : "";
      filters.push(`[${idx}:a]${pitch}highpass=f=70,acompressor=threshold=0.1:ratio=3:attack=5:release=120${echo},adelay=${Math.round((t + 0.2) * 1000)}:all=1[a${i}]`);
      voLabels.push(`[a${i}]`);
    }
    t += b.dur;
  });
  args.push("-i", "music.mp3");
  const mi = nv + voLabels.length;
  const fade = `afade=t=in:d=0.4,afade=t=out:st=${(total - 0.9).toFixed(2)}:d=0.9`;
  if (voLabels.length) {
    filters.push(`${voLabels.join("")}amix=inputs=${voLabels.length}:normalize=0,apad=whole_dur=${total.toFixed(2)},asplit=2[vo][voside]`);
    filters.push(`[${mi}:a]aresample=48000,atrim=0:${total.toFixed(2)},volume=0.5,${fade}[m0]`);
    filters.push(`[m0][voside]sidechaincompress=threshold=0.03:ratio=8:attack=15:release=350[m1]`);
    filters.push(`[vo][m1]amix=inputs=2:normalize=0,loudnorm=I=-15:TP=-1.5:LRA=11,atrim=0:${total.toFixed(2)}[aout]`);
  } else {
    filters.push(`[${mi}:a]aresample=48000,atrim=0:${total.toFixed(2)},${fade},loudnorm=I=-16:TP=-1.5[aout]`);
  }
  fs.writeFileSync(path.join(job, "graph.txt"), filters.join(";\n"));
  args.push("-/filter_complex", "graph.txt", "-map", "[vout]", "-map", "[aout]", "-t", total.toFixed(2),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart", "out.mp4");
  await run(CFG.ffmpeg, args, job);
  fs.copyFileSync(path.join(job, "out.mp4"), outFile);
  const meta = { seconds: Math.round(total * 10) / 10, beats: beats.map(b => b.dur) };
  fs.writeFileSync(metaFile, JSON.stringify(meta));
  try { fs.rmSync(job, { recursive: true, force: true }); } catch {}
  return { key, ...meta };
}
