// Video backends: one shot (picture + the character's own voice) from a prompt and reference images.
//   generateShot({prompt, refs:[{buf,name}], seconds, aspect:"9:16", audio:true, seed, resolution}, backendName, {model})
//     -> {buf (mp4 with audio), backend, model, seconds, costUsd}
// Backends:
//   local   ComfyUI + MiniMax FastH3 on the studio GPU (comfy.mjs). Free, ~3-5 min per 5 s shot, one at a time.
//   gemini  Google's Gemini API (alias "veo"). Default model gemini-omni-1.2-flash; veo-* ids use the Veo request shape.
//   fal     fal.ai queue API; the model id picks the provider (Gemini Omni Flash, Kling O3 Pro, Seedance 2.0, ...).
//   higgsfield  Higgsfield's API (video and stills); the model id is its endpoint id. Pays from the Higgsfield balance.
// Keys come from the environment or DATA_DIR/video.env (KEY=value lines, kept out of git):
//   GEMINI_API_KEY, FAL_KEY, HIGGSFIELD_KEY_ID + HIGGSFIELD_KEY_SECRET. A backend without its key reports unavailable and is never called.
// Nothing here logs a key, puts one in a URL, or sends one to a host other than the provider's own.
//
// Sources (read 2026-11-17; prices in USD per second of output, audio included unless noted):
//   Gemini API Veo 3.1 previews were shut down on 2026-10-22: https://aistudio.google.com/docs/deprecations
//   Gemini Omni Flash (Interactions API, 9:16, 3-15 s, up to 6 reference images, native audio):
//     https://aistudio.google.com/docs/omni  https://aistudio.google.com/docs/models/gemini-omni-flash
//   Omni price: $12 / 1M video output tokens; 5,792 tokens/s at 720p (~$0.07/s), 1,931 at 360p ($0.023/s),
//     8,688 at 1080p ($0.104/s), 17,376 at 4K ($0.209/s): https://aistudio.google.com/docs/pricing
//   Veo 3.1 request shape (predictLongRunning, referenceImages "asset", 8 s with references):
//     https://aistudio.google.com/docs/veo ; Veo 3.1 GA prices (Google Cloud):
//     https://cloud.google.com/gemini-enterprise-agent-platform/generative-ai/pricing
//   fal queue API: https://fal.ai/docs/model-apis/model-endpoints/queue
//   fal models: https://fal.ai/models/google/gemini-omni-flash/v1.2/reference-to-video
//               https://fal.ai/models/fal-ai/kling-video/o3/pro/reference-to-video
//               https://fal.ai/models/bytedance/seedance-2.0/reference-to-video
//               https://fal.ai/models/fal-ai/veo3.1/reference-to-video (marked "deprecated on November 17, 2026")
//
// Higgsfield (docs read 2026-12-03; public pages only, nothing signed in, no call made):
//   Auth, "Authorization: Key ID:SECRET":   https://docs.higgsfield.ai/docs/authentication.md
//   Submit  POST https://api.higgsfield.ai/{endpoint id}  (JSON body; header Idempotency-Key, same key + same body returns
//           the original request_id, a failed/nsfw/canceled request keeps its identity)  https://docs.higgsfield.ai/docs/concepts/idempotency.md
//     -> {status:"queued", request_id, status_url, cancel_url}   https://docs.higgsfield.ai/docs/quickstart.md
//   Status  GET status_url -> status queued | in_progress | completed | failed | nsfw | canceled; completed carries
//           video.url (video) or images[].url (stills); webhooks nest the same under payload.   https://docs.higgsfield.ai/docs/concepts/requests.md
//   Poll with a 2 s start and backoff to 10 s: https://docs.higgsfield.ai/docs/concepts/polling.md
//   Billing: failed and nsfw are not charged; files are deleted 7 days after finishing (expires_at), so the clip is
//     downloaded at once. Estimate: POST https://api.higgsfield.ai/estimate/{endpoint id} with the same body -> {usd:"0.094"}.
//     https://docs.higgsfield.ai/docs/concepts/billing-and-retention.md
//   Inputs are PUBLIC URLs, not bytes: POST /files/generate-upload-url {content_type} -> {upload_url, upload_headers, public_url};
//     PUT the file to upload_url with those headers and NO Higgsfield credentials.  https://docs.higgsfield.ai/docs/concepts/file-uploads.md
//   Seedance 2.0 reference-to-video  bytedance/seedance-2.0/reference-to-video : prompt, image_urls (1-9), duration 4-15 (int),
//     resolution 480p|720p|1080p|4k (default 720p), aspect_ratio incl. 9:16, generate_audio (default true).
//     https://docs.higgsfield.ai/docs/models/seedance-2/reference-to-video.md
//   Holdout, Grok Imagine Video 1.5 reference-to-video  xai/grok-imagine-video/v1.5/reference-to-video : prompt, image_urls (0-7),
//     duration 1-15, resolution 480p|720p with references, aspect_ratio incl. 9:16. Chosen for its reference-image support
//     and low tier; its price is NOT published in the docs (see the table). https://docs.higgsfield.ai/docs/models/grok-video-1-5/reference-to-video.md
//   Stills: model ids from https://docs.higgsfield.ai/docs/models/image-generation.md ; Grok Image 2.0 (xai/grok-imagine-image-2.0:
//     prompt, image_urls 0-10, aspect_ratio, resolution 1k|2k). Seedream is NOT in that catalog (see the table).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { video as comfyVideo, upload as comfyUpload } from "./comfy.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const UA = "news-reader/0.1";   // the same User-Agent as payments.mjs; nothing that identifies a person

