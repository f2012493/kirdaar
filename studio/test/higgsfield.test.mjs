import test from "node:test";
import assert from "node:assert/strict";

process.env.HIGGSFIELD_KEY_ID = "kid";
process.env.HIGGSFIELD_KEY_SECRET = "ksecret123";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hf-"));
process.env.ROSTER_VIDEO_POLL_MS = "1";
process.env.ROSTER_VIDEO_BACKOFF_MS = "1";
const V = await import("../video.mjs");
const realFetch = globalThis.fetch;
const API = "https://api.higgsfield.ai";
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const refs = [{ buf: Buffer.from("refbytes"), name: "a.jpg" }];
const shot = { prompt: "A hero <Picture 1> walks", refs, seconds: 5, aspect: "9:16" };

// A scripted fetch: handler(url, init) -> Response; every call is logged.
function stub(handler) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => { url = String(url); const h = Object.fromEntries(new Headers(init.headers || {})); calls.push({ url, method: init.method || "GET", headers: h, body: init.body }); return handler(url, init, calls); };
  return calls;
}
function happy(statuses, extra = {}) {
  let n = 0;
  return (url, init) => {
    if (url === `${API}/files/generate-upload-url`) return json({ public_url: "https://cdn.example/in.jpg", upload_url: "https://storage.example/put", upload_headers: { "Content-Type": "image/jpeg" } });
    if (url === "https://storage.example/put") return new Response("", { status: 200 });
    if (url.startsWith(`${API}/estimate/`)) return extra.estimate ? extra.estimate() : json({ usd: "0.5" });
    if (init.method === "POST") return json({ status: "queued", request_id: "r1", status_url: extra.statusUrl || `${API}/requests/r1/status`, cancel_url: `${API}/requests/r1/cancel` });
    if (url.endsWith("/status")) { const s = statuses[Math.min(n++, statuses.length - 1)]; return json(typeof s === "string" ? { status: s, ...(s === "completed" ? { video: { url: "https://cdn.example/out.mp4" }, images: [{ url: "https://cdn.example/out.png" }] } : {}) } : s); }
    if (url === "https://cdn.example/out.mp4" || url === "https://cdn.example/out.png") return new Response(Buffer.from("MEDIA"), { status: 200, headers: { "content-type": url.endsWith("png") ? "image/png" : "video/mp4" } });
    return new Response("nope", { status: 404 });
  };
}
test.afterEach(() => { globalThis.fetch = realFetch; });

test("higgsfield shot: submit, poll, download", async () => {
  const calls = stub(happy(["queued", "in_progress", "completed"]));
  const r = await V.generateShot(shot, "higgsfield");
  assert.ok(r.buf.length > 0);
  assert.equal(r.backend, "higgsfield");
  assert.equal(r.costUsd, 0.8675);   // 5 s at the 720p rate, $0.1735/s
  const sub = calls.find(c => c.method === "POST" && c.url === `${API}/bytedance/seedance-2.0/reference-to-video`);
  assert.equal(sub.headers.authorization, "Key kid:ksecret123");
  assert.ok(sub.headers["idempotency-key"]);
  const body = JSON.parse(sub.body);
  assert.deepEqual(body.image_urls, ["https://cdn.example/in.jpg"]);
  assert.equal(body.aspect_ratio, "9:16"); assert.equal(body.duration, 5);
  const put = calls.find(c => c.url === "https://storage.example/put");
  assert.equal(put.headers.authorization, undefined, "no credentials to presigned storage");
  assert.equal(calls.filter(c => c.url.endsWith("/status")).length, 3);
  const dl = calls.find(c => c.url === "https://cdn.example/out.mp4");
  assert.equal(dl.headers.authorization, undefined);
});

test("same shot sends the same idempotency key", async () => {
  const c1 = stub(happy(["completed"])); await V.generateShot(shot, "higgsfield");
  const c2 = stub(happy(["completed"])); await V.generateShot(shot, "higgsfield");
  const k = c => c.find(x => x.method === "POST" && x.url.includes("seedance")).headers["idempotency-key"];
  assert.equal(k(c1), k(c2));
});

for (const st of ["nsfw", "failed", "canceled"]) {
  test(`${st === "nsfw" ? "nsfw" : st} is provider_failed`, async () => {
    stub(happy(["queued", st]));
    await assert.rejects(V.generateShot(shot, "higgsfield"), e => e.code === "provider_failed");
  });
}

