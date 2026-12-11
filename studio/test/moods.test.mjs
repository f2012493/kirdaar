// Mood tags: every offered character has them, the Python copy matches, plan_trends ranks by them, and every
// character has a /cast page with one button.
import test from "node:test";
process.env.MCP_OFFLINE = "1";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../store.mjs";
import { routes } from "../mcp.mjs";
import { _resetLimits } from "../dfy.mjs";
import { castPublic } from "../characters.mjs";
import { MOODS, MOOD_LIST, moodsIn, moodScore } from "../moods.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const repo = path.resolve(here, "../..");

test("every offered character has 3-5 moods from the list, and a setting", () => {
  for (const c of castPublic().cast) {
    assert.ok(MOODS[c.id], `${c.id} has no moods`);
    assert.ok(c.moods.length >= 3 && c.moods.length <= 5, `${c.id}: ${c.moods.length} moods`);
    for (const m of c.moods) assert.ok(MOOD_LIST.includes(m), `${c.id}: unknown mood ${m}`);
    assert.equal(new Set(c.moods).size, c.moods.length, `${c.id}: repeated mood`);
    assert.ok(c.setting, `${c.id} has no setting`);
  }
});

test("backend/cast_data.json carries the same moods (run node scripts/sync-moods.mjs)", () => {
  const data = JSON.parse(fs.readFileSync(path.join(repo, "backend/cast_data.json"), "utf8"));
  assert.deepEqual(data.moodList, MOOD_LIST);
  for (const c of data.cast) { assert.deepEqual(c.moods, MOODS[c.id]?.[0] || [], c.id); assert.equal(c.setting, MOODS[c.id]?.[1] || "", c.id); }
});

test("moods are read from plain brief words, and earlier tags score higher", () => {
  const got = moodsIn("Witty, nostalgic stuff for people who grew up in the 90s");
  assert.ok(got.includes("Witty") && got.includes("Nostalgic"), got.join());
  assert.deepEqual(moodsIn("a price list"), []);
  assert.ok(moodScore("birbal", ["Witty"]) > moodScore("ghalib", ["Witty"]));
  assert.equal(moodScore("santa", ["Spooky fun"]), 0);
});

const route = routes.find(r => r[0] === "POST" && r[1] === "/api/mcp")[2];
async function call(name, args) {
  const raw = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const req = { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, socket: {}, async *[Symbol.asyncIterator]() { yield Buffer.from(raw); } };
  let out;
  await route({ req, res: { writeHead() {}, end(b) { out = JSON.parse(b); } }, body: {} });
  return JSON.parse(out.result.content[0].text);
}

test("plan_trends ranks the cast by the moods asked for, or read from the brief", async () => {
  _resetLimits(); store.reset(fs.mkdtempSync(path.join(os.tmpdir(), "moods-")));
  const r = await call("plan_trends", { ideal_customer: "Office workers 25-35 in Bengaluru who share memes with colleagues", category: "Food & beverage", mood: ["Spooky fun"] });
  assert.deepEqual(r.moods_wanted.moods, ["Spooky fun"]);
  const top = r.characters_this_brand_may_use[0];
  assert.ok(top.moods.includes("Spooky fun") && top.mood_match > 0, JSON.stringify(top));
  assert.ok(r.characters_this_brand_may_use.every(c => Array.isArray(c.moods)));
  const read = await call("plan_trends", { ideal_customer: "Parents in Pune, nostalgic for the stories they grew up with, share wholesome family posts", category: "Food & beverage" });
  assert.ok(read.moods_wanted.moods.includes("Nostalgic"), JSON.stringify(read.moods_wanted));
  const none = await call("plan_trends", { ideal_customer: "Founders in Mumbai who read business news on LinkedIn" , category: "Fintech & payments" });
  assert.ok(Array.isArray(none.moods_wanted.mood_list));
});

test("every offered character has a /cast page with moods, a price and one kind of button", () => {
  const dir = path.join(repo, "public/cast");
  const ids = castPublic().cast.filter(c => c.id !== "hamid").map(c => c.id);
  for (const id of ids) {
    const html = fs.readFileSync(path.join(dir, id, "index.html"), "utf8");
    assert.match(html, /This character is: <b>/, id);
    assert.match(html, /id="price"/, id);
    const ctas = [...html.matchAll(/<a class="cta"[^>]*href="([^"]+)"/g)].map(m => m[1]);
    assert.ok(ctas.length >= 1 && new Set(ctas).size === 1 && ctas[0] === `/#make/${id}`, `${id}: ${ctas}`);
    assert.match(html, /application\/ld\+json/, id);
  }
  assert.ok(!fs.existsSync(path.join(dir, "hamid")), "held character has no page");
  const index = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  for (const id of ids) assert.ok(index.includes(`href="/cast/${id}/"`), `index lists ${id}`);
});
