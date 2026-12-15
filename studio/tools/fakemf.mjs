// A stand-in for MaxFusion's Public API, for load tests against a DRAFT server only. Never point a server holding real keys
// at it, and never point it at the live site. Set the draft's MAXFUSION_BASE to http://127.0.0.1:8095/api/v1. It answers
// the calls video.mjs makes:
//   POST /api/v1/files               -> {file_id, upload:{url, fields}}; then a multipart POST to upload.url (no key)
//   POST /api/v1/quotes              -> {credits: FAKEMF_CREDITS (62)}
//   POST /api/v1/videos | /images    -> 202 {job_id, status:"queued", polling_url}; same Idempotency-Key, same job
//   GET  /api/v1/jobs/<id>?wait=N    -> queued, running, then succeeded after FAKEMF_DELAY_MS (20000) with
//                                       result.video.url / result.images[].url and credits_charged; wait=N holds up to N s
// FAKEMF_429 and FAKEMF_500 (0.05 each) are the chances that a submit is refused, to exercise the retries.
//   GET  /stats -> {submits, order:[brand of each submit, from "Load<n>" in the prompt], completed, refused}
// Usage: node tools/fakemf.mjs   (FAKEMF_PORT 8095; needs ffmpeg on PATH to make its one clip and one still)
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const PORT = Number(process.env.FAKEMF_PORT || 8095), DELAY = Number(process.env.FAKEMF_DELAY_MS || 20000);
const P429 = Number(process.env.FAKEMF_429 ?? 0.05), P500 = Number(process.env.FAKEMF_500 ?? 0.05), CREDITS = Number(process.env.FAKEMF_CREDITS || 62);
const DIR = process.env.FAKEMF_DIR || path.join(os.tmpdir(), "fakemf");
fs.mkdirSync(DIR, { recursive: true });
const CLIP = path.join(DIR, "clip.mp4"), STILL = path.join(DIR, "still.jpg");
if (!fs.existsSync(CLIP)) execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x202030:s=720x1280:d=5:r=24", "-f", "lavfi", "-i", "sine=frequency=440:duration=5",
  "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", CLIP]);
if (!fs.existsSync(STILL)) execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x302020:s=720x1280", "-frames:v", "1", STILL]);

const jobs = new Map(), byKey = new Map(), order = [];
let refused = 0, completed = 0;
const base = req => `http://${req.headers.host}`;
const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
const file = (res, f, type) => { res.writeHead(200, { "content-type": type, "content-length": fs.statSync(f).size }); fs.createReadStream(f).pipe(res); };
const readBody = req => new Promise(r => { const c = []; req.on("data", d => c.push(d)); req.on("end", () => r(Buffer.concat(c))); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
function view(req, j) {
  const age = Date.now() - j.at;
  if (age < DELAY) return { job_id: j.id, status: age < DELAY / 4 ? "queued" : "running", object_type: j.type, result: null, error: null, credits_charged: CREDITS };
  if (!j.done) { j.done = true; completed++; }
  const result = j.type === "video" ? { video: { id: j.id, status: "ready", url: `${base(req)}/out/clip.mp4` } } : { images: [{ id: j.id, status: "ready", url: `${base(req)}/out/still.jpg` }] };
  return { job_id: j.id, status: "succeeded", object_type: j.type, result, error: null, credits_charged: CREDITS };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"), p = url.pathname;
  const body = await readBody(req);
  if (p === "/stats") return json(res, 200, { submits: order.length, order, completed, refused, open: [...jobs.values()].filter(j => !j.done).length });
  if (p === "/api/v1/files" && req.method === "POST") { const id = crypto.randomUUID(); return json(res, 201, { file_id: id, filename: id + ".jpg", upload: { url: `${base(req)}/upload/${id}`, fields: { key: id }, expires_at: new Date(Date.now() + 12 * 3600e3).toISOString() } }); }
  // The media gateway: a multipart form, never a MaxFusion key.
  if (p.startsWith("/upload/") && req.method === "POST") { if (req.headers.authorization || !/multipart\/form-data/.test(req.headers["content-type"] || "")) { res.writeHead(400); return res.end("bad upload"); } res.writeHead(204); return res.end(); }
  if (p === "/out/still.jpg") return file(res, STILL, "image/jpeg");
  if (p === "/out/clip.mp4") return file(res, CLIP, "video/mp4");
  if (p === "/api/v1/quotes" && req.method === "POST") return json(res, 200, { rows: [{ credits: CREDITS }], credits: CREDITS, gems: 0, sufficient: true });
  const jm = /^\/api\/v1\/jobs\/([^/]+)$/.exec(p);
  if (jm) {
    const j = jobs.get(jm[1]);
    if (!j) return json(res, 404, { error: { code: "NOT_FOUND", message: "no such job" } });
    const until = Date.now() + Math.min(60, Number(url.searchParams.get("wait")) || 0) * 1000;
    while (Date.now() < until && Date.now() - j.at < DELAY) await sleep(100);
    return json(res, 200, view(req, j));
  }
  if ((p === "/api/v1/videos" || p === "/api/v1/images") && req.method === "POST") {
    const roll = Math.random();
    if (roll < P429) { refused++; res.writeHead(429, { "content-type": "application/json", "retry-after": "1" }); return res.end('{"error":{"code":"RATE_LIMIT_EXCEEDED"}}'); }
    if (roll < P429 + P500) { refused++; return json(res, 500, { error: { code: "INTERNAL", message: "fake server error" } }); }
    const key = req.headers["idempotency-key"];
    if (key && byKey.has(key)) { const j = jobs.get(byKey.get(key)); return json(res, 202, { job_id: j.id, status: "queued", polling_url: `/api/v1/jobs/${j.id}` }); }
    let prompt = ""; try { prompt = String(JSON.parse(body.toString("utf8")).prompt || ""); } catch {}
    const j = { id: crypto.randomUUID(), at: Date.now(), type: p.endsWith("videos") ? "video" : "image", brand: (/Load\d+/.exec(prompt) || ["?"])[0] };
    jobs.set(j.id, j); if (key) byKey.set(key, j.id); order.push(j.brand);
    return json(res, 202, { job_id: j.id, status: "queued", polling_url: `/api/v1/jobs/${j.id}`, credits_charged: CREDITS });
  }
  json(res, 404, { error: { code: "NOT_FOUND" } });
}).listen(PORT, "127.0.0.1", () => console.log(`fakemf: listening on 127.0.0.1:${PORT}, delay ${DELAY} ms, 429 ${P429}, 500 ${P500}`));
