// node --test: the admin wallet desk (#wallet in public/index.html) and the desk link in the wallet's admin emails.
// The page is read as text, plus its small pure helpers run in a vm. Nothing here starts a server or calls the network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import * as store from "../store.mjs";
import { setMailer } from "../accounts.mjs";
import * as w from "../wallet.mjs";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "walletdesk-"));
process.env.ROSTER_MARGIN = "1.6";
process.env.ROSTER_USD_INR = "90";
process.env.LEADS_TO = "admin@castly.test";
process.env.ROSTER_ADMIN_TOKEN = "tok";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
// The desk's script: from its banner comment to the next banner.
const desk = (/\/\* -{10} Wallet desk[\s\S]*?(?=\n\/\* -{10} )/.exec(html) || [""])[0];

// ---- the page



// The one-line pure helpers (function wd...) run in a vm with the page's esc().
function helpers() {
  const escSrc = /const esc = s => .*/.exec(html)[0];
  const fns = desk.split("\n").filter(l => /^function wd(?:Money|Usd|Age|When|CreditConfirm|ReleaseConfirm|Paid)\(/.test(l));
  assert.ok(fns.length >= 5, "the pure helpers are one-liners");
  const ctx = {};
  vm.runInNewContext(escSrc + "\n" + fns.join("\n") + "\nthis.out = { esc, wdMoney, wdUsd, wdAge, wdCreditConfirm, wdReleaseConfirm, wdPaid };", ctx);
  return ctx.out;
}


// ---- the wallet: the desk link in the admin emails, and what the desk reads
const BUSINESS = "CASTLY_LEGAL_NAME=Kirdaar Studio Pvt Ltd\nCASTLY_GSTIN=27ABCDE1234F1Z5\nCASTLY_STATE=MH\nCASTLY_UPI_ID=castly@upi\n";
let sent = [];
function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "walletdesk-"));
  fs.writeFileSync(path.join(dir, "business.env"), BUSINESS);
  process.env.DATA_DIR = dir;
  store.reset(dir);
  w.resetWallet(dir);
  sent = [];
  setMailer({ kind: "test", send: async m => { sent.push(m); } });
}
const user = (email = "buyer@acme.in", org = "acme.in") => ({ email, org });
const toAdmin = re => sent.filter(m => m.to === "admin@castly.test" && re.test(m.subject));
const withUrl = (v, fn) => {
  const saved = process.env.PUBLIC_URL;
  if (v === undefined) delete process.env.PUBLIC_URL; else process.env.PUBLIC_URL = v;
  try { return fn(); } finally { if (saved === undefined) delete process.env.PUBLIC_URL; else process.env.PUBLIC_URL = saved; }
};

test("the \"I've paid\" email opens with the wallet desk link", () => {
  for (const [url, link] of [[undefined, "https://kirdaar-studio.netlify.app/#wallet"], ["https://studio.castly.test/", "https://studio.castly.test/#wallet"]]) {
    withUrl(url, () => {
      fresh();
      const u = user();
      w.acceptTerms(u, w.TERMS_VERSION);
      const t = w.requestTopup(u, { amountInr: 500, state: "KA" });
      w.markPaid(u, t.ref);
      const [m] = toAdmin(/marked paid/i);
      assert.ok(m, "the admin is emailed");
      assert.equal(m.text.split("\n")[0], "Credit it on the wallet desk: " + link);
      assert.ok(m.text.includes(t.ref));
    });
  }
});