// ---- keys
let envLoaded = false;
export function loadVideoEnv(dataDir = process.env.DATA_DIR || path.join(ROOT, "data")) {
  envLoaded = true;
  try {
    for (const line of fs.readFileSync(path.join(dataDir, "video.env"), "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && !line.trim().startsWith("#") && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
    }
  } catch {}
}
function env(name) { if (!envLoaded) loadVideoEnv(); return process.env[name] || ""; }

// ---- the price and capability table. `usd` is per second of output with audio, by resolution.
export const MODELS = {
  "local:fasth3": { backend: "local", label: "MiniMax FastH3 on the studio GPU", usd: { "480p": 0 }, refs: 9, durations: [5], defaultRes: "480p" },
  // Gemini API
  "gemini:gemini-omni-1.2-flash": { backend: "gemini", api: "interactions", label: "Gemini Omni 1.2 Flash", usd: { "360p": 0.023, "720p": 0.07, "1080p": 0.104, "4k": 0.209 }, refs: 6, durations: [3, 15], defaultRes: "720p" },
  // Veo 3.1 GA ids exist on Google Cloud; whether the Gemini API answers them is unverified (the previews are shut down).
  "gemini:veo-3.1-fast-generate-001": { backend: "gemini", api: "veo", label: "Veo 3.1 Fast", usd: { "720p": 0.10, "1080p": 0.12, "4k": 0.30 }, refs: 3, durations: [8], defaultRes: "720p", unverified: "Gemini API availability" },
  "gemini:veo-3.1-lite-generate-001": { backend: "gemini", api: "veo", label: "Veo 3.1 Lite", usd: { "720p": 0.05, "1080p": 0.08 }, refs: 0, durations: [4, 6, 8], defaultRes: "720p", unverified: "Gemini API availability; no reference images" },
  // fal.ai
  "fal:google/gemini-omni-flash/v1.2/reference-to-video": { backend: "fal", label: "Gemini Omni 1.2 Flash (fal)", usd: { "360p": 0.0273, "720p": 0.0819, "1080p": 0.1229, "4k": 0.2457 }, refs: 10, durations: [3, 15], defaultRes: "720p", input: "omni" },
  "fal:fal-ai/kling-video/o3/pro/reference-to-video": { backend: "fal", label: "Kling O3 Pro (fal)", usd: { "720p": 0.14, "1080p": 0.14 }, refs: 4, durations: [3, 15], defaultRes: "1080p", input: "kling" },
  "fal:bytedance/seedance-2.0/reference-to-video": { backend: "fal", label: "Seedance 2.0 (fal)", usd: { "720p": 0.3024 }, refs: 9, durations: [4, 15], defaultRes: "720p", input: "seedance" },
  // Higgsfield. Seedance 2.0 self-serve rates per second without video input, from Higgsfield's estimate endpoint (read 2026-12-04 with the key).
  // The endpoint returns a text description for this model, not a number, so this table IS the price. $0.0804 is the 480p rate only.
  "higgsfield:bytedance/seedance-2.0/reference-to-video": { backend: "higgsfield", label: "Seedance 2.0 (Higgsfield)", usd: { "480p": 0.0804, "720p": 0.1735, "1080p": 0.4293, "4k": 0.8907 }, refs: 9, durations: [4, 15], defaultRes: "720p", input: "seedance" },
  // Holdout: Grok Imagine Video 1.5 (https://docs.higgsfield.ai/docs/models/grok-video-1-5/reference-to-video.md, read 2026-12-03).
  // Price: Higgsfield's estimate gave $0.410 for 5 s (2026-12-04), so $0.082/s.
  "higgsfield:xai/grok-imagine-video/v1.5/reference-to-video": { backend: "higgsfield", label: "Grok Imagine Video 1.5 (Higgsfield)", usd: { any: 0.082 }, refs: 7, durations: [1, 15], defaultRes: "720p", input: "grok" },
  "fal:fal-ai/veo3.1/reference-to-video": { backend: "fal", label: "Veo 3.1 (fal)", usd: { "720p": 0.40, "1080p": 0.40, "4k": 0.60 }, refs: 3, durations: [8], defaultRes: "720p", input: "veo", deprecated: "2026-11-17" }
};
export const DEFAULT_MODEL = { local: "fasth3", gemini: "gemini-omni-1.2-flash", fal: "google/gemini-omni-flash/v1.2/reference-to-video", higgsfield: "bytedance/seedance-2.0/reference-to-video" };
export const HOLDOUT_MODEL = "xai/grok-imagine-video/v1.5/reference-to-video";
export const holdoutModel = () => env("ROSTER_HF_HOLDOUT_MODEL") || HOLDOUT_MODEL;
// Stills: Seedream 5.0 at $0.054 is the design's default; its Higgsfield endpoint id is unconfirmed, so it is configurable.
// Seedream answers 404 model_not_found on Higgsfield (8 Dec 2026); Grok Image 2.0 at 1k estimates $0.060 a still.
export const DEFAULT_IMAGE_MODEL = "xai/grok-imagine-image-2.0", DEFAULT_IMAGE_USD = 0.06;
const ALIAS = { veo: "gemini", google: "gemini" };
export const backendOf = name => ALIAS[name] || name;

export function modelInfo(backend, model) {
  const b = backendOf(backend), m = model || defaultModel(b);
  const known = MODELS[b + ":" + m];
  if (known && b === "higgsfield") {
    // The per-second price of the video / holdout model is correctable from the env, known row or not.
    const hold = m === holdoutModel() || m === HOLDOUT_MODEL;
    const p = Number(env(hold ? "ROSTER_HF_HOLDOUT_USD_PER_SEC" : "ROSTER_HF_VIDEO_USD_PER_SEC"));
    if (p > 0 && (hold || m === defaultModel("higgsfield") || m === DEFAULT_MODEL.higgsfield)) return { ...known, usd: { any: p }, id: m };
  }
  if (known) return { ...known, id: m };
  if (b === "higgsfield") return { backend: b, id: m, label: m, usd: { any: Number(env("ROSTER_HF_USD_PER_SEC")) || 0.0804 }, refs: 7, durations: [4, 15], defaultRes: "720p", input: "generic" };
  // An unknown fal model: price from the environment, generic reference-to-video input.
  return { backend: b, id: m, label: m, usd: { any: Number(env("ROSTER_FAL_USD_PER_SEC")) || 0.3 }, refs: 4, durations: [3, 15], defaultRes: "720p", input: "generic" };
}
function defaultModel(b) {
  if (b === "gemini") return env("ROSTER_GEMINI_MODEL") || DEFAULT_MODEL.gemini;
  if (b === "fal") return env("ROSTER_FAL_MODEL") || DEFAULT_MODEL.fal;
  if (b === "higgsfield") return env("ROSTER_HF_VIDEO_MODEL") || DEFAULT_MODEL.higgsfield;
  return DEFAULT_MODEL[b];
}
export function usdPerSecond(backend, model, resolution) {
  const m = modelInfo(backend, model);
  return m.usd[resolution] ?? m.usd.any ?? Object.values(m.usd)[0];
}
// Billed seconds for a requested length: clamped to what the model accepts.
export function billedSeconds(backend, model, seconds) {
  const m = modelInfo(backend, model), d = m.durations;
  if (d.length === 2 && d[1] > d[0] + 2) return Math.min(d[1], Math.max(d[0], Math.ceil(seconds)));
  return d.find(x => x >= seconds) ?? d[d.length - 1];
}
export function shotCostUsd(backend, model, resolution, seconds) {
  return +(usdPerSecond(backend, model, resolution) * billedSeconds(backend, model, seconds)).toFixed(4);
}

export function available(name) {
  const b = backendOf(name);
  if (b === "local") return true;
  if (b === "gemini") return !!env("GEMINI_API_KEY");
  if (b === "fal") return !!env("FAL_KEY");
  if (b === "higgsfield") return !!hfCreds();
  return false;
}
export const isCloud = name => backendOf(name) !== "local";

// ---- HTTP: timeouts, retries on 429 / 5xx / network errors, errors that never carry a key
const sleep = ms => new Promise(r => setTimeout(r, ms));
const backoff = () => Number(process.env.ROSTER_VIDEO_BACKOFF_MS || 2000);
const pollMs = () => Number(process.env.ROSTER_VIDEO_POLL_MS || 5000);
export async function fetchRetry(url, opts = {}, { timeoutMs = 60000, retries = 3, what = "request" } = {}) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let r;
    try { r = await fetch(url, { ...opts, headers: { "user-agent": UA, ...(opts.headers || {}) }, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) }); }
    catch (e) { last = new Error(`${what}: network error (${e.name === "TimeoutError" ? "timed out" : e.code || e.name})`); }
    if (r) {
      if (r.ok) return r;
      const text = redact(await r.text().catch(() => "")).slice(0, 300);
      last = Object.assign(new Error(`${what}: HTTP ${r.status} ${text}`), { status: r.status });
      if (r.status !== 429 && r.status < 500) throw last;
      const after = Number(r.headers.get("retry-after"));
      if (attempt < retries) { await sleep(after > 0 ? Math.min(after * 1000, 60000) : backoff() * 2 ** attempt); continue; }
    }
    if (attempt < retries) await sleep(backoff() * 2 ** attempt);
  }
  throw last;
}
// Error text from a provider may echo the request; no key survives into a message or a log.
function redact(text) {
  for (const k of [env("GEMINI_API_KEY"), env("FAL_KEY")]) if (k && k.length >= 8) text = text.split(k).join("[key]");
  const hc = hfCreds();
  for (const k of [hc?.id, hc?.secret]) if (k && k.length >= 6) text = text.split(k).join("[key]");
  text = text.replace(/Key [^\s:"']+:[^\s"']+/g, "Key [key]");
  return text.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[key]");
}
const sameHost = (a, b) => { try { return new URL(a).host === new URL(b).host; } catch { return false; } };
const mime = name => /\.png$/i.test(name) ? "image/png" : /\.webp$/i.test(name) ? "image/webp" : "image/jpeg";

// The local prompts call the references <Picture 1>, <Picture 2> (MiniMax's syntax); cloud models want their own.
export function adaptPrompt(prompt, style) {
  if (style === "minimax") return prompt;
  return prompt.replace(/<Picture (\d)>/g, (_, n) => style === "at" ? "@Image" + n : `reference image ${n}`);
}

// ---- Gemini API
const geminiBase = () => (env("GEMINI_BASE") || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
function videoFromInteraction(j) {
  for (const s of j.steps || []) if (s.type === "model_output") for (const c of s.content || []) if (c.type === "video") return c;
  return j.output_video || null;
}
async function gemini(o, model) {
  const key = env("GEMINI_API_KEY"), base = geminiBase();
  if (!key) throw new Error("gemini: no GEMINI_API_KEY");
  const info = modelInfo("gemini", model), headers = { "x-goog-api-key": key, "content-type": "application/json" };
  const seconds = billedSeconds("gemini", model, o.seconds);
  const deadline = Date.now() + Number(process.env.ROSTER_VIDEO_TIMEOUT_MS || 15 * 60e3);
  if (info.api === "veo") {
    // https://aistudio.google.com/docs/veo : POST models/{model}:predictLongRunning, poll the operation, download the uri.
    const instance = { prompt: adaptPrompt(o.prompt, "words") };
    if (info.refs && o.refs.length) instance.referenceImages = o.refs.slice(0, info.refs).map(r => ({ image: { inlineData: { mimeType: mime(r.name), data: r.buf.toString("base64") } }, referenceType: "asset" }));
    const parameters = { aspectRatio: o.aspect, resolution: o.resolution, durationSeconds: String(instance.referenceImages ? 8 : seconds), personGeneration: instance.referenceImages ? "allow_adult" : "allow_all", ...(o.seed != null ? { seed: o.seed } : {}) };
    let op = await (await fetchRetry(`${base}/v1beta/models/${encodeURIComponent(model)}:predictLongRunning`, { method: "POST", headers, body: JSON.stringify({ instances: [instance], parameters }) }, { what: "gemini start" })).json();
    while (!op.done) {
      if (Date.now() > deadline) throw new Error("gemini: timed out waiting for the video");
      await sleep(pollMs()); o.onPoll?.();
      op = await (await fetchRetry(`${base}/v1beta/${op.name}`, { headers: { "x-goog-api-key": key } }, { what: "gemini poll" })).json();
    }
    if (op.error) throw new Error("gemini: " + String(op.error.message || "generation failed").slice(0, 300));
    const uri = op.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
    if (!uri) throw new Error("gemini: finished without a video (it may have been filtered)");
    const r = await fetchRetry(uri, { headers: sameHost(uri, base) ? { "x-goog-api-key": key } : {} }, { what: "gemini download", timeoutMs: 120000 });
    return { buf: Buffer.from(await r.arrayBuffer()), seconds: Number(parameters.durationSeconds) };
  }
  // https://aistudio.google.com/docs/omni : POST /v1beta/interactions; images first, then the text.
  const body = {
    model,
    input: [...o.refs.slice(0, info.refs).map(r => ({ type: "image", data: r.buf.toString("base64"), mime_type: mime(r.name) })), { type: "text", text: adaptPrompt(o.prompt, "words") }],
    response_format: { type: "video", aspect_ratio: o.aspect, resolution: o.resolution, duration: seconds + "s" }
  };
  let j = await (await fetchRetry(`${base}/v1beta/interactions`, { method: "POST", headers, body: JSON.stringify(body) }, { what: "gemini start", timeoutMs: Math.max(60000, deadline - Date.now()), retries: 2 })).json();
  // The documented reply is already "completed"; if it ever comes back unfinished, poll it.
  while (j.status && !["completed", "failed", "cancelled"].includes(j.status)) {
    if (Date.now() > deadline) throw new Error("gemini: timed out waiting for the video");
    await sleep(pollMs()); o.onPoll?.();
    j = await (await fetchRetry(`${base}/v1beta/interactions/${encodeURIComponent(j.id)}`, { headers: { "x-goog-api-key": key } }, { what: "gemini poll" })).json();
  }
  if (j.status && j.status !== "completed") throw new Error("gemini: generation " + j.status + (j.error?.message ? ": " + String(j.error.message).slice(0, 200) : ""));
  const v = videoFromInteraction(j);
  if (v?.data) return { buf: Buffer.from(v.data, "base64"), seconds };
  if (v?.uri) {
    const r = await fetchRetry(v.uri, { headers: sameHost(v.uri, base) ? { "x-goog-api-key": key } : {} }, { what: "gemini download", timeoutMs: 120000 });
    return { buf: Buffer.from(await r.arrayBuffer()), seconds };
  }
  throw new Error("gemini: finished without a video (it may have been filtered)");
}

// ---- fal.ai queue
const falBase = () => (env("FAL_QUEUE_BASE") || "https://queue.fal.run").replace(/\/$/, "");
export function falInput(info, o, seconds) {
  const image_urls = o.refs.slice(0, info.refs).map(r => `data:${mime(r.name)};base64,${r.buf.toString("base64")}`);
  switch (info.input) {
    case "omni": return { prompt: adaptPrompt(o.prompt, "words"), image_urls, aspect_ratio: o.aspect, resolution: o.resolution, duration: seconds };
    case "kling": return { prompt: adaptPrompt(o.prompt, "at"), image_urls, aspect_ratio: o.aspect, duration: String(seconds), generate_audio: o.audio !== false };
    case "seedance": return { prompt: adaptPrompt(o.prompt, "at"), image_urls, aspect_ratio: o.aspect, resolution: o.resolution, duration: String(seconds), generate_audio: o.audio !== false };
    case "veo": return { prompt: adaptPrompt(o.prompt, "words"), image_urls, aspect_ratio: o.aspect, resolution: o.resolution, duration: "8s", generate_audio: o.audio !== false };
    default: return { prompt: adaptPrompt(o.prompt, "words"), image_urls, aspect_ratio: o.aspect, resolution: o.resolution, duration: seconds, generate_audio: o.audio !== false, ...(o.seed != null ? { seed: o.seed } : {}) };
  }
}
async function fal(o, model) {
  const key = env("FAL_KEY"), base = falBase();
  if (!key) throw new Error("fal: no FAL_KEY");
  const info = modelInfo("fal", model), seconds = billedSeconds("fal", model, o.seconds);
  const auth = { authorization: "Key " + key };
  const deadline = Date.now() + Number(process.env.ROSTER_VIDEO_TIMEOUT_MS || 15 * 60e3);
  const sub = await (await fetchRetry(`${base}/${model}`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(falInput(info, o, seconds)) }, { what: "fal submit" })).json();
  if (!sub.request_id) throw new Error("fal: no request id in the reply");
  // Use the URLs fal hands back (model ids with a subpath poll on the base app id); the key goes only to fal's own host.
  const app = model.split("/").slice(0, 2).join("/");
  const statusUrl = sub.status_url || `${base}/${app}/requests/${sub.request_id}/status`;
  const resultUrl = sub.response_url || `${base}/${app}/requests/${sub.request_id}`;
  for (const u of [statusUrl, resultUrl]) if (!sameHost(u, base)) throw new Error("fal: reply pointed at an unexpected host");
  for (;;) {
    const s = await (await fetchRetry(statusUrl, { headers: auth }, { what: "fal status" })).json();
    if (s.status === "COMPLETED") { if (s.error) throw new Error("fal: " + String(s.error).slice(0, 300)); break; }
    if (s.status !== "IN_QUEUE" && s.status !== "IN_PROGRESS") throw new Error("fal: unexpected status " + String(s.status).slice(0, 40));
    if (Date.now() > deadline) throw new Error("fal: timed out waiting for the video");
    await sleep(pollMs()); o.onPoll?.();
  }
  const out = await (await fetchRetry(resultUrl, { headers: auth }, { what: "fal result" })).json();
  const url = out.video?.url;
  if (!url) throw new Error("fal: finished without a video" + (out.detail ? ": " + JSON.stringify(out.detail).slice(0, 200) : ""));
  // fal's media CDN needs no key, so none is sent.
  const r = await fetchRetry(url, {}, { what: "fal download", timeoutMs: 120000 });
  return { buf: Buffer.from(await r.arrayBuffer()), seconds };
}

// ---- Higgsfield
const hfBase = () => (env("HIGGSFIELD_BASE") || "https://api.higgsfield.ai").replace(/\/$/, "");
// Higgsfield's console now hands out one "API key" that is KEY_ID:KEY_SECRET (its SDK splits it at the colon).
// Accepted as HIGGSFIELD_CREDENTIALS, or pasted whole into HIGGSFIELD_KEY_ID; the older two-variable form still works.
export function hfCreds() {
  const one = env("HIGGSFIELD_CREDENTIALS") || (env("HIGGSFIELD_KEY_SECRET") ? "" : env("HIGGSFIELD_KEY_ID"));
  if (one) { const i = one.indexOf(":"); return i > 0 && i < one.length - 1 ? { id: one.slice(0, i).trim(), secret: one.slice(i + 1).trim() } : null; }
  const id = env("HIGGSFIELD_KEY_ID"), secret = env("HIGGSFIELD_KEY_SECRET");
  return id && secret ? { id, secret } : null;
}
const hfAuth = () => { const c = hfCreds() || { id: "", secret: "" }; return { authorization: `Key ${c.id}:${c.secret}` }; };
const sha = buf => crypto.createHash("sha1").update(buf).digest("hex");
// content hash -> {url, at}. Kept in DATA_DIR/hf-uploads.json so a retry after a restart sends the same URLs
// (Higgsfield's idempotency check compares them). The docs give no lifetime for uploaded inputs (the upload is tagged
// retention=temporary), so an entry is reused for 24 h.
const UPLOAD_TTL_MS = 24 * 3600e3;
let uploaded = null;
const uploadsFile = () => path.join(process.env.DATA_DIR || path.join(ROOT, "data"), "hf-uploads.json");
export function resetUploadCache() { uploaded = null; }   // tests: forget the in-memory copy, the next call reloads the file
function loadUploads() {
  if (uploaded) return uploaded;
  uploaded = new Map();
  try { for (const [h, e] of Object.entries(JSON.parse(fs.readFileSync(uploadsFile(), "utf8")))) if (e?.url && Date.now() - e.at < UPLOAD_TTL_MS) uploaded.set(h, e); } catch {}
  return uploaded;
}
function saveUploads() {
  try {
    const f = uploadsFile(), tmp = f + "." + process.pid + ".tmp";
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(uploaded))); fs.renameSync(tmp, f);
  } catch {}
}
async function hfUpload(r) {
  const h = sha(r.buf), have = loadUploads().get(h);
  if (have && Date.now() - have.at < UPLOAD_TTL_MS) return have.url;
  const ct = mime(r.name), base = hfBase();
  const up = await (await fetchRetry(`${base}/files/generate-upload-url`, { method: "POST", headers: { ...hfAuth(), "content-type": "application/json" }, body: JSON.stringify({ content_type: ct }) }, { what: "higgsfield upload url" })).json();
  if (!up.upload_url || !up.public_url) throw new Error("higgsfield: no upload url in the reply");
  // Presigned storage: no Higgsfield credentials go there.
  // The URL is signed for exactly the headers Higgsfield names (Content-Type, x-amz-tagging): merge them by lowercase name,
  // or fetch sends "content-type: image/jpeg, image/jpeg" and storage answers 403 SignatureDoesNotMatch.
  const put = { "content-type": ct };
  for (const [k, v] of Object.entries(up.upload_headers || {})) put[k.toLowerCase()] = String(v);
  await fetchRetry(up.upload_url, { method: "PUT", headers: put, body: r.buf }, { what: "higgsfield upload", timeoutMs: 120000 });
  loadUploads().set(h, { url: up.public_url, at: Date.now() }); saveUploads();
  return up.public_url;
}
export function higgsfieldInput(info, o, seconds, image_urls) {
  switch (info.input) {
    case "seedance": return { prompt: adaptPrompt(o.prompt, "at"), image_urls, aspect_ratio: o.aspect, resolution: o.resolution, duration: seconds, generate_audio: o.audio !== false };
    case "grok": return { prompt: adaptPrompt(o.prompt, "words"), image_urls, aspect_ratio: o.aspect, resolution: o.resolution === "480p" ? "480p" : "720p", duration: seconds };
    default: return { prompt: adaptPrompt(o.prompt, "words"), image_urls, aspect_ratio: o.aspect, resolution: o.resolution, duration: seconds, generate_audio: o.audio !== false };
  }
}
// Submit, poll status_url (only on Higgsfield's host), return the finished status body. Not charged unless it completes.
// A request we stop waiting for (the deadline passed, or its status can't be read even after fetchRetry's retries) may
// still finish and be billed, so it is cancelled at its cancel_url (best effort, logged) and the error carries
// code "hf_timeout", requestId and cancelled, for the caller to record.
async function hfRun(endpoint, body, idemKey, o = {}) {
  const base = hfBase(), auth = hfAuth();
  const deadline = Date.now() + Number(process.env.ROSTER_VIDEO_TIMEOUT_MS || 15 * 60e3);
  const sub = await (await fetchRetry(`${base}/${endpoint}`, { method: "POST", headers: { ...auth, "content-type": "application/json", "idempotency-key": idemKey }, body: JSON.stringify(body) }, { what: "higgsfield submit" })).json();
  if (!sub.request_id) throw new Error("higgsfield: no request id in the reply");
  const statusUrl = sub.status_url || `${base}/requests/${sub.request_id}/status`;
  if (!sameHost(statusUrl, base)) throw new Error("higgsfield: reply pointed at an unexpected host");
  const giveUp = async why => {
    const cancelled = await hfCancel(sub.cancel_url || `${base}/requests/${sub.request_id}/cancel`, base, auth, sub.request_id);
    return Object.assign(new Error(`higgsfield: ${why}; request ${sub.request_id} ${cancelled ? "cancelled" : "could not be cancelled"}`), { code: "hf_timeout", requestId: String(sub.request_id), cancelled });
  };
  for (;;) {
    let s;
    try { s = await (await fetchRetry(statusUrl, { headers: auth }, { what: "higgsfield status" })).json(); }
    catch (e) { throw await giveUp("lost the status (" + redact(String(e.message)).slice(0, 120) + ")"); }
    if (s.status === "completed") return s;
    if (s.status === "failed" || s.status === "nsfw" || s.status === "canceled") throw Object.assign(new Error(`higgsfield: request ${s.status}` + (s.error ? ": " + redact(String(s.error)).slice(0, 200) : "")), { code: "provider_failed" });
    if (s.status !== "queued" && s.status !== "in_progress") throw new Error("higgsfield: unexpected status " + String(s.status).slice(0, 40));
    if (Date.now() > deadline) throw await giveUp("timed out waiting for the result");
    await sleep(pollMs()); o.onPoll?.();
  }
}
// POST the request's cancel_url (only on Higgsfield's host). Returns true if Higgsfield accepted it; never throws.
async function hfCancel(url, base, auth, requestId) {
  if (!sameHost(url, base)) { console.error(`higgsfield: cancel url for ${requestId} is on another host; not sent`); return false; }
  try {
    const r = await fetch(url, { method: "POST", headers: { ...auth, "user-agent": UA }, signal: AbortSignal.timeout(15000) });
    console.error(`higgsfield: cancel of ${requestId} answered HTTP ${r.status}`);
    return r.ok;
  } catch (e) { console.error(`higgsfield: cancel of ${requestId} failed: ${e.name === "TimeoutError" ? "timed out" : e.code || e.name}`); return false; }
}
const hfOut = s => s.payload ? { ...s, ...s.payload } : s;
async function hfDownload(url, what) {
  if (!url) throw Object.assign(new Error("higgsfield: finished without output"), { code: "provider_failed" });
  // The CDN link expires after 7 days and needs no key.
  const r = await fetchRetry(url, {}, { what, timeoutMs: 120000 });
  return { buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get("content-type") || "" };
}
async function higgsfield(o, model) {
  if (!available("higgsfield")) throw Object.assign(new Error("higgsfield: no key"), { code: "backend_unavailable" });
  const info = modelInfo("higgsfield", model), seconds = billedSeconds("higgsfield", model, o.seconds);
  const refs = o.refs.slice(0, info.refs), urls = [];
  for (const r of refs) urls.push(await hfUpload(r));
  // opts.idempotencyKey (the caller's job-scoped key) wins: a retry in the same job reuses it, a new approval gets a fresh one.
  const key = o.idempotencyKey || cloudClipKey({ prompt: o.prompt, refs: refs.map(r => ({ hash: sha(r.buf) })), seed: o.seed, backend: "higgsfield", model: info.id, resolution: o.resolution, seconds });
  const s = hfOut(await hfRun(info.id, higgsfieldInput(info, o, seconds, urls), key, o));
  const { buf } = await hfDownload(s.video?.url, "higgsfield download");
  return { buf, seconds };
}
// What a shot will cost, from Higgsfield's own estimate; any failure falls back to the price table.
export async function estimateUsd(backendName, model, { resolution, seconds = 5, refs = 0 } = {}) {
  const backend = backendOf(backendName), info = modelInfo(backend, model);
  const res = resolution && (info.usd[resolution] != null || info.usd.any != null) ? resolution : info.defaultRes;
  const table = () => shotCostUsd(backend, info.id, res, seconds);
  if (backend !== "higgsfield" || !available("higgsfield")) return table();
  try {
    const n = Math.min(Array.isArray(refs) ? refs.length : Number(refs) || 0, info.refs);
    // Only the NUMBER of refs matters to the price, so placeholder URLs stand in; uploading real ones just to estimate would be wasteful.
    const o = { prompt: "estimate", aspect: "9:16", audio: true, resolution: res };
    const body = higgsfieldInput(info, o, billedSeconds(backend, info.id, seconds), Array.from({ length: n }, (_, i) => `https://example.com/ref${i + 1}.jpg`));
    const j = await (await fetchRetry(`${hfBase()}/estimate/${info.id}`, { method: "POST", headers: { ...hfAuth(), "content-type": "application/json" }, body: JSON.stringify(body) }, { what: "higgsfield estimate", retries: 1 })).json();
    const v = Number(j.usd);
    return Number.isFinite(v) && v >= 0 ? +v.toFixed(4) : table();
  } catch { return table(); }
}
// A still from Higgsfield: generateImage({prompt, refs:[{buf,name}], aspect}, model) -> {buf, ext, costUsd, model}
export async function generateImage({ prompt, refs = [], aspect = "9:16", idempotencyKey } = {}, model) {
  if (!available("higgsfield")) throw Object.assign(new Error("image backend higgsfield is not available (no key)"), { code: "backend_unavailable" });
  const id = model || env("ROSTER_HF_IMAGE_MODEL") || DEFAULT_IMAGE_MODEL;
  const use = refs.slice(0, 10), urls = [];
  for (const r of use) urls.push(await hfUpload(r));
  const body = { prompt: adaptPrompt(prompt, "words"), aspect_ratio: aspect, ...(urls.length ? { image_urls: urls } : {}) };
  const key = idempotencyKey || hash({ prompt, refs: use.map(r => sha(r.buf)), aspect, model: id, v: 1 });
  const s = hfOut(await hfRun(id, body, key));
  const { buf, type } = await hfDownload(s.images?.[0]?.url, "higgsfield image download");
  if (!buf.length) throw Object.assign(new Error("higgsfield: empty image"), { code: "provider_failed" });
  const ext = /png/.test(type) || /\.png(\?|$)/i.test(s.images[0].url) ? "png" : /webp/.test(type) ? "webp" : "jpg";
  return { buf, ext, costUsd: Number(env("ROSTER_HF_IMAGE_USD")) || DEFAULT_IMAGE_USD, model: id };
}

