// The instant still: a visitor's product, in a legend's hands, in about a minute, with no sign-in.
// The first thing Kirdaar shows anyone is their own product, not our showreel.
//   POST /api/instant {who, image (the product photo's https address from /api/brand) | data (data: URL), brand, product}
//        -> {id, ahead, etaSeconds}
//   GET  /api/instant/:id -> {status: queued|making|done|failed, ahead, etaSeconds, image, message}
// One still is one Qwen-Image-Edit job on the shared GPU (comfy.edit): image 1 is the character's art, image 2
// the product. Cost cap: 3 stills an hour per visitor and STILLS_PER_HOUR in all; past either, the page keeps
// its drawn storyboard. Stills are kept in DATA_DIR/img as instant-<id>.png and served from /img/.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import { send, fail, clientIp, readBody } from "./http.mjs";
import { checkUrl, publicAddress } from "./brand.mjs";
import { CAST } from "./reels.mjs";
import { count } from "./growth.mjs";

export const MAX_BYTES = 6 * 1024 * 1024;
const PER_IP = 3, STILLS_PER_HOUR = () => Number(process.env.STILLS_PER_HOUR) || 40;
const DATA = () => process.env.DATA_DIR || path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "data");
const ART = () => process.env.ROSTER_ART_DIR || path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "public", "art");
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

export function stillPrompt({ who, brand, product }) {
  const c = CAST[who];
  const subj = c?.her ? "the woman" : who === "pooh" || who === "baloo" ? "the character" : "the man";
  const pro = c?.her ? "her" : "his";
  return `A vertical photo for a social video ad. ${subj.charAt(0).toUpperCase() + subj.slice(1)} from image 1, with exactly the same face, hair, outfit and art style, holds the product from image 2 up beside ${pro} face and looks straight at the camera with a confident half-smile. The product is ${clean(brand, 60)} ${clean(product, 80)}: keep its shape, colours and label exactly as in image 2, sharp and clearly readable, facing the camera. Medium close-up, both the face and the product fully in frame, soft cinematic light, a simple background that suits the character. No added text, no watermark.`;
}

// ---- getting the product photo: a public https image, fetched once from the address we resolved and checked.
function getImage(u, addr, hops = 2) {
  return new Promise((resolve, reject) => {
    const req = https.request({ host: addr.address, family: addr.family, servername: u.hostname, port: u.port || 443, path: u.pathname + u.search, method: "GET", timeout: 8000,
      headers: { host: u.host, "user-agent": "news-reader/0.1", accept: "image/avif,image/webp,image/png,image/jpeg,image/*" } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops > 0) { res.resume(); return resolve({ redirect: new URL(res.headers.location, u).href }); }
      if (res.statusCode !== 200) { res.resume(); return reject(fail(400, "no_image", `The product photo answered ${res.statusCode}.`)); }
      if (!/^image\/(jpeg|png|webp)/i.test(String(res.headers["content-type"] || ""))) { res.resume(); return reject(fail(400, "no_image", "That address isn't a JPEG, PNG or WebP photo.")); }
      let n = 0; const parts = [];
      res.on("data", c => { n += c.length; if (n > MAX_BYTES) { res.destroy(); reject(fail(400, "too_large", "The product photo is over 6 MB.")); } else parts.push(c); });
      res.on("end", () => resolve({ buf: Buffer.concat(parts) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(fail(504, "slow_image", "The product photo took too long.")));
    req.on("error", e => reject(e.status ? e : fail(400, "no_image", "We couldn't fetch the product photo.")));
    req.end();
  });
}
export async function fetchImage(raw, { lookup = publicAddress, get = getImage } = {}) {
  let u = checkUrl(raw);
  for (let hop = 0; hop < 3; hop++) {
    if (u.protocol !== "https:") throw fail(400, "no_image", "The product photo needs an https address.");
    const r = await get(u, await lookup(u.hostname));
    if (r.buf) return r.buf;
    u = checkUrl(r.redirect);
  }
  throw fail(400, "no_image", "Too many redirects.");
}
export function imageKind(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return "jpg";
  if (buf[0] === 0x89 && buf[1] === 0x50) return "png";
  if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "webp";
  return null;
}
export function fromDataUrl(s) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(s || ""));
  if (!m) throw fail(400, "no_image", "Send the photo as a JPEG, PNG or WebP.");
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > MAX_BYTES) throw fail(400, "too_large", "The product photo is over 6 MB.");
  if (!imageKind(buf)) throw fail(400, "no_image", "That file isn't a photo we can read.");
  return buf;
}

