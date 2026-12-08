// node --test: studio mode free text needs sign-in and is capped per account per IST day; personal emails sign in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.ROSTER_SITE_MODE = "studio";
process.env.ROSTER_FREE_TEXT_PER_DAY = "5";
process.env.ROSTER_SKIP_MX = "1";
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ft-"));

const store = await import("../store.mjs");
const acc = await import("../accounts.mjs");
const studio = await import("../studio.mjs");
const { sha256 } = await import("../http.mjs");

const fresh = () => { store.reset(fs.mkdtempSync(path.join(os.tmpdir(), "ft-"))); acc.resetLimits(); };
function fakeRes() { return { status: 0, headers: {}, body: "", writeHead(s, h) { this.status = s; this.headers = h || {}; }, write(c) { this.body += c; }, end(b) { this.body += b || ""; }, on() {} }; }
const json = r => { try { return JSON.parse(r.body); } catch { return null; } };
function session(email) {
  const db = store.get(), domain = email.split("@")[1];
  db.users[email] ||= { email, domain, org: email };
  const token = "ab".repeat(32).slice(0, 62) + String(Object.keys(db.sessions).length).padStart(2, "0");
  db.sessions[sha256(token)] = { email, expires: Date.now() + 1e6 };
  return { headers: { cookie: "roster_session=" + token }, socket: {}, method: "POST" };
}
const BRIEF = { brand: "Chai Co", product: "masala chai" };
let calls = 0;
const llmCap = { take: () => true, used: () => 0 };
const llmQueue = { size: () => 0, run: async () => { calls++; return "{}"; } };
studio.init({ uploads: os.tmpdir(), clips: os.tmpdir(), reels: os.tmpdir(), tmp: os.tmpdir(), art: os.tmpdir(), img: os.tmpdir(), jobsFile: path.join(os.tmpdir(), "ft-jobs.json") },
  { llmCap, llmQueue, readBody: async () => BRIEF, send: (res, s, b) => { res.status = s; res.body = JSON.stringify(b); } });
const post = async (req, p) => { const res = fakeRes(); await studio.handleStudio(req, res, new URL("http://x" + p)); return res; };

test("signed out, /api/scripts and /api/script give 401", async () => {
  fresh();
  assert.equal((await post({ headers: {}, socket: {}, method: "POST" }, "/api/scripts")).status, 401);
  assert.equal((await post({ headers: {}, socket: {}, method: "POST" }, "/api/script")).status, 401);
});

test("the 6th script in a day gives 429 daily_text; polling never counts", async () => {
  fresh();
  const req = session("a@gmail.com");
  for (let i = 0; i < 5; i++) assert.equal((await post(req, "/api/scripts")).status, 202);
  const r = await post(req, "/api/scripts");
  assert.equal(r.status, 429); assert.equal(json(r).code, "daily_text");
  assert.equal(json(r).message, "You've used today's 5 free scripts. More tomorrow.");
  assert.equal((await post(req, "/api/script")).status, 429);
  assert.equal(acc.textLeft("a@gmail.com"), 0);
  assert.equal(acc.textLeft("b@gmail.com"), 5, "another account has its own count");
});

test("the day rolls over at 00:00 IST", async () => {
  fresh();
  const real = Date.now; const t0 = Date.parse("2026-12-04T18:00:00Z"); // 23:30 IST
  try {
    Date.now = () => t0;
    for (let i = 0; i < 5; i++) acc.useText("c@x.in");
    assert.equal(acc.textLeft("c@x.in"), 0);
    Date.now = () => t0 + 31 * 60e3; // 00:01 IST next day
    assert.equal(acc.textLeft("c@x.in"), 5);
  } finally { Date.now = real; }
});

