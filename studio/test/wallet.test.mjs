// node --test: the prepaid rupee wallet (holds, charges, releases, manual UPI top-ups, GST invoices, the float).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../store.mjs";
import { setMailer, resetLimits } from "../accounts.mjs";
import { sha256 } from "../http.mjs";
import * as w from "../wallet.mjs";

process.env.ROSTER_MARGIN = "1.6";
process.env.ROSTER_USD_INR = "90";
process.env.LEADS_TO = "admin@castly.test";
process.env.ROSTER_ADMIN_TOKEN = "tok";

const BUSINESS = "CASTLY_LEGAL_NAME=Kirdaar Studio Pvt Ltd\nCASTLY_GSTIN=27ABCDE1234F1Z5\nCASTLY_STATE=MH\nCASTLY_UPI_ID=castly@upi\n";
let sent = [];
// A fresh DATA_DIR (with business.env unless told otherwise), a fresh wallet and a mail stub.
function fresh({ business = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wallet-"));
  if (business) fs.writeFileSync(path.join(dir, "business.env"), BUSINESS);
  process.env.DATA_DIR = dir;
  store.reset(dir);
  w.resetWallet(dir);
  sent = [];
  setMailer({ kind: "test", send: async m => { sent.push(m); } });
  return dir;
}
const user = (email = "buyer@acme.in", org = "acme.in") => ({ email, org });
// Top up `amountInr` for `u` and credit it.
function funded(u, amountInr = 2000, state = "MH") {
  w.acceptTerms(u, w.TERMS_VERSION);
  const t = w.requestTopup(u, { amountInr, state });
  return { t, c: w.credit(t.ref, { by: "admin" }) };
}
const thrown = fn => { try { fn(); } catch (e) { return e; } assert.fail("expected a throw"); };

test("priceInr rounds up", () => {
  fresh();
  assert.equal(w.margin(), 1.6);
  assert.equal(w.priceInr(0.402), 58);          // 0.402 * 90 * 1.6 = 57.888
  assert.equal(w.priceInr(0.5), 72);            // exactly 72, not 73
});

test("hold needs balance", () => {
  fresh();
  w.hfTopup(100, { by: "admin" });
  assert.deepEqual(w.hold("new.in", "j1", 330, []), { ok: false, status: 402, code: "top_up", needInr: 330 });
  assert.deepEqual(w.balance("new.in"), { balanceInr: 0, heldInr: 0, availableInr: 0 });
});

test("topup flow", () => {
  fresh();
  const u = user();
  const e = thrown(() => w.requestTopup(u, { amountInr: 2000, state: "MH" }));
  assert.equal(e.status, 409); assert.equal(e.code, "terms");
  w.acceptTerms(u, w.TERMS_VERSION);
  const t = w.requestTopup(u, { amountInr: 2000, state: "MH" });
  assert.equal(t.amountInr, 2000); assert.equal(t.gstInr, 360); assert.equal(t.payInr, 2360); assert.equal(t.upiId, "castly@upi");
  assert.match(t.ref, /^[A-Z0-9-]{6,20}$/);
  assert.equal(w.balance(u.org).balanceInr, 0);           // nothing until the admin credits it
  const c1 = w.credit(t.ref, { by: "admin" });
  assert.equal(c1.balance.balanceInr, 2000.00);
  assert.equal(w.balance(u.org).availableInr, 2000);
  const c2 = w.credit(t.ref, { by: "admin" });
  assert.equal(c2.invoiceNo, c1.invoiceNo);
  assert.equal(c2.balance.balanceInr, 2000.00);
});

test("a top-up credits once", () => {
  fresh();
  const u = user();
  w.acceptTerms(u, w.TERMS_VERSION);
  const t = w.requestTopup(u, { amountInr: 500, state: "KA" });
  const p1 = w.markPaid(u, t.ref), p2 = w.markPaid(u, t.ref);
  assert.equal(p1.paidAt, p2.paidAt);
  assert.equal(sent.filter(m => /paid/i.test(m.subject)).length, 1);   // the admin hears once
  // someone else's org can't mark it
  assert.equal(thrown(() => w.markPaid(user("x@other.in", "other.in"), t.ref)).status, 404);
  // unknown refs, including object-prototype names, find nothing
  for (const bad of ["CS-NOPE00", "__proto__", "constructor"]) assert.equal(thrown(() => w.credit(bad, { by: "admin" })).status, 404, bad);
  assert.equal({}.invoiceNo, undefined);
  w.credit(t.ref, { by: "admin" }); w.credit(t.ref, { by: "admin" }); w.credit(t.ref, { by: "admin" });
  assert.equal(w.balance(u.org).balanceInr, 500);
  const doc = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, "wallet.json"), "utf8"));
  assert.equal(Object.values(doc.ledger).filter(e => e.kind === "credit" && e.ref === t.ref).length, 1);
  assert.equal(sent.filter(m => m.to === u.email && /invoice/i.test(m.subject)).length, 1);
});

test("concurrent holds never overdraw", async () => {
  fresh();
  w.hfTopup(100, { by: "admin" });
  const u = user();
  funded(u, 500);
  const r = await Promise.all([w.hold(u.org, "a", 330), w.hold(u.org, "b", 330)]);
  assert.equal(r.filter(x => x.ok).length, 1);
  assert.equal(r.find(x => !x.ok).code, "top_up");
  assert.equal(r.find(x => !x.ok).needInr, 160);
  assert.deepEqual(w.balance(u.org), { balanceInr: 500, heldInr: 330, availableInr: 170 });
});

