// Render load test against a DRAFT Kirdaar server in studio mode whose MaxFusion is tools/fakemf.mjs.
//   ROSTER_ADMIN_TOKEN=... node tools/load/renders.mjs http://127.0.0.1:8094 50 [http://127.0.0.1:8095]
// N buyers sign in (codes come back in the reply: the draft has no mail.env, so no email is ever sent; sign-in only checks
// that the domain takes mail, hence gmail.com addresses; in studio mode each address is its own wallet), accept the terms, top up Rs 2,000 each, the
// admin credits them and records the float; then every buyer approves a two-shot reel at the same moment.
// Pass: every reel ends done or failed with a message; no open holds at the end; each balance = 2,000 - what its reel
// charged; no Kirdaar 5xx; queue places shown while waiting; by the time N clips have finished, >= 90% of buyers have one
// (accounts take turns; first-come-first-served would have finished both clips of the first N/2 buyers instead).
const [base, nArg = "50", fake = "http://127.0.0.1:8095"] = process.argv.slice(2);
const N = Number(nArg), ADMIN = process.env.ROSTER_ADMIN_TOKEN;
if (!base || !ADMIN) { console.error("usage: ROSTER_ADMIN_TOKEN=... node tools/load/renders.mjs <base url> [n] [fake maxfusion url]"); process.exit(2); }
// It records a fake provider float on the server: on the live site that would let reels start with no real money behind them.
let host = ""; try { host = new URL(base).hostname; } catch {}
if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(host)) { console.error(`renders.mjs only runs against a draft on this machine (127.0.0.1 or localhost), not ${host || base}.`); process.exit(2); }
const fivexx = [];
async function call(method, p, body, headers = {}) {
  const r = await fetch(base + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status >= 500) fivexx.push(`${method} ${p} ${r.status} ${j.code || ""}`);
  return { status: r.status, body: j, cookie: (r.headers.get("set-cookie") || "").split(";")[0] };
}
const admin = { "x-roster-admin": ADMIN };
const pad = i => String(i).padStart(3, "0");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`); return r.body; };

const t0 = Date.now(), RUN = t0.toString(36);   // in every shot, so a rerun renders fresh clips instead of reusing cached ones
must(await call("POST", "/api/admin/wallet", { hfUsd: 400 }, admin), "record float");
// Sign in and fund, ten at a time.
const buyers = [];
for (let i = 1; i <= N; i += 10) {
  await Promise.all(Array.from({ length: Math.min(10, N - i + 1) }, async (_, k) => {
    const n = i + k, email = `castly.load.${pad(n)}@gmail.com`, ip = { "x-forwarded-for": `10.77.${n >> 8}.${n & 255}` };
    const code = must(await call("POST", "/api/auth/start", { email }, ip), "sign-in start " + n).code;
    const v = await call("POST", "/api/auth/verify", { email, code }, ip); must(v, "sign-in verify " + n);
    const h = { ...ip, cookie: v.cookie };
    must(await call("POST", "/api/wallet/terms", { version: must(await call("GET", "/api/wallet", null, h), "wallet").termsVersion }, h), "terms " + n);
    const t = must(await call("POST", "/api/wallet/topup", { amountInr: 2000, state: "MH" }, h), "top-up " + n);
    must(await call("POST", "/api/admin/wallet", { ref: t.ref }, admin), "credit " + n);
    buyers.push({ n, brand: "Load" + pad(n), h });
  }));
}
console.log(`renders: ${buyers.length} buyers signed in and funded in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

// Balances before the run, so the test can run again against the same draft.
for (const b of buyers) b.before = must(await call("GET", "/api/wallet", null, b.h), "wallet").balance.balanceInr;
// Everyone approves at once.
const t1 = Date.now();
await Promise.all(buyers.map(async b => {
  const r = await call("POST", "/api/reels", { who: "sherlock", format: "pov", brand: b.brand, product: `${b.brand} test soap`,
    shots: [{ action: `${b.brand} ${RUN}: the detective walks into the bathroom`, line: "Elementary, my dear friend" }, { action: `${b.brand} ${RUN}: he holds up the soap`, line: "Clean as a solved case" }], holdout: [] }, b.h);
  b.start = r.status; b.id = r.body?.reel?.id; b.first = r.body?.reel;
  if (!b.id) b.error = `${r.status} ${r.body?.code} ${r.body?.message}`;
}));
const started = buyers.filter(b => b.id);
console.log(`renders: ${started.length}/${N} approved in ${((Date.now() - t1) / 1000).toFixed(1)} s; refused: ${buyers.filter(b => !b.id).map(b => b.error).slice(0, 5).join(" | ") || "none"}`);