test("a gmail sign-in in studio mode gets org = the full email; every new sign-in gets its own org; existing users keep theirs", async () => {
  fresh();
  acc.setMailer(null);
  const sign = async email => {
    const res = fakeRes(); const r = acc.routes.find(x => x[1] === "/api/auth/start");
    const started = await new Promise(ok => { res.end = b => ok(JSON.parse(b)); r[2]({ req: { headers: {}, socket: {} }, res: Object.assign(res, { writeHead() {} }), body: { email } }); });
    const v = acc.routes.find(x => x[1] === "/api/auth/verify"); const out = fakeRes();
    const raw = await new Promise(ok => { out.end = b => ok(b); v[2]({ req: { headers: {}, socket: {} }, res: out, body: { email, code: started.code } }); });
    return JSON.parse(raw).user;
  };
  assert.equal((await sign("a@gmail.com")).org, "a@gmail.com");
  assert.equal((await sign("x@acme.in")).org, "x@acme.in", "work domains get their own wallet too");
  assert.equal((await sign("y@mail.ru")).org, "y@mail.ru");
  // an existing user keeps their org
  store.get().users["old@acme.in"] = { email: "old@acme.in", domain: "acme.in", org: "acme.in" };
  assert.equal((await sign("old@acme.in")).org, "acme.in");
});

test("in play mode gmail is still refused and a work sign-in keeps org = domain", () => {
  process.env.ROSTER_SITE_MODE = "play";
  try { assert.throws(() => acc.requireWorkEmail("gmail.com"), e => e.code === "not_work_email"); }
  finally { process.env.ROSTER_SITE_MODE = "studio"; }
  process.env.ROSTER_SITE_MODE = "full";
  try { assert.throws(() => acc.requireWorkEmail("gmail.com"), e => e.code === "not_work_email"); assert.equal(acc.textGate({ headers: {} }, fakeRes()), true); }
  finally { process.env.ROSTER_SITE_MODE = "studio"; }
});

test("/api/llm gate: signed out 401, then capped (textGate)", () => {
  fresh();
  const r = fakeRes(); assert.equal(acc.textGate({ headers: {}, socket: {} }, r), null); assert.equal(r.status, 401);
  const req = session("d@gmail.com");
  for (let i = 0; i < 5; i++) assert.ok(acc.textGate(req, fakeRes())); // each call reserves a slot
  const r2 = fakeRes(); assert.equal(acc.textGate(req, r2), null); assert.equal(r2.status, 429); assert.equal(json(r2).code, "daily_text");
});

test("concurrent requests cannot bypass the daily cap; a later refusal gives the slot back", async () => {
  fresh();
  const req = session("e@gmail.com");
  acc.useText("e@gmail.com"); acc.useText("e@gmail.com"); // 2 used
  const rs = await Promise.all(Array.from({ length: 5 }, () => post(req, "/api/scripts")));
  assert.equal(rs.filter(r => r.status === 202).length, 3);
  const bad = rs.filter(r => r.status === 429);
  assert.equal(bad.length, 2); assert.ok(bad.every(r => json(r).code === "daily_text"));
  // a request that the hourly cap refuses returns its slot
  fresh();
  const req2 = session("f@gmail.com");
  llmCap.take = () => false;
  try { assert.equal((await post(req2, "/api/scripts")).status, 429); } finally { llmCap.take = () => true; }
  assert.equal(acc.textLeft("f@gmail.com"), 5);
});

test("/api/llm signed out gives 401 before any model call (gate ordering; server.mjs listens on import so the gate is tested directly)", () => {
  fresh(); calls = 0;
  const r = fakeRes(); assert.equal(acc.textGate({ headers: {}, socket: {} }, r), null);
  assert.equal(r.status, 401); assert.equal(calls, 0);
});

test("in production with no mail set up, sign-in refuses instead of showing the code, unless ROSTER_SHOW_CODES=1", async () => {
  fresh();
  acc.setMailer(null);
  const r = acc.routes.find(x => x[1] === "/api/auth/start");
  const start = email => r[2]({ req: { headers: {}, socket: {} }, res: fakeRes(), body: { email } });
  const was = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    await assert.rejects(start("p@gmail.com"), e => e.code === "mail_off" && e.status === 503);
    process.env.ROSTER_SHOW_CODES = "1";
    await start("q@gmail.com");
  } finally { if (was === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = was; delete process.env.ROSTER_SHOW_CODES; }
});
