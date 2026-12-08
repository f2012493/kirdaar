// node --test: in studio mode reels are paid from the wallet and render on Higgsfield (plans.mjs, studio.mjs).
// Higgsfield is a stubbed globalThis.fetch; nothing here reaches the network, the GPU or a paid API.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

process.env.ROSTER_SITE_MODE = "studio";
process.env.ROSTER_MARGIN = "1.6";
process.env.ROSTER_USD_INR = "90";
process.env.ROSTER_VIDEO_POLL_MS = "1";
process.env.ROSTER_VIDEO_BACKOFF_MS = "1";
process.env.LEADS_TO = "admin@castly.test";
process.env.HIGGSFIELD_KEY_ID = "kid-test";
process.env.HIGGSFIELD_KEY_SECRET = "ksecret-test";
for (const k of ["ROSTER_TIERS", "ROSTER_CLOUD_BUDGET_INR", "ROSTER_HF_VIDEO_MODEL", "ROSTER_HF_VIDEO_USD_PER_SEC", "ROSTER_CLOUD_CONCURRENCY"]) delete process.env[k];
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "wr-"));

const store = await import("../store.mjs");
const { setMailer } = await import("../accounts.mjs");
const { sha256 } = await import("../http.mjs");
const w = await import("../wallet.mjs");
const plans = await import("../plans.mjs");
const studio = await import("../studio.mjs");

const API = "https://api.higgsfield.ai";
const SEEDANCE = "bytedance/seedance-2.0/reference-to-video";
const BUSINESS = "CASTLY_LEGAL_NAME=Kirdaar Studio Pvt Ltd\nCASTLY_GSTIN=27ABCDE1234F1Z5\nCASTLY_STATE=MH\nCASTLY_UPI_ID=castly@upi\n";
const ORG = "acme.in", EMAIL = "buyer@acme.in";
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

// A stubbed Higgsfield: estimate 0.402 USD a shot; a prompt containing REFUSE ends "nsfw"; every submit is logged.
let hf;
function stubHiggsfield({ estimateUsd = "0.402", refuseAll = false, hang = false } = {}) {
  hf = { submits: [], estimates: 0, cancels: [] };
  const byReq = new Map();
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    const h = Object.fromEntries(new Headers(init.headers || {}));
    if (url.startsWith(`${API}/estimate/`)) { hf.estimates++; return json({ usd: estimateUsd }); }
    if (url === `${API}/${SEEDANCE}` && init.method === "POST") {
      const body = JSON.parse(init.body), id = "req-" + h["idempotency-key"];
      hf.submits.push({ key: h["idempotency-key"], prompt: body.prompt });
      byReq.set(id, refuseAll || /REFUSE/.test(body.prompt) ? "nsfw" : "completed");
      return json({ status: "queued", request_id: id, status_url: `${API}/requests/${id}/status` });
    }
    if (/^https:\/\/api\.higgsfield\.ai\/requests\/.+\/cancel$/.test(url) && init.method === "POST") { hf.cancels.push(url); return json({}); }
    const m = /^https:\/\/api\.higgsfield\.ai\/requests\/(.+)\/status$/.exec(url);
    if (m && hang) return json({ status: "queued" });
    if (m) { const s = byReq.get(m[1]); return json(s === "completed" ? { status: s, video: { url: "https://cdn.example/" + m[1] + ".mp4" } } : { status: s }); }
    if (url.startsWith("https://cdn.example/")) return new Response(Buffer.from("MP4"), { status: 200, headers: { "content-type": "video/mp4" } });
    throw new Error("unexpected fetch in a test: " + url);
  };
}

let mail = [], dir;
// A fresh DATA_DIR, wallet, billing and store; Higgsfield stubbed; the float funded so holds don't fail with "float".
function fresh({ float = 100, estimateUsd, refuseAll, hang } = {}) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "wr-"));
  fs.writeFileSync(path.join(dir, "business.env"), BUSINESS);
  process.env.DATA_DIR = dir;
  store.reset(dir);
  w.resetWallet(dir);
  plans.resetBilling(dir);
  mail = [];
  setMailer({ kind: "test", send: async m => { mail.push(m); } });
  stubHiggsfield({ estimateUsd, refuseAll, hang });
  if (float) w.hfTopup(float, { by: "test" });
  fs.mkdirSync(path.join(dir, "clips"), { recursive: true });
  return dir;
}
function fund(amountInr) {
  const u = { email: EMAIL, org: ORG };
  w.acceptTerms(u, w.TERMS_VERSION);
  const t = w.requestTopup(u, { amountInr, state: "MH" });
  w.credit(t.ref, { by: "admin" });
}
const newJobId = () => "R" + crypto.randomBytes(5).toString("hex").toUpperCase();
const shotsOf = (n, refuse = -1, tag = "char") => Array.from({ length: n }, (_, i) => ({ prompt: `${tag} shot ${i + 1}${i === refuse ? " REFUSE" : ""}`, refs: [], seed: 7100 + i }));

