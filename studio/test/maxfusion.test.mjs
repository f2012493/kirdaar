import test from "node:test";
import assert from "node:assert/strict";

process.env.MAXFUSION_API_KEY = "mfsk_secret123456";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mf-"));
process.env.ROSTER_VIDEO_POLL_MS = "1";
process.env.ROSTER_VIDEO_BACKOFF_MS = "1";
process.env.ROSTER_MF_WAIT_S = "0";
const V = await import("../video.mjs");
const realFetch = globalThis.fetch;
const API = "https://api.maxfusion.ai/api/v1";
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const refs = [{ buf: Buffer.from("refbytes"), name: "a.jpg" }];
const shot = { prompt: "A hero <Picture 1> walks", refs, seconds: 5, aspect: "9:16" };

// A scripted fetch: handler(url, init) -> Response; every call is logged.
function stub(handler) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => { url = String(url); const h = Object.fromEntries(new Headers(init.headers || {})); calls.push({ url, method: init.method || "GET", headers: h, body: init.body }); return handler(url, init, calls); };
  return calls;
}
// statuses: what successive GET /jobs/j1 answer ("succeeded" carries a video and an image and 62 credits).
function happy(statuses, extra = {}) {
  let n = 0;
  return (url, init) => {
    if (url === `${API}/files` && init.method === "POST") return json({ file_id: "f1", filename: "k/f1.jpg", upload: { url: "https://gateway.example/up", fields: { key: "k/f1.jpg", policy: "p" } } }, 201);
    if (url === "https://gateway.example/up") return new Response(null, { status: 204 });
    if (url === `${API}/quotes`) return extra.quote ? extra.quote() : json({ credits: 36 });
    if (init.method === "POST" && (url === `${API}/videos` || url === `${API}/images`)) return json({ job_id: "j1", status: "queued", polling_url: "/api/v1/jobs/j1" }, 202);
    if (url.startsWith(`${API}/jobs/j1`)) {
      const s = statuses[Math.min(n++, statuses.length - 1)];
      if (typeof s !== "string") return json(s);
      return json({ job_id: "j1", status: s, ...(s === "succeeded" ? { result: { video: { url: "https://cdn.example/out.mp4" }, images: [{ url: "https://cdn.example/out.png" }] }, ...(extra.noCredits ? {} : { credits_charged: 62 }) } : {}), ...(s === "failed" ? { error: { code: "OUTPUT_FLAGGED", message: "flagged" } } : {}) });
    }
    if (url === "https://cdn.example/out.mp4" || url === "https://cdn.example/out.png") return new Response(Buffer.from("MEDIA"), { status: 200, headers: { "content-type": url.endsWith("png") ? "image/png" : "video/mp4" } });
    return new Response("nope", { status: 404 });
  };
}
test.afterEach(() => { globalThis.fetch = realFetch; });

test("maxfusion shot: upload, submit, poll, download, charged the job's own credits", async () => {
  const calls = stub(happy(["queued", "running", "succeeded"]));
  const r = await V.generateShot(shot, "maxfusion");
  assert.ok(r.buf.length > 0);
  assert.equal(r.backend, "maxfusion"); assert.equal(r.model, "seedance-2.0");
  assert.equal(r.costUsd, +(62 / 72).toFixed(4));
  const up = calls.find(c => c.url === `${API}/files`);
  assert.deepEqual(JSON.parse(up.body), { filename: "a.jpg", content_type: "image/jpeg", size_bytes: 8, purpose: "image_reference" });
  const gw = calls.find(c => c.url === "https://gateway.example/up");
  assert.equal(gw.method, "POST"); assert.equal(gw.headers.authorization, undefined, "no key to the media gateway");
  assert.ok(gw.body instanceof FormData);
  assert.deepEqual([...gw.body.keys()], ["key", "policy", "file"], "fields as given, the file last");
  const sub = calls.find(c => c.method === "POST" && c.url === `${API}/videos`);
  assert.equal(sub.headers.authorization, "Bearer mfsk_secret123456");
  assert.ok(sub.headers["idempotency-key"]);
  assert.deepEqual(JSON.parse(sub.body), { video_model: "seedance-2.0", prompt: "A hero @image1 walks", duration: 5, aspect_ratio: "9_16", resolution: "720p", ref_image_file_ids: ["f1"], ref_image_mode: "ingredients", title: "Kirdaar reel shot" });
  assert.equal(calls.filter(c => c.url.startsWith(`${API}/jobs/j1`)).length, 3);
  const dl = calls.find(c => c.url === "https://cdn.example/out.mp4");
  assert.equal(dl.headers.authorization, undefined);
});

