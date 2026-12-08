// Roster server: serves the studio page and gives it two engines that live on this machine.
//   POST /api/llm    {prompt}            -> {json}         text model, OpenAI-compatible (Ollama by default)
//   POST /api/image  {prompt,w,h,seed}   -> {url}          ComfyUI, Z-Image Turbo, cached by content
//   GET  /api/health                     -> engines and caps
// No dependencies. Bound to 127.0.0.1; reach it through `tailscale serve` (tailnet only).
import { proxyToPython } from "./pyproxy.mjs";
import { writeText, textModel } from "./textmodel.mjs";
import http from "node:http";
import { SAMPLE_DIR } from "./samples.mjs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { generate } from "./comfy.mjs";
import { render, VOICES } from "./media.mjs";
import { moments, demand } from "./moments.mjs";
import { castPublic } from "./characters.mjs";
import { handleApp } from "./app-routes.mjs";
import { canServe } from "./catalog.mjs";
import { gate as playOnly, mode as siteMode } from "./playonly.mjs";
import { flushOnExit } from "./store.mjs";
import * as studio from "./studio.mjs";
import { textGate, refundText } from "./accounts.mjs";
import { loadMailEnv } from "./mail.mjs";
import { loadGoogleEnv } from "./google.mjs";
flushOnExit();

const ROOT = path.dirname(fileURLToPath(import.meta.url));
// Mail settings (SMTP or Resend) may live in data/mail.env, out of git.
loadMailEnv(process.env.DATA_DIR || path.join(ROOT, "data"));
// Razorpay keys may live in data/razorpay.env, out of git (scripts/set-razorpay.sh writes it).
loadMailEnv(process.env.DATA_DIR || path.join(ROOT, "data"), "razorpay.env");
loadGoogleEnv(process.env.DATA_DIR || path.join(ROOT, "data"));   // GOOGLE_CLIENT_ID, see docs/email-domain.md
// The public address brands see (e.g. the Netlify site), kept in data so the start script needs no edit.
if (!process.env.PUBLIC_URL) { try { process.env.PUBLIC_URL = fs.readFileSync(path.join(process.env.DATA_DIR || path.join(ROOT, "data"), "public-url.txt"), "utf8").trim(); } catch {} }
const PUBLIC = path.join(ROOT, "public");
const DATA = process.env.DATA_DIR || path.join(ROOT, "data");
const IMG = path.join(DATA, "img");
const VID = path.join(DATA, "vid"), TMP = path.join(DATA, "tmp"), REELS = path.join(DATA, "reels"), CLIPS = path.join(DATA, "clips");
for (const d of [IMG, VID, TMP, REELS, CLIPS]) fs.mkdirSync(d, { recursive: true });

const CFG = {
  port: Number(process.env.PORT || 8093),
  host: process.env.HOST || "127.0.0.1",
  llmBase: (process.env.LLM_BASE_URL || "http://127.0.0.1:11434/v1").replace(/\/$/, ""),
  llmModel: process.env.LLM_MODEL || "qwen2.5-14b-cpu",
  llmKey: process.env.LLM_API_KEY || "",
  llmMaxTokens: Number(process.env.ROSTER_LLM_MAX_TOKENS || 1600),
  llmPerHour: Number(process.env.ROSTER_LLM_PER_HOUR || 20),
  imgPerHour: Number(process.env.ROSTER_IMG_PER_HOUR || 60),
  vidPerHour: Number(process.env.ROSTER_VID_PER_HOUR || 16),
  queueMax: 3
};

// ---- caps: a sliding hour window and a short queue per engine
function limiter(perHour) {
  const stamps = [];
  return { take() { const now = Date.now(); while (stamps.length && now - stamps[0] > 3600e3) stamps.shift(); if (stamps.length >= perHour) return false; stamps.push(now); return true; }, used() { const now = Date.now(); return stamps.filter(t => now - t <= 3600e3).length; } };
}
const llmCap = limiter(CFG.llmPerHour), imgCap = limiter(CFG.imgPerHour), vidCap = limiter(CFG.vidPerHour);
let vidWaiting = 0;
let llmBusy = 0, llmChain = Promise.resolve(), imgWaiting = 0;