test("completed with no output is provider_failed", async () => {
  stub(happy([{ status: "completed" }]));
  await assert.rejects(V.generateShot(shot, "higgsfield"), e => e.code === "provider_failed");
});

test("no key: unavailable", async () => {
  const id = process.env.HIGGSFIELD_KEY_ID, sec = process.env.HIGGSFIELD_KEY_SECRET;
  delete process.env.HIGGSFIELD_KEY_ID; delete process.env.HIGGSFIELD_KEY_SECRET;
  try {
    assert.equal(V.available("higgsfield"), false);
    const calls = stub(happy(["completed"]));
    await assert.rejects(V.generateShot(shot, "higgsfield"), e => e.code === "backend_unavailable");
    assert.equal(calls.length, 0);
  } finally { process.env.HIGGSFIELD_KEY_ID = id; process.env.HIGGSFIELD_KEY_SECRET = sec; }
  assert.equal(V.available("higgsfield"), true);
});

test("secret never in error text", async () => {
  stub((url, init) => url.endsWith("/files/generate-upload-url") ? json({ public_url: "https://cdn.example/in.jpg", upload_url: "https://storage.example/put", upload_headers: {} })
    : url === "https://storage.example/put" ? new Response("") : new Response(`bad request, got Key kid:ksecret123 and ksecret123`, { status: 400 }));
  await assert.rejects(V.generateShot({ ...shot, refs: [{ buf: Buffer.from("zz"), name: "b.jpg" }] }, "higgsfield"), e => { assert.ok(/400/.test(e.message)); assert.ok(!e.message.includes("ksecret123")); return true; });
});

test("estimate uses the endpoint, falls back to table on error", async () => {
  const calls = stub(happy(["completed"]));
  assert.equal(await V.estimateUsd("higgsfield", "bytedance/seedance-2.0/reference-to-video", { resolution: "720p", seconds: 5, refs: 2 }), 0.5);
  const est = calls.find(c => c.url.includes("/estimate/"));
  assert.equal(est.url, `${API}/estimate/bytedance/seedance-2.0/reference-to-video`);
  assert.equal(JSON.parse(est.body).image_urls.length, 2);
  stub(happy(["completed"], { estimate: () => new Response("boom", { status: 500 }) }));
  assert.equal(await V.estimateUsd("higgsfield", "bytedance/seedance-2.0/reference-to-video", { resolution: "720p", seconds: 5, refs: 1 }), 0.8675);
  stub(() => { throw new TypeError("offline"); });
  assert.equal(await V.estimateUsd("higgsfield", "bytedance/seedance-2.0/reference-to-video", { seconds: 5 }), 0.8675);
  assert.equal(await V.estimateUsd("fal", "bytedance/seedance-2.0/reference-to-video", { resolution: "720p", seconds: 5 }), V.shotCostUsd("fal", "bytedance/seedance-2.0/reference-to-video", "720p", 5));
});

test("status url on another host is refused", async () => {
  const calls = stub(happy(["completed"], { statusUrl: "https://evil.example/requests/r1/status" }));
  await assert.rejects(V.generateShot(shot, "higgsfield"), /unexpected host/);
  assert.ok(!calls.some(c => c.url.startsWith("https://evil.example")));
});

test("image: default model, price, ext", async () => {
  const calls = stub(happy(["queued", "completed"]));
  const r = await V.generateImage({ prompt: "a poster", refs, aspect: "9:16" });
  assert.ok(r.buf.length > 0); assert.equal(r.ext, "png"); assert.equal(r.costUsd, V.DEFAULT_IMAGE_USD);
  assert.equal(r.model, V.DEFAULT_IMAGE_MODEL);
  const sub = calls.find(c => c.method === "POST" && c.url === `${API}/${r.model}`);
  assert.equal(JSON.parse(sub.body).aspect_ratio, "9:16");
  stub(happy(["nsfw"]));
  await assert.rejects(V.generateImage({ prompt: "x" }), e => e.code === "provider_failed");
});

test("holdout model is in the table and shoots", async () => {
  assert.ok(V.MODELS["higgsfield:" + V.HOLDOUT_MODEL]);
  const calls = stub(happy(["completed"]));
  const r = await V.generateShot(shot, "higgsfield", { model: V.HOLDOUT_MODEL });
  assert.equal(r.model, V.HOLDOUT_MODEL);
  assert.ok(calls.some(c => c.url === `${API}/${V.HOLDOUT_MODEL}`));
});