test("charge then release", () => {
  fresh();
  w.hfTopup(100, { by: "admin" });
  const u = user();
  funded(u, 2000);
  const h = w.hold(u.org, "reel1", 330, [{ label: "Shot 1 · Sherlock", inr: 110 }, { label: "Shot 2", inr: 220 }]);
  assert.equal(h.ok, true); assert.ok(h.holdId);
  assert.deepEqual(w.balance(u.org), { balanceInr: 2000, heldInr: 330, availableInr: 1670 });
  for (let i = 1; i <= 3; i++) w.charge(u.org, "reel1", { label: "Shot " + i, costUsd: 0.402, part: "character", shot: i });
  assert.deepEqual(w.balance(u.org), { balanceInr: 1826, heldInr: 156, availableInr: 1670 });
  w.release("reel1");
  assert.deepEqual(w.balance(u.org), { balanceInr: 1826, heldInr: 0, availableInr: 1826 });
  const r = w.receipt("reel1");
  assert.equal(r.totalInr, 174); assert.equal(r.leftInr, 1826);
  assert.deepEqual(r.lines.map(l => [l.kind, l.inr]), [["charge", 58], ["charge", 58], ["charge", 58], ["release", 156]]);
  assert.deepEqual(r.lines.slice(0, 3).map(l => l.label), ["Shot 1", "Shot 2", "Shot 3"]);
  // release is idempotent and the float paid for the three shots
  w.release("reel1");
  assert.equal(w.balance(u.org).balanceInr, 1826);
  assert.equal(w.floatUsd(), +(100 - 3 * 0.402).toFixed(4));
});

test("charge with the same genId charges once", () => {
  fresh();
  w.hfTopup(100, { by: "admin" });
  const u = user();
  funded(u, 2000);
  assert.equal(w.hold(u.org, "g", 330, []).ok, true);
  const a = w.charge(u.org, "g", { label: "Shot 1", costUsd: 0.402, part: "character", shot: 1, genId: "g1" });
  const b = w.charge(u.org, "g", { label: "Shot 1", costUsd: 0.402, part: "character", shot: 1, genId: "g1" });
  assert.deepEqual(b, a);
  assert.deepEqual(w.receipt("g").lines.map(l => [l.kind, l.inr]), [["charge", 58]]);
  assert.deepEqual(w.balance(u.org), { balanceInr: 1942, heldInr: 272, availableInr: 1670 });
  assert.equal(w.floatUsd(), +(100 - 0.402).toFixed(6));
  // the same genId under another org or job still finds the first charge; no genId charges every time
  assert.deepEqual(w.charge("other.in", "x", { label: "Shot 1", costUsd: 0.402, genId: "g1" }), a);
  w.charge(u.org, "g", { label: "Shot 2", costUsd: 0.402 }); w.charge(u.org, "g", { label: "Shot 2", costUsd: 0.402 });
  assert.equal(w.receipt("g").totalInr, 174);
  // and it survives a reload
  w.resetWallet(process.env.DATA_DIR);
  assert.deepEqual(w.charge(u.org, "g", { label: "Shot 1", costUsd: 0.402, genId: "g1" }), a);
  assert.equal(w.receipt("g").totalInr, 174);
});

test("charge priceInr: the buyer pays the quoted price, the float pays the provider cost", () => {
  fresh();
  w.hfTopup(100, { by: "admin" });
  const u = user();
  funded(u, 2000);
  assert.equal(w.hold(u.org, "q", 144, []).ok, true);
  const a = w.charge(u.org, "q", { label: "Shot 1", costUsd: 0.402, priceInr: 72, genId: "q1" });
  assert.equal(a.inr, 72);
  assert.deepEqual(w.receipt("q").lines.map(l => [l.label, l.inr]), [["Shot 1", 72]]);
  assert.equal(w.floatUsd(), +(100 - 0.402).toFixed(6));
  assert.deepEqual(w.balance(u.org), { balanceInr: 1928, heldInr: 72, availableInr: 1856 });
  // the genId still deduplicates, whatever price the repeat carries
  assert.deepEqual(w.charge(u.org, "q", { label: "Shot 1", costUsd: 0.402, priceInr: 99, genId: "q1" }), a);
  // without priceInr (or with a bad one) the price comes from costUsd as before
  assert.equal(w.charge(u.org, "q", { label: "Shot 2", costUsd: 0.402 }).inr, 58);
  assert.equal(w.charge(u.org, "q", { label: "Shot 3", costUsd: 0.402, priceInr: "x" }).inr, 58);
  assert.equal(w.receipt("q").totalInr, 188);
});

test("wallet survives a reload", () => {
  const dir = fresh();
  w.hfTopup(50, { by: "admin" });
  const u = user();
  funded(u, 2000);
  w.hold(u.org, "r", 330, []);
  w.charge(u.org, "r", { label: "Shot 1", costUsd: 0.402 });
  w.resetWallet(dir);
  assert.deepEqual(w.balance(u.org), { balanceInr: 1942, heldInr: 272, availableInr: 1670 });
  assert.equal(w.floatUsd(), +(50 - 0.402).toFixed(4));
  w.release("r");
  assert.equal(w.receipt("r").leftInr, 1942);
});

