// node --test: in studio mode nothing touches the GPU. Stills are paid MaxFusion calls, the music bed is a library
// track, and every GPU entry point refuses with gpu_off. MaxFusion is a stubbed globalThis.fetch.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

process.env.ROSTER_SITE_MODE = "studio";
process.env.ROSTER_MARGIN = "1.6";
process.env.ROSTER_USD_INR = "90";
process.env.ROSTER_VIDEO_POLL_MS = "1";
process.env.ROSTER_VIDEO_BACKOFF_MS = "1";
process.env.LEADS_TO = "admin@castly.test";
process.env.MAXFUSION_API_KEY = "mfsk_test";
process.env.ROSTER_MF_WAIT_S = "0";
for (const k of ["ROSTER_TIERS", "ROSTER_CLOUD_BUDGET_INR", "ROSTER_MF_IMAGE_MODEL", "ROSTER_MF_IMAGE_USD"]) delete process.env[k];
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ng-"));

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FFMPEG = process.env.FFMPEG || "ffmpeg";
const store = await import("../store.mjs");
const { setMailer } = await import("../accounts.mjs");
const { sha256 } = await import("../http.mjs");
const w = await import("../wallet.mjs");
const plans = await import("../plans.mjs");
const studio = await import("../studio.mjs");
const comfy = await import("../comfy.mjs");
const ph = await import("../pih3.mjs");
const fv = await import("../freevideo.mjs");
const reels = await import("../reels.mjs");

const API = "https://api.maxfusion.ai/api/v1";
const { DEFAULT_IMAGE_MODEL: IMAGE_MODEL, DEFAULT_IMAGE_USD: IMAGE_USD } = await import("../video.mjs");
const BUSINESS = "CASTLY_LEGAL_NAME=Kirdaar Studio Pvt Ltd\nCASTLY_GSTIN=27ABCDE1234F1Z5\nCASTLY_STATE=MH\nCASTLY_UPI_ID=castly@upi\n";
const ORG = "acme.in", EMAIL = "buyer@acme.in";
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

const ff = (args, cwd) => { const r = spawnSync(FFMPEG, ["-y", "-hide_banner", "-loglevel", "error", ...args], { cwd }); assert.equal(r.status, 0, String(r.stderr)); };
let JPEG;                       // a real 64x64 JPEG, as MaxFusion would return
let calls;                      // every fetch the code under test made
let dir;

function stubFetch({ refuse = false } = {}) {
  calls = [];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url); calls.push({ url, method: init.method || "GET" });
    if (url === `${API}/images` && init.method === "POST") { assert.equal(JSON.parse(init.body).model, IMAGE_MODEL); return json({ job_id: "img-1", status: "queued", polling_url: "/api/v1/jobs/img-1" }, 202); }
    if (url.startsWith(`${API}/jobs/img-1`)) return json(refuse ? { job_id: "img-1", status: "failed", error: { code: "OUTPUT_FLAGGED", message: "flagged" } } : { job_id: "img-1", status: "succeeded", result: { images: [{ url: "https://cdn.example/still.jpg" }] } });
    if (url === "https://cdn.example/still.jpg") return new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg" } });
    throw new Error("unexpected fetch in a test: " + url);
  };
}
function fresh({ float = 100, refuse } = {}) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ng-"));
  fs.writeFileSync(path.join(dir, "business.env"), BUSINESS);
  process.env.DATA_DIR = dir;
  store.reset(dir); w.resetWallet(dir); plans.resetBilling(dir);
  setMailer({ kind: "test", send: async () => {} });
  stubFetch({ refuse });
  if (float) w.hfTopup(float, { by: "test" });
  JPEG ||= (() => { ff(["-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1", path.join(dir, "x.jpg")]); return fs.readFileSync(path.join(dir, "x.jpg")); })();
  studio.init({ uploads: path.join(dir, "uploads"), clips: path.join(dir, "clips"), reels: path.join(dir, "reels"), tmp: path.join(dir, "tmp"), art: path.join(ROOT, "public", "art"), img: path.join(dir, "img"), jobsFile: path.join(dir, "jobs.json") },
    { llmCap: { take: () => true }, llmQueue: { size: () => 0, run: fn => fn() }, readBody: async req => req.body, send: (res, status, obj) => { res.status = status; res.body = obj; } });
}
function fund(amountInr) {
  const u = { email: EMAIL, org: ORG };
  w.acceptTerms(u, w.TERMS_VERSION);
  w.credit(w.requestTopup(u, { amountInr, state: "MH" }).ref, { by: "admin" });
}
function signIn() {
  const token = crypto.randomBytes(32).toString("hex"), db = store.get();
  db.users[EMAIL] = { email: EMAIL, domain: ORG, org: ORG, createdAt: new Date().toISOString() };
  db.sessions[sha256(token)] = { email: EMAIL, expires: Date.now() + 3600e3 };
  return token;
}
// The buyer confirms today's per-still price; a test can override confirmPriceInr (or set it undefined).
const STILL_INR = () => w.priceInr(IMAGE_USD);
async function image(body, token) {
  body = { confirmPriceInr: STILL_INR(), ...body };
  const req = { method: "POST", url: "/api/image", headers: token ? { cookie: "roster_session=" + token } : {}, socket: {}, body };
  const res = {};
  const handled = await studio.handleStudio(req, res, new URL("http://x/api/image"));
  return { handled, ...res };
}
const charges = () => Object.values(JSON.parse(fs.readFileSync(path.join(dir, "wallet.json"), "utf8")).ledger).filter(e => e.kind === "charge");

