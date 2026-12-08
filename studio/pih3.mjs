// pi-H3 as the clip renderer: MiniMax H3 with the pi-Flow 2-step adapter (LakonLab), run in a second ComfyUI
// (0.46, C:\comfyui\pih3, port 8189) beside the shared one on 8188. Same contract as reels.clip and freevideo.clip:
// clip({prompt, refs:[{buf, hash}], seed}, dirs) -> path of an mp4, cached by everything that shapes it.
//
// Chosen on 27 Nov 2026 (owner's call): a 5 s clip takes about 63 s once the models are loaded (241 s for the
// first, cold), against ~5.9 min on FreeVideo. Graph from C:\comfyui\pih3\pih3_batch.py, with the reference
// node Kirdaar needs (character art and product photo as <Picture n>).
//
// One GPU, 8 GB: pi-H3 must not hold the GPU while the shared ComfyUI (8188) or FreeVideo runs (spark-pc froze
// on 24 Nov when heavy jobs overlapped). Before each clip this waits until 8188 is idle and no FreeVideo runs,
// then unloads 8188's models; release() unloads pi-H3's, and comfy.mjs calls it before its own jobs.
//   ROSTER_VIDEO_ENGINE=pih3   turn it on for drama, edits and ads
//   PIH3_URL  PIH3_ROOT  PIH3_PYTHON  PIH3_STEPS (2 or 4)
import { spawn, execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { key } from "./reels.mjs";
import { withGpu } from "./gpulock.mjs";
import { gpuOff } from "./playonly.mjs";

export const enabled = () => (process.env.ROSTER_VIDEO_ENGINE || "").toLowerCase() === "pih3";
const SIDE = () => (process.env.PIH3_URL || "http://127.0.0.1:8189").replace(/\/$/, "");
const SHARED = () => (process.env.COMFY_URL || "http://127.0.0.1:8188").replace(/\/$/, "");
const ROOT = () => process.env.PIH3_ROOT || "C:\\comfyui\\pih3";
const PY = () => process.env.PIH3_PYTHON || "C:\\comfyui\\ComfyUI_windows_portable_nvidia\\ComfyUI_windows_portable\\python_embeded\\python.exe";
const STEPS = () => (Number(process.env.PIH3_STEPS) === 4 ? 4 : 2);
export const SIZE = { width: 768, height: 1344, seconds: 5 };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function json(url, body, timeoutMs = 30000) {
  const r = await fetch(url, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const t = await r.text();
  let j = {}; try { j = t ? JSON.parse(t) : {}; } catch {}
  if (!r.ok) throw Object.assign(new Error(`${url} ${r.status}: ${t.slice(0, 400)}`), { status: r.status, body: j });
  return j;
}
export const frames = seconds => { const n = Math.max(5, Math.round(seconds * 24)); return n + ((5 - (n % 17)) % 17 + 17) % 17; };

// Fills every input the graph leaves out with the node's default, as pih3_batch.py does: ComfyUI 0.46 nodes
// (SaveVideo, BlockSparseAttention) refuse a prompt that omits them.
export function withDefaults(info, cls, given) {
  const spec = info[cls]?.input || {}, out = { ...given };
  for (const sect of ["required", "optional"]) for (const [name, v] of Object.entries(spec[sect] || {})) {
    if (name in out) continue;
    const t = v[0], o = v.length > 1 && v[1] && typeof v[1] === "object" ? v[1] : {};
    if ("default" in o) out[name] = o.default;
    else if (sect === "required" && Array.isArray(t) && t.length) out[name] = t[0];
    else if (sect === "required" && t === "COMBO" && o.options?.length) out[name] = o.options[0];
  }
  return out;
}

// The graph: the int8 H3, the 2-step adapter, sparse attention, the pi-Flow scheduler, references, DWD decode.
export function graph({ prompt, refNames = [], unet = process.env.PIH3_UNET || "", seed = 11, steps = STEPS(), width = SIZE.width, height = SIZE.height, seconds = SIZE.seconds, prefix = "castly/clip" }, info = null) {
  const g = {
    // Always the reference-to-video base (ref2va), with or without pictures: loading a second 19.5 GB base for
    // a clip without references ran spark-pc out of RAM and crashed the side ComfyUI (27 Nov, 01:58).
    "1": ["UNETLoader", { unet_name: unet || "minimax_h3_ref2va_pruned_int8_convrot.safetensors", weight_dtype: "default" }],
    "2": ["Load LakonLab Adapter", { model: ["1", 0], adapter_name: `pi_h3_${steps}step_dwd_adapter_int8_convrot.safetensors`, adapter_strength: 1.0 }],
    "19": ["MiniMaxH3SigmaShift", { model: ["2", 0], shift_video: 12.0, shift_audio: 3.0 }],
    "20": ["BlockSparseAttention", { model: ["19", 0], selection: "sol-attn", "selection.tau": 1.0, start_percent: 0.0, end_percent: 1.0, dense_blocks: "0, 1", min_tokens: 12288, extra_tokens: 0, sink_conditioning: "exact_kv_and_rows", verbose: false }],
    "3": ["CLIPLoader", { clip_name: "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors", type: "minimax", device: "default" }],
    "4": ["VAELoader", { vae_name: "minimax_h3_video_vae_fp16.safetensors" }],
    "5": ["VAELoader", { vae_name: "minimax_h3_audio_vae_fp32.safetensors" }],
    "6": ["MiniMaxH3ReferenceToVideo", { clip: ["3", 0], vae: ["4", 0], audio_vae: ["5", 0], prompt, width, height, length: frames(seconds), ref_image_size: "match" }],
    "7": ["KSamplerSelect", { sampler_name: "euler" }],
    "8": ["pi-Flow Scheduler", { model: ["20", 0], steps, min_raw_t: 0.0, max_raw_t: steps === 2 ? 0.93 : 0.96, final_step_size_scale: 0.6 }],
    "9": ["BasicGuider", { model: ["20", 0], conditioning: ["6", 0] }],
    "10": ["RandomNoise", { noise_seed: seed }],
    "11": ["SamplerCustomAdvanced", { noise: ["10", 0], guider: ["9", 0], sampler: ["7", 0], sigmas: ["8", 0], latent_image: ["6", 1] }],
    "12": ["DWD Decode", { samples: ["11", 0] }],
    "13": ["VAEDecodeAudio", { samples: ["11", 0], vae: ["5", 0] }],
    "14": ["CreateVideo", { images: ["12", 0], audio: ["13", 0], fps: 24.0 }],
    "15": ["SaveVideo", { video: ["14", 0], filename_prefix: prefix, format: "auto", "format.codec": "auto", codec: "auto" }]
  };
  refNames.slice(0, 9).forEach((name, i) => {
    g["30" + i] = ["LoadImage", { image: name }];
    g["6"][1]["ref_images.ref_image_" + (i + 1)] = ["30" + i, 0];
  });
  return Object.fromEntries(Object.entries(g).map(([k, [c, inputs]]) => [k, { class_type: c, inputs: info ? withDefaults(info, c, inputs) : inputs }]));
}

// ---- the side ComfyUI
let info = null, starting = null;
async function up() { try { await json(SIDE() + "/system_stats", undefined, 5000); return true; } catch { return false; } }
export async function ensureUp(opts = {}) {
  gpuOff();
  if (await up()) return;
  if (opts.noStart) throw new Error("pi-H3 ComfyUI is not running");
  starting ||= (async () => {
    const log = fs.openSync(path.join(ROOT(), "comfy8189-castly.log"), "a");
    const p = spawn(PY(), ["-s", path.join(ROOT(), "launch_pih3.py"), "--listen", "127.0.0.1", "--port", "8189", "--output-directory", path.join(ROOT(), "output")],
      { cwd: ROOT(), detached: true, stdio: ["ignore", log, log], windowsHide: true });
    p.unref();
    for (let i = 0; i < 180; i++) { await sleep(2000); if (await up()) { info = null; return; } }
    throw new Error("pi-H3 ComfyUI did not start; see comfy8189-castly.log");
  })().finally(() => { starting = null; });
  return starting;
}

// Waits until pi-H3 has nothing running or queued (it is not running at all, or its queue is empty).
export async function waitIdle({ maxMinutes = 30 } = {}) {
  for (let i = 0; i < maxMinutes * 12; i++) {
    let q; try { q = await json(SIDE() + "/queue", undefined, 5000); } catch { return; }
    if (!q.queue_running?.length && !q.queue_pending?.length) return;
    await sleep(5000);
  }
}

// Unloads pi-H3's models so the shared ComfyUI, Ollama or FreeVideo can have the GPU.
export async function release() { try { await json(SIDE() + "/free", { unload_models: true, free_memory: true }, 20000); } catch {} }

function freeVideoRunning() {
  if (process.platform !== "win32") return Promise.resolve(false);
  return new Promise(res => execFile("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object { $_.Name -ne 'powershell.exe' -and $_.CommandLine -match 'freevideo_engine|freevideo.cmd' } | Measure-Object | ForEach-Object Count"],
    { windowsHide: true, timeout: 30000 }, (e, out) => res(!e && String(out).trim() !== "" && String(out).trim() !== "0")));
}
async function sharedBusy() { try { const q = await json(SHARED() + "/queue", undefined, 5000); return !!(q.queue_running?.length || q.queue_pending?.length); } catch { return false; } }
async function waitTurn({ maxMinutes = 180 } = {}) {
  let released = false;
  for (let i = 0; i < maxMinutes * 6; i++) {
    if (!(await sharedBusy()) && !(await freeVideoRunning())) break;
    if (!released) { await release(); released = true; }
    await sleep(10000);
  }
  try { await json(SHARED() + "/free", { unload_models: true, free_memory: true }, 20000); } catch {}
}

async function uploadRef(buf, name) {
  const fd = new FormData();
  fd.append("image", new Blob([buf]), name);
  fd.append("overwrite", "true");
  const r = await fetch(SIDE() + "/upload/image", { method: "POST", body: fd, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error("pi-H3 upload failed: " + r.status);
  return (await r.json()).name;
}

async function runOnce({ prompt, refs, seed }, out, timeoutMs) {
  await ensureUp();
  info ||= await json(SIDE() + "/object_info", undefined, 120000);
  const names = [];
  for (const r of refs) names.push(await uploadRef(r.buf, "castly_" + r.hash + (r.buf[0] === 0x89 ? ".png" : ".jpg")));
  const { prompt_id } = await json(SIDE() + "/prompt", { prompt: graph({ prompt, refNames: names, seed, prefix: "castly/" + path.basename(out, ".mp4") }, info), client_id: "castly" });
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    await sleep(2000);
    let h; try { h = await json(SIDE() + "/history/" + prompt_id, undefined, 10000); } catch (e) { if (!(await up())) throw Object.assign(new Error("pi-H3 ComfyUI stopped mid-clip"), { restart: true }); continue; }
    const item = h[prompt_id];
    if (!item) continue;
    if (item.status?.status_str === "error") {
      const err = (item.status.messages || []).find(m => m[0] === "execution_error");
      throw new Error("pi-H3 failed: " + (err ? err[1].exception_message : JSON.stringify(item.status).slice(0, 400)));
    }
    const file = Object.values(item.outputs || {}).flatMap(o => ["videos", "images", "gifs"].flatMap(k => o[k] || []))[0];
    if (file) {
      const q = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder || "", type: file.type || "output" });
      const r = await fetch(SIDE() + "/view?" + q, { signal: AbortSignal.timeout(120000) });
      if (!r.ok) throw new Error("pi-H3 output fetch failed: " + r.status);
      fs.writeFileSync(out + ".part", Buffer.from(await r.arrayBuffer()));
      fs.renameSync(out + ".part", out);
      return out;
    }
    if (item.status?.completed) throw new Error("pi-H3 finished without a video");
  }
  throw new Error("pi-H3 clip timed out");
}

// One shot -> one clip, cached by prompt, references, seed, size, steps and engine.
export async function clip({ prompt, refs = [], seed }, dirs, opts = {}) {
  gpuOff();
  const k = key({ prompt, refs: refs.map(r => r.hash), seed, engine: "pih3", size: SIZE, steps: STEPS(), v: 1 });
  const out = path.join(dirs.clips, "ph-" + k + ".mp4");
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(dirs.clips, { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      return await (opts.lock || withGpu)("pih3", async () => { await (opts.idle || waitTurn)(); return (opts.run || runOnce)({ prompt, refs, seed }, out, opts.timeoutMs || 20 * 60e3); });
    }
    catch (e) {
      // Another job (the owner's own pi-H3 batches) may stop the side ComfyUI under us: start it again once.
      if (!e.restart || attempt >= 2) throw e;
    }
  }
}

// For renderReel's opts.shoot: the shots one after another on pi-H3.
export async function shoot(shots, dirs, onProgress = () => {}) {
  gpuOff();
  const files = [];
  for (let i = 0; i < shots.length; i++) { onProgress(i, shots.length); files.push(await clip(shots[i], dirs)); }
  onProgress(shots.length, shots.length);
  return files;
}
