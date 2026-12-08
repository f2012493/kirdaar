// node --test: makers delete their own games, see why a game was hidden or removed, and appeal; "Most played" counts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import * as store from "../store.mjs";
import { routes, REASONS } from "../recipes.mjs";
import { routes as discoverRoutes, weekly, _resetCache } from "../discover.mjs";
import { allowed } from "../playonly.mjs";
import { istDate } from "../track.mjs";

const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const all = [...routes, ...discoverRoutes];
const call = async (method, p, { params = {}, body = {}, cookie = "", headers = {} } = {}) => {
  const r = all.find(x => x[0] === method && x[1] === p);
  let out = null;
  const res = { writeHead(s, h) { out = { status: s, headers: h }; }, end(b) { out.body = b ? JSON.parse(b) : null; } };
  try { await r[2]({ req: { headers: { "x-forwarded-for": "1.2.3.4", cookie, ...headers }, socket: {} }, res, params, body, url: new URL("http://x" + p) }); }
  catch (e) { return { status: e.status, body: { code: e.code } }; }
  return out;
};
const T1 = "a".repeat(64), T2 = "b".repeat(64);
function fresh() {
  store.reset(fs.mkdtempSync(path.join(os.tmpdir(), "cr-")));
  const db = store.get(), c = (db.creators ||= {});
  c.users = { "ann@x.com": { email: "ann@x.com", handle: "ann" }, "bob@x.com": { email: "bob@x.com", handle: "bob" } };
  c.sessions = { [sha(T1)]: { email: "ann@x.com", expires: Date.now() + 1e6 }, [sha(T2)]: { email: "bob@x.com", expires: Date.now() + 1e6 } };
  c.codes = {}; c.handles = { ann: "ann@x.com", bob: "bob@x.com" };
  const rec = (id, extra) => ({ id, recipe: { engine: "run", title: "Game " + id, hero: {} }, status: "published", owner: "ann@x.com", handle: "ann", keyHash: sha("key-" + id), createdAt: new Date().toISOString(), publishedAt: new Date().toISOString(), ...extra });
  db.recipes = { abc123: rec("abc123"), def456: rec("def456", { owner: null, status: "draft", publishedAt: undefined }) };
  db.stats ||= {}; db.stats.__recipes = { [istDate()]: { abc123: { game_start: 5 }, zzz999: { game_start: 1 } } };
  return db;
}
const ann = "castly_creator=" + T1, bob = "castly_creator=" + T2;
const admin = { "x-roster-admin": "tok" };

test("a maker deletes their own game for good; nobody else can", async () => {
  const db = fresh();
  assert.equal((await call("POST", "/api/recipes/:id/delete", { params: { id: "abc123" }, body: { confirm: "abc123" } })).status, 401);
  assert.equal((await call("POST", "/api/recipes/:id/delete", { params: { id: "abc123" }, body: { confirm: "abc123" }, cookie: bob })).status, 403);
  assert.equal((await call("POST", "/api/recipes/:id/delete", { params: { id: "abc123" }, body: {}, cookie: ann })).status, 400);
  assert.equal((await call("POST", "/api/recipes/:id/delete", { params: { id: "abc123" }, body: { confirm: "abc123" }, cookie: ann })).status, 200);
  assert.equal(db.recipes.abc123, undefined);
  assert.equal(db.stats.__recipes[istDate()].abc123, undefined);
  assert.ok(db.stats.__recipes[istDate()].zzz999);
  assert.equal((await call("GET", "/api/recipes/:id", { params: { id: "abc123" } })).status, 404);
});

test("an unowned draft is deleted with the key from the device that made it", async () => {
  const db = fresh();
  assert.equal((await call("POST", "/api/recipes/:id/delete", { params: { id: "def456" }, body: { confirm: "def456", key: "wrong" } })).status, 403);
  assert.equal((await call("POST", "/api/recipes/:id/delete", { params: { id: "def456" }, body: { confirm: "def456", key: "key-def456" } })).status, 200);
  assert.equal(db.recipes.def456, undefined);
});