test("no credits_charged on the job: the price table", async () => {
  stub(happy(["succeeded"], { noCredits: true }));
  const r = await V.generateShot(shot, "maxfusion");
  assert.equal(r.costUsd, V.shotCostUsd("maxfusion", "seedance-2.0", "720p", 5));
  assert.equal(r.costUsd, +(10 * 5 / 72).toFixed(4));
});

test("same shot sends the same idempotency key", async () => {
  const c1 = stub(happy(["succeeded"])); await V.generateShot(shot, "maxfusion");
  const c2 = stub(happy(["succeeded"])); await V.generateShot(shot, "maxfusion");
  const k = c => c.find(x => x.method === "POST" && x.url === `${API}/videos`).headers["idempotency-key"];
  assert.equal(k(c1), k(c2));
});

for (const st of ["failed", "cancelled"]) {
  test(`${st} is provider_failed`, async () => {
    stub(happy(["queued", st]));
    await assert.rejects(V.generateShot(shot, "maxfusion"), e => e.code === "provider_failed");
  });
}

test("succeeded with no output is provider_failed", async () => {
  stub(happy([{ job_id: "j1", status: "succeeded", result: {} }]));
  await assert.rejects(V.generateShot(shot, "maxfusion"), e => e.code === "provider_failed");
});

test("no key: unavailable", async () => {
  const k = process.env.MAXFUSION_API_KEY;
  delete process.env.MAXFUSION_API_KEY;
  try {
    assert.equal(V.available("maxfusion"), false);
    const calls = stub(happy(["succeeded"]));
    await assert.rejects(V.generateShot(shot, "maxfusion"), e => e.code === "backend_unavailable");
    await assert.rejects(V.generateImage({ prompt: "x" }), e => e.code === "backend_unavailable");
    assert.equal(calls.length, 0);
  } finally { process.env.MAXFUSION_API_KEY = k; }
  assert.equal(V.available("maxfusion"), true);
});

test("key never in error text", async () => {
  stub(() => new Response(`bad request, got Bearer mfsk_secret123456 and mfsk_otherkey99`, { status: 400 }));
  await assert.rejects(V.generateShot({ ...shot, refs: [{ buf: Buffer.from("zz"), name: "b.jpg" }] }, "maxfusion"), e => { assert.ok(/400/.test(e.message)); assert.ok(!/mfsk_/.test(e.message), e.message); return true; });
});

test("a submit is not retried after a 5xx (no documented idempotency), but is after a 429", async () => {
  let n = 0;
  const calls = stub((url, init) => url === `${API}/videos` ? new Response("boom", { status: 502 }) : happy(["succeeded"])(url, init));
  await assert.rejects(V.generateShot(shot, "maxfusion"), /502/);
  assert.equal(calls.filter(c => c.url === `${API}/videos`).length, 1);
  const c2 = stub((url, init) => url === `${API}/videos` && n++ === 0 ? new Response('{"error":{"code":"RATE_LIMIT_EXCEEDED"}}', { status: 429 }) : happy(["succeeded"])(url, init));
  await V.generateShot(shot, "maxfusion");
  assert.equal(c2.filter(c => c.url === `${API}/videos`).length, 2);
});

test("demo mode's 429 is final, not waited on", async () => {
  const calls = stub((url, init) => url === `${API}/videos` ? new Response('{"error":{"code":"DEMO_MODE_LIMIT","message":"one generation every 15 minutes"}}', { status: 429 }) : happy(["succeeded"])(url, init));
  await assert.rejects(V.generateShot(shot, "maxfusion"), e => e.code === "provider_demo_limit");
  assert.equal(calls.filter(c => c.url === `${API}/videos`).length, 1);
});

test("estimate uses MaxFusion's quote, falls back to the table on error", async () => {
  const calls = stub(happy(["succeeded"]));
  assert.equal(await V.estimateUsd("maxfusion", "seedance-2.0", { resolution: "720p", seconds: 5 }), 0.5);
  const q = JSON.parse(calls.find(c => c.url === `${API}/quotes`).body);
  assert.equal(q.rows[0].operation_id, "generateVideo");
  assert.equal(q.rows[0].arguments.video_model, "seedance-2.0"); assert.equal(q.rows[0].arguments.duration, 5);
  const table = V.shotCostUsd("maxfusion", "seedance-2.0", "720p", 5);
  stub(happy(["succeeded"], { quote: () => new Response("boom", { status: 500 }) }));
  assert.equal(await V.estimateUsd("maxfusion", "seedance-2.0", { resolution: "720p", seconds: 5 }), table);
  stub(() => { throw new TypeError("offline"); });
  assert.equal(await V.estimateUsd("maxfusion", undefined, { seconds: 5 }), table);
  assert.equal(await V.estimateUsd("fal", "bytedance/seedance-2.0/reference-to-video", { resolution: "720p", seconds: 5 }), V.shotCostUsd("fal", "bytedance/seedance-2.0/reference-to-video", "720p", 5));
});