// Approve a 3 + 2 reel the way studio.mjs does: choose, then commit (the hold). Returns the fake job.
async function approve(id = newJobId()) {
  const pick = await plans.choose(ORG, "draft", 5, { name: "Sherlock Holmes", holdout: 2 });
  assert.equal(pick.ok, true, JSON.stringify(pick));
  const c = plans.commit(ORG, id, pick);
  return { c, pick, j: { id, org: ORG, spec: { who: "sherlock", render: pick.render, shots: [{}, {}, {}], holdout: [{}, {}], estimateInr: pick.estimateInr, quotedInr: pick.quotedInr } } };
}
// What renderReel would do with the job's two parts: hand the shots to plans.shooterFor's shoot.
async function shoot(j, part, shots) {
  return plans.shooterFor(j, part)(shots, { clips: path.join(dir, "clips") }, () => {});
}
const charges = id => w.receipt(id).lines.filter(l => l.kind === "charge");
const ledger = () => Object.values(JSON.parse(fs.readFileSync(path.join(dir, "wallet.json"), "utf8")).ledger);

test.after(() => { delete process.env.ROSTER_SITE_MODE; });

test("no key: rendering_offline, never GPU", async () => {
  fresh();
  const id = process.env.HIGGSFIELD_KEY_ID; delete process.env.HIGGSFIELD_KEY_ID;
  try {
    const r = await plans.choose(ORG, "draft", 5);
    assert.equal(r.ok, false);
    assert.equal(r.status, 503);
    assert.equal(r.code, "rendering_offline");
    assert.ok(!("render" in r), "a refusal carries no render, so it can never be the GPU");
  } finally { process.env.HIGGSFIELD_KEY_ID = id; }
  assert.equal(hf.submits.length, 0);
});

test("over the monthly ceiling: busy, never GPU", async () => {
  fresh();
  process.env.ROSTER_CLOUD_BUDGET_INR = "10";
  try {
    const r = await plans.choose(ORG, "draft", 5);
    assert.equal(r.ok, false);
    assert.equal(r.status, 503);
    assert.equal(r.code, "busy");
    assert.equal(r.message, "Rendering is paused for a short while. Your wallet wasn't charged.");
    assert.ok(!("render" in r), "a refusal carries no render, so it can never be the GPU");
    assert.equal(mail.length, 1);
    assert.equal(mail[0].to, "admin@castly.test");
  } finally { delete process.env.ROSTER_CLOUD_BUDGET_INR; }
});

test("studio default render is Seedance 2.0 on Higgsfield at 720p, priced from the estimate", async () => {
  fresh();
  const r = await plans.choose(ORG, "draft", 5);
  assert.equal(r.ok, true);
  assert.deepEqual(r.render, { backend: "higgsfield", model: SEEDANCE, resolution: "720p", seconds: 5 });
  assert.equal(r.estimateInr, 5 * 58);
  assert.ok(hf.estimates >= 1);
});

test("third reel at once: 429", async () => {
  fresh();
  fund(2000);
  const a = await approve(), b = await approve();
  assert.equal(a.c.ok, true); assert.equal(b.c.ok, true);
  const third = await plans.choose(ORG, "draft", 5);
  assert.equal(third.ok, false);
  assert.equal(third.status, 429);
  assert.equal(third.code, "one_at_a_time");
  plans.settle(a.j.id, true);
  assert.equal((await plans.choose(ORG, "draft", 5)).ok, true);
  plans.settle(b.j.id, true);
});