let maxHolds = 0, placesSeen = 0, maxAhead = 0, sampled = false, fairAt = null;
for (;;) {
  await Promise.all(started.map(async b => { if (b.final) return; const r = await call("GET", `/api/reels/${b.id}`, null, b.h); b.reel = r.body.reel; if (["done", "failed"].includes(b.reel?.status)) b.final = b.reel; }));
  const d = await call("GET", "/api/admin/wallet", null, admin);
  maxHolds = Math.max(maxHolds, d.body.holds?.length || 0);
  const ahead = started.filter(b => !b.final && b.reel?.ahead > 0);
  placesSeen = Math.max(placesSeen, ahead.length); maxAhead = Math.max(maxAhead, ...ahead.map(b => b.reel.ahead), 0);
  if (!sampled && ahead.length) { sampled = true; console.log("renders: sample places: " + ahead.slice(0, 6).map(b => `${b.brand} ${b.reel.ahead} ahead, ~${b.reel.minutesLeft} min`).join("; ")); }
  // Fairness: how many buyers have a finished clip once N clips have finished in all.
  const doneClips = started.reduce((n, b) => n + (b.reel?.progress?.done || 0), 0);
  if (fairAt === null && doneClips >= started.length) fairAt = { clips: doneClips, buyers: started.filter(b => (b.reel?.progress?.done || 0) > 0).length };
  const left = started.filter(b => !b.final).length;
  if (!left) break;
  if (Date.now() - t1 > 45 * 60e3) { console.log(`renders: gave up after 45 min with ${left} unfinished`); break; }
  await sleep(3000);
}
const elapsed = ((Date.now() - t1) / 1000).toFixed(0);
const done = started.filter(b => b.final?.status === "done"), failed = started.filter(b => b.final?.status === "failed");
const unclean = failed.filter(b => !b.final.message);
// Balances: with nothing held, each wallet = 2,000 - its reel's charges.
const mism = [];
for (const b of started) {
  const r = await call("GET", `/api/reels/${b.id}`, null, b.h), w = await call("GET", "/api/wallet", null, b.h);
  const want = Math.round((b.before - (r.body.reel?.receipt?.totalInr || 0)) * 100) / 100;
  if (w.body.balance?.balanceInr !== want || w.body.balance?.heldInr !== 0) mism.push(`${b.brand}: balance ${w.body.balance?.balanceInr} held ${w.body.balance?.heldInr}, want ${want}`);
}
const holdsEnd = (await call("GET", "/api/admin/wallet", null, admin)).body.holds?.length ?? -1;
const stats = await (await fetch(fake + "/stats")).json().catch(() => null);
console.log(`renders: ${done.length} done, ${failed.length} failed (${unclean.length} without a message) in ${elapsed} s`);
if (failed.length) console.log("renders: failures: " + [...new Set(failed.map(b => b.final.message))].slice(0, 5).join(" | "));
console.log(`renders: open holds max ${maxHolds}, at the end ${holdsEnd}; reels showing a place at once: ${placesSeen} (most ahead ${maxAhead})`);
console.log(`renders: balance mismatches ${mism.length}${mism.length ? ": " + mism.slice(0, 5).join("; ") : ""}`);
console.log(`renders: Kirdaar 5xx ${fivexx.length}${fivexx.length ? ": " + fivexx.slice(0, 5).join("; ") : ""}`);
if (stats) console.log(`renders: provider saw ${stats.submits} submits (${stats.refused} refused with 429/500, ${stats.completed} completed)`);
console.log(`renders: turns: when ${fairAt?.clips ?? "?"} clips had finished, ${fairAt?.buyers ?? "?"} of ${started.length} buyers had one`);
const pass = started.length === N && unclean.length === 0 && done.length + failed.length === N && holdsEnd === 0 && mism.length === 0 && fivexx.length === 0 && placesSeen > 0 && !!fairAt && fairAt.buyers >= 0.9 * started.length;
console.log(pass ? "renders: PASS" : "renders: FAIL");
process.exit(pass ? 0 : 1);