// One text-model call at a time, shared by the old brief flow and the reel script writer.
const llmQueue = {
  size: () => llmBusy,
  run(fn) { llmBusy++; const job = llmChain.then(fn); llmChain = job.catch(() => {}); return job.finally(() => { llmBusy--; }); }
};

function parseJSON(text) {
  try { return JSON.parse(text); } catch {}
  const f = text.match(/```(?:json)?\s*([\s\S]*?)```/); if (f) { try { return JSON.parse(f[1]); } catch {} }
  const a = Math.min(...["{", "["].map(c => text.indexOf(c)).filter(i => i >= 0)), b = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (a >= 0 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch {} }
  return null;
}

async function llm(prompt) {
  if (textModel().provider === "anthropic") {
    const data = parseJSON(await writeText({ prompt, maxTokens: CFG.llmMaxTokens }));
    if (data === null) throw Object.assign(new Error("text model reply was not JSON"), { code: "invalid_json" });
    return data;
  }
  const r = await fetch(CFG.llmBase + "/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", ...(CFG.llmKey ? { authorization: "Bearer " + CFG.llmKey } : {}) },
    body: JSON.stringify({ model: CFG.llmModel, messages: [{ role: "user", content: prompt }], response_format: { type: "json_object" }, max_tokens: CFG.llmMaxTokens, temperature: 0.8 })
  });
  if (!r.ok) throw Object.assign(new Error("text model error " + r.status + ": " + (await r.text()).slice(0, 300)), { code: "upstream_error" });
  const j = await r.json();
  const text = j.choices?.[0]?.message?.content || "";
  const data = parseJSON(text);
  if (data === null) throw Object.assign(new Error("text model reply was not JSON"), { code: "invalid_json" });
  return data;
}

async function readBody(req, max = 64 * 1024) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > max) throw Object.assign(new Error("request too large"), { status: 413 }); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw Object.assign(new Error("body is not JSON"), { status: 400 }); }
}
// Same for everyone, so the browser may keep it; compressed when it is worth it.
function sendPublic(req, res, obj, maxAge) {
  let b = Buffer.from(JSON.stringify(obj));
  const head = { "content-type": "application/json", "cache-control": `public, max-age=${maxAge}, stale-while-revalidate=${maxAge * 6}`, vary: "accept-encoding" };
  if (b.length > 1024 && /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""))) { b = zlib.gzipSync(b); head["content-encoding"] = "gzip"; }
  res.writeHead(200, { ...head, "content-length": b.length }); res.end(b);
}
function send(res, status, obj) { const b = JSON.stringify(obj); res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(b); }

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".svg": "image/svg+xml", ".json": "application/json", ".mp4": "video/mp4", ".mp3": "audio/mpeg", ".woff2": "font/woff2" };
const TEXT = new Set([".html", ".js", ".css", ".json", ".svg"]);
const SKELETON_HEAD = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style></head><body>';

// How long the browser may keep a file. Content-hashed outputs never change; shipped art and the
// showreel change only on a release, so a week with revalidation; the page and its data revalidate every time.
function cacheFor(base, rel) {
  if (base === IMG || base === VID || base === REELS) return "public, max-age=31536000, immutable";
  if (/\.(html|json)$/.test(rel)) return "no-cache";
  return "public, max-age=604800, stale-while-revalidate=86400";
}

// Text files are kept compressed in memory, keyed by path and mtime.
const packed = new Map();
function pack(file, st, transform) {
  const k = file + "|" + st.mtimeMs + "|" + (transform ? transform.key() : "");
  let p = packed.get(file);
  if (p && p.k === k) return p;
  let raw = fs.readFileSync(file);
  if (transform) raw = Buffer.from(transform.apply(raw.toString("utf8")));
  p = { k, raw, br: zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }), gz: zlib.gzipSync(raw, { level: 9 }), etag: 'W/"' + crypto.createHash("sha1").update(raw).digest("hex").slice(0, 16) + '"' };
  packed.set(file, p);
  return p;
}