test("restart reuses uploaded ref URL", async () => {
  const r2 = [{ buf: Buffer.from("restart-ref"), name: "c.jpg" }];
  const c1 = stub(happy(["completed"])); await V.generateShot({ ...shot, refs: r2 }, "higgsfield");
  assert.equal(c1.filter(c => c.url.endsWith("/files/generate-upload-url")).length, 1);
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR, "hf-uploads.json")));
  V.resetUploadCache();
  const c2 = stub(happy(["completed"])); await V.generateShot({ ...shot, refs: r2 }, "higgsfield");
  assert.equal(c2.filter(c => c.url.endsWith("/files/generate-upload-url") || c.url === "https://storage.example/put").length, 0);
  assert.equal(JSON.parse(c2.find(c => c.method === "POST" && c.url.includes("seedance")).body).image_urls[0], "https://cdn.example/in.jpg");
  // an entry older than 24 h is not reused
  const f = path.join(process.env.DATA_DIR, "hf-uploads.json"), j = JSON.parse(fs.readFileSync(f, "utf8"));
  for (const e of Object.values(j)) e.at -= 25 * 3600e3;
  fs.writeFileSync(f, JSON.stringify(j)); V.resetUploadCache();
  const c3 = stub(happy(["completed"])); await V.generateShot({ ...shot, refs: r2 }, "higgsfield");
  assert.equal(c3.filter(c => c.url.endsWith("/files/generate-upload-url")).length, 1);
});

test("idempotencyKey override is sent", async () => {
  const calls = stub(happy(["completed"]));
  await V.generateShot({ ...shot, idempotencyKey: "job-42-abc" }, "higgsfield");
  assert.equal(calls.find(c => c.method === "POST" && c.url.includes("seedance")).headers["idempotency-key"], "job-42-abc");
  const c2 = stub(happy(["completed"]));
  await V.generateImage({ prompt: "p", idempotencyKey: "img-key" });
  assert.equal(c2.find(c => c.method === "POST" && !c.url.includes("files")).headers["idempotency-key"], "img-key");
});

test("holdout and video model come from env", async () => {
  process.env.ROSTER_HF_HOLDOUT_MODEL = "x/holdout"; process.env.ROSTER_HF_VIDEO_MODEL = "x/video";
  try {
    assert.equal(V.holdoutModel(), "x/holdout");
    const calls = stub(happy(["completed"]));
    const r = await V.generateShot(shot, "higgsfield");
    assert.equal(r.model, "x/video"); assert.ok(calls.some(c => c.url === `${API}/x/video`));
  } finally { delete process.env.ROSTER_HF_HOLDOUT_MODEL; delete process.env.ROSTER_HF_VIDEO_MODEL; }
});

test("price env overrides known ids", async () => {
  const sd = "bytedance/seedance-2.0/reference-to-video";
  process.env.ROSTER_HF_VIDEO_USD_PER_SEC = "0.1"; process.env.ROSTER_HF_HOLDOUT_USD_PER_SEC = "0.02";
  try {
    stub(happy(["completed"]));
    const r = await V.generateShot(shot, "higgsfield");
    assert.equal(r.costUsd, 0.5);
    assert.equal(V.shotCostUsd("higgsfield", sd, "720p", 5), 0.5);
    assert.equal(V.shotCostUsd("higgsfield", V.HOLDOUT_MODEL, "720p", 5), 0.1);
  } finally { delete process.env.ROSTER_HF_VIDEO_USD_PER_SEC; delete process.env.ROSTER_HF_HOLDOUT_USD_PER_SEC; }
  assert.equal(V.shotCostUsd("higgsfield", sd, "720p", 5), 0.8675);
  assert.equal(V.shotCostUsd("higgsfield", sd, "480p", 5), 0.402);   // $0.0804/s is the 480p rate only
});

test("timed out: the request is cancelled at its cancel_url and the error is hf_timeout", async () => {
  process.env.ROSTER_VIDEO_TIMEOUT_MS = "1";
  try {
    const calls = stub(happy(["queued"]));
    await assert.rejects(V.generateShot(shot, "higgsfield"), e => e.code === "hf_timeout" && e.requestId === "r1" && e.cancelled === true);
    const cancel = calls.find(c => c.url === `${API}/requests/r1/cancel`);
    assert.ok(cancel, "cancel_url was called");
    assert.equal(cancel.method, "POST");
    assert.equal(cancel.headers.authorization, "Key kid:ksecret123");
  } finally { delete process.env.ROSTER_VIDEO_TIMEOUT_MS; }
});