// ---- the studio routes, called directly with a signed-in user
function signIn() {
  const token = crypto.randomBytes(32).toString("hex"), db = store.get();
  db.users[EMAIL] = { email: EMAIL, domain: ORG, org: ORG, createdAt: new Date().toISOString() };
  db.sessions[sha256(token)] = { email: EMAIL, expires: Date.now() + 3600e3 };
  return token;
}
let inited = false;
function initStudio() {
  const sub = k => path.join(dir, k);
  studio.init({ uploads: sub("uploads"), clips: sub("clips"), reels: sub("reels"), tmp: sub("tmp"), art: sub("art"), jobsFile: sub("jobs.json") },
    { llmCap: { take: () => true }, llmQueue: { size: () => 0, run: fn => fn() }, readBody: async req => req.body, send: (res, status, obj) => { res.status = status; res.body = obj; } });
  inited = true;
}
async function call(method, p, body, token) {
  const req = { method, url: p, headers: { cookie: "roster_session=" + token }, socket: {}, body };
  const res = {};
  const handled = await studio.handleStudio(req, res, new URL("http://x" + p));
  return { handled, ...res };
}
const board = { brand: "Acme", product: "Tea", who: "sherlock", format: "pov", quality: "draft",
  shots: [1, 2, 3].map(n => ({ action: "He pours tea " + n, line: "This tea solves everything " + n })),
  holdout: [1, 2].map(n => ({ action: "Tea is poured " + n, line: "This tea is lovely " + n })) };

test("quote lists every shot", async () => {
  fresh(); initStudio();
  fund(500);
  const token = signIn();
  const r = await call("POST", "/api/reels/quote", { shots: board.shots, holdout: board.holdout, quality: "draft", who: "sherlock" }, token);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.lines.length, 5);
  assert.equal(r.body.lines[0].label, "Shot 1 · Sherlock Holmes · Seedance 2.0 · 5 s");
  assert.ok(r.body.lines.every(l => l.inr === 58));
  assert.ok(r.body.lines.slice(3).every(l => l.label.startsWith("Plain version")));
  assert.equal(r.body.totalInr, 5 * 58);
  assert.equal(r.body.availableInr, 500);
  assert.equal(r.body.needInr, 0);
  assert.equal(hf.submits.length, 0);
});

test("approve without balance: 402 top_up and no job", async () => {
  fresh(); initStudio();
  const token = signIn(), before = studio._jobs.size;
  const q = await call("POST", "/api/reels/quote", { shots: board.shots, holdout: board.holdout }, token);
  assert.equal(q.body.needInr, 290);
  const r = await call("POST", "/api/reels", board, token);
  assert.equal(r.status, 402, JSON.stringify(r.body));
  assert.equal(r.body.code, "top_up");
  assert.equal(r.body.needInr, 290);
  assert.equal(studio._jobs.size, before);
  assert.equal(hf.submits.length, 0);
  assert.equal(w.balance(ORG).heldInr, 0);
});

test("float short: the reel waits as a job, nothing held, nothing sent", async () => {
  fresh({ float: 0 }); initStudio();
  fund(500);
  const token = signIn();
  const r = await call("POST", "/api/reels", board, token);
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal(r.body.reel.status, "waiting");
  assert.equal(r.body.reel.message, "Starting shortly. Your wallet hasn't been charged.");
  assert.equal(w.balance(ORG).heldInr, 0);
  assert.equal(hf.submits.length, 0);
  studio._jobs.delete(r.body.reel.id);
});

const settled = async id => { for (let i = 0; i < 500 && !["failed", "done"].includes(studio._jobs.get(id)?.status); i++) await new Promise(res => setTimeout(res, 10)); };

test("a waiting reel starts when the float is recorded", async () => {
  // The stub refuses every shot, so once it starts the reel ends quickly, unpaid: enough to see it start.
  fresh({ float: 0, refuseAll: true }); initStudio();
  fund(500);
  const id = (await call("POST", "/api/reels", board, signIn())).body.reel.id;
  assert.equal(studio._jobs.get(id).status, "waiting");
  w.hfTopup(20, { by: "admin" });
  await settled(id);
  assert.ok(hf.submits.length > 0, "the reel reached the video service");
  assert.equal(w.receipt(id).estimate.length, 5, "the estimate was held when it started");
  assert.deepEqual(w.balance(ORG), { balanceInr: 500, heldInr: 0, availableInr: 500 });
  studio._jobs.delete(id);
});