const CAST_PUBLIC = castPublic(), CAST_INLINE = '<script id="castData" type="application/json">' + JSON.stringify(CAST_PUBLIC).replace(/</g, "\\u003c") + "</script>";
// The page: wrapped in the document skeleton the claude.ai viewer would add, with the showreel
// manifest inlined so the first screen does not wait on a second request.
// growth.js and growth.css are cached for a week, so the page asks for them by version.
const assetVersion = f => { try { return Math.floor(fs.statSync(path.join(PUBLIC, f)).mtimeMs).toString(36); } catch { return "0"; } };
const pageTransform = {
  key() { let k = "0"; try { k = String(fs.statSync(path.join(PUBLIC, "show", "show.json")).mtimeMs); } catch {} return k + assetVersion("growth.js") + assetVersion("growth.css") + assetVersion("drama.js"); },
  apply(body) {
    body = body.replace('src="growth.js"', `src="growth.js?v=${assetVersion("growth.js")}"`).replace('href="growth.css"', `href="growth.css?v=${assetVersion("growth.css")}"`).replace('src="drama.js"', `src="drama.js?v=${assetVersion("drama.js")}"`);
    let show = "[]"; try { show = JSON.stringify(JSON.parse(fs.readFileSync(path.join(PUBLIC, "show", "show.json"), "utf8"))); } catch {}
    const inline = '<script id="showData" type="application/json">' + show.replace(/</g, "\\u003c") + "</script>";
    const html = /^\s*<!doctype/i.test(body) ? body : SKELETON_HEAD + body + "</body></html>";
    // the cast goes before the page script, so the picker renders once with the whole cast
    return html.replace("<script>", CAST_INLINE + "<script>").replace("</body>", inline + "</body>");
  }
};