// ---- local
async function local(o) {
  const names = [];
  for (const r of o.refs) names.push(await comfyUpload(r.buf, r.name));
  const buf = await comfyVideo({ prompt: o.prompt, refs: names, seed: o.seed, prefix: "roster_h3/" + (o.prefix || "clip") });
  return { buf, seconds: o.seconds };
}

export async function generateShot(opts, backendName = "local", { model } = {}) {
  const backend = backendOf(backendName);
  if (!available(backend)) throw Object.assign(new Error(`video backend ${backend} is not available (no key)`), { code: "backend_unavailable" });
  const info = modelInfo(backend, model);
  const o = { aspect: "9:16", audio: true, seconds: 5, refs: [], ...opts };
  o.resolution = o.resolution && (info.usd[o.resolution] != null || info.usd.any != null) ? o.resolution : info.defaultRes;
  const r = backend === "gemini" ? await gemini(o, info.id) : backend === "fal" ? await fal(o, info.id) : backend === "higgsfield" ? await higgsfield(o, info.id) : await local(o);
  if (!r.buf?.length) throw Object.assign(new Error(backend + ": empty video"), backend === "higgsfield" ? { code: "provider_failed" } : {});
  return { buf: r.buf, backend, model: info.id, resolution: o.resolution, seconds: r.seconds, costUsd: backend === "local" ? 0 : shotCostUsd(backend, info.id, o.resolution, r.seconds) };
}

