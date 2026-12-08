// node --test: the Cast a Legend contest server (contest.mjs): hidden until opened, entries are the entrant's own paid
// reels from the round, the pool is frozen at close, and the payout happens once. Reels are injected plain objects;
// money is real wallet charges in a temp DATA_DIR. Nothing here touches the network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../store.mjs";
import { setMailer } from "../accounts.mjs";
import { sha256 } from "../http.mjs";
import * as w from "../wallet.mjs";
import * as c from "../contest.mjs";

process.env.ROSTER_MARGIN = "1.6";
process.env.ROSTER_USD_INR = "90";
process.env.ROSTER_ADMIN_TOKEN = "tok";
const ADMIN = { "x-roster-admin": "tok" };
// Wednesday 9 Dec 2026, 12:00 IST: the round runs Mon 7 Dec 00:00 IST to Sun 13 Dec 23:59:59.999 IST.
const WED = Date.UTC(2026, 11, 9, 6, 30);
const MON = Date.UTC(2026, 11, 6, 18, 30), SUN_END = Date.UTC(2026, 11, 13, 18, 30) - 1;
let now = WED, reels = [];

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "contest-"));
  process.env.DATA_DIR = dir;
  store.reset(dir); w.resetWallet(dir); c.resetContest(dir);
  setMailer({ kind: "test", send: async () => {} });
  now = WED; reels = [];
  c.setClock(() => now);
  c.setReelSource({ reelOf: id => reels.find(r => r.id === id) || null, reelsOf: org => reels.filter(r => r.org === org) });
  w.hfTopup(500, { by: "admin" });
  return dir;
}
// A finished reel for `org`, charged `inr` rupees in one shot (priceInr sets exactly what the buyer pays).
function reel(org, inr = 625, finishedAt = WED - 3600e3, id = "R" + Math.random().toString(16).slice(2, 10).toUpperCase()) {
  reels.push({ id, org, status: "done", finishedAt, spec: { who: "sherlock" }, result: { poster: `reel/${id}.jpg` } });
  if (inr) w.charge(org, id, { label: "Shot 1", costUsd: inr / 90 / 1.6, priceInr: inr });
  return id;
}
function signIn(email = "buyer@acme.in", org = "acme.in") {
  const db = store.get(), token = sha256("session:" + email);   // 64 hex characters, like a real session token
  db.users[email] = { email, domain: org, org };
  db.sessions[sha256(token)] = { email, expires: Date.now() + 3600e3 };
  return { cookie: "roster_session=" + token };
}
const call = async (method, p, body = {}, headers = {}) => {
  const r = c.routes.find(x => x[0] === method && x[1] === p);
  let out = null;
  const res = { writeHead(s, h) { out = { status: s, headers: h }; }, end(b) { out.body = b ? JSON.parse(b) : null; } };
  try { await r[2]({ req: { headers: { "x-forwarded-for": "1.2.3.4", ...headers }, socket: {} }, res, body, params: {} }); }
  catch (e) { return { status: e.status, body: { code: e.code, message: e.message } }; }
  return out;
};
const ENTRY = { postUrl: "https://www.instagram.com/reel/abc123/", handle: "@maker", adult: true, labelled: true, rules: true };
const open = () => call("POST", "/api/admin/contest", { action: "open" }, ADMIN);
const enter = (jobId, h, extra = {}) => call("POST", "/api/contest/enter", { ...ENTRY, jobId, ...extra }, h);

test("hidden until opened", async () => {
  fresh();
  assert.deepEqual((await call("GET", "/api/contest")).body, { open: false });
  assert.equal((await call("POST", "/api/admin/contest", { action: "open" })).status, 403);
});

test("open makes this IST week's round", async () => {
  fresh();
  const r = await open();
  assert.equal(r.status, 200);
  const g = (await call("GET", "/api/contest")).body;
  assert.equal(g.open, true); assert.equal(g.round.id, "2026-W50"); assert.equal(g.round.closesAt, SUN_END);
  assert.equal((await open()).status, 409);
});

test("enter a paid reel", async () => {
  fresh(); await open();
  const h = signIn();
  const id = reel("acme.in", 625);
  const mine = (await call("GET", "/api/contest/mine", {}, h)).body.reels;
  assert.deepEqual(mine.map(x => [x.id, x.spendInr, x.character, x.who]), [[id, 625, "Sherlock Holmes", "sherlock"]]);
  const r = await enter(id, h);
  assert.equal(r.status, 201); assert.equal(r.body.poolInr, 250);
  const g = (await call("GET", "/api/contest")).body;
  assert.equal(g.entries, 1); assert.equal(g.poolInr, 250); assert.equal(g.rolloverInr, 0);
  assert.deepEqual(g.wall.map(x => [x.handle, x.postUrl, x.character]), [["@maker", ENTRY.postUrl, "Sherlock Holmes"]]);
  assert.equal((await call("GET", "/api/contest/mine", {}, h)).body.reels.length, 0);
});

