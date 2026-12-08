// FreeVideo as the clip renderer: MiniMax H3 (VDN-H3) at 768×1344 with a learned two-pass refine, run as a
// separate process from the standalone install on spark-pc (C:\freevideo). Same contract as reels.clip:
// clip({prompt, refs:[{buf, hash}], seed}, dirs) -> path of an mp4, cached by everything that shapes it.
//
// Chosen on 24 Nov 2026 after a bake-off on the sample pilot: 8 of 8 faces and 7 of 8 outfits held, signs
// and packs legible, 2.6× the pixels of the ComfyUI graph, at ~5.9 min per 5 s shot instead of ~4.
// See docs/drama-quality-research.md.
//
// FreeVideo and ComfyUI must not hold the GPU at once (spark-pc froze on 24 Nov when heavy jobs overlapped):
// before each clip this waits until ComfyUI's queue is empty, then asks ComfyUI to unload its models.
//   ROSTER_VIDEO_ENGINE=freevideo   turn it on for drama and edits (default: comfy)
//   FREEVIDEO_ROOT                  default C:\freevideo
//   FREEVIDEO_CACHE                 the prepared text-encoder cache (default: the int8-convrot one)
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { key } from "./reels.mjs";
import { gpuOff } from "./playonly.mjs";

export const enabled = () => (process.env.ROSTER_VIDEO_ENGINE || "comfy").toLowerCase() === "freevideo";
const ROOT = () => process.env.FREEVIDEO_ROOT || "C:\\freevideo";
const CACHE = () => process.env.FREEVIDEO_CACHE || path.join(ROOT(), "prepared", "edge-da37681f5a1f7015", "int8-convrot", "cache");
const COMFY = () => (process.env.COMFY_URL || "http://127.0.0.1:8188").replace(/\/$/, "");
export const SIZE = { width: 768, height: 1344, seconds: 5 };
export const LOCKED = /already using this installation\/GPU lock/i;

// The command for one clip. Exported for tests.
export function args({ promptFile, mediaFile, out, seed }) {
  const a = ["generate", "--cache", CACHE(), "--prompt-file", promptFile, "--out", out, "--width", String(SIZE.width), "--height", String(SIZE.height), "--seconds", String(SIZE.seconds), "--seed", String(seed)];
  if (mediaFile) a.push("--media", mediaFile);
  return a;
}
export function media(refPaths) { return { version: 1, references: refPaths.map(p => ({ path: p, kind: "image" })) }; }

async function comfyIdle({ wait = ms => new Promise(r => setTimeout(r, ms)), maxMinutes = 120 } = {}) {
  for (let i = 0; i < maxMinutes; i++) {
    try {
      const q = await (await fetch(COMFY() + "/queue", { signal: AbortSignal.timeout(5000) })).json();
      if (!q.queue_running?.length && !q.queue_pending?.length) break;
    } catch { break; }                                    // ComfyUI not running: nothing to wait for
    await wait(60000);
  }
  try { await fetch(COMFY() + "/free", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(20000) }); } catch {}
}

function run(cmdArgs, cwd, logFile) {
  return new Promise((res, rej) => {
    const p = spawn("cmd.exe", ["/c", path.join(ROOT(), "freevideo.cmd"), ...cmdArgs], { cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let tail = "";
    const keep = d => { tail = (tail + d).slice(-8000); };
    p.stdout.on("data", keep); p.stderr.on("data", keep);
    p.on("error", rej);
    p.on("exit", code => { try { fs.writeFileSync(logFile, tail); } catch {} code === 0 ? res() : rej(new Error("freevideo failed: " + tail.slice(-600))); });
  });
}

// One shot → one clip, cached by prompt, references, seed, size and engine.
export async function clip({ prompt, refs, seed }, dirs, opts = {}) {
  gpuOff();
  const k = key({ prompt, refs: refs.map(r => r.hash), seed, engine: "freevideo", size: SIZE, v: 1 });
  const out = path.join(dirs.clips, "fv-" + k + ".mp4");
  if (fs.existsSync(out)) return out;
  const work = path.join(dirs.tmp, "fv-" + k);
  // An interrupted run (a stop, a reboot) leaves its half-made output behind, and FreeVideo will not start over it.
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const refPaths = refs.map((r, i) => {
    const ext = r.buf[0] === 0x89 ? ".png" : r.buf[0] === 0x52 ? ".webp" : ".jpg";
    const p = path.join(work, `ref${i}${ext}`);
    fs.writeFileSync(p, r.buf);
    return p;
  });
  const promptFile = path.join(work, "prompt.txt"), mediaFile = refPaths.length ? path.join(work, "media.json") : null;
  fs.writeFileSync(promptFile, prompt);
  if (mediaFile) fs.writeFileSync(mediaFile, JSON.stringify(media(refPaths)));
  const part = path.join(work, "out.mp4");
  // FreeVideo holds its own lock on the install and the GPU: when another FreeVideo job (series production,
  // a test) has it, wait and try again rather than fail the render.
  const wait = opts.wait || (ms => new Promise(r => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    await (opts.idle || comfyIdle)();
    try { await (opts.run || run)(args({ promptFile, mediaFile, out: part, seed }), ROOT(), path.join(work, "freevideo.log")); break; }
    catch (e) {
      if (!LOCKED.test(e.message) || attempt >= (opts.lockRetries ?? 240)) throw e;
      await wait(60000);
    }
  }
  if (!fs.existsSync(part)) throw new Error("freevideo made no file");
  fs.renameSync(part, out);
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
  return out;
}