test("status lost after retries: cancelled too, and cloudShooter reports the lost shot", async () => {
  const calls = stub((url, init) => url.endsWith("/status") ? new Response("down", { status: 503 }) : happy(["queued"])(url, init));
  const lost = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hf-lost-"));
  const shoot = V.cloudShooter({ backend: "higgsfield" }, { idem: k => "gen-" + k, onLost: x => lost.push(x) });
  await assert.rejects(shoot([{ prompt: "a lost shot", refs: [], seed: 1 }], { clips: dir }), e => e.code === "hf_timeout");
  assert.ok(calls.some(c => c.method === "POST" && c.url === `${API}/requests/r1/cancel`));
  assert.equal(lost.length, 1);
  assert.equal(lost[0].requestId, "r1"); assert.equal(lost[0].cancelled, true); assert.match(lost[0].genId, /^gen-/);
});

test("a cancel_url on another host is not called", async () => {
  process.env.ROSTER_VIDEO_TIMEOUT_MS = "1";
  try {
    const calls = stub((url, init) => init.method === "POST" && url.includes("seedance")
      ? json({ status: "queued", request_id: "r1", status_url: `${API}/requests/r1/status`, cancel_url: "https://evil.example/cancel" })
      : happy(["queued"])(url, init));
    await assert.rejects(V.generateShot(shot, "higgsfield"), e => e.code === "hf_timeout" && e.cancelled === false);
    assert.ok(!calls.some(c => c.url.startsWith("https://evil.example")));
  } finally { delete process.env.ROSTER_VIDEO_TIMEOUT_MS; }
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

test("the console's one-piece API key (KEY_ID:KEY_SECRET) works in HIGGSFIELD_KEY_ID or HIGGSFIELD_CREDENTIALS", async () => {
  const id = process.env.HIGGSFIELD_KEY_ID, sec = process.env.HIGGSFIELD_KEY_SECRET;
  try {
    delete process.env.HIGGSFIELD_KEY_SECRET;
    process.env.HIGGSFIELD_KEY_ID = "kid2:secret456";
    assert.deepEqual(V.hfCreds(), { id: "kid2", secret: "secret456" });
    assert.equal(V.available("higgsfield"), true);
    const calls = stub(happy(["completed"]));
    await V.generateShot(shot, "higgsfield");
    const api = calls.filter(c => c.url.startsWith(API));
    assert.ok(api.length > 0 && api.every(c => c.headers.authorization === "Key kid2:secret456"), JSON.stringify(api.map(c => c.headers.authorization)));
    process.env.HIGGSFIELD_KEY_ID = "no-colon-here";
    assert.equal(V.available("higgsfield"), false, "an id with no secret is not a key");
    delete process.env.HIGGSFIELD_KEY_ID;
    process.env.HIGGSFIELD_CREDENTIALS = "kid3:secret789";
    assert.deepEqual(V.hfCreds(), { id: "kid3", secret: "secret789" });
  } finally { process.env.HIGGSFIELD_KEY_ID = id; process.env.HIGGSFIELD_KEY_SECRET = sec; delete process.env.HIGGSFIELD_CREDENTIALS; }
});

test("upload: the provider's upload_headers replace ours case-insensitively, so the presigned PUT is signed for exactly them", async () => {
  const calls = stub((url, init) => {
    if (url.endsWith("/files/generate-upload-url")) return json({ public_url: "https://cdn.example/x.jpg", upload_url: "https://s3.example/put?sig=1", upload_headers: { "Content-Type": "image/jpeg", "x-amz-tagging": "retention=temporary" } });
    if (url.startsWith("https://s3.example/")) return new Response("", { status: 200 });
    return happy(["completed"])(url, init);
  });
  await V.generateShot({ ...shot, refs: [{ buf: Buffer.from("fresh-ref-" + Date.now()), name: "b.jpg" }] }, "higgsfield").catch(() => {});
  const put = calls.find(c => c.url.startsWith("https://s3.example/"));
  assert.ok(put, "the file was uploaded");
  assert.equal(put.headers["content-type"], "image/jpeg");
  assert.equal(put.headers["x-amz-tagging"], "retention=temporary");
  assert.equal(put.headers.authorization, undefined, "no Higgsfield credentials go to storage");
});