test("refusals", async () => {
  fresh(); await open();
  const h = signIn();
  assert.equal((await enter("Rnone", {})).status, 401);
  const theirs = reel("other.in");
  assert.equal((await enter(theirs, h)).status, 404);
  const early = reel("acme.in", 625, MON - 60e3);
  assert.equal((await enter(early, h)).body.code, "not_this_round");
  const free = reel("acme.in", 0);
  assert.equal((await enter(free, h)).body.code, "not_paid");
  const unfinished = reel("acme.in"); reels.find(x => x.id === unfinished).status = "rendering";
  assert.equal((await enter(unfinished, h)).body.code, "not_this_round");
  const ok = reel("acme.in");
  for (const postUrl of ["http://www.instagram.com/reel/1", "https://evil.example/reel", "https://instagram.com.evil.example/x", "not a url"])
    assert.equal((await enter(ok, h, { postUrl })).body.code, "bad_link", postUrl);
  for (const k of ["adult", "labelled", "rules"]) assert.equal((await enter(ok, h, { [k]: false })).body.code, "boxes", k);
  assert.equal((await enter(ok, h, { handle: "" })).body.code, "invalid_request");
  assert.equal((await enter(ok, h, { handle: "x".repeat(61) })).body.code, "invalid_request");
  assert.equal((await enter(ok, h, { postUrl: "https://youtu.be/abc" })).status, 201);
  assert.equal((await enter(ok, h)).status, 409);
});

test("entry after close is refused", async () => {
  fresh(); await open();
  const h = signIn();
  const id = reel("acme.in");
  now = SUN_END + 1;
  const r = await enter(id, h);
  assert.equal(r.status, 409); assert.equal(r.body.code, "round_closed");
  assert.equal(r.body.message, "This round has closed. Enter your reel in the next round.");
});

test("pool is frozen at close", async () => {
  fresh(); await open();
  const h = signIn();
  await enter(reel("acme.in", 1000), h);
  assert.equal((await call("POST", "/api/admin/contest", { action: "close" }, ADMIN)).status, 200);
  const before = (await call("GET", "/api/admin/contest", {}, ADMIN)).body.rounds[0];
  assert.equal(before.status, "closed"); assert.equal(before.poolInr, 400);
  w.grantComp("acme.in", 900, { by: "admin", reason: "later" });
  w.charge("acme.in", reels[reels.length - 1].id, { label: "late", costUsd: 1, priceInr: 500 });
  const after = (await call("GET", "/api/admin/contest", {}, ADMIN)).body.rounds[0];
  assert.equal(after.poolInr, 400); assert.equal(after.basePaise, before.basePaise);
  assert.deepEqual((await call("GET", "/api/contest")).body, { open: false });
  assert.equal((await enter(reel("acme.in"), h)).body.code, "round_closed");
});

async function closedRoundWith(orgs) {
  await open();
  const ids = [];
  for (const org of orgs) { const h = signIn("x@" + org, org); const r = await enter(reel(org, 1000), h, { handle: "@" + org }); ids.push(r.body.entry.id); }
  await call("POST", "/api/admin/contest", { action: "close" }, ADMIN);
  return ids;
}

test("shortlist, winner and payout once only", async () => {
  fresh();
  const [a, b, cc] = await closedRoundWith(["a.in", "b.in", "c.in"]);   // pool 1200
  for (const id of [a, b, cc]) assert.equal((await call("POST", "/api/admin/contest", { action: "shortlist", entryId: id, on: true }, ADMIN)).status, 200);
  assert.equal((await call("POST", "/api/admin/contest", { action: "winner", entryId: "nope" }, ADMIN)).status, 404);
  assert.equal((await call("POST", "/api/admin/contest", { action: "winner", entryId: a }, ADMIN)).status, 200);
  const r = await call("POST", "/api/admin/contest", { action: "payout" }, ADMIN);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.payout.payees.map(p => [p.org, p.paise, p.role]), [["a.in", 60000, "winner"], ["b.in", 30000, "shortlist"], ["c.in", 30000, "shortlist"]]);
  assert.equal(w.compsOf("a.in"), 60000);
  const again = await call("POST", "/api/admin/contest", { action: "payout" }, ADMIN);
  assert.deepEqual(again.body.payout, r.body.payout);
  assert.equal(w.compsOf("a.in"), 60000); assert.equal(w.compsOf("b.in"), 30000);
  assert.equal(w.history("a.in")[0].label, "Prize credit (round 2026-W50)");
});

test("winner must be shortlisted and shortlist holds at most 10", async () => {
  fresh();
  const ids = await closedRoundWith(Array.from({ length: 11 }, (_, i) => `o${i}.in`));
  assert.equal((await call("POST", "/api/admin/contest", { action: "winner", entryId: ids[0] }, ADMIN)).status, 409);
  for (const id of ids.slice(0, 10)) await call("POST", "/api/admin/contest", { action: "shortlist", entryId: id, on: true }, ADMIN);
  assert.equal((await call("POST", "/api/admin/contest", { action: "shortlist", entryId: ids[10], on: true }, ADMIN)).status, 409);
});