// ---- many shots at once, bounded across the whole process (provider rate limits)
export function limiter(n) {
  let active = 0; const waiting = [];
  const next = () => { if (active >= n || !waiting.length) return; active++; const { fn, res, rej } = waiting.shift(); fn().then(res, rej).finally(() => { active--; next(); }); };
  const run = fn => new Promise((res, rej) => { waiting.push({ fn, res, rej }); next(); });
  run.active = () => active; run.waiting = () => waiting.length;
  return run;
}
// The same bound, shared fairly: waiting clips are grouped by `key` (the account) and the account whose last clip
// started longest ago goes next, so one account's 5-shot reels can't hold every slot. Within an account, first in,
// first out. run.aheadOf(job) says how many waiting clips start before that job's first waiting clip.
export function fairLimiter(n) {
  let active = 0, seq = 0;
  const queues = new Map(), lastServed = new Map();
  // The key to serve next among `qs`: never served first, then the longest ago; ties go to the earliest arrival.
  const nextKey = (qs, served) => {
    let best = null;
    for (const [k, q] of qs) if (q.length && (best === null || (served.get(k) ?? -1) < (served.get(best) ?? -1))) best = k;
    return best;
  };
  const next = () => {
    while (active < n) {
      const k = nextKey(queues, lastServed); if (k === null) return;
      const it = queues.get(k).shift(); if (!queues.get(k).length) queues.delete(k);
      lastServed.set(k, ++seq); active++;
      Promise.resolve().then(it.fn).then(it.res, it.rej).finally(() => { active--; next(); });
    }
  };
  const run = (fn, { key = "", job = "" } = {}) => new Promise((res, rej) => {
    if (!queues.has(key)) queues.set(key, []);
    queues.get(key).push({ fn, res, rej, job: String(job) }); next();
  });
  run.active = () => active;
  run.waiting = () => [...queues.values()].reduce((m, q) => m + q.length, 0);
  run.aheadOf = job => {
    job = String(job);
    const qs = new Map([...queues].map(([k, q]) => [k, [...q]])), served = new Map(lastServed);
    let s = seq, ahead = 0;
    for (;;) {
      const k = nextKey(qs, served); if (k === null) return 0;
      const it = qs.get(k).shift(); if (!qs.get(k).length) qs.delete(k);
      if (it.job === job) return ahead;
      served.set(k, ++s); ahead++;
    }
  };
  return run;
}
const cloudLimit = limiter(Number(process.env.ROSTER_CLOUD_CONCURRENCY || 5));
const hash = x => crypto.createHash("sha1").update(typeof x === "string" ? x : JSON.stringify(x)).digest("hex").slice(0, 20);