// ---- the queue: one at a time, measured, so the page can say how long it will take.
const jobs = new Map(), order = [];
let running = null, secs = [], hour = [], deps = null;
const byIp = new Map();
export function setDeps(d) { deps = d; }            // {edit(opts) -> Buffer, upload(buf, name) -> name}; tests pass fakes
export function _reset() { jobs.clear(); order.length = 0; running = null; secs = []; hour = []; byIp.clear(); }
const mean = () => secs.length ? secs.reduce((a, b) => a + b, 0) / secs.length : 45;
function view(j) {
  const ahead = j.status === "queued" ? order.indexOf(j.id) + (running ? 1 : 0) : 0;
  return { id: j.id, status: j.status, ahead, etaSeconds: j.status === "done" || j.status === "failed" ? 0 : Math.round(mean() * (ahead + 1)), image: j.image || null, message: j.message || null };
}
async function pump() {
  if (running || !order.length) return;
  const j = jobs.get(order.shift());
  running = j; j.status = "making";
  const t0 = Date.now();
  try {
    const d = deps || await defaultDeps();
    const names = [await d.upload(j.art, "castly_art_" + j.who + ".jpg"), await d.upload(j.product, "castly_prod_" + j.id + "." + imageKind(j.product))];
    const png = await d.edit({ prompt: j.prompt, images: names, seed: j.seed, prefix: "castly_instant/" + j.id });
    const dir = path.join(DATA(), "img"); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "instant-" + j.id + ".png"), png);
    j.image = "img/instant-" + j.id + ".png"; j.status = "done";
    secs = [...secs, (Date.now() - t0) / 1000].slice(-8);
    count("still_done");
  } catch (e) {
    j.status = "failed"; j.message = "The studio is busy; your storyboard still works, and the video will show your product.";
    console.error("instant: still failed:", e.message);
  } finally {
    j.art = j.product = null; running = null;
    setImmediate(pump);
  }
}
async function defaultDeps() { const c = await import("./comfy.mjs"); return { edit: c.edit, upload: c.upload }; }

function limited(ip) {
  const now = Date.now();
  hour = hour.filter(t => now - t < 3600e3);
  const mine = (byIp.get(ip) || []).filter(t => now - t < 3600e3);
  if (mine.length >= PER_IP) return "You've made 3 stills this hour. Make the video to see the rest.";
  if (hour.length >= STILLS_PER_HOUR()) return "The studio is making a lot of stills right now. Your storyboard is below; try again in a little while.";
  mine.push(now); byIp.set(ip, mine); hour.push(now);
  return null;
}

async function start({ req, res }) {
  const body = await readBody(req, 9e6);         // a phone photo as a data: URL is up to ~8 MB of base64
  const who = clean(body.who, 30);
  if (!CAST[who]) throw fail(400, "invalid_character", "Pick a character.");
  const brand = clean(body.brand, 60), product = clean(body.product, 100);
  if (!brand || !product) throw fail(400, "invalid_brief", "Add the brand and the product.");
  const artFile = path.join(ART(), CAST[who].art);
  if (!fs.existsSync(artFile)) throw fail(400, "invalid_character", "That character has no art yet.");
  const productBuf = body.data ? fromDataUrl(body.data) : body.image ? await fetchImage(clean(body.image, 2000)) : null;
  if (!productBuf || !imageKind(productBuf)) throw fail(400, "no_image", "We need a photo of the product.");
  const why = limited(clientIp(req));
  if (why) throw fail(429, "rate_limited", why);
  const j = { id: crypto.randomBytes(8).toString("hex"), who, status: "queued", at: Date.now(), seed: crypto.randomInt(1, 2 ** 31),
    prompt: stillPrompt({ who, brand, product }), art: fs.readFileSync(artFile), product: productBuf };
  jobs.set(j.id, j); order.push(j.id);
  if (jobs.size > 500) for (const [id, x] of jobs) { if (x.status === "done" || x.status === "failed") jobs.delete(id); if (jobs.size <= 400) break; }
  count("still_start");
  const v = view(j);
  setImmediate(pump);
  return send(res, 202, v);
}
function status({ res, params }) {
  const j = jobs.get(params.id);
  if (!j) throw fail(404, "not_found", "That still has expired. Make another.");
  return send(res, 200, view(j));
}

export const routes = [["POST", "/api/instant", start, { raw: true }], ["GET", "/api/instant/:id", status]];