test("float blocks", () => {
  fresh();
  const u = user();
  funded(u, 2000);
  assert.equal(w.floatUsd(), 0);
  const r = w.hold(u.org, "f1", 330, []);
  assert.deepEqual(r, { ok: false, status: 503, code: "float", message: "queued, starts shortly" });
  assert.equal(w.balance(u.org).heldInr, 0);
  w.hold(u.org, "f2", 330, []);
  assert.equal(sent.filter(m => m.to === "admin@castly.test" && /float/i.test(m.subject)).length, 1);  // once an hour
  assert.equal(w.hfTopup(10, { by: "admin" }), 10);
  assert.equal(w.hold(u.org, "f1", 330, []).ok, true);   // 330 / 1.6 = 206.25 <= 900
  // open holds use up the float: 900 - 206.25 = 693.75 left, so a 1200 hold (750) waits
  assert.equal(w.hold(u.org, "f3", 1200, []).code, "float");
});

test("amount not offered", () => {
  fresh();
  const u = user();
  w.acceptTerms(u, w.TERMS_VERSION);
  assert.equal(thrown(() => w.requestTopup(u, { amountInr: 777, state: "MH" })).status, 400);
  assert.equal(thrown(() => w.requestTopup(u, { amountInr: 500, state: "ZZ" })).status, 400);
  assert.equal(thrown(() => w.requestTopup(u, { amountInr: 500, state: "MH", gstin: "nope" })).status, 400);
  assert.equal(thrown(() => w.acceptTerms(u, "2020-01-01")).status, 400);
});

test("no business.env: top-ups are not configured", () => {
  fresh({ business: false });
  const u = user();
  w.acceptTerms(u, w.TERMS_VERSION);
  const e = thrown(() => w.requestTopup(u, { amountInr: 500, state: "MH" }));
  assert.equal(e.status, 503); assert.equal(e.code, "not_configured");
});

test("invoice numbering", () => {
  fresh();
  const fy = w.fyOf(Date.now());
  const a = funded(user("a@a.in", "a.in"), 500, "MH"), b = funded(user("b@b.in", "b.in"), 2000, "KA"), c = funded(user("c@c.in", "c.in"), 5000, "mh");
  assert.deepEqual([a.c.invoiceNo, b.c.invoiceNo, c.c.invoiceNo], [`CS/${fy}/0001`, `CS/${fy}/0002`, `CS/${fy}/0003`]);
  const mhInvoice = sent.find(m => m.to === "a@a.in").text, kaInvoice = sent.find(m => m.to === "b@b.in").text;
  assert.match(mhInvoice, /CGST 9%: ₹45\.00/); assert.match(mhInvoice, /SGST 9%: ₹45\.00/); assert.doesNotMatch(mhInvoice, /IGST/);
  assert.match(kaInvoice, /IGST 18%: ₹360\.00/); assert.doesNotMatch(kaInvoice, /CGST/);
  assert.match(kaInvoice, /27ABCDE1234F1Z5/); assert.match(kaInvoice, /Kirdaar Studio Pvt Ltd/); assert.match(kaInvoice, /CS\/.+\/0002/);
  // the Indian financial year runs 1 April to 31 March in IST
  assert.equal(w.fyOf(Date.parse("2026-12-03T10:00:00Z")), "2026-27");
  assert.equal(w.fyOf(Date.parse("2027-03-31T18:00:00Z")), "2026-27");   // 23:30 IST, 31 March
  assert.equal(w.fyOf(Date.parse("2027-03-31T18:31:00Z")), "2027-28");   // 00:01 IST, 1 April
  assert.equal(w.fyOf(Date.parse("2099-06-01T00:00:00Z")), "2099-00");
});

test("suggested Higgsfield top-up is the provider share, at least $5", () => {
  fresh();
  const u = user();
  w.acceptTerms(u, w.TERMS_VERSION);
  assert.equal(w.suggestedHfTopupUsd(w.requestTopup(u, { amountInr: 2000, state: "MH" }).ref), 14);   // 2000/1.6/90 = 13.9
  assert.equal(w.suggestedHfTopupUsd(w.requestTopup(u, { amountInr: 500, state: "MH" }).ref), 5);
});

// ---- the routes, called directly
const SESSION = "a".repeat(64);
function signIn(email = "buyer@acme.in", org = "acme.in") {
  const db = store.get();
  db.users[email] = { email, domain: org, org };
  db.sessions[sha256(SESSION)] = { email, expires: Date.now() + 3600e3 };
  return { cookie: "roster_session=" + SESSION };
}
const call = async (method, p, body = {}, headers = {}) => {
  const r = w.routes.find(x => x[0] === method && x[1] === p);
  let out = null;
  const res = { writeHead(s, h) { out = { status: s, headers: h }; }, end(b) { out.body = b ? JSON.parse(b) : null; } };
  try { await r[2]({ req: { headers: { "x-forwarded-for": "1.2.3.4", ...headers }, socket: {} }, res, body, params: {} }); }
  catch (e) { return { status: e.status, body: { code: e.code } }; }
  return out;
};

