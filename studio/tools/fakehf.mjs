// A stand-in for Higgsfield's API, for load tests against a DRAFT server only. Never point a server holding real keys
// at it, and never point it at the live site. It answers the calls video.mjs makes:
//   POST /files/generate-upload-url -> {upload_url, public_url}; PUT the upload; GET the public url
//   POST /estimate/<model>           -> {usd: FAKEHF_USD (0.8675)}
//   POST /<model id>                 -> {status:"queued", request_id, status_url, cancel_url}; same Idempotency-Key, same request
//   GET  /requests/<id>/status       -> queued, in_progress, then completed after FAKEHF_DELAY_MS (20000) with video.url / images[].url
//   POST /requests/<id>/cancel
// FAKEHF_429 and FAKEHF_500 (0.05 each) are the chances that a submit is refused, to exercise the retries.
//   GET  /stats -> {submits, order:[brand of each submit, from "Load<n>" in the prompt], completed, refused}
// Usage: node tools/fakehf.mjs   (FAKEHF_PORT 8095; needs ffmpeg on PATH to make its one clip and one still)
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const PORT = Number(process.env.FAKEHF_PORT || 8095), DELAY = Number(process.env.FAKEHF_DELAY_MS || 20000);
const P429 = Number(process.env.FAKEHF_429 ?? 0.05), P500 = Number(process.env.FAKEHF_500 ?? 0.05), USD = process.env.FAKEHF_USD || "0.8675";
const DIR = process.env.FAKEHF_DIR || path.join(os.tmpdir(), "fakehf");
fs.mkdirSync(DIR, { recursive: true });
const CLIP = path.join(DIR, "clip.mp4"), STILL = path.join(DIR, "still.jpg");
if (!fs.existsSync(CLIP)) execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x202030:s=720x1280:d=5:r=24", "-f", "lavfi", "-i", "sine=frequency=440:duration=5",
  "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", CLIP]);
if (!fs.existsSync(STILL)) execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x302020:s=720x1280", "-frames:v", "1", STILL]);

const reqs = new Map(), byKey = new Map(), order = [];
let refused = 0, completed = 0;
const base = req => `http://${req.headers.host}`;
const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
const file = (res, f, type) => { res.writeHead(200, { "content-type": type, "content-length": fs.statSync(f).size }); fs.createReadStream(f).pipe(res); };
const readBody = req => new Promise(r => { const c = []; req.on("data", d => c.push(d)); req.on("end", () => r(Buffer.concat(c))); });

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"), p = url.pathname;
  const body = await readBody(req);
  if (p === "/stats") return json(res, 200, { submits: order.length, order, completed, refused, open: [...reqs.values()].filter(r => !r.done).length });
  if (p === "/files/generate-upload-url" && req.method === "POST") { const id = crypto.randomUUID(); return json(res, 200, { upload_url: `${base(req)}/upload/${id}`, public_url: `${base(req)}/files/${id}.jpg`, upload_headers: { "Content-Type": "image/jpeg", "x-amz-tagging": "retention=temporary" } }); }
  // Like S3's presigned PUT: signed for one Content-Type; a merged "image/jpeg, image/jpeg" fails the signature.
  if (p.startsWith("/upload/") && req.method === "PUT") { const ct = req.headers["content-type"] || ""; if (ct.includes(",") || req.headers.authorization) { res.writeHead(403); return res.end("<Error><Code>SignatureDoesNotMatch</Code></Error>"); } res.writeHead(200); return res.end(); }
  if (p.startsWith("/files/") || p === "/out/still.jpg") return file(res, STILL, "image/jpeg");
  if (p === "/out/clip.mp4") return file(res, CLIP, "video/mp4");
  if (p.startsWith("/estimate/") && req.method === "POST") return json(res, 200, { usd: USD });
  const st = /^\/requests\/([^/]+)\/(status|cancel)$/.exec(p);
  if (st) {
    const r = reqs.get(st[1]);
    if (!r) return json(res, 404, { error: "no such request" });
    if (st[2] === "cancel") { r.done = true; r.cancelled = true; return json(res, 200, { status: "canceled" }); }
    if (r.cancelled) return json(res, 200, { status: "canceled" });
    const age = Date.now() - r.at;
    if (age < DELAY) return json(res, 200, { status: age < DELAY / 4 ? "queued" : "in_progress", request_id: r.id });
    if (!r.done) { r.done = true; completed++; }
    return json(res, 200, { status: "completed", request_id: r.id, video: { url: `${base(req)}/out/clip.mp4` }, images: [{ url: `${base(req)}/out/still.jpg` }] });
  }
  if (req.method === "POST" && p.length > 1) {
    const roll = Math.random();
    if (roll < P429) { refused++; res.writeHead(429, { "content-type": "application/json", "retry-after": "1" }); return res.end('{"error":"rate limited"}'); }
    if (roll < P429 + P500) { refused++; return json(res, 500, { error: "fake server error" }); }
    const key = req.headers["idempotency-key"];
    if (key && byKey.has(key)) { const r = reqs.get(byKey.get(key)); return json(res, 200, { status: "queued", request_id: r.id, status_url: `${base(req)}/requests/${r.id}/status`, cancel_url: `${base(req)}/requests/${r.id}/cancel` }); }
    let prompt = ""; try { prompt = String(JSON.parse(body.toString("utf8")).prompt || ""); } catch {}
    const r = { id: crypto.randomUUID(), at: Date.now(), model: p.slice(1), brand: (/Load\d+/.exec(prompt) || ["?"])[0] };
    reqs.set(r.id, r); if (key) byKey.set(key, r.id); order.push(r.brand);
    return json(res, 200, { status: "queued", request_id: r.id, status_url: `${base(req)}/requests/${r.id}/status`, cancel_url: `${base(req)}/requests/${r.id}/cancel` });
  }
  json(res, 404, { error: "not found" });
}).listen(PORT, "127.0.0.1", () => console.log(`fakehf: listening on 127.0.0.1:${PORT}, delay ${DELAY} ms, 429 ${P429}, 500 ${P500}`));