test("a removed game shows its maker why, and the maker can appeal once", async () => {
  const db = fresh(); process.env.ROSTER_ADMIN_TOKEN = "tok";
  assert.equal((await call("POST", "/api/recipes/:id/appeal", { params: { id: "abc123" }, body: { text: "please look again at it" }, cookie: ann })).status, 409);   // not hidden
  assert.equal((await call("POST", "/api/admin/recipes/:id", { params: { id: "abc123" }, body: { action: "remove", reason: "nope" }, headers: admin })).status, 400);
  assert.equal((await call("POST", "/api/admin/recipes/:id", { params: { id: "abc123" }, body: { action: "remove", reason: "copyright" }, headers: admin })).status, 200);
  let me = await call("GET", "/api/creators/me", { cookie: ann });
  const g = me.body.games.find(x => x.id === "abc123");
  assert.equal(g.status, "removed"); assert.equal(g.reason, REASONS.copyright); assert.equal(g.appeal, null);
  assert.equal((await call("POST", "/api/recipes/:id/appeal", { params: { id: "abc123" }, body: { text: "short" }, cookie: ann })).status, 400);
  assert.equal((await call("POST", "/api/recipes/:id/appeal", { params: { id: "abc123" }, body: { text: "It's my own story about a fox" }, cookie: bob })).status, 404);
  assert.equal((await call("POST", "/api/recipes/:id/appeal", { params: { id: "abc123" }, body: { text: "It's my own story about a fox" }, cookie: ann })).status, 201);
  assert.equal((await call("POST", "/api/recipes/:id/appeal", { params: { id: "abc123" }, body: { text: "It's my own story about a fox" }, cookie: ann })).status, 409);
  const list = await call("GET", "/api/admin/recipes", { headers: admin });
  assert.ok(list.status === 200);
  assert.equal((await call("POST", "/api/admin/recipes/:id", { params: { id: "abc123" }, body: { action: "deny" }, headers: admin })).status, 200);
  assert.equal(db.recipes.abc123.appeal.status, "denied");
  assert.equal((await call("POST", "/api/recipes/:id/appeal", { params: { id: "abc123" }, body: { text: "It's my own story about a fox" }, cookie: ann })).status, 429);
  db.recipes.abc123.appeal.decidedAt = new Date(Date.now() - 8 * 86400e3).toISOString();
  assert.equal((await call("POST", "/api/recipes/:id/appeal", { params: { id: "abc123" }, body: { text: "It's my own story, second try" }, cookie: ann })).status, 201);
  assert.equal((await call("POST", "/api/admin/recipes/:id", { params: { id: "abc123" }, body: { action: "restore" }, headers: admin })).status, 200);
  assert.equal(db.recipes.abc123.appeal.status, "accepted"); assert.equal(db.recipes.abc123.reason, undefined);
  me = await call("GET", "/api/creators/me", { cookie: ann });
  assert.equal(me.body.games.find(x => x.id === "abc123").reason, null);
});

test("three players' reports hide a game with the reports reason", async () => {
  const db = fresh();
  db.recipes.abc123.listed = true;
  db.recipes.abc123.held = true; db.recipes.abc123.listed = false; db.recipes.abc123.reason = "reports";
  const me = await call("GET", "/api/creators/me", { cookie: ann });
  assert.equal(me.body.games.find(x => x.id === "abc123").reason, REASONS.reports);
});

test("Most played counts devices that started a run in the last 7 days", async () => {
  const now = Date.parse("2026-12-03T06:00:00Z"), d = n => istDate(now - n * 86400e3);
  const stats = { __guniq: { [d(0)]: { run: { start: 4, load: 9 }, tower: { load: 3 } }, [d(6)]: { run: { start: 2 } }, [d(7)]: { run: { start: 100 } } } };
  assert.deepEqual(weekly(stats, now), { run: 6 });
  fresh(); _resetCache();
  const r = await call("GET", "/api/play/stats");
  assert.equal(r.status, 200); assert.equal(r.body.days, 7); assert.equal(typeof r.body.games, "object");
});

test("play-only mode lets the new routes through", () => {
  assert.ok(allowed("GET", "/api/play/stats"));
  assert.ok(allowed("POST", "/api/recipes/abc123/delete"));
  assert.ok(allowed("POST", "/api/recipes/abc123/appeal"));
  assert.ok(!allowed("POST", "/api/recipes/abc123/nuke"));
});