test("image: default model, credits, ext", async () => {
  const calls = stub(happy(["queued", "succeeded"]));
  const r = await V.generateImage({ prompt: "a poster", refs, aspect: "9:16" });
  assert.ok(r.buf.length > 0); assert.equal(r.ext, "png"); assert.equal(r.costUsd, +(62 / 72).toFixed(4));
  assert.equal(r.model, V.DEFAULT_IMAGE_MODEL);
  const sub = JSON.parse(calls.find(c => c.method === "POST" && c.url === `${API}/images`).body);
  assert.deepEqual(sub, { model: "nanobanana-pro", prompt: "a poster", aspect_ratio: "9_16", image_count: 1, references: ["f1"], title: "Kirdaar storyboard still" });
  stub(happy(["succeeded"], { noCredits: true }));
  assert.equal((await V.generateImage({ prompt: "b" })).costUsd, V.DEFAULT_IMAGE_USD);
  stub(happy(["failed"]));
  await assert.rejects(V.generateImage({ prompt: "x" }), e => e.code === "provider_failed");
});

test("restart reuses the uploaded file id for 24 h", async () => {
  const r2 = [{ buf: Buffer.from("restart-ref"), name: "c.jpg" }];
  const c1 = stub(happy(["succeeded"])); await V.generateShot({ ...shot, refs: r2 }, "maxfusion");
  assert.equal(c1.filter(c => c.url === `${API}/files`).length, 1);
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR, "mf-uploads.json")));
  V.resetUploadCache();
  const c2 = stub(happy(["succeeded"])); await V.generateShot({ ...shot, refs: r2 }, "maxfusion");
  assert.equal(c2.filter(c => c.url === `${API}/files` || c.url === "https://gateway.example/up").length, 0);
  assert.deepEqual(JSON.parse(c2.find(c => c.method === "POST" && c.url === `${API}/videos`).body).ref_image_file_ids, ["f1"]);
  const f = path.join(process.env.DATA_DIR, "mf-uploads.json"), j = JSON.parse(fs.readFileSync(f, "utf8"));
  for (const e of Object.values(j)) e.at -= 25 * 3600e3;
  fs.writeFileSync(f, JSON.stringify(j)); V.resetUploadCache();
  const c3 = stub(happy(["succeeded"])); await V.generateShot({ ...shot, refs: r2 }, "maxfusion");
  assert.equal(c3.filter(c => c.url === `${API}/files`).length, 1);
});

test("idempotencyKey override is sent", async () => {
  const calls = stub(happy(["succeeded"]));
  await V.generateShot({ ...shot, idempotencyKey: "job-42-abc" }, "maxfusion");
  assert.equal(calls.find(c => c.method === "POST" && c.url === `${API}/videos`).headers["idempotency-key"], "job-42-abc");
  const c2 = stub(happy(["succeeded"]));
  await V.generateImage({ prompt: "p", idempotencyKey: "img-key" });
  assert.equal(c2.find(c => c.method === "POST" && c.url === `${API}/images`).headers["idempotency-key"], "img-key");
});

test("video model and its price come from env", async () => {
  process.env.ROSTER_MF_VIDEO_MODEL = "seedance-2.0-mini";
  try {
    const calls = stub(happy(["succeeded"]));
    const r = await V.generateShot(shot, "maxfusion");
    assert.equal(r.model, "seedance-2.0-mini");
    assert.equal(JSON.parse(calls.find(c => c.url === `${API}/videos`).body).video_model, "seedance-2.0-mini");
    assert.equal(V.shotCostUsd("maxfusion", undefined, "720p", 5), +(5 * 5 / 72).toFixed(4));   // Mini: 5 credits/s at 720p
  } finally { delete process.env.ROSTER_MF_VIDEO_MODEL; }
  process.env.ROSTER_MF_VIDEO_CREDITS_PER_SEC = "7.2";
  try { assert.equal(V.shotCostUsd("maxfusion", "seedance-2.0", "720p", 5), 0.5); }
  finally { delete process.env.ROSTER_MF_VIDEO_CREDITS_PER_SEC; }
  assert.equal(V.shotCostUsd("maxfusion", "seedance-2.0", "480p", 5), +(5 * 5 / 72).toFixed(4));
});