test("waiting reels survive a restart", async () => {
  fresh({ float: 0, refuseAll: true }); initStudio();
  fund(500);
  const id = (await call("POST", "/api/reels", board, signIn())).body.reel.id;
  await new Promise(res => setTimeout(res, 400));          // jobs.json is written 300 ms after a change
  studio._jobs.delete(id);
  initStudio();                                            // the restart: jobs come back from jobs.json
  assert.equal(studio._jobs.get(id).status, "waiting");
  w.hfTopup(20, { by: "admin" });
  await settled(id);
  assert.ok(hf.submits.length > 0);
  assert.equal(w.balance(ORG).heldInr, 0);
  studio._jobs.delete(id);
});

test("a waiting reel the wallet no longer covers fails with the top-up message", async () => {
  fresh({ float: 0 }); initStudio();
  fund(500);
  const id = (await call("POST", "/api/reels", board, signIn())).body.reel.id;
  w.charge(ORG, "Rother", { label: "spent elsewhere", costUsd: 0.1, priceInr: 400 });
  w.hfTopup(20, { by: "admin" });
  assert.equal(studio._jobs.get(id).status, "failed");
  assert.equal(studio._jobs.get(id).message, "Your wallet no longer covers this reel. Top up and approve it again.");
  assert.equal(hf.submits.length, 0);
  studio._jobs.delete(id);
});

test("an account can have at most 2 reels waiting", async () => {
  fresh({ float: 0 }); initStudio();
  fund(2000);
  const token = signIn(), ids = [];
  for (let i = 0; i < 2; i++) { const r = await call("POST", "/api/reels", board, token); assert.equal(r.status, 202); ids.push(r.body.reel.id); }
  const third = await call("POST", "/api/reels", board, token);
  assert.equal(third.status, 429); assert.equal(third.body.code, "one_at_a_time");
  for (const id of ids) studio._jobs.delete(id);
});

test("studio mode has no reels-a-day cap: a 5th reel today is accepted when the wallet covers it", async () => {
  // The stub refuses every shot, so the reel that starts in the background ends quickly, unpaid, inside this test.
  fresh({ refuseAll: true }); initStudio();
  fund(500);
  const token = signIn();
  // Four reels already made today by this company (finished, so the 2-at-once cap doesn't apply).
  const ids = [];
  for (let i = 0; i < 4; i++) { const id = newJobId(); ids.push(id); studio._jobs.set(id, { id, org: ORG, email: EMAIL, createdAt: Date.now(), status: "done", progress: { done: 5, total: 5 }, message: "", spec: { brand: "Acme", product: "Tea", format: "pov", who: "sherlock", shots: [], holdout: [] } }); }
  const r = await call("POST", "/api/reels", board, token);
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const id = r.body.reel.id;
  assert.equal(w.receipt(id).estimate.length, 5);
  // Wait for the background render to settle (only the stub is ever called; nothing is charged).
  for (let i = 0; i < 500 && (studio._jobs.get(id).status !== "failed" || w.balance(ORG).heldInr !== 0); i++) await new Promise(res => setTimeout(res, 10));
  assert.equal(studio._jobs.get(id).status, "failed");
  assert.equal(charges(id).length, 0);
  assert.deepEqual(w.balance(ORG), { balanceInr: 500, heldInr: 0, availableInr: 500 });
  for (const x of [...ids, id]) studio._jobs.delete(x);
});

test("studio mode refuses trend edits and dramas before any estimate, and never reaches the GPU clip path", async () => {
  fresh(); initStudio();
  fund(500);
  let gpuClips = 0;
  studio._setEditOpts({ clip: async () => { gpuClips++; throw new Error("GPU clip path reached"); } });
  try {
    const before = studio._jobs.size, user = { email: EMAIL, org: ORG };
    const board = { id: "B1", format: "f", title: "t", who: "sherlock", brand: "Acme", product: { name: "Tea", photo: "" }, look: "", shots: [1, 2, 3, 4, 5].map(n => ({ beats: 4, camera: "c", does: "d" + n, product: false })), endCard: [], cue: { bpm: 100 }, caption: "" };
    const off = { ok: false, status: 503, code: "edits_offline", message: "Trend edits are coming back soon. Make a character reel instead." };
    assert.deepEqual(await studio.createEdit(user, board), off);
    assert.deepEqual(await studio.createDramaJob(user, { drama: "D1", n: 1, title: "t", episodeTitle: "e", next: "", shots: [{ prompt: "p", refs: [], line: "a line" }], brand: "Acme", who: "sherlock", product: "Tea" }),
      { ...off, message: "Episode rendering is coming soon. Your series, script and cast are saved." });
    await new Promise(res => setTimeout(res, 50));
    assert.equal(gpuClips, 0);
    assert.equal(hf.estimates, 0);
    assert.equal(hf.submits.length, 0);
    assert.equal(studio._jobs.size, before);
    assert.equal(w.balance(ORG).heldInr, 0);
  } finally { studio._setEditOpts({}); }
});