// The clip cache key for a cloud shot: everything that shapes it, backend and model included.
export function cloudClipKey({ prompt, refs, seed, backend, model, resolution, seconds }) {
  return hash({ prompt, refs: refs.map(r => r.hash), seed, backend: backendOf(backend), model, resolution, seconds, v: 1 });
}

// A renderReel `shoot` option: all shots of a reel at once on a cloud backend, each cached on disk.
//   render: {backend, model, resolution, seconds}   onShot(result) after each fresh (paid) clip
//   idem(clipKey) -> the provider idempotency key for that shot (optional); it is sent as opts.idempotencyKey and
//     handed to onShot as `genId`, so the one generation and its one charge share a key.
// Every shot is waited for before the shoot settles, so no clip is paid for after the caller has moved on. A shot the
// provider refuses (code "provider_failed", not charged) doesn't stop the others; the shoot then rejects with
// code "provider_failed" and `shots` (0-based indexes). Any other error wins over a refusal.
//   onLost({requestId, genId, cancelled, what, shot}) when a shot's provider job was given up on (code "hf_timeout").
// `slot` ({key, job}) goes to the limiter with each shot: a fairLimiter takes turns by key (plain limiters ignore it).
export function cloudShooter(render, { onShot = () => {}, limit = cloudLimit, idem, onLost, slot } = {}) {
  const backend = backendOf(render.backend), model = modelInfo(backend, render.model).id;
  const resolution = render.resolution || modelInfo(backend, model).defaultRes, seconds = render.seconds || 5;
  return async function shoot(jobs, dirs, onProgress = () => {}) {
    let done = 0;
    onProgress(0, jobs.length);
    const results = await Promise.allSettled(jobs.map((j, i) => limit(async () => {
      const k = cloudClipKey({ ...j, backend, model, resolution, seconds });
      const file = path.join(dirs.clips, k + ".mp4");
      if (!fs.existsSync(file)) {
        const refs = j.refs.map((r, n) => ({ buf: r.buf, name: `ref${n + 1}_${r.hash}.jpg` }));
        const genId = idem ? idem(k) : undefined;
        let r;
        try { r = await generateShot({ prompt: j.prompt, refs, seed: j.seed, seconds, resolution, ...(genId ? { idempotencyKey: genId } : {}) }, backend, { model }); }
        catch (e) { if (e?.code === "hf_timeout") onLost?.({ requestId: e.requestId, genId, cancelled: e.cancelled, what: "shot " + (i + 1), shot: i }); throw e; }
        // Paid for before it is cached: a crash in between re-runs the shot under the same key (the provider and the
        // wallet both deduplicate it) instead of leaving a cached clip nobody was charged for.
        onShot({ ...r, buf: undefined, shot: i, ...(genId ? { genId, key: k } : {}) });
        fs.writeFileSync(file + ".part", r.buf); fs.renameSync(file + ".part", file);
      }
      onProgress(++done, jobs.length);
      return file;
    }, slot)));
    const failed = results.map((r, i) => ({ r, i })).filter(x => x.r.status === "rejected");
    if (!failed.length) return results.map(r => r.value);
    const other = failed.find(x => x.r.reason?.code !== "provider_failed");
    if (other) throw other.r.reason;
    throw Object.assign(new Error(`${backend}: shot ${failed.map(x => x.i + 1).join(", ")} refused by the video service`), { code: "provider_failed", shots: failed.map(x => x.i) });
  };
}