test.after(() => { delete process.env.ROSTER_SITE_MODE; });

test("image costs a still and saves png", async () => {
  fresh(); fund(500);
  const token = signIn();
  const r = await image({ prompt: "Sherlock on a rainy street", w: 768, h: 1344, seed: 3, shot: 2 }, token);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.url, /^img\/[a-f0-9]{20}\.png$/);
  assert.ok(!r.body.cached);
  const file = path.join(dir, r.body.url);
  const bytes = fs.readFileSync(file);
  assert.deepEqual([...bytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], "converted to PNG, not left as JPEG");
  const cs = charges();
  assert.equal(cs.length, 1);
  assert.equal(cs[0].label, "Storyboard still · shot 2");
  assert.equal(cs[0].paise, w.priceInr(IMAGE_USD) * 100);
  assert.equal(w.balance(ORG).heldInr, 0, "the hold is released after the charge");
  // the same still again is free
  const again = await image({ prompt: "Sherlock on a rainy street", w: 768, h: 1344, seed: 3, shot: 2 }, token);
  assert.equal(again.status, 200);
  assert.equal(again.body.cached, true);
  assert.equal(again.body.url, r.body.url);
  assert.equal(charges().length, 1);
});

test("image signed out: 401", async () => {
  fresh();
  const r = await image({ prompt: "x" }, null);
  assert.equal(r.status, 401);
  assert.equal(r.body.code, "signed_out");
  assert.equal(calls.length, 0);
});

test("image without balance: 402 top_up, nothing generated", async () => {
  fresh();
  const r = await image({ prompt: "Sherlock" }, signIn());
  assert.equal(r.status, 402);
  assert.equal(r.body.code, "top_up");
  assert.equal(calls.length, 0);
});

test("image refused by the provider: released, no charge, no file", async () => {
  fresh({ refuse: true }); fund(500);
  const r = await image({ prompt: "Sherlock" }, signIn());
  assert.ok(r.status >= 400, JSON.stringify(r.body));
  assert.equal(charges().length, 0);
  assert.equal(w.balance(ORG).heldInr, 0);
  assert.deepEqual(fs.existsSync(path.join(dir, "img")) ? fs.readdirSync(path.join(dir, "img")) : [], []);
});

test("image without the confirmed price: 409 price_changed with the price, nothing held or generated", async () => {
  fresh(); fund(500);
  const token = signIn();
  for (const confirmPriceInr of [undefined, STILL_INR() - 1, "abc"]) {
    const r = await image({ prompt: "Sherlock on a rainy street", confirmPriceInr }, token);
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.code, "price_changed");
    assert.equal(r.body.priceInr, STILL_INR());
  }
  assert.equal(calls.length, 0);
  assert.equal(w.balance(ORG).heldInr, 0);
  assert.equal(fs.existsSync(path.join(dir, "wallet.json")) ? charges().length : 0, 0);
});

