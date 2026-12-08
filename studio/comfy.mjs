// Image and music generation through the ComfyUI already running on this machine.
import * as ph from "./pih3.mjs";
import { withGpu } from "./gpulock.mjs";
import { gpuOff } from "./playonly.mjs";
// One job at a time across both kinds; callers queue. Returns a Buffer.
const COMFY = process.env.COMFY_URL || "http://127.0.0.1:8188";

// Z-Image Turbo, 8 steps. Fast; ignores negative prompts (cfg 1).
export function zImageGraph({ prompt, width = 832, height = 1216, seed = 1, prefix = "roster" }) {
  return {
    "1": { class_type: "UNETLoader", inputs: { unet_name: process.env.ZIMAGE_UNET || "z-image-turbo_fp8_scaled_e4m3fn_KJ.safetensors", weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: process.env.ZIMAGE_CLIP || "qwen_3_4b_fp8_mixed.safetensors", type: "lumina2", device: "default" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: process.env.ZIMAGE_VAE || "ae.safetensors" } },
    "4": { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: ["2", 0] } },
    "5": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["4", 0] } },
    "6": { class_type: "EmptySD3LatentImage", inputs: { width, height, batch_size: 1 } },
    "7": { class_type: "ModelSamplingAuraFlow", inputs: { model: ["1", 0], shift: 3 } },
    "8": { class_type: "KSampler", inputs: { model: ["7", 0], positive: ["4", 0], negative: ["5", 0], latent_image: ["6", 0], seed, steps: 8, cfg: 1, sampler_name: "res_multistep", scheduler: "simple", denoise: 1 } },
    "9": { class_type: "VAEDecode", inputs: { samples: ["8", 0], vae: ["3", 0] } },
    "10": { class_type: "SaveImage", inputs: { images: ["9", 0], filename_prefix: prefix } }
  };
}

// Juggernaut XL with a real negative prompt, for characters whose rules the turbo model cannot keep.
export function sdxlGraph({ prompt, negative = "", width = 832, height = 1216, seed = 1, prefix = "roster" }) {
  return {
    "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: process.env.SDXL_CKPT || "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors" } },
    "2": { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: ["1", 1] } },
    "3": { class_type: "CLIPTextEncode", inputs: { text: negative + ", text, watermark, deformed", clip: ["1", 1] } },
    "4": { class_type: "EmptyLatentImage", inputs: { width, height, batch_size: 1 } },
    "5": { class_type: "KSampler", inputs: { model: ["1", 0], positive: ["2", 0], negative: ["3", 0], latent_image: ["4", 0], seed, steps: 30, cfg: 5, sampler_name: "dpmpp_2m", scheduler: "karras", denoise: 1 } },
    "6": { class_type: "VAEDecode", inputs: { samples: ["5", 0], vae: ["1", 2] } },
    "7": { class_type: "SaveImage", inputs: { images: ["6", 0], filename_prefix: prefix } }
  };
}

// ACE-Step 1.5 turbo: an instrumental bed from style tags.
export function musicGraph({ tags, seconds = 20, bpm = 110, key = "C major", seed = 1, prefix = "roster_music" }) {
  return {
    "1": { class_type: "UNETLoader", inputs: { unet_name: process.env.ACE_UNET || "acestep_v1.5_turbo.safetensors", weight_dtype: "default" } },
    "2": { class_type: "DualCLIPLoader", inputs: { clip_name1: process.env.ACE_CLIP1 || "qwen_0.6b_ace15.safetensors", clip_name2: process.env.ACE_CLIP2 || "qwen_1.7b_ace15.safetensors", type: "ace", device: "default" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: process.env.ACE_VAE || "ace_1.5_vae.safetensors" } },
    "4": { class_type: "TextEncodeAceStepAudio1.5", inputs: { clip: ["2", 0], tags, lyrics: "[instrumental]", seed, bpm, duration: seconds, timesignature: "4", language: "en", keyscale: key, generate_audio_codes: true, cfg_scale: 2, temperature: 0.85, top_p: 0.9, top_k: 0, min_p: 0 } },
    "5": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["4", 0] } },
    "6": { class_type: "EmptyAceStep1.5LatentAudio", inputs: { seconds, batch_size: 1 } },
    "7": { class_type: "ModelSamplingAuraFlow", inputs: { model: ["1", 0], shift: 3 } },
    "8": { class_type: "KSampler", inputs: { model: ["7", 0], positive: ["4", 0], negative: ["5", 0], latent_image: ["6", 0], seed, steps: 8, cfg: 1, sampler_name: "euler", scheduler: "simple", denoise: 1 } },
    "9": { class_type: "VAEDecodeAudio", inputs: { samples: ["8", 0], vae: ["3", 0] } },
    "10": { class_type: "SaveAudioMP3", inputs: { audio: ["9", 0], filename_prefix: prefix, quality: "V0" } }
  };
}