test("the float-low and render-blocked emails open with the wallet desk link", () => {
  withUrl(undefined, () => {
    fresh();
    const u = user();
    w.acceptTerms(u, w.TERMS_VERSION);
    w.credit(w.requestTopup(u, { amountInr: 2000, state: "MH" }).ref);
    assert.equal(w.hold(u.org, "b1", 330, []).code, "float");
    const [blocked] = toAdmin(/waiting on the Higgsfield float/);
    assert.ok(blocked);
    assert.match(blocked.text.split("\n")[0], /^Record it on the wallet desk: https:\/\/kirdaar-studio\.netlify\.app\/#wallet$/);
    w.hfTopup(4);                                    // under $5 spare once the hold is in: the float-low email goes out
    assert.equal(w.hold(u.org, "b2", 100, []).ok, true);
    const [low] = toAdmin(/float low/);
    assert.ok(low);
    assert.match(low.text.split("\n")[0], /^Record it on the wallet desk: https:\/\/kirdaar-studio\.netlify\.app\/#wallet$/);
  });
});

const call = async (method, p, body = {}, headers = {}) => {
  const r = w.routes.find(x => x[0] === method && x[1] === p);
  let out = null;
  const res = { writeHead(s, h) { out = { status: s, headers: h }; }, end(b) { out.body = b ? JSON.parse(b) : null; } };
  try { await r[2]({ req: { headers: { "x-forwarded-for": "1.2.3.4", ...headers }, socket: {} }, res, body, params: {} }); }
  catch (e) { return { status: e.status, body: { code: e.code, message: e.message } }; }
  return out;
};
const ADMIN = { "x-roster-admin": "tok" };

test("GET /api/admin/wallet gives the desk its open holds, with age, and the provider's name", async () => {
  fresh();
  const u = user();
  w.acceptTerms(u, w.TERMS_VERSION);
  w.credit(w.requestTopup(u, { amountInr: 2000, state: "MH" }).ref);
  w.hfTopup(50);
  assert.equal(w.hold(u.org, "Rnew", 330, [{ label: "shot", inr: 330 }]).ok, true);
  assert.equal((await call("GET", "/api/admin/wallet")).status, 403);
  const r = await call("GET", "/api/admin/wallet", {}, ADMIN);
  assert.equal(r.status, 200);
  assert.equal(r.body.provider, "Higgsfield");
  assert.equal(r.body.holds.length, 1);
  const [h] = r.body.holds;
  assert.equal(h.jobId, "Rnew"); assert.equal(h.org, "acme.in"); assert.equal(h.heldInr, 330);
  assert.equal(h.ageMin, 0); assert.match(h.at, /^\d{4}-\d\d-\d\dT/);
  // the desk's Release posts {jobId}: the hold leaves the list
  assert.equal((await call("POST", "/api/admin/wallet/release", { jobId: "Rnew" }, ADMIN)).body.releasedInr, 330);
  assert.deepEqual((await call("GET", "/api/admin/wallet", {}, ADMIN)).body.holds, []);
});

test("a top-up that was never marked paid can still be credited from the desk", async () => {
  fresh();
  const u = user();
  w.acceptTerms(u, w.TERMS_VERSION);
  const t = w.requestTopup(u, { amountInr: 500, state: "MH" });
  let r = await call("GET", "/api/admin/wallet", {}, ADMIN);
  assert.equal(r.body.pending[0].paidAt, null);
  r = await call("POST", "/api/admin/wallet", { ref: t.ref }, ADMIN);
  assert.equal(r.status, 200); assert.match(r.body.invoiceNo, /^CS\//);
  // the server's own message is what the desk shows on a refusal
  r = await call("POST", "/api/admin/wallet", { hfUsd: -1 }, ADMIN);
  assert.equal(r.status, 400); assert.match(r.body.message, /hfUsd must be between/);
});

// ---- the desk running: its script in a vm with a stubbed fetch, a stub localStorage and a two-element fake DOM
function deskVm(answer) {
  const calls = [], stored = { "castly:admin": "tok" }, els = {}, el = id => (els[id] ||= { id, innerHTML: "", value: "", onclick: null, addEventListener() {} });
  let now = 1_000_000;
  class FakeDate extends Date { static now() { return now; } }
  const ctx = {
    Date: FakeDate, JSON, Number, Object, Math, String, Promise,
    $: s => el(s.slice(1)),
    localStorage: { getItem: k => stored[k] ?? null, setItem: (k, v) => { stored[k] = String(v); }, removeItem: k => { delete stored[k]; } },
    applySite: () => { ctx.applied++; }, applied: 0,
    fetch: async (url, opts = {}) => { calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : null }); const [status, j] = answer(url, opts); return { ok: status < 400, status, json: async () => j }; }
  };
  const escSrc = /const esc = s => .*/.exec(html)[0];
  vm.runInNewContext(escSrc + "\n" + desk + "\nthis.renderWalletDesk = renderWalletDesk; this.WD = WD;", ctx);
  const click = (data, disabled = false) => el("wdBody").onclick({ target: { closest: () => ({ dataset: data, disabled }) } });
  return { ctx, calls, stored, el, click, tick: ms => { now += ms; } };
}
const DESK = { provider: "Higgsfield", floatUsd: 20, openHoldsInr: 330, openHoldsShareUsd: 2.29, credited: [],
  pending: [{ ref: "CS-AAA111", email: "a@<x>.in", org: "x.in", amountInr: 500, gstInr: 90, payInr: 590, paidAt: null, suggestedHfTopupUsd: 5 }],
  holds: [{ jobId: "Rold", org: "x.in", heldInr: 330, at: "2026-12-04T00:00:00.000Z", ageMin: 95 }, { jobId: "Rnew", org: "x.in", heldInr: 50, at: "2026-12-04T01:30:00.000Z", ageMin: 5 }] };



// ---- the Contest desk (Cast a Legend), inside the Wallet tab
const cdesk = (/\/\* -{10} Contest desk[\s\S]*?(?=\n\/\* -{10} )/.exec(html) || [""])[0];
test("the Contest desk escapes what entrants typed", () => {
  for (const f of ["e.handle", "e.postUrl", "e.email"]) assert.ok(cdesk.includes(`esc(${f})`), f);
});

// Review findings 1 and 2: every closed round that isn't paid gets its own panel and buttons, and a round with no
// winner can be rolled over on purpose (two clicks).
test("the contest desk judges every unpaid closed round and can roll one over", () => {
  assert.match(html, /CD\.d\?\.rounds\?\.filter\(x => x\.status === "closed"\)/);
  assert.match(html, /data-round="\$\{esc\(r\.id\)\}"/);
  assert.match(html, /roundId: b\.dataset\.round/);
  assert.match(html, /Roll the pool over/);
  assert.match(html, /noWinner: true/);
});

// Review finding 4: a top-up declared abroad but paid from India is flagged on the desk itself, not only by email.
test("the wallet desk lists flagged top-ups", () => {
  assert.match(html, /const flagged = \(d\.flagged \|\| \[\]\)/);
  assert.match(html, /Declared outside India, paid from India: invoiced with IGST/);
});