test("a render that throws before its try (missing upload) still releases the hold and the rendering slot", async () => {
  fresh();
  fund(500);
  process.env.ROSTER_STUDIO_ACTIVE = "1";
  try {
    const { j } = await approve();
    assert.equal((await plans.choose(ORG, "draft", 5)).code, "one_at_a_time");
    // The job comes back after a restart, but its product photo is gone from uploads/.
    const job = { ...j, email: EMAIL, createdAt: Date.now(), status: "rendering", progress: { done: 0, total: 5 }, message: "",
      spec: { ...j.spec, brand: "Acme", product: "Tea", format: "pov", upload: "0123456789abcdef01234567.jpg", shots: [{ action: "a", line: "a line" }, { action: "b", line: "b line" }, { action: "c", line: "c line" }], holdout: [{ action: "d", line: "d line" }, { action: "e", line: "e line" }] } };
    fs.writeFileSync(path.join(dir, "jobs.json"), JSON.stringify([job]));
    plans.resetBilling(dir);   // the restart: nothing in memory
    initStudio();
    for (let i = 0; i < 300 && (studio._jobs.get(j.id)?.status !== "failed" || w.balance(ORG).heldInr !== 0); i++) await new Promise(res => setTimeout(res, 10));
    assert.equal(studio._jobs.get(j.id).status, "failed");
    assert.deepEqual(w.balance(ORG), { balanceInr: 500, heldInr: 0, availableInr: 500 });
    assert.equal(hf.submits.length, 0);
    assert.equal((await plans.choose(ORG, "draft", 5)).ok, true, "the rendering slot was freed");
  } finally { delete process.env.ROSTER_STUDIO_ACTIVE; studio._jobs.clear(); }
});

test("reel view carries the receipt", async () => {
  fresh(); initStudio();
  fund(500);
  const token = signIn();
  const { j } = await approve();
  await shoot(j, "character", shotsOf(1));
  studio._jobs.set(j.id, { ...j, email: EMAIL, createdAt: Date.now(), status: "rendering", progress: { done: 1, total: 5 }, spec: { ...j.spec, brand: "Acme", product: "Tea", format: "pov" } });
  const r = await call("GET", "/api/reels/" + j.id, undefined, token);
  assert.equal(r.status, 200);
  assert.equal(r.body.reel.receipt.totalInr, 58);
  // "Left in wallet" on the page is what is free to spend: 500 - 58 charged - 232 still held.
  assert.equal(r.body.reel.receipt.availableInr, 210);
  assert.equal(r.body.reel.receipt.lines.length, 1);
  studio._jobs.delete(j.id);
  plans.settle(j.id, false);
});

test("studio /api/plans sells no plans, only the wallet", async () => {
  fresh();
  const r = plans.routes.find(x => x[0] === "GET" && x[1] === "/api/plans");
  let out = null;
  await r[2]({ req: { headers: {} }, res: { writeHead(s) { out = { status: s }; }, end(b) { out.body = JSON.parse(b); } }, body: {} });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.plans, []);
  assert.equal(out.body.wallet, true);
  assert.deepEqual(out.body.shot, { model: "Seedance 2.0", seconds: 5, estimateInr: 125 });
  assert.equal(out.body.cloud.draft, true);
  assert.doesNotMatch(JSON.stringify(out.body), /public.domain|out of copyright|copyright.free/i);
});