function serveFile(req, res, base, rel) {
  const file = path.resolve(base, rel);
  if (file !== base && !file.startsWith(base + path.sep)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("not found"); }
    const ext = path.extname(file).toLowerCase();
    const head = { "content-type": TYPES[ext] || "application/octet-stream", "cache-control": cacheFor(base, rel), "x-content-type-options": "nosniff" };
    if (TEXT.has(ext)) {
      const p = pack(file, st, rel === "index.html" ? pageTransform : null);
      head.etag = p.etag; head.vary = "accept-encoding";
      if (req.headers["if-none-match"] === p.etag) { res.writeHead(304, head); return res.end(); }
      const ae = String(req.headers["accept-encoding"] || "");
      const [body, enc] = /\bbr\b/.test(ae) ? [p.br, "br"] : /\bgzip\b/.test(ae) ? [p.gz, "gzip"] : [p.raw, null];
      if (enc) head["content-encoding"] = enc;
      res.writeHead(200, { ...head, "content-length": body.length });
      return res.end(req.method === "HEAD" ? undefined : body);
    }
    head["accept-ranges"] = "bytes";
    head.etag = 'W/"' + st.size.toString(36) + "-" + Math.floor(st.mtimeMs).toString(36) + '"';
    head["last-modified"] = st.mtime.toUTCString();
    if (req.headers["if-none-match"] === head.etag) { res.writeHead(304, head); return res.end(); }
    // Video players (Safari above all) ask for byte ranges.
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2])), end = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
      if (start > end || start >= st.size) { res.writeHead(416, { "content-range": `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...head, "content-range": `bytes ${start}-${end}/${st.size}`, "content-length": end - start + 1 });
      if (req.method === "HEAD") return res.end();
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...head, "content-length": st.size });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

// Only images this server made or ships may go into a video.
function localMedia(rel) {
  const m = /^(img|art)\/([A-Za-z0-9._-]{1,80})$/.exec(rel);
  if (!m) return null;
  const file = path.join(m[1] === "img" ? IMG : path.join(PUBLIC, "art"), m[2]);
  return fs.existsSync(file) ? file : null;
}

// Checked in the background every 15 s, so /api/health never waits on ComfyUI. Studio mode has no GPU: never polled.
let comfyIsUp = false;
async function pollComfy() { try { const r = await fetch((process.env.COMFY_URL || "http://127.0.0.1:8188") + "/system_stats", { signal: AbortSignal.timeout(3000) }); comfyIsUp = r.ok; } catch { comfyIsUp = false; } }
if (siteMode() !== "studio") { pollComfy(); setInterval(pollComfy, 15000).unref(); }
const comfyUp = () => comfyIsUp;

studio.init({ uploads: path.join(DATA, "uploads"), clips: CLIPS, reels: REELS, tmp: TMP, art: path.join(PUBLIC, "art"), img: IMG, jobsFile: path.join(DATA, "reels.json") }, { llmCap, llmQueue, readBody, send });

const server = http.createServer(async (req, res) => {
  let url;
  // A request line like "//" is not a valid URL; answer it instead of crashing the process.
  try { url = new URL(req.url, "http://x"); } catch { res.writeHead(400, { "content-type": "text/plain" }); return res.end("bad request"); }
  if (proxyToPython(req, res, url)) return;
  try {
    if (playOnly(req, res, url)) return;
    if (await handleApp(req, res, url)) return;
    if (await studio.handleStudio(req, res, url)) return;
    if (url.pathname === "/api/health") {
      return send(res, 200, { ok: true, text: { model: textModel().model, provider: textModel().provider, perHour: CFG.llmPerHour, usedThisHour: llmCap.used(), busy: llmBusy }, images: { up: comfyUp(), perHour: CFG.imgPerHour, usedThisHour: imgCap.used(), waiting: imgWaiting }, video: { perHour: CFG.vidPerHour, usedThisHour: vidCap.used(), waiting: vidWaiting, voices: Object.keys(VOICES) } });
    }
    if (url.pathname === "/api/cast") return sendPublic(req, res, CAST_PUBLIC, 3600);
    if (url.pathname === "/api/moments") return sendPublic(req, res, await moments(), 600);
    if (url.pathname === "/api/demand") return sendPublic(req, res, await demand(), 3600);
    if (url.pathname === "/api/render" && req.method === "POST") {
      const b = await readBody(req);
      const who = Object.hasOwn(VOICES, b.who) ? b.who : "holdout";
      const beats = (Array.isArray(b.beats) ? b.beats : []).slice(0, 6).map(x => ({ file: localMedia(String(x.img || "")), caption: String(x.caption || "").slice(0, 90), vo: String(x.vo || "").slice(0, 320) }));
      if (beats.length < 1 || beats.some(x => !x.file)) return send(res, 400, { code: "invalid_request", message: "each beat needs an image that this server made" });
      if (vidWaiting >= 6) return send(res, 429, { code: "rate_limited", message: "The video queue is full. Try again shortly." });
      if (!vidCap.take()) return send(res, 429, { code: "rate_limited", message: `The video cap of ${CFG.vidPerHour} an hour is used up.` });
      vidWaiting++;
      try { const r = await render({ who, musicSeed: 1, big: !!b.big, label: who === "holdout" ? "Video created using AI" : "Video created using AI · Made with Kirdaar", beats }, { out: VID, tmp: TMP }); return send(res, 200, { url: "vid/" + r.key + ".mp4", seconds: r.seconds, beats: r.beats }); }
      catch (e) { return send(res, 502, { code: "upstream_error", message: e.message.slice(0, 300) }); }
      finally { vidWaiting--; }
    }
    if (url.pathname === "/api/llm" && req.method === "POST") {
      const tu = textGate(req, res); if (!tu) return;
      const back = () => { if (tu !== true) refundText(tu.email); };
      let prompt;
      try { ({ prompt } = await readBody(req)); } catch (e) { back(); throw e; }
      if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 40000) { back(); return send(res, 400, { code: "invalid_request", message: "prompt must be a string under 40,000 characters" }); }
      if (llmBusy >= CFG.queueMax) { back(); return send(res, 429, { code: "rate_limited", message: "The text engine is busy. Try again in a minute." }); }
      if (!llmCap.take()) { back(); return send(res, 429, { code: "rate_limited", message: `The text engine's cap of ${CFG.llmPerHour} calls an hour is used up.` }); }
      try { const data = await llmQueue.run(() => llm(prompt)); return send(res, 200, { json: data }); }
      catch (e) { return send(res, 502, { code: e.code || "upstream_error", message: e.message }); }
    }
    if (url.pathname === "/api/image" && req.method === "POST") {
      const b = await readBody(req);
      const prompt = String(b.prompt || "").slice(0, 2000);
      const w = Math.min(1344, Math.max(512, Math.round((Number(b.w) || 768) / 64) * 64));
      const h = Math.min(1344, Math.max(512, Math.round((Number(b.h) || 1344) / 64) * 64));
      const seed = Math.abs(Number(b.seed) | 0) || 1;
      const negative = String(b.negative || "").slice(0, 600);
      if (!prompt.trim()) return send(res, 400, { code: "invalid_request", message: "prompt is empty" });
      const key = crypto.createHash("sha1").update([prompt, w, h, seed, negative].join("|")).digest("hex").slice(0, 20);
      const file = path.join(IMG, key + ".png");
      if (fs.existsSync(file)) return send(res, 200, { url: "img/" + key + ".png", cached: true });
      if (imgWaiting >= 8) return send(res, 429, { code: "rate_limited", message: "The image queue is full. Try again shortly." });
      if (!imgCap.take()) return send(res, 429, { code: "rate_limited", message: `The image cap of ${CFG.imgPerHour} an hour is used up.` });
      imgWaiting++;
      try { const png = await generate({ prompt, negative, width: w, height: h, seed, prefix: "roster_live" }); fs.writeFileSync(file, png); return send(res, 200, { url: "img/" + key + ".png" }); }
      catch (e) { return send(res, 502, { code: "upstream_error", message: e.message }); }
      finally { imgWaiting--; }
    }
    if (url.pathname.startsWith("/img/")) return serveFile(req, res, IMG, url.pathname.slice(5));
    if (url.pathname.startsWith("/vid/")) return serveFile(req, res, VID, url.pathname.slice(5));
    if (url.pathname.startsWith("/reel/")) return serveFile(req, res, REELS, url.pathname.slice(6));
    if (url.pathname.startsWith("/sample/")) return serveFile(req, res, SAMPLE_DIR, url.pathname.slice(8));
    // The drama app: produced series' episodes and posters (scripts/produce-series.mjs), and the app page.
    if (url.pathname.startsWith("/series/")) { if (!canServe(url.pathname.slice(8))) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("not found"); } return serveFile(req, res, path.join(DATA, "series"), url.pathname.slice(8)); }
    if (url.pathname === "/watch" || url.pathname === "/watch/") return serveFile(req, res, PUBLIC, "watch.html");
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
    if (url.pathname === "/tvf" || url.pathname === "/tvf/") return serveFile(req, res, PUBLIC, "tvf.html");
    // Short drama lives in the main page; a trailing slash would break its relative links.
    if (url.pathname === "/short-drama/") { res.writeHead(301, { location: "/short-drama" + url.search }); return res.end(); }
    if (url.pathname === "/short-drama") return serveFile(req, res, PUBLIC, "index.html");
    if (url.pathname === "/play" || url.pathname === "/play/") return serveFile(req, res, PUBLIC, "play/index.html");
    // The wallet terms (Netlify maps /terms the same way).
    if (url.pathname === "/terms" || url.pathname === "/terms/") return serveFile(req, res, PUBLIC, "terms.html");
    // The policy pages Razorpay asks for (Netlify maps them the same way).
    for (const page of ["/privacy", "/refunds", "/delivery", "/contact"]) if (url.pathname === page || url.pathname === page + "/") return serveFile(req, res, PUBLIC, page.slice(1) + ".html");
    // The contest lives on the Contest tab (Netlify maps /contest the same way).
    if (url.pathname === "/contest" || url.pathname === "/contest/") { res.writeHead(302, { location: "/#contest" }); return res.end(); }
    return serveFile(req, res, PUBLIC, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1)));
  } catch (e) { return send(res, e.status || 500, { code: e.status && e.code ? e.code : "invalid_request", message: e.message }); }
});
server.listen(CFG.port, CFG.host, () => console.log(`roster on http://${CFG.host}:${CFG.port} · text ${textModel().provider}:${textModel().model} (${CFG.llmPerHour}/h) · images ${CFG.imgPerHour}/h`));
