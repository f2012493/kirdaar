// node --test: the suggestion box, the poll, and the quit-moment counts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../store.mjs";
import { routes, POLL, _resetLimits } from "../feedback.mjs";
import * as pm from "../playmetrics.mjs";
import { allowed } from "../playonly.mjs";

const call = async (method, p, body = {}, headers = {}) => {
  const r = routes.find(x => x[0] === method && x[1] === p);
  let out = null;
  const res = { writeHead(s, h) { out = { status: s, headers: h }; }, end(b) { out.body = b ? JSON.parse(b) : null; } };
  try { await r[2]({ req: { headers: { "x-forwarded-for": "1.2.3.4", ...headers }, socket: {} }, res, body }); }
  catch (e) { return { status: e.status, body: { code: e.code } }; }
  return out;
};
const fresh = () => { _resetLimits(); store.reset(fs.mkdtempSync(path.join(os.tmpdir(), "fb-"))); };

test("a suggestion is kept with its game; links and empty notes are refused", async () => {
  fresh();
  assert.equal((await call("POST", "/api/play/feedback", { text: "Add pets please", g: "run" })).status, 201);
  assert.equal((await call("POST", "/api/play/feedback", { text: "see www.spam.example" })).status, 400);
  assert.equal((await call("POST", "/api/play/feedback", { text: "a" })).status, 400);
  assert.equal((await call("POST", "/api/play/feedback", { text: "x", pick: "nope" })).status, 400);
  const list = Object.values(store.get().feedback);
  assert.equal(list.length, 1); assert.equal(list[0].g, "run"); assert.equal(list[0].text, "Add pets please");
});

test("the honeypot is accepted silently and stores nothing", async () => {
  fresh();
  assert.equal((await call("POST", "/api/play/feedback", { text: "hello there", hp: "bot" })).status, 201);
  assert.equal(Object.keys(store.get().feedback).length, 0);
});

test("one vote per device: a second pick moves the vote", async () => {
  fresh();
  const [a, b] = POLL.options;
  let r = await call("POST", "/api/play/feedback", { pick: a.id, d: "abcdefghijkl" });
  assert.equal(r.body.poll.options.find(o => o.id === a.id).votes, 1);
  await call("POST", "/api/play/feedback", { pick: a.id, d: "abcdefghijkl" });
  r = await call("POST", "/api/play/feedback", { pick: b.id, d: "abcdefghijkl" });
  assert.equal(r.body.poll.options.find(o => o.id === a.id).votes, 0);
  assert.equal(r.body.poll.options.find(o => o.id === b.id).votes, 1);
  await call("POST", "/api/play/feedback", { pick: b.id, d: "mnopqrstuvwx" });
  r = await call("GET", "/api/play/poll");
  assert.equal(r.body.poll.options.find(o => o.id === b.id).votes, 2);
});

test("rate limit: 20 an hour from one address", async () => {
  fresh();
  for (let i = 0; i < 20; i++) assert.equal((await call("POST", "/api/play/feedback", { text: "idea " + i })).status, 201);
  assert.equal((await call("POST", "/api/play/feedback", { text: "one more" })).status, 429);
});

test("admin list needs the token", async () => {
  fresh(); process.env.ROSTER_ADMIN_TOKEN = "tok";
  await call("POST", "/api/play/feedback", { text: "More levels", g: "tower" });
  assert.equal((await call("GET", "/api/admin/feedback")).status, 403);
  const r = await call("GET", "/api/admin/feedback", {}, { "x-roster-admin": "tok" });
  assert.equal(r.status, 200); assert.equal(r.body.byGame.tower, 1); assert.equal(r.body.feedback[0].text, "More levels");
});

test("feedback and polls survive a reload", async () => {
  fresh();
  await call("POST", "/api/play/feedback", { text: "Night mode", pick: POLL.options[0].id, d: "abcdefghijkl" });
  store.flush(); store.reset();
  assert.equal(Object.values(store.get().feedback)[0].text, "Night mode");
  assert.equal(store.get().polls[POLL.id].votes[POLL.options[0].id], 1);
});

test("quit moments are bucketed per game and reported", () => {
  const stats = {}, day = "2026-12-03";
  for (const t of [3, 15, 15, 45, 400]) pm.record(stats, { d: "abcdefghijkl", g: "run", step: "quit", t }, day);
  assert.deepEqual(stats.__gquit[day].run, [1, 2, 1, 0, 1]);
  const row = pm.metrics(stats, day).games.find(g => g.game === "run");
  assert.equal(row.quits, 5); assert.equal(row.quitAt["10-30 s"], 2);
});

test("play-only mode lets the feedback and poll paths through", () => {
  assert.ok(allowed("POST", "/api/play/feedback"));
  assert.ok(allowed("GET", "/api/play/poll"));
  assert.ok(allowed("GET", "/api/admin/feedback"));
});