test("timed out: provider_timeout, not cancelled (MaxFusion has no cancel)", async () => {
  process.env.ROSTER_VIDEO_TIMEOUT_MS = "1";
  try {
    const calls = stub(happy(["running"]));
    await assert.rejects(V.generateShot(shot, "maxfusion"), e => e.code === "provider_timeout" && e.requestId === "j1" && e.cancelled === false);
    assert.ok(!calls.some(c => /cancel/.test(c.url)));
  } finally { delete process.env.ROSTER_VIDEO_TIMEOUT_MS; }
});

test("status lost after retries: cloudShooter reports the lost shot", async () => {
  stub((url, init) => url.startsWith(`${API}/jobs/`) ? new Response("down", { status: 503 }) : happy(["running"])(url, init));
  const lost = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mf-lost-"));
  const shoot = V.cloudShooter({ backend: "maxfusion" }, { idem: k => "gen-" + k, onLost: x => lost.push(x) });
  await assert.rejects(shoot([{ prompt: "a lost shot", refs: [], seed: 1 }], { clips: dir }), e => e.code === "provider_timeout");
  assert.equal(lost.length, 1);
  assert.equal(lost[0].requestId, "j1"); assert.equal(lost[0].cancelled, false); assert.match(lost[0].genId, /^gen-/);
});

test("long-poll: wait=N is sent on the job read", async () => {
  process.env.ROSTER_MF_WAIT_S = "30";
  try {
    const calls = stub(happy(["succeeded"]));
    await V.generateShot(shot, "maxfusion");
    assert.ok(calls.some(c => c.url === `${API}/jobs/j1?wait=30`));
  } finally { process.env.ROSTER_MF_WAIT_S = "0"; }
});

// ---- the fair render queue (video.mjs fairLimiter): accounts take turns, each reel sees its place
import { fairLimiter } from "../video.mjs";
const gate = () => { let open; const p = new Promise(r => { open = r; }); return { p, open }; };
const tick = () => new Promise(r => setImmediate(r));
test("fair queue: a second account's clip runs second, not seventh", async () => {
  const run = fairLimiter(1), order = [], gates = [];
  const clip = (key, name, job) => run(async () => { order.push(name); const g = gate(); gates.push(g); await g.p; }, { key, job });
  for (let i = 1; i <= 6; i++) clip("A", "A" + i, "RA");
  const b = clip("B", "B1", "RB");
  await tick();
  assert.deepEqual(order, ["A1"]);
  assert.equal(run.aheadOf("RB"), 0, "B's clip is next");
  assert.equal(run.aheadOf("RA"), 1, "A's next clip waits for B's");
  gates.shift().open(); await tick(); await tick();
  assert.deepEqual(order, ["A1", "B1"]);
  gates.shift().open(); await b; await tick();
  assert.deepEqual(order, ["A1", "B1", "A2"]);
  while (gates.length) { gates.shift().open(); await tick(); await tick(); }
  assert.deepEqual(order, ["A1", "B1", "A2", "A3", "A4", "A5", "A6"]);
  assert.equal(run.active(), 0); assert.equal(run.waiting(), 0);
});
test("fair queue: aheadOf counts what runs first, and a failed clip frees its slot", async () => {
  const run = fairLimiter(2), gates = [];
  const hold = (key, job) => run(async () => { const g = gate(); gates.push(g); await g.p; }, { key, job });
  hold("A", "RA"); hold("A", "RA");                         // both slots taken by A
  const p = run(async () => { throw new Error("refused"); }, { key: "B", job: "RB" });
  hold("C", "RC"); hold("A", "RA2");
  await tick();
  assert.equal(run.active(), 2); assert.equal(run.waiting(), 3);
  assert.equal(run.aheadOf("RB"), 0); assert.equal(run.aheadOf("RC"), 1); assert.equal(run.aheadOf("RA2"), 2);
  assert.equal(run.aheadOf("nope"), 0);
  gates.shift().open();
  await assert.rejects(p, /refused/);
  await tick(); await tick();
  assert.equal(run.active(), 2, "the failed clip's slot went to the next one");
  assert.equal(run.waiting(), 1);
  while (gates.length) { gates.shift().open(); await tick(); await tick(); }
});