test("routes: buyer top-up, admin credit and Higgsfield top-up", async () => {
  fresh();
  assert.equal((await call("GET", "/api/wallet")).status, 401);
  const h = signIn();
  let r = await call("GET", "/api/wallet", {}, h);
  assert.equal(r.status, 200); assert.equal(r.body.termsAccepted, false); assert.equal(r.body.upiId, "castly@upi");
  assert.deepEqual(r.body.balance, { balanceInr: 0, heldInr: 0, availableInr: 0 });
  assert.equal((await call("POST", "/api/wallet/topup", { amountInr: 2000, state: "MH" }, h)).status, 409);
  assert.equal((await call("POST", "/api/wallet/terms", { version: w.TERMS_VERSION }, h)).status, 200);
  r = await call("POST", "/api/wallet/topup", { amountInr: 2000, state: "MH" }, h);
  assert.equal(r.status, 201); assert.equal(r.body.payInr, 2360);
  const ref = r.body.ref;
  assert.equal((await call("POST", "/api/wallet/paid", { ref }, h)).status, 200);
  assert.equal((await call("GET", "/api/admin/wallet")).status, 403);
  r = await call("GET", "/api/admin/wallet", {}, { "x-roster-admin": "tok" });
  assert.equal(r.status, 200);
  assert.equal(r.body.pending.length, 1); assert.equal(r.body.pending[0].ref, ref); assert.equal(r.body.pending[0].suggestedHfTopupUsd, 14);
  assert.equal(r.body.floatUsd, 0);
  assert.equal((await call("POST", "/api/admin/wallet", { ref }, {})).status, 403);
  r = await call("POST", "/api/admin/wallet", { ref }, { "x-roster-admin": "tok" });
  assert.equal(r.status, 200); assert.equal(r.body.invoiceNo, `CS/${w.fyOf(Date.now())}/0001`); assert.equal(r.body.balance.balanceInr, 2000);
  r = await call("POST", "/api/admin/wallet", { hfUsd: 14 }, { "x-roster-admin": "tok" });
  assert.equal(r.status, 200); assert.equal(r.body.floatUsd, 14);
  r = await call("GET", "/api/wallet", {}, h);
  assert.equal(r.body.termsAccepted, true); assert.equal(r.body.balance.balanceInr, 2000);
  assert.equal(r.body.topups.length, 1); assert.equal(r.body.topups[0].invoiceNo, `CS/${w.fyOf(Date.now())}/0001`);
  assert.equal((await call("GET", "/api/admin/wallet", {}, { "x-roster-admin": "tok" })).body.pending.length, 0);
});

test("terms page states the licence and never the forbidden phrases", () => {
  const html = fs.readFileSync(new URL("../public/terms.html", import.meta.url), "utf8");
  assert.ok(html.includes(w.TERMS_VERSION));
  for (const s of ["commercial", "non-refundable", "never expire", "#ad", "indemn", "liability"]) assert.ok(html.toLowerCase().includes(s.toLowerCase()), s);
  for (const bad of [/public[ -]domain/i, /out of copyright/i, /copyright-free/i]) assert.doesNotMatch(html, bad);
});

// ---- writes that fail, files that can't be read, stale holds (final review)
// A directory where the .tmp file goes makes every flush fail, the way a full or broken disk would.
const blockWrites = dir => fs.mkdirSync(path.join(dir, "wallet.json.tmp"));
const unblockWrites = dir => fs.rmSync(path.join(dir, "wallet.json.tmp"), { recursive: true, force: true });

test("a failed flush throws wallet_write_failed and changes nothing: no invoice number, no mail", () => {
  const dir = fresh();
  w.hfTopup(50, { by: "admin" });
  const u = user();
  funded(u, 2000);
  const t2 = w.requestTopup(u, { amountInr: 500, state: "MH" });
  const onDisk = () => fs.readFileSync(path.join(dir, "wallet.json"), "utf8");
  const before = onDisk(), mails = sent.length;
  blockWrites(dir);
  try {
    for (const [what, fn] of [
      ["hold", () => w.hold(u.org, "jw", 330, [])],
      ["charge", () => w.charge(u.org, "jw", { label: "Shot 1", costUsd: 0.402 })],
      ["markPaid", () => w.markPaid(u, t2.ref)],
      ["credit", () => w.credit(t2.ref, { by: "admin" })],
      ["hfTopup", () => w.hfTopup(5, { by: "admin" })]
    ]) {
      const e = thrown(fn);
      assert.equal(e.status, 500, what); assert.equal(e.code, "wallet_write_failed", what);
    }
    assert.equal(sent.length, mails, "no invoice or admin mail went out");
    assert.deepEqual(w.balance(u.org), { balanceInr: 2000, heldInr: 0, availableInr: 2000 });
    assert.equal(w.floatUsd(), 50);
    assert.equal(w.receipt("jw").lines.length, 0);
    assert.equal(onDisk(), before);
    // release never throws (it runs in clean-up); it reports the failure
    assert.equal(w.release("nothing-held").releasedInr, 0);
  } finally { unblockWrites(dir); }
  // once the disk is back, the same calls work, and the invoice number was not used up by the failed credit
  assert.equal(w.markPaid(u, t2.ref).paidAt !== null, true);
  assert.equal(w.credit(t2.ref, { by: "admin" }).invoiceNo, `CS/${w.fyOf(Date.now())}/0002`);
  w.resetWallet(dir);
  assert.equal(w.balance(u.org).balanceInr, 2500);
});

test("a wallet.json that can't be parsed is never replaced by an empty wallet", () => {
  const dir = fresh();
  const u = user();
  funded(u, 2000);
  const f = path.join(dir, "wallet.json");
  fs.rmSync(f + ".bak", { force: true });
  fs.writeFileSync(f, "{\"ledger\": {\"L1\": {");
  const e = thrown(() => w.resetWallet(dir));
  assert.equal(e.status, 500); assert.equal(e.code, "wallet_unreadable");
  assert.equal(thrown(() => w.balance(u.org)).code, "wallet_unreadable");
  assert.equal(thrown(() => w.hold(u.org, "x", 100, [])).code, "wallet_unreadable");
  assert.equal(thrown(() => w.load()).code, "wallet_unreadable");
  assert.equal(fs.readFileSync(f, "utf8"), "{\"ledger\": {\"L1\": {", "the bad file is left as it was");
});

