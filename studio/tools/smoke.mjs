// End-to-end smoke test of a DRAFT Kirdaar container: the Python API behind the studio, a script from the text
// model, a storyboard still and a two-shot reel from MaxFusion. Point the draft's MAXFUSION_BASE at tools/fakemf.mjs (…/api/v1)
// and its ANTHROPIC_BASE_URL (or LLM_BASE_URL) at a stand-in; it records a fake provider float, so it refuses any
// host but this machine.
//   ROSTER_ADMIN_TOKEN=... node tools/smoke.mjs http://127.0.0.1:8094
const base = process.argv[2] || "http://127.0.0.1:8094", ADMIN = process.env.ROSTER_ADMIN_TOKEN;
if (!ADMIN) { console.error("smoke: set ROSTER_ADMIN_TOKEN"); process.exit(2); }
if (!["127.0.0.1", "localhost"].includes(new URL(base).hostname)) { console.error("smoke: only runs against a draft on this machine"); process.exit(2); }

let failed = 0;
const ok = (cond, what, detail = "") => { console.log(`${cond ? "PASS" : "FAIL"} ${what}${detail ? " · " + detail : ""}`); if (!cond) failed++; return cond; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(method, p, body, headers = {}) {
  const r = await fetch(base + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch {}
  return { status: r.status, body: j, text, type: r.headers.get("content-type") || "", cookie: (r.headers.get("set-cookie") || "").split(";")[0] };
}
const admin = { "x-roster-admin": ADMIN };

// 1. Both processes answer, through the one port.
const h = await call("GET", "/api/health");
ok(h.status === 200 && h.body.ok, "studio health", `text ${h.body.text?.provider}:${h.body.text?.model}`);
const v1 = await call("GET", "/api/v1/health");
ok(v1.status === 200, "Python API through the studio (/api/v1/health)");
const chars = await call("GET", "/api/v1/characters");
ok(chars.status === 200 && (chars.body.characters || chars.body.data || chars.body).length !== 0, "characters list");
const mcp = await call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" });
ok(mcp.status === 200 && (mcp.body.result?.tools || []).length > 0, "MCP tools/list", `${mcp.body.result?.tools?.length} tools`);
const home = await call("GET", "/");
ok(home.status === 200 && /<html/i.test(home.text), "home page");
const play = await call("GET", "/play/");
ok(play.status === 200, "games hub");

// 2. A buyer signs in, accepts the terms and is funded.
const email = `kirdaar.smoke.${Date.now().toString(36)}@gmail.com`, ip = { "x-forwarded-for": "10.88.0.1" };
ok((await call("POST", "/api/admin/wallet", { hfUsd: 50 }, admin)).status < 300, "admin records provider float");
const start = await call("POST", "/api/auth/start", { email }, ip);
const verify = await call("POST", "/api/auth/verify", { email, code: start.body.code }, ip);
if (!ok(verify.status < 300 && verify.cookie, "sign in", start.body.code ? "" : "no code in reply (mail configured?)")) process.exit(1);
const me = { ...ip, cookie: verify.cookie };
const w0 = await call("GET", "/api/wallet", null, me);
await call("POST", "/api/wallet/terms", { version: w0.body.termsVersion }, me);
const top = await call("POST", "/api/wallet/topup", { amountInr: 2000, state: "MH" }, me);
ok((await call("POST", "/api/admin/wallet", { ref: top.body.ref }, admin)).status < 300, "top-up credited");

// 3. A script from the text model.
const brief = { brand: "Smoke Soap", product: "glycerine soap", who: "sherlock", format: "pov" };
const sj = await call("POST", "/api/scripts", brief, me);
let script = null, fallback = true;
for (let i = 0; i < 60 && sj.body.id; i++) {
  const r = await call("GET", "/api/scripts/" + sj.body.id, null, me);
  if (r.body.status === "done") { script = r.body.script; fallback = r.body.fallback; break; }
  await sleep(1000);
}
ok(script && !fallback && script.shots?.length >= 2, "script written by the text model", script ? `"${script.shots[0].line}"` : sj.text.slice(0, 120));

// 4. A storyboard still (MaxFusion image).
const ask = await call("POST", "/api/image", { prompt: "a detective in a London study, ink drawing", shot: 1 }, me);
const still = ask.status === 409 ? await call("POST", "/api/image", { prompt: "a detective in a London study, ink drawing", shot: 1, confirmPriceInr: ask.body.priceInr }, me) : ask;
ok(still.status === 200 && still.body.url, "storyboard still", still.body.url || still.text.slice(0, 160));
if (still.body.url) { const f = await fetch(base + "/" + still.body.url); ok(f.ok && (f.headers.get("content-type") || "").startsWith("image/"), "still is served", f.headers.get("content-type")); }

// 5. A two-shot reel (MaxFusion video, then ffmpeg assembly with captions and music).
const shots = (script?.shots || []).slice(0, 2);
const reel = await call("POST", "/api/reels", { ...brief, shots, holdout: [] }, me);
const id = reel.body.reel?.id;
ok(!!id, "reel approved", id || `${reel.status} ${reel.text.slice(0, 160)}`);
let final = null;
for (let i = 0; i < 180 && id; i++) {
  const r = await call("GET", "/api/reels/" + id, null, me);
  if (["done", "failed"].includes(r.body.reel?.status)) { final = r.body.reel; break; }
  await sleep(2000);
}
ok(final?.status === "done" && final.video, "reel rendered", final ? `${final.status} ${final.message || final.video}` : "timed out");
if (final?.video) {
  const f = await fetch(new URL(final.video, base + "/"));
  const len = Number(f.headers.get("content-length") || (await f.arrayBuffer()).byteLength);
  ok(f.ok && len > 10000, "reel video is served", `${len} bytes`);
}
const w1 = await call("GET", "/api/wallet", null, me);
ok(w1.body.balance?.balanceInr < 2000, "wallet charged", `₹${w1.body.balance?.balanceInr} left`);

console.log(failed ? `smoke: ${failed} failed` : "smoke: all passed");
process.exit(failed ? 1 : 0);