test("shortlisting needs a closed round", async () => {
  fresh(); await open();
  const h = signIn();
  const r = await enter(reel("acme.in"), h);
  assert.equal((await call("POST", "/api/admin/contest", { action: "shortlist", entryId: r.body.entry.id, on: true }, ADMIN)).status, 409);
});

test("rollover carries to the next round", async () => {
  fresh();
  const [a] = await closedRoundWith(["a.in"]);   // pool 400; winner alone gets 200, 200 rolls over
  await call("POST", "/api/admin/contest", { action: "shortlist", entryId: a, on: true }, ADMIN);
  await call("POST", "/api/admin/contest", { action: "winner", entryId: a }, ADMIN);
  assert.equal((await call("POST", "/api/admin/contest", { action: "payout" }, ADMIN)).body.payout.rolloverOutPaise, 20000);
  now = SUN_END + 3 * 86400e3;   // the next week
  await open();
  const g = (await call("GET", "/api/contest")).body;
  assert.equal(g.round.id, "2026-W51"); assert.equal(g.poolInr, 200); assert.equal(g.rolloverInr, 200);
});

test("comp-funded entry adds nothing", async () => {
  fresh(); await open();
  w.grantComp("acme.in", 2000, { by: "admin", reason: "earlier prize" });
  const h = signIn();
  assert.equal((await enter(reel("acme.in", 625), h)).body.poolInr, 0);
});

test("the desk flags a handle shared by two orgs", async () => {
  fresh(); await open();
  await enter(reel("a.in"), signIn("x@a.in", "a.in"), { handle: "@Same" });
  await enter(reel("b.in"), signIn("x@b.in", "b.in"), { handle: "@same" });
  const d = (await call("GET", "/api/admin/contest", {}, ADMIN)).body.rounds[0];
  assert.deepEqual(d.entries.map(e => e.dupHandle), [true, true]);
});

test("contest.json survives a reload with its rollover", async () => {
  const dir = fresh();
  const [a] = await closedRoundWith(["a.in"]);
  await call("POST", "/api/admin/contest", { action: "shortlist", entryId: a, on: true }, ADMIN);
  await call("POST", "/api/admin/contest", { action: "winner", entryId: a }, ADMIN);
  await call("POST", "/api/admin/contest", { action: "payout" }, ADMIN);
  c.resetContest(dir);
  assert.equal(c.rolloverPaise(), 20000);
});

// Review finding 1: the spec opens the next round on Monday and pays the last one Tuesday to Thursday.
test("the last round is judged and paid after the next one opens", async () => {
  fresh();
  const [a] = await closedRoundWith(["a.in"]);
  now = SUN_END + 2 * 86400e3; await open();          // Tuesday of the next week: W51 is open, W50 closed and unpaid
  assert.equal((await call("POST", "/api/admin/contest", { action: "shortlist", entryId: a, on: true }, ADMIN)).status, 200);
  assert.equal((await call("POST", "/api/admin/contest", { action: "winner", entryId: a }, ADMIN)).status, 200);
  const p = await call("POST", "/api/admin/contest", { action: "payout" }, ADMIN);   // defaults to the oldest unpaid closed round
  assert.equal(p.status, 200, JSON.stringify(p.body));
  const rs = (await call("GET", "/api/admin/contest", {}, ADMIN)).body.rounds;
  assert.equal(rs.find(r => r.id === "2026-W50").status, "paid");
  assert.equal(rs.find(r => r.id === "2026-W51").status, "open");
  assert.equal(w.compsOf("a.in"), 20000);
  // Its rollover feeds the round that is open now.
  assert.equal((await call("GET", "/api/contest")).body.rolloverInr, 200);
  // A named round works too, and an unknown one is refused.
  assert.equal((await call("POST", "/api/admin/contest", { action: "payout", roundId: "2026-W49" }, ADMIN)).status, 404);
});

// Review finding 2: no winner means the whole pool rolls over, on purpose, never by accident.
test("a round with no winner rolls its whole pool over", async () => {
  fresh();
  await closedRoundWith(["a.in"]);                     // pool 400
  const refused = await call("POST", "/api/admin/contest", { action: "payout" }, ADMIN);
  assert.equal(refused.status, 409); assert.equal(refused.body.code, "no_winner");
  const r = await call("POST", "/api/admin/contest", { action: "payout", noWinner: true }, ADMIN);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.payout.payees, []); assert.equal(r.body.payout.rolloverOutPaise, 40000);
  assert.equal(w.compsOf("a.in"), 0);
  now = SUN_END + 3 * 86400e3; await open();
  assert.equal((await call("GET", "/api/contest")).body.rolloverInr, 400);
});