test("a corrupt wallet.json with a good .bak: the bad file is kept aside and the .bak is used", () => {
  const dir = fresh();
  const u = user();
  funded(u, 2000);
  const f = path.join(dir, "wallet.json");
  fs.copyFileSync(f, f + ".bak");
  fs.writeFileSync(f, "garbage");
  w.resetWallet(dir);
  assert.equal(w.balance(u.org).balanceInr, 2000);
  const kept = fs.readdirSync(dir).filter(x => x.startsWith("wallet.json.bad-"));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, kept[0]), "utf8"), "garbage");
});

test("a GSTIN from another state is refused", () => {
  fresh();
  const u = user();
  w.acceptTerms(u, w.TERMS_VERSION);
  const e = thrown(() => w.requestTopup(u, { amountInr: 500, state: "MH", gstin: "29ABCDE1234F1Z5" }));
  assert.equal(e.status, 400); assert.equal(e.code, "gstin_state_mismatch");
  assert.equal(w.requestTopup(u, { amountInr: 500, state: "MH", gstin: "27ABCDE1234F1Z5" }).amountInr, 500);
  assert.equal(w.requestTopup(u, { amountInr: 500, state: "KA", gstin: "29abcde1234f1z5" }).amountInr, 500);
  assert.equal(w.requestTopup(u, { amountInr: 500, state: "AP", gstin: "37ABCDE1234F1Z5" }).amountInr, 500);
});

test("releaseStale closes every open hold whose job isn't live, stills included", () => {
  fresh();
  w.hfTopup(50, { by: "admin" });
  const u = user();
  funded(u, 2000);
  w.hold(u.org, "Rgone", 300, []);
  w.hold(u.org, "S0123456789abcdef", 10, []);
  w.hold(u.org, "Rlive", 200, []);
  assert.equal(w.balance(u.org).heldInr, 510);
  const out = w.releaseStale(new Set(["Rlive"]));
  assert.deepEqual(out.map(x => x.jobId).sort(), ["Rgone", "S0123456789abcdef"]);
  assert.equal(w.balance(u.org).heldInr, 200);
  assert.equal(w.receipt("Rlive").open, true);
});

test("admin release route: token checked on the server, the hold closes", async () => {
  fresh();
  w.hfTopup(50, { by: "admin" });
  const u = user();
  funded(u, 2000);
  w.hold(u.org, "Rstuck", 330, []);
  assert.equal((await call("POST", "/api/admin/wallet/release", { jobId: "Rstuck" })).status, 403);
  assert.equal((await call("POST", "/api/admin/wallet/release", { jobId: "Rstuck" }, { "x-roster-admin": "nope" })).status, 403);
  assert.equal(w.balance(u.org).heldInr, 330);
  assert.equal((await call("POST", "/api/admin/wallet/release", {}, { "x-roster-admin": "tok" })).status, 400);
  const r = await call("POST", "/api/admin/wallet/release", { jobId: "Rstuck" }, { "x-roster-admin": "tok" });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { jobId: "Rstuck", releasedInr: 330 });
  assert.equal(w.balance(u.org).heldInr, 0);
});

// ---- prize credits (comp): contest prizes and ad-hoc grants
test("comp adds to balance without invoice or float", () => {
  const dir = fresh();
  const r = w.grantComp("acme.in", 500, { by: "admin", reason: "test" });
  assert.equal(r.ok, true); assert.match(r.compId, /^L\d+$/);
  assert.equal(w.balance("acme.in").availableInr, 500);
  assert.equal(w.floatUsd(), 0);
  const doc = JSON.parse(fs.readFileSync(path.join(dir, "wallet.json"), "utf8"));
  assert.deepEqual(doc.topups, {});
  assert.equal(Object.keys(doc.invoices.seq).length, 0);
  assert.equal(sent.length, 0);
});
test("comp can pay for a hold and charge", () => {
  fresh();
  w.hfTopup(50, { by: "admin" });
  w.grantComp("acme.in", 700, { by: "admin", reason: "prize" });
  assert.equal(w.hold("acme.in", "R1", 625, []).ok, true);
  w.charge("acme.in", "R1", { label: "Shot 1", costUsd: 0.8675, priceInr: 125 });
  assert.equal(w.balance("acme.in").balanceInr, 575);
});
test("compsOf and jobSpendPaise sum the ledger", () => {
  fresh();
  w.hfTopup(50, { by: "admin" });
  w.grantComp("acme.in", 200, { by: "admin", reason: "a" });
  w.grantComp("acme.in", 300, { by: "admin", reason: "b" });
  assert.equal(w.compsOf("acme.in"), 50000);
  assert.equal(w.compsOf("other.in"), 0);
  w.charge("acme.in", "R1", { label: "Shot 1", costUsd: 0.8675, priceInr: 125 });
  w.charge("acme.in", "R1", { label: "Shot 2", costUsd: 0.8675, priceInr: 125 });
  w.charge("acme.in", "R2", { label: "Shot 1", costUsd: 0.8675, priceInr: 125 });
  assert.equal(w.jobSpendPaise("R1"), 25000);
  assert.equal(w.jobSpendPaise("nope"), 0);
});
test("comp refuses bad input", () => {
  fresh();
  for (const [org, inr] of [["acme.in", 0], ["acme.in", -1], ["acme.in", 100001], ["", 50], ["acme.in", NaN]])
    assert.equal(thrown(() => w.grantComp(org, inr, { by: "admin", reason: "x" })).status, 400);
});
test("comp history labels prizes and grants", () => {
  fresh();
  w.grantComp("acme.in", 100, { by: "admin", reason: "launch thanks" });
  w.grantComp("acme.in", 250, { by: "admin", reason: "prize", round: "2026-W50", pool: true });
  const h = w.history("acme.in");
  assert.deepEqual(h.map(x => [x.kind, x.label, x.inr]), [["comp", "Prize credit (round 2026-W50)", 250], ["comp", "Credit from Kirdaar: launch thanks", 100]]);
});
test("admin comp route needs the token", async () => {
  fresh();
  assert.equal((await call("POST", "/api/admin/wallet/comp", { org: "acme.in", amountInr: 100, reason: "x" })).status, 403);
  const r = await call("POST", "/api/admin/wallet/comp", { org: "acme.in", amountInr: 100, reason: "x" }, { "x-roster-admin": "tok" });
  assert.equal(r.status, 200); assert.equal(r.body.balance.availableInr, 100); assert.match(r.body.compId, /^L\d+$/);
  assert.equal((await call("POST", "/api/admin/wallet/comp", { org: "acme.in", amountInr: 0, reason: "x" }, { "x-roster-admin": "tok" })).status, 400);
});
test("a prize granted once per org and round", () => {
  fresh();
  const a = w.grantComp("acme.in", 250, { by: "admin", reason: "contest winner", round: "2026-W50", pool: true, once: true });
  const b = w.grantComp("acme.in", 250, { by: "admin", reason: "contest winner", round: "2026-W50", pool: true, once: true });
  assert.equal(b.compId, a.compId); assert.equal(b.existing, true);
  assert.equal(w.compsOf("acme.in"), 25000);
  w.grantComp("acme.in", 250, { by: "admin", reason: "contest winner", round: "2026-W51", pool: true, once: true });
  assert.equal(w.compsOf("acme.in"), 50000);
});