test("outside studio mode the plan rules are unchanged", async () => {
  fresh();
  process.env.ROSTER_SITE_MODE = "full";
  const saved = [process.env.HIGGSFIELD_KEY_ID, process.env.GEMINI_API_KEY, process.env.FAL_KEY];
  delete process.env.GEMINI_API_KEY; delete process.env.FAL_KEY;
  try {
    // No gemini/fal key: a free draft falls back to the studio GPU and counts against the plan.
    const r = await plans.choose(ORG, "draft", 5);
    assert.deepEqual(r, { ok: true, tier: "local", render: null, charge: "draft", estimateInr: 0, note: "" });
    assert.equal(plans.commit(ORG, "RNONSTUDIO1", r), undefined);
    assert.equal(plans.planView(ORG).used.drafts, 1);
    assert.equal(w.balance(ORG).heldInr, 0);
    plans.settle("RNONSTUDIO1", false);
    assert.equal(plans.planView(ORG).used.drafts, 0);
  } finally {
    process.env.ROSTER_SITE_MODE = "studio";
    if (saved[1] !== undefined) process.env.GEMINI_API_KEY = saved[1];
    if (saved[2] !== undefined) process.env.FAL_KEY = saved[2];
  }
});

test("studio mode: the plain version is optional; without it only the character shots are quoted, held and shot", async () => {
  fresh({ refuseAll: true }); initStudio();
  fund(500);
  const token = signIn();
  const q = await call("POST", "/api/reels/quote", { shots: board.shots, holdout: 0, quality: "draft", who: "sherlock" }, token);
  assert.equal(q.status, 200, JSON.stringify(q.body));
  assert.equal(q.body.lines.length, 3);
  assert.ok(q.body.lines.every(l => !l.label.startsWith("Plain version")));
  const r = await call("POST", "/api/reels", { ...board, holdout: [] }, token);
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const id = r.body.reel.id;
  assert.equal(w.receipt(id).estimate.length, 3);
  assert.deepEqual(studio._jobs.get(id).spec.holdout, []);
  for (let i = 0; i < 500 && (studio._jobs.get(id).status !== "failed" || w.balance(ORG).heldInr !== 0); i++) await new Promise(res => setTimeout(res, 10));
  assert.equal(studio._jobs.get(id).status, "failed");
  assert.ok(hf.submits.every(s => !/presenter/i.test(s.prompt)), "no plain-version shot was sent");
  assert.deepEqual(w.balance(ORG), { balanceInr: 500, heldInr: 0, availableInr: 500 });
  studio._jobs.delete(id);
});

test("outside studio mode a reel still needs its plain version", async () => {
  fresh(); initStudio();
  const token = signIn();
  process.env.ROSTER_SITE_MODE = "full";
  try {
    const r = await call("POST", "/api/reels", { ...board, holdout: [] }, token);
    assert.equal(r.status, 400);
    assert.equal(r.body.message, "The holdout needs at least one shot.");
  } finally { process.env.ROSTER_SITE_MODE = "studio"; }
});

test("a shot Higgsfield never finishes: cancelled, not charged, and recorded as lost for the admin", async () => {
  fresh({ hang: true });
  fund(500);
  process.env.ROSTER_VIDEO_TIMEOUT_MS = "1";
  try {
    const { j } = await approve();
    await assert.rejects(shoot(j, "character", shotsOf(1)), e => e.code === "hf_timeout");
    assert.equal(hf.cancels.length, 1);
    assert.equal(charges(j.id).length, 0);
    const lost = ledger().filter(e => e.kind === "lost");
    assert.equal(lost.length, 1);
    assert.equal(lost[0].job, j.id); assert.equal(lost[0].org, ORG); assert.equal(lost[0].cancelled, true); assert.ok(lost[0].requestId);
    assert.ok(mail.some(m => m.to === "admin@castly.test" && /given up/i.test(m.subject)));
    plans.settle(j.id, false);
    assert.deepEqual(w.balance(ORG), { balanceInr: 500, heldInr: 0, availableInr: 500 });
  } finally { delete process.env.ROSTER_VIDEO_TIMEOUT_MS; }
});

test("startup releases holds whose job isn't queued or rendering, stills included", async () => {
  fresh();
  fund(500);
  const done = newJobId();
  w.hold(ORG, done, 100, [{ label: "Shot 1", inr: 100 }]);
  w.hold(ORG, "S" + "ab".repeat(8), 10, [{ label: "Storyboard still · shot 1", inr: 10 }]);
  w.hold(ORG, newJobId(), 50, []);                       // a job that never reached jobs.json
  assert.equal(w.balance(ORG).heldInr, 160);
  fs.writeFileSync(path.join(dir, "jobs.json"), JSON.stringify([{ id: done, org: ORG, email: EMAIL, createdAt: Date.now(), status: "done", progress: { done: 1, total: 1 }, message: "", spec: { brand: "Acme", product: "Tea", who: "sherlock", format: "pov", shots: [], holdout: [] } }]));
  try {
    initStudio();
    assert.deepEqual(w.balance(ORG), { balanceInr: 500, heldInr: 0, availableInr: 500 });
    assert.equal(w.receipt(done).open, false);
  } finally { studio._jobs.delete(done); }
});