// MiniMax H3 (FastH3 omni-reference, 8 steps): moving picture and its sound in one pass.
// refs are names returned by upload(); the prompt calls them <Picture 1>, <Picture 2>.
// About 5 minutes for 5 s at 480x832 on the RTX 5060.
export function h3Graph({ prompt, refs = [], width = 480, height = 832, frames = 124, steps = 8, seed = 1, prefix = "roster_h3/clip" }) {
  const g = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: process.env.H3_UNET || "fasth3_omniref_qad_nvfp4_comfy.safetensors", weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: process.env.H3_CLIP || "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors", type: "minimax", device: "default" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: "minimax_h3_video_vae_fp16.safetensors" } },
    "4": { class_type: "VAELoader", inputs: { vae_name: "minimax_h3_audio_vae_fp32.safetensors" } },
    "10": { class_type: "MiniMaxH3SigmaShift", inputs: { model: ["1", 0], shift_video: 12.0, shift_audio: 3.0 } },
    "11": { class_type: "BasicScheduler", inputs: { model: ["10", 0], scheduler: "simple", steps, denoise: 1.0 } },
    "12": { class_type: "RandomNoise", inputs: { noise_seed: seed } },
    "13": { class_type: "MiniMaxH3ReferenceToVideo", inputs: { clip: ["2", 0], vae: ["3", 0], audio_vae: ["4", 0], width, height, length: frames, ref_image_size: "match", prompt } },
    "14": { class_type: "BasicGuider", inputs: { model: ["10", 0], conditioning: ["13", 0] } },
    "15": { class_type: "KSamplerSelect", inputs: { sampler_name: "euler" } },
    "16": { class_type: "SamplerCustomAdvanced", inputs: { guider: ["14", 0], latent_image: ["13", 1], noise: ["12", 0], sampler: ["15", 0], sigmas: ["11", 0] } },
    "17": { class_type: "VAEDecode", inputs: { samples: ["16", 0], vae: ["3", 0] } },
    "18": { class_type: "VAEDecodeAudio", inputs: { samples: ["16", 0], vae: ["4", 0] } },
    "19": { class_type: "CreateVideo", inputs: { images: ["17", 0], audio: ["18", 0], fps: 24.0 } },
    "20": { class_type: "SaveVideo", inputs: { video: ["19", 0], filename_prefix: prefix, format: "auto", codec: "auto" } }
  };
  refs.slice(0, 9).forEach((name, i) => {
    g["30" + i] = { class_type: "LoadImage", inputs: { image: name } };
    g["13"].inputs["ref_images.ref_image_" + (i + 1)] = ["30" + i, 0];
  });
  return g;
}

