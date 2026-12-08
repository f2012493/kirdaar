// node --test: the MCP endpoint speaks the protocol, and its tools answer, refuse and book as they should.
import test from "node:test";
process.env.MCP_OFFLINE = "1";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../store.mjs";
import { routes, TOOLS, VERSIONS } from "../mcp.mjs";
import { _resetLimits } from "../dfy.mjs";
import { allowedStudio } from "../playonly.mjs";

const route = (m) => routes.find(r => r[0] === m && r[1] === "/api/mcp")[2];
async function http(method, body, headers = {}) {
  const raw = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  const req = { method, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, socket: {},
    async *[Symbol.asyncIterator]() { if (raw) yield Buffer.from(raw); } };
  let out = {};
  const res = { writeHead(s, h) { out.status = s; out.headers = h; }, end(b) { out.body = b ? JSON.parse(b) : null; } };
  await route(method)({ req, res, body: {} });
  return out;
}
let n = 0;
const rpc = (method, params) => http("POST", { jsonrpc: "2.0", id: ++n, method, params });
const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).body.result;
const fresh = () => { _resetLimits(); store.reset(fs.mkdtempSync(path.join(os.tmpdir(), "mcp-"))); };

test("initialize agrees a version, notifications get 202, GET gets 405", async () => {
  fresh();
  const r = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.result.protocolVersion, "2025-06-18");
  assert.equal(r.body.result.serverInfo.name, "kirdaar");
  assert.equal((await rpc("initialize", { protocolVersion: "2099-01-01" })).body.result.protocolVersion, VERSIONS[0]);
  assert.equal((await http("POST", { jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  assert.equal((await http("GET")).status, 405);
  assert.deepEqual((await rpc("ping")).body.result, {});
});

test("protocol errors: bad JSON, batches, unknown methods, foreign origins, unknown versions", async () => {
  assert.equal((await http("POST", "{nope")).body.error.code, -32700);
  assert.equal((await http("POST", [{ jsonrpc: "2.0", id: 1, method: "ping" }])).status, 400);
  assert.equal((await rpc("nope/nope")).body.error.code, -32601);
  assert.equal((await http("POST", { jsonrpc: "2.0", id: 1, method: "ping" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await http("POST", { jsonrpc: "2.0", id: 1, method: "ping" }, { origin: "https://claude.ai" })).status, 200);
  assert.equal((await http("POST", { jsonrpc: "2.0", id: 1, method: "ping" }, { "mcp-protocol-version": "1999-01-01" })).status, 400);
  assert.ok(allowedStudio("POST", "/api/mcp") && allowedStudio("GET", "/api/mcp"));
});

test("every tool has a title, a read-only or destructive hint, and a short name", async () => {
  const { tools } = (await rpc("tools/list")).body.result;
  assert.equal(tools.length, TOOLS.length);
  for (const t of tools) {
    assert.ok(t.name.length <= 64 && t.title && t.annotations.title, t.name);
    assert.equal(typeof t.annotations.readOnlyHint, "boolean", t.name);
    assert.equal(typeof t.annotations.destructiveHint, "boolean", t.name);
    assert.equal(t.inputSchema.type, "object");
  }
});

test("find_characters leaves the villains out of a children's brief and says why", async () => {
  const r = await call("find_characters", { brief: "A crunchy breakfast cereal for 6 to 10 year olds, fun and adventurous", category: "Kids' products", aimed_at_children: true });
  assert.equal(r.isError, false);
  const ids = r.structuredContent.characters.map(c => c.id);
  for (const id of ["dracula", "moriarty", "sherekhan", "hook", "witches"]) assert.ok(!ids.includes(id), id);
  assert.ok(ids.includes("alice") && ids.includes("goldilocks"));
  assert.ok(r.structuredContent.not_for_this_brand.some(x => x.id === "dracula" && x.why_not));
  assert.ok(r.structuredContent.guide.includes("hero"));
  assert.ok(JSON.parse(r.content[0].text).characters.length === ids.length);
  assert.ok(!ids.includes("hamid") && !ids.includes("pooh"));
});

test("get_character returns a profile; check_licence returns a verdict; red and unknown names are errors", async () => {
  const p = (await call("get_character", { character: "Tenali Rama" })).structuredContent;
  assert.equal(p.id, "tenali");
  assert.ok(p.story_angles.length && p.never.length && p.portrait_preview.endsWith("/art/tenali-480.webp"));
  const g = await call("get_character", { character: "Ganesha" });
  assert.equal(g.isError, true); assert.match(g.content[0].text, /never offered/);
  assert.equal((await call("get_character", { character: "Spider-Man" })).isError, true);
  assert.equal((await call("check_licence", { character: "Dracula", category: "Kids' products" })).structuredContent.verdict, "refused");
  assert.equal((await call("check_licence", { character: "Birbal", category: "Edtech", start_date: "2027-01-10", use: "paid" })).structuredContent.verdict, "allowed");
});

test("book_character needs the user's confirmation, then saves a brief tagged mcp, once per email a day", async () => {
  fresh();
  const args = { name: "Asha", email: "asha@brand.example", company: "Brand Co", characters: ["birbal"], category: "Edtech", format: "strip", brief: "A six-post exam season series where Birbal solves study riddles." };
  const no = await call("book_character", args);
  assert.equal(no.isError, true); assert.match(no.content[0].text, /confirm/);
  assert.equal(Object.keys(store.get().briefs || {}).length, 0);
  const yes = await call("book_character", { ...args, user_confirmed: true });
  assert.equal(yes.isError, false);
  const d = Object.values(store.get().briefs)[0];
  assert.equal(d.source, "mcp"); assert.equal(d.id, yes.structuredContent.reference);
  assert.ok(d.formats.includes("Character: Birbal")); assert.equal(d.licence[0].verdict, "allowed");
  assert.equal((await call("book_character", { ...args, user_confirmed: true })).isError, true);
  assert.equal((await call("book_character", { ...args, email: "bad", user_confirmed: true })).isError, true);
});

test("plan_trends starts from the ideal customer and returns dated trends, moments and the cast this brand may use", async () => {
  const r = await call("plan_trends", { ideal_customer: "Parents of 6 to 10 year olds in Pune who share school-run memes on WhatsApp", brand: "Crunchy Os", category: "Kids' products", aimed_at_children: true });
  assert.equal(r.isError, false);
  const o = r.structuredContent;
  assert.ok(o.trends.length >= 10 && o.trends.every(t => t.heat && t.shots.length && t.last_seen));
  const fit = o.trends.flatMap(t => t.characters_that_fit);
  for (const n of ["Count Dracula", "Professor Moriarty", "Captain Hook"]) assert.ok(!fit.includes(n) && !o.characters_this_brand_may_use.some(c => c.name === n), n);
  assert.ok(o.guide.some(g => /Never promise virality/.test(g)));
  assert.ok(Array.isArray(o.upcoming_moments));
  const no = await call("plan_trends", { ideal_customer: "Men 25-40 who enjoy a single malt whisky on weekends" });
  assert.equal(no.isError, true); assert.match(no.content[0].text, /never appear/);
  assert.equal((await call("plan_trends", { ideal_customer: "kids" })).isError, true);
});

test("prompts and resources", async () => {
  assert.equal((await rpc("prompts/list")).body.result.prompts[0].name, "character_campaign");
  assert.match((await rpc("prompts/get", { name: "character_campaign", arguments: { brand: "Chai brand" } })).body.result.messages[0].content.text, /plan_trends/);
  assert.match((await rpc("resources/read", { uri: "kirdaar://guide" })).body.result.contents[0].text, /hero/);
  assert.equal(JSON.parse((await rpc("resources/read", { uri: "kirdaar://character/alice" })).body.result.contents[0].text).id, "alice");
  assert.equal((await rpc("resources/read", { uri: "kirdaar://character/nobody" })).body.error.code, -32002);
});