// ---- Razorpay top-ups (Task 8). Razorpay's API is a stubbed fetch; keys come from env or data/razorpay.env.
import crypto from "node:crypto";
const realFetch = globalThis.fetch;
const KEYS = "RAZORPAY_KEY_ID=rzp_test_abc\nRAZORPAY_KEY_SECRET=keysecret\nRAZORPAY_WEBHOOK_SECRET=hooksecret\n";
const hmac = (secret, text) => crypto.createHmac("sha256", secret).update(text).digest("hex");
let rz;   // what the stub saw and what it will answer
function freshRz({ business = BUSINESS, keys = true } = {}) {
  const dir = fresh({ business: false });
  if (business) fs.writeFileSync(path.join(dir, "business.env"), business);
  if (keys) fs.writeFileSync(path.join(dir, "razorpay.env"), KEYS);
  rz = { orders: [], payments: {} };
  resetLimits();
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url.endsWith("/v1/orders") && init.method === "POST") {
      const b = JSON.parse(init.body); rz.orders.push({ ...b, auth: init.headers.authorization });
      return new Response(JSON.stringify({ id: "order_" + rz.orders.length, amount: b.amount, currency: b.currency, receipt: b.receipt }), { status: 200 });
    }
    const m = /\/v1\/payments\/([^/]+)$/.exec(url);
    if (m && rz.payments[m[1]]) return new Response(JSON.stringify(rz.payments[m[1]]), { status: 200 });
    return new Response(JSON.stringify({ error: { description: "not found" } }), { status: 404 });
  };
  return dir;
}
test.afterEach(() => { globalThis.fetch = realFetch; });
function signInW(email = "buyer@acme.in", org = "acme.in") {
  const db = store.get(), token = sha256("session:" + email);
  db.users[email] = { email, domain: org, org };
  db.sessions[sha256(token)] = { email, expires: Date.now() + 3600e3 };
  return { cookie: "roster_session=" + token };
}
const callW = async (method, p, body = {}, headers = {}, raw) => {
  const r = w.routes.find(x => x[0] === method && x[1] === p);
  let out = null;
  const res = { writeHead(s, h) { out = { status: s, headers: h }; }, end(b) { out.body = b ? JSON.parse(b) : null; } };
  const req = { headers: { "x-forwarded-for": "1.2.3.4", ...headers }, socket: {}, async *[Symbol.asyncIterator]() { if (raw !== undefined) yield Buffer.from(raw); } };
  try { await r[2]({ req, res, body, params: {} }); } catch (e) { return { status: e.status, body: { code: e.code, message: e.message } }; }
  return out;
};
// A top-up started through the API, so the Razorpay order is created as the buyer would see it.
async function startRz(h, body = { amountInr: 2000, state: "MH" }) {
  w.acceptTerms(user(), w.TERMS_VERSION);
  const r = await callW("POST", "/api/wallet/topup", body, h);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
const paidPayment = (t, extra = {}) => ({ id: "pay_1", order_id: t.payment.razorpayOrderId, amount: t.payment.amount, currency: "INR", status: "captured", method: "upi", international: false, notes: { ref: t.ref }, ...extra });
const verifyBody = (t, payId = "pay_1", secret = "keysecret") => ({ ref: t.ref, razorpay_order_id: t.payment.razorpayOrderId, razorpay_payment_id: payId, razorpay_signature: hmac(secret, t.payment.razorpayOrderId + "|" + payId) });
const hook = (event, payment) => { const raw = JSON.stringify({ event, payload: { payment: { entity: payment } } }); return [raw, { "x-razorpay-signature": hmac("hooksecret", raw) }]; };
const credits = org => w.history(org).filter(x => x.kind === "topup").length;

test("gateway off without keys", async () => {
  freshRz({ keys: false });
  const h = signInW();
  assert.equal((await callW("GET", "/api/wallet", {}, h)).body.gateway, "upi");
  assert.equal(w.razorpayKeys(), null);
  const t = await startRz(h);
  assert.equal(t.upiId, "castly@upi"); assert.equal(t.payment, undefined);
  assert.equal(rz.orders.length, 0);
});

test("keys from the environment win over razorpay.env", () => {
  freshRz();
  assert.deepEqual(w.razorpayKeys(), { keyId: "rzp_test_abc", keySecret: "keysecret", webhookSecret: "hooksecret" });
  process.env.RAZORPAY_KEY_ID = "rzp_env"; process.env.RAZORPAY_KEY_SECRET = "envsecret";
  try { assert.equal(w.razorpayKeys().keyId, "rzp_env"); assert.equal(w.razorpayKeys().keySecret, "envsecret"); }
  finally { delete process.env.RAZORPAY_KEY_ID; delete process.env.RAZORPAY_KEY_SECRET; }
});

test("order created with the ref", async () => {
  freshRz();
  const h = signInW();
  assert.equal((await callW("GET", "/api/wallet", {}, h)).body.gateway, "razorpay");
  const t = await startRz(h);
  assert.equal(rz.orders.length, 1);
  assert.equal(rz.orders[0].receipt, t.ref); assert.equal(rz.orders[0].notes.ref, t.ref);
  assert.equal(rz.orders[0].amount, 236000); assert.equal(rz.orders[0].currency, "INR");
  assert.equal(rz.orders[0].auth, "Basic " + Buffer.from("rzp_test_abc:keysecret").toString("base64"));
  assert.deepEqual(t.payment, { keyId: "rzp_test_abc", razorpayOrderId: "order_1", amount: 236000, currency: "INR", name: "Kirdaar", description: "Kirdaar wallet credit", prefill: { email: "buyer@acme.in" } });
});

test("verify credits once", async () => {
  freshRz();
  const h = signInW(), t = await startRz(h);
  rz.payments.pay_1 = paidPayment(t);
  const bad = await callW("POST", "/api/wallet/razorpay/verify", verifyBody(t, "pay_1", "wrong"), h);
  assert.equal(bad.status, 400); assert.equal(bad.body.code, "bad_signature");
  assert.equal(w.balance("acme.in").balanceInr, 0);
  const ok = await callW("POST", "/api/wallet/razorpay/verify", verifyBody(t), h);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.balance.balanceInr, 2000);
  assert.ok(ok.body.topup.invoiceNo);
  const again = await callW("POST", "/api/wallet/razorpay/verify", verifyBody(t), h);
  assert.equal(again.body.topup.invoiceNo, ok.body.topup.invoiceNo);
  assert.equal(credits("acme.in"), 1);
  const inv = sent.find(m => m.to === "buyer@acme.in" && /invoice/i.test(m.subject));
  assert.match(inv.text, /Payment: Razorpay \(upi\), pay_1/);
  // Someone else can't verify this top-up.
  const other = await callW("POST", "/api/wallet/razorpay/verify", verifyBody(t), signInW("x@other.in", "other.in"));
  assert.equal(other.status, 404);
});