// Two pictures in, one out: Qwen-Image-Edit-2509 (Q4 GGUF) with the 4-step Lightning LoRA. Image 1 is the
// character's art, image 2 the brand's product photo. About a megapixel, 4 steps, cfg 1.
export function editGraph({ prompt, images = [], width = 768, height = 1344, seed = 1, steps = 4, prefix = "castly_instant" }) {
  const g = {
    "1": { class_type: "UnetLoaderGGUF", inputs: { unet_name: "Qwen-Image-Edit-2509-Q4_K_M.gguf" } },
    "2": { class_type: "LoraLoaderModelOnly", inputs: { model: ["1", 0], lora_name: "Qwen-Image-Edit-2509-Lightning-4steps-V1.0-bf16.safetensors", strength_model: 1.0 } },
    "3": { class_type: "ModelSamplingAuraFlow", inputs: { model: ["2", 0], shift: 3.0 } },
    "4": { class_type: "CFGNorm", inputs: { model: ["3", 0], strength: 1.0 } },
    "5": { class_type: "CLIPLoader", inputs: { clip_name: "qwen_2.5_vl_7b_fp8_scaled.safetensors", type: "qwen_image", device: "default" } },
    "6": { class_type: "VAELoader", inputs: { vae_name: "qwen_image_vae.safetensors" } },
    "7": { class_type: "TextEncodeQwenImageEditPlus", inputs: { clip: ["5", 0], vae: ["6", 0], prompt } },
    "8": { class_type: "TextEncodeQwenImageEditPlus", inputs: { clip: ["5", 0], vae: ["6", 0], prompt: "" } },
    "9": { class_type: "EmptySD3LatentImage", inputs: { width, height, batch_size: 1 } },
    "10": { class_type: "KSampler", inputs: { model: ["4", 0], seed, steps, cfg: 1.0, sampler_name: "euler", scheduler: "simple", positive: ["7", 0], negative: ["8", 0], latent_image: ["9", 0], denoise: 1.0 } },
    "11": { class_type: "VAEDecode", inputs: { samples: ["10", 0], vae: ["6", 0] } },
    "12": { class_type: "SaveImage", inputs: { images: ["11", 0], filename_prefix: prefix } }
  };
  images.slice(0, 3).forEach((name, i) => {
    g["2" + i + "0"] = { class_type: "LoadImage", inputs: { image: name } };
    for (const k of ["7", "8"]) g[k].inputs["image" + (i + 1)] = ["2" + i + "0", 0];
  });
  return g;
}

// Puts an image into ComfyUI's input folder; returns the name to use in LoadImage.
export async function upload(buf, name) {
  gpuOff();
  const fd = new FormData();
  fd.append("image", new Blob([buf]), name);
  fd.append("overwrite", "true");
  const r = await fetch(COMFY + "/upload/image", { method: "POST", body: fd });
  if (!r.ok) throw new Error("comfy upload failed: " + r.status);
  return (await r.json()).name;
}

let chain = Promise.resolve();
// pi-H3 (pih3.mjs) runs in its own ComfyUI on the same GPU: unload it before every job here.
function queued(fn) { gpuOff(); const run = chain.then(() => withGpu("comfy", async () => { if (ph.enabled()) { await ph.waitIdle(); await ph.release(); } return fn(); })); chain = run.catch(() => {}); return run; }

export async function generate(opts, { timeoutMs = 240000 } = {}) {
  gpuOff();
  return queued(() => once(opts.negative ? sdxlGraph(opts) : zImageGraph(opts), "images", timeoutMs));
}
export async function edit(opts, { timeoutMs = 240000 } = {}) {
  gpuOff();
  return queued(() => once(editGraph(opts), "images", timeoutMs));
}
export async function music(opts, { timeoutMs = 300000 } = {}) {
  gpuOff();
  return queued(() => once(musicGraph(opts), "audio", timeoutMs));
}

export async function video(opts, { timeoutMs = 25 * 60e3 } = {}) {
  gpuOff();
  return queued(() => once(h3Graph(opts), "images", timeoutMs, ["images", "videos", "gifs"]));
}

async function once(graph, kind, timeoutMs, kinds = [kind]) {
  const r = await fetch(COMFY + "/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: graph, client_id: "roster" }) });
  const j = await r.json();
  if (!r.ok || !j.prompt_id) throw new Error("comfy rejected the job: " + JSON.stringify(j).slice(0, 600));
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    await new Promise(res => setTimeout(res, 1000));
    const h = await (await fetch(COMFY + "/history/" + j.prompt_id)).json();
    const item = h[j.prompt_id];
    if (!item) continue;
    if (item.status?.status_str === "error") throw new Error("comfy job failed: " + JSON.stringify(item.status.messages || []).slice(0, 600));
    const file = Object.values(item.outputs || {}).flatMap(o => kinds.flatMap(k => o[k] || []))[0];
    if (file) {
      const q = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder || "", type: file.type || "output" });
      return Buffer.from(await (await fetch(COMFY + "/view?" + q)).arrayBuffer());
    }
    if (item.status?.completed) throw new Error("comfy job finished without a " + kind + " output");
  }
  throw new Error("comfy job timed out");
}