test("music never from comfy in studio mode", async () => {
  fresh();
  const work = path.join(dir, "work"); fs.mkdirSync(work, { recursive: true });
  ff(["-f", "lavfi", "-i", "color=c=blue:s=720x1280:r=24:d=3", "-f", "lavfi", "-i", "sine=f=300:d=3", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", path.join(work, "clip.mp4")]);
  const shoot = async shots => shots.map(() => path.join(work, "clip.mp4"));
  const dirs = { clips: path.join(dir, "clips"), out: path.join(dir, "out"), tmp: path.join(dir, "tmp"), art: path.join(ROOT, "public", "art") };
  const spec = { format: "pov", who: "sherlock", brand: "Acme", cta: "Buy now", product: "Tea", hook: "Tea?", shots: [1, 2].map(n => ({ action: "He pours tea " + n, line: "This tea is lovely " + n })) };
  const r = await reels.renderReel(spec, dirs, () => {}, { shoot });
  assert.ok(fs.existsSync(r.file) && fs.statSync(r.file).size > 1000);
  assert.ok(!calls.some(c => /8188|\/prompt|\/upload\/image/.test(c.url)), "no ComfyUI call: " + JSON.stringify(calls));
  assert.ok(!fs.readdirSync(dirs.out).some(f => f.startsWith("music-")), "no ACE-Step file was cached");
});

test("library track: by tag keywords, deterministic fallback", () => {
  const known = new Set(fs.readdirSync(path.join(ROOT, "public", "audio", "music")).filter(f => f.endsWith(".mp3")));
  const t = tags => path.basename(reels.libraryTrack({ tags }));
  assert.equal(t("swashbuckling orchestral adventure, brass fanfare, heroic and fun"), "adventure.mp3");
  assert.equal(t("spooky cute waltz, harpsichord"), "tense.mp3");
  assert.equal(t("gentle lullaby, soft ukulele"), "calm.mp3");
  assert.equal(t("energetic 8-bit chiptune, fast arpeggios"), "upbeat.mp3");
  for (const tags of ["zzz", "qqq", "", "something else entirely"]) { assert.ok(known.has(t(tags))); assert.equal(t(tags), t(tags)); }
  assert.ok(fs.existsSync(reels.libraryTrack({ tags: "zzz" })));
  assert.ok(known.has(path.basename(reels.libraryTrack(undefined))));
});

test("gpu guard: every GPU entry point refuses with gpu_off in studio mode", async () => {
  fresh();
  const off = e => e.code === "gpu_off";
  await assert.rejects(async () => comfy.generate({ prompt: "x" }), off);
  await assert.rejects(async () => comfy.edit({ prompt: "x", images: [] }), off);
  await assert.rejects(async () => comfy.music({ tags: "x" }), off);
  await assert.rejects(async () => comfy.video({ prompt: "x" }), off);
  await assert.rejects(async () => comfy.upload(Buffer.from("x"), "a.jpg"), off);
  await assert.rejects(async () => ph.clip({ prompt: "x", refs: [], seed: 1 }, { clips: path.join(dir, "clips") }), off);
  await assert.rejects(async () => ph.shoot([{ prompt: "x", refs: [], seed: 1 }], { clips: path.join(dir, "clips") }), off);
  await assert.rejects(async () => ph.ensureUp(), off);
  await assert.rejects(async () => fv.clip({ prompt: "x", refs: [], seed: 1 }, { clips: path.join(dir, "clips"), tmp: path.join(dir, "tmp") }), off);
  assert.ok(!calls.length, "nothing was fetched");
});

test("outside studio mode the guard stays out of the way", async () => {
  fresh();
  process.env.ROSTER_SITE_MODE = "full";
  try {
    // A cached clip is returned before any GPU work, exactly as before.
    fs.mkdirSync(path.join(dir, "clips"), { recursive: true });
    await assert.rejects(async () => comfy.upload(Buffer.from("x"), "a.jpg"), e => e.code !== "gpu_off");
  } finally { process.env.ROSTER_SITE_MODE = "studio"; }
});