test("studio mode refuses an HD re-render: 503 edits_offline", async () => {
  fresh(); initStudio();
  const token = signIn();
  const r = await call("POST", "/api/reels/R0123456789/hd", {}, token);
  assert.equal(r.handled, true);
  assert.equal(r.status, 503); assert.equal(r.body.code, "edits_offline");
  assert.equal(hf.submits.length, 0);
});

test("contest seams: markDone stamps finishedAt; jobOf and jobsOf read the raw jobs", async () => {
  fresh();
  const id = newJobId();
  studio._jobs.set(id, { id, org: ORG, email: EMAIL, createdAt: Date.now(), status: "rendering", spec: { who: "sherlock", shots: [], holdout: [] } });
  const before = Date.now();
  studio.markDone(studio._jobs.get(id));
  const j = studio.jobOf(id);
  assert.equal(j.status, "done"); assert.ok(j.finishedAt >= before && j.finishedAt <= Date.now());
  assert.equal(j.clipsLeft, 0);
  assert.equal(studio.jobOf("nope"), null);
  assert.ok(studio.jobsOf(ORG).some(x => x.id === id));
  assert.equal(studio.jobsOf("someone.else").length, 0);
});

test("a studio reel waiting in the queue shows how many reels are ahead of it", async () => {
  fresh(); initStudio();
  const q = plans.studioQueue(), gates = [];
  const block = (key, job) => q(() => new Promise(r => gates.push(r)), { key, job });
  const running = [block("X", "RX"), block("X", "RX"), block("X", "RX")];       // every slot busy (3)
  const waiting = [...Array(5)].map(() => block("Y", "RY"));                      // another account's reel waits first
  const id = newJobId();
  // A cloud reel is "rendering" while its clips wait in the queue; nothing of it has finished yet.
  studio._jobs.set(id, { id, org: ORG, email: EMAIL, createdAt: Date.now(), status: "rendering", progress: { done: 0, total: 5 }, message: "", spec: { brand: "Acme", product: "Tea", format: "pov", who: "sherlock", render: { backend: "higgsfield" }, shots: [{}, {}, {}], holdout: [{}, {}] } });
  const mine = [...Array(5)].map(() => block(ORG, id));
  await new Promise(r => setImmediate(r));
  const v = studio.reelOf(id);
  assert.equal(v.ahead, 1, "one reel (Y's) is ahead");
  assert.equal(v.minutesLeft, plans.CLOUD_MINUTES * 1);
  for (let i = 0; i < 30 && gates.length; i++) { while (gates.length) gates.shift()(); await new Promise(r => setImmediate(r)); }
  await Promise.all([...running, ...waiting, ...mine]);
  studio._jobs.delete(id);
});

// Review finding 3: a waiting reel skipped because its account was at the two-reel limit starts once one of that
// account's reels ends, without another float top-up or a restart.
test("a waiting reel skipped at the two-reel limit starts when one of the account's reels ends", async () => {
  fresh({ float: 0, refuseAll: true }); initStudio();
  fund(2000);
  plans.resume("RBUSY000001", 0, ORG);                        // one reel already rendering for this account
  const token = signIn();
  const first = (await call("POST", "/api/reels", board, token)).body.reel.id;
  const second = (await call("POST", "/api/reels", board, token)).body.reel.id;
  assert.equal(studio._jobs.get(first).status, "waiting"); assert.equal(studio._jobs.get(second).status, "waiting");
  w.hfTopup(50, { by: "admin" });                             // the first starts; the second is at the limit and waits
  await settled(first);
  await settled(second);
  assert.notEqual(studio._jobs.get(second).status, "waiting", "the second reel started after the first ended");
  plans.settle("RBUSY000001", false);
  assert.equal(w.balance(ORG).heldInr, 0);
  studio._jobs.delete(first); studio._jobs.delete(second);
});
