// node --test: the /today/ page's daily view counts and the return rate in traction.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../store.mjs";
import { routes } from "../growth.mjs";
import { istDate } from "../track.mjs";

const UA = { "user-agent": "Mozilla/5.0 (iPhone) Safari", "x-forwarded-for": "1.2.3.4" };
const call = async (method, p, body = {}, headers = UA) => {
  const r = routes.find(x => x[0] === method && x[1] === p);
  let out = null;
  const res = { writeHead(s, h) { out = { status: s, headers: h }; }, end(b) { out.body = b ? JSON.parse(b) : null; } };
  await r[2]({ req: { headers, socket: {} }, res, body });
  return out;
};

test("today_view counts by age; bad ages and bots count nothing extra", async () => {
  store.reset(fs.mkdtempSync(path.join(os.tmpdir(), "today-")));
  await call("POST", "/api/events", { e: "today_view", a: 0, s: 1 });
  await call("POST", "/api/events", { e: "today_view", a: 0, s: 1 });
  await call("POST", "/api/events", { e: "today_view", a: 7, s: 8 });
  await call("POST", "/api/events", { e: "today_view", a: 45, s: 2 });
  await call("POST", "/api/events", { e: "today_view", a: -3 });
  await call("POST", "/api/events", { e: "today_view", a: "x" });
  await call("POST", "/api/events", { e: "today_view", a: 0 }, { "user-agent": "Googlebot/2.1" });
  await call("POST", "/api/events", { e: "today_share" });
  const day = store.get().stats.__today[istDate()];
  assert.deepEqual(day, { "0": 2, "7": 1, "31+": 1 });
  const f = store.get().stats.__funnel[istDate()];
  assert.equal(f.today_view, 6);
  assert.equal(f.today_share, 1);
});

test("traction shows starters and day-7 returners by start day", async () => {
  store.reset(fs.mkdtempSync(path.join(os.tmpdir(), "today-")));
  const start = istDate(Date.now() - 7 * 86400e3), now = istDate();
  store.get().stats.__today = { [start]: { "0": 4 }, [now]: { "7": 1, "0": 2 } };
  process.env.ROSTER_ADMIN_TOKEN = "t";
  const r = await call("GET", "/api/admin/traction", {}, { ...UA, "x-roster-admin": "t" });
  const row = r.body.today.find(x => x.day === start);
  assert.equal(row.starters, 4);
  assert.equal(row.d7, 1);
  assert.equal(r.body.today.find(x => x.day === now).views, 3);
});