test("razorpay verify and webhook race credit once", async () => {
  freshRz();
  const h = signInW(), t = await startRz(h);
  rz.payments.pay_1 = paidPayment(t);
  const [raw, hh] = hook("order.paid", rz.payments.pay_1);
  const [a, b] = await Promise.all([
    callW("POST", "/api/wallet/razorpay/verify", verifyBody(t), h),
    callW("POST", "/api/wallet/razorpay/webhook", {}, hh, raw)
  ]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal(credits("acme.in"), 1);
  assert.equal(w.balance("acme.in").balanceInr, 2000);
  assert.equal(sent.filter(m => /invoice/i.test(m.subject)).length, 1);
  // A replayed webhook changes nothing.
  await callW("POST", "/api/wallet/razorpay/webhook", {}, hh, raw);
  assert.equal(credits("acme.in"), 1);
});

test("webhook alone credits; bad signature and unknown orders are refused or ignored", async () => {
  freshRz();
  const h = signInW(), t = await startRz(h);
  const p = paidPayment(t);
  const [raw] = hook("payment.captured", p);
  assert.equal((await callW("POST", "/api/wallet/razorpay/webhook", {}, { "x-razorpay-signature": "00" }, raw)).status, 400);
  assert.equal(credits("acme.in"), 0);
  const [raw2, h2] = hook("payment.captured", { ...p, order_id: "order_nope", notes: {} });
  const ign = await callW("POST", "/api/wallet/razorpay/webhook", {}, h2, raw2);
  assert.equal(ign.status, 200); assert.equal(ign.body.ignored, true);
  const [raw3, h3] = hook("payment.captured", p);
  assert.equal((await callW("POST", "/api/wallet/razorpay/webhook", {}, h3, raw3)).status, 200);
  assert.equal(w.balance("acme.in").balanceInr, 2000);
});

test("an authorized payment waits for capture", async () => {
  freshRz();
  const h = signInW(), t = await startRz(h);
  rz.payments.pay_1 = paidPayment(t, { status: "authorized" });
  const r = await callW("POST", "/api/wallet/razorpay/verify", verifyBody(t), h);
  assert.equal(r.status, 202); assert.equal(r.body.pending, true);
  assert.equal(credits("acme.in"), 0);
});

test("amount mismatch is not credited", async () => {
  freshRz();
  const h = signInW(), t = await startRz(h);
  rz.payments.pay_1 = paidPayment(t, { amount: 100 });
  const r = await callW("POST", "/api/wallet/razorpay/verify", verifyBody(t), h);
  assert.equal(r.status, 409); assert.equal(r.body.code, "payment_mismatch");
  assert.equal(credits("acme.in"), 0);
  assert.ok(sent.some(m => m.to === "admin@castly.test" && /mismatch/i.test(m.subject)));
});

test("export with LUT is zero-rated", async () => {
  freshRz({ business: BUSINESS + "CASTLY_LUT_ARN=AD270000000000X\n" });
  const h = signInW(), t = await startRz(h, { amountInr: 2000, country: "US" });
  assert.equal(t.gstInr, 0); assert.equal(t.payInr, 2000);
  assert.equal(rz.orders[0].amount, 200000);
  rz.payments.pay_1 = paidPayment(t, { international: true, method: "card" });
  await callW("POST", "/api/wallet/razorpay/verify", verifyBody(t), h);
  assert.equal(w.balance("acme.in").balanceInr, 2000);
  const inv = sent.find(m => /invoice/i.test(m.subject)).text;
  assert.match(inv, /Place of supply: outside India \(US\)/);
  assert.match(inv, /Supply meant for export under LUT without payment of IGST \(ARN AD270000000000X\)/);
  assert.match(inv, /Payment: Razorpay \(card\), pay_1/);
});

test("export without LUT charges IGST 18%", async () => {
  freshRz();
  const h = signInW(), t = await startRz(h, { amountInr: 500, country: "gb" });
  assert.equal(t.gstInr, 90); assert.equal(t.payInr, 590);
  rz.payments.pay_1 = paidPayment(t, { international: true, method: "card" });
  await callW("POST", "/api/wallet/razorpay/verify", verifyBody(t), h);
  const inv = sent.find(m => /invoice/i.test(m.subject)).text;
  assert.match(inv, /Place of supply: outside India \(GB\)/);
  assert.match(inv, /IGST 18%: ₹90\.00/);
  // India is not "outside India", and a country must be two letters.
  assert.equal((await callW("POST", "/api/wallet/topup", { amountInr: 500, country: "IN" }, h)).status, 400);
  assert.equal((await callW("POST", "/api/wallet/topup", { amountInr: 500, country: "USA" }, h)).status, 400);
});

test("declared abroad but paid domestically", async () => {
  freshRz({ business: BUSINESS + "CASTLY_LUT_ARN=AD270000000000X\n" });
  const h = signInW(), t = await startRz(h, { amountInr: 2000, country: "US" });
  rz.payments.pay_1 = paidPayment(t, { international: false, method: "upi" });   // ₹2,000 paid with UPI
  const r = await callW("POST", "/api/wallet/razorpay/verify", verifyBody(t), h);
  assert.equal(r.status, 200);
  assert.equal(w.balance("acme.in").balanceInr, 1694.92);   // round(200000 / 1.18) paise
  const inv = sent.find(m => /invoice/i.test(m.subject)).text;
  assert.match(inv, /IGST 18%: ₹305\.08/);
  assert.match(inv, /Total paid: ₹2,000\.00/);
  const desk = await callW("GET", "/api/admin/wallet", {}, { "x-roster-admin": "tok" });
  assert.equal(desk.body.flagged.length, 1);
  assert.equal(desk.body.flagged[0].flag, "declared_abroad_paid_domestic");
});

test("business contact for the contact page", async () => {
  fresh();
  assert.equal((await callW("GET", "/api/business/contact")).status, 404);
  fs.appendFileSync(path.join(process.env.DATA_DIR, "business.env"), "CASTLY_CONTACT_EMAIL=hello@castly.test\nCASTLY_CONTACT_PHONE=+91 98000 00000\nCASTLY_ADDRESS=1 Film Road, Mumbai 400001\n");
  const r = await callW("GET", "/api/business/contact");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { legalName: "Kirdaar Studio Pvt Ltd", email: "hello@castly.test", phone: "+91 98000 00000", address: "1 Film Road, Mumbai 400001" });
});

// Review finding 5: a big round's prize is not an ad-hoc grant; the ₹1,00,000 cap is for the desk's one-off credits.
test("pool prizes above the ad-hoc cap are granted", () => {
  fresh();
  const r = w.grantComp("big.in", 150000, { by: "admin", reason: "contest winner", round: "2026-W50", pool: true, once: true });
  assert.equal(w.balance("big.in").balanceInr, 150000);
  assert.ok(r.compId);
  assert.equal(thrown(() => w.grantComp("big.in", 150000, { by: "admin", reason: "thanks" })).status, 400);
});

// Review finding 7: once the buyer has paid, a failed check never reads like "try paying again".
test("a payment check that fails after paying says not to pay again", async () => {
  freshRz();
  const h = signInW(), t = await startRz(h);
  // rz.payments has no pay_1, so the stubbed Razorpay answers 404 to the payment lookup.
  const r = await callW("POST", "/api/wallet/razorpay/verify", verifyBody(t), h);
  assert.equal(r.status, 502); assert.equal(r.body.code, "payment_check_failed");
  assert.match(r.body.message, /Don't pay again/);
  assert.equal(credits("acme.in"), 0);
});
