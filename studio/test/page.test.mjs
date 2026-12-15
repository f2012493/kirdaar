// node --test: the studio page (public/index.html, growth.js) read as text, plus the small server pieces it relies on:
// /api/config says which site mode is on, and the server answers /terms. Nothing here starts a server or calls the network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "page-"));
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const html = read("public/index.html"), growth = read("public/growth.js");


test("the wallet UI: pricing, quote, render, receipt and the top-up sheet", () => {
  for (const s of ["Pay only for what you render", "How pricing works", "Plain version (proves the character works)",
    "api/reels/quote", "This reel, estimated", "Top up ${inr(", "to render", "Left in wallet", ">This reel<",
    "AI label and #ad are on you when you post",
    "api/wallet", "api/wallet/terms", "api/wallet/topup", "api/wallet/paid", "I've paid",
    "We'll credit your wallet within a few hours and email your invoice.", "GSTIN", 'href="/terms"']) {
    assert.ok(html.includes(s), "index.html is missing: " + s);
  }
});

test("studio refusals map to buyer messages, and the provider is never named", () => {
  const m = /const STUDIO_ERR = \{([\s\S]*?)\n\};/.exec(html);
  assert.ok(m, "a STUDIO_ERR map of codes to messages");
  for (const code of ["rendering_offline", "edits_offline", "one_at_a_time", "top_up", "float", "busy", "not_configured", "terms"]) {
    assert.match(m[1], new RegExp("\\b" + code + "\\s*:"), "STUDIO_ERR has " + code);
  }
  assert.match(m[1], /float\s*:\s*"Busy, try again in a few minutes\."/);
  for (const [name, text] of [["index.html", html], ["growth.js", growth]]) assert.doesNotMatch(text, /higgsfield|maxfusion/i, name + " names the provider");
});

test("every change sits behind the studio flag", () => {
  assert.match(html, /CONFIG\.mode\s*===\s*"studio"/);
  assert.match(html, /html\.studio \.nostudio\{display:none!important\}/);
  assert.match(html, /html:not\(\.studio\) \.studio-only\{display:none!important\}/);
  // the trend-edit approve button is replaced by a note in studio mode
  assert.match(growth, /K\(\)\.studio\?\.\(\)/);
  assert.match(growth, /Trend edits are coming back soon/);
});

test("inline scripts and growth.js parse", () => {
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/json")[^>]*>([\s\S]*?)<\/script>/g)].map(x => x[1]);
  assert.ok(scripts.length >= 1);
  for (const s of scripts) assert.doesNotThrow(() => new vm.Script(s));
  assert.doesNotThrow(() => new vm.Script(growth));
});

test("/api/config carries the site mode", async () => {
  const { config } = await import("../config.mjs");
  const saved = [process.env.ROSTER_SITE_MODE, process.env.ROSTER_PLAY_ONLY];
  try {
    delete process.env.ROSTER_PLAY_ONLY;
    process.env.ROSTER_SITE_MODE = "studio"; assert.equal(config().mode, "studio");
    process.env.ROSTER_SITE_MODE = "play"; assert.equal(config().mode, "play");
    delete process.env.ROSTER_SITE_MODE; assert.equal(config().mode, "full");
  } finally {
    if (saved[0] === undefined) delete process.env.ROSTER_SITE_MODE; else process.env.ROSTER_SITE_MODE = saved[0];
    if (saved[1] === undefined) delete process.env.ROSTER_PLAY_ONLY; else process.env.ROSTER_PLAY_ONLY = saved[1];
  }
});

test("the server answers /terms with public/terms.html", () => {
  // server.mjs listens on import, so its route is checked as text.
  assert.match(read("server.mjs"), /url\.pathname === "\/terms"[^\n]*serveFile\(req, res, PUBLIC, "terms\.html"\)/);
  assert.ok(fs.existsSync(path.join(ROOT, "public", "terms.html")));
});

// The Render button's rule, taken from the page and run on its own.
function gate() {
  const src = /function renderGate\(s\)\{[\s\S]*?\n\}\n/.exec(html);
  assert.ok(src, "renderGate is a standalone function");
  const ctx = { inr: n => "₹" + n };
  vm.runInNewContext(src[0] + "this.renderGate = renderGate;", ctx);
  return s => ({ ...ctx.renderGate(s) });   // a plain object of this realm, for deepEqual
}

test("Render waits for the exact quote of the options on screen", () => {
  const g = gate(), key = "k1", ok = { key, needInr: 0 };
  assert.deepEqual(g({ signedIn: true, inFlight: false, key, quote: ok }), { disabled: false, label: "Render", action: "render" });
  // pricing in progress, a failed quote, or a quote for other options (plain version toggled, other shots): disabled
  assert.equal(g({ signedIn: true, inFlight: false, key, quote: null }).disabled, true);
  assert.equal(g({ signedIn: true, inFlight: false, key, quote: { key, error: true } }).disabled, true);
  assert.equal(g({ signedIn: true, inFlight: false, key: "k2", quote: ok }).disabled, true);
  // short of money: the button tops up, it never renders
  assert.deepEqual(g({ signedIn: true, inFlight: false, key, quote: { key, needInr: 289.4 } }), { disabled: false, label: "Top up ₹290 to render", action: "topup" });
  // signed out: sign in, and the page re-quotes after sign-in (never renders)
  assert.equal(g({ signedIn: false, inFlight: false, key, quote: null }).action, "signin");
  assert.match(html, /signIn\(studioQuote, /);
  assert.doesNotMatch(html, /signIn\(studioRender/);
  assert.match(html, /<button class="btn acc" id="mRender" disabled>Render<\/button>/);
});

test("a render can't be submitted twice", () => {
  const g = gate();
  assert.deepEqual(g({ signedIn: true, inFlight: true, key: "k", quote: { key: "k", needInr: 0 } }), { disabled: true, label: "Starting…", action: "none" });
  assert.match(html, /async function studioRender\(\)\{[\s\S]*?if\(RENDERING\) return;[\s\S]*?RENDERING = true; applyGate\(\);/);
  // a redraw of the script while the request is in flight keeps the button disabled
  assert.match(html, /if\(RENDERING\) applyGate\(\); else studioQuote\(\);/);
});

test("the top-up request locks once its reference is issued", () => {
  assert.match(html, /lock\(true\);\s*\$\("#tPay"\)\.innerHTML = [^\n]*t\.payInr/);
  assert.match(html, />Change amount</);
  assert.match(html, /\$\("#tChange"\)\.addEventListener\("click", \(\) => \{ lock\(false\);/);
});

test("no lift-test launch without the plain version", () => {
  assert.match(html, /Turn on the plain version to measure lift\./);
  assert.match(html, /\$\{plain \? `<button class="btn acc" id="mLaunch">/);
  assert.match(html, /function launchReel\(r\)\{\n[^\n]*\n  if\(!\(r\.holdoutShots\|\|\[\]\)\.length\)/);
});

test("studio mode offers no paid stills: board still buttons, the legacy brief and the page's image engine are off", () => {
  assert.match(growth, /const stills = editable && !studio\(\);/);
  assert.match(growth, /\$\{stills \? `<button class="btn ghost sm" id="gStills">/);
  assert.match(growth, /\$\{stills \? `<button data-still=/);
  assert.match(growth, /async function makeStill\(board, i, btn, quiet\) \{\n    if \(studio\(\)\) return false;/);
  assert.match(html, /<details class="adv nostudio" id="advBrief">/, "develop() lives in the advanced brief, hidden in studio mode");
  assert.match(html, /get images\(\)\{ return [^\n]*!document\.documentElement\.classList\.contains\("studio"\)/);
});

test("no blocked-by-trademark character, and the buyer line names nobody", () => {
  assert.doesNotMatch(html, /mickey|steamboat/i);
  assert.match(html, /<p>Follows the original book\. Film and TV designs are never copied\.<\/p>/);
  assert.doesNotMatch(html, /We never copy:/);
});

test("growth.js asks for an email, not a work email, in studio mode", () => {
  assert.match(growth, /studio\(\) \? "Email" : "Work email"/);
  for (const m of growth.matchAll(/[^\n]*work email[^\n]*/gi)) assert.match(m[0], /studio\(\) \?/, "behind the studio flag: " + m[0].slice(0, 80));
});

test("the server never polls ComfyUI in studio mode", () => {
  const server = read("server.mjs");
  assert.match(server, /if \(siteMode\(\) !== "studio"\) \{ pollComfy\(\); setInterval\(pollComfy, 15000\)\.unref\(\); \}/);
  assert.equal((server.match(/pollComfy\(\);/g) || []).length, 1);
});

test("terms: each person has their own wallet", () => {
  const terms = read("public/terms.html");
  assert.doesNotMatch(terms, /email domain spends from the same wallet/);
  assert.match(terms, /Each person who signs in has their own wallet/);
  assert.match(terms, /company wallets are coming later/i);
});

// ---- the Contest tab (Cast a Legend)
const contestPanel = () => html.slice(html.indexOf('<section id="contest"'), html.indexOf("</section>", html.indexOf('<section id="contest"')));
const contestJs = () => html.slice(html.indexOf("/* ---------- Contest"), html.indexOf("/* ---------- end Contest */"));
test("the contest rules say what the spec says, and nothing about luck", () => {
  const copy = contestPanel() + contestJs();
  for (const s of ["judged on skill", "18+", "#ad", "Kirdaar may repost", "credits are not cash", "made on Kirdaar"]) assert.ok(copy.includes(s), s);
  assert.doesNotMatch(copy.replace(/Math\.random|randomUUID/g, ""), /lucky|\bdraw\b|\bspin\b|jackpot|random/i);
  assert.doesNotMatch(copy, /higgsfield|maxfusion/i);
});
test("the server sends /contest to the Contest tab", async () => {
  const src = fs.readFileSync(path.join(ROOT, "server.mjs"), "utf8");
  assert.match(src, /url\.pathname === "\/contest"[^\n]*302[^\n]*\/#contest/);
});
test("a reel waiting for the render partner keeps polling and says so", () => {
  assert.match(html, /if\(MK\.reel\.status==="queued" \|\| MK\.reel\.status==="rendering" \|\| MK\.reel\.status==="waiting"\) reelTimer = setTimeout\(watchReel, 6000\);/);
  assert.ok(html.includes('r.status==="waiting"?"Starting shortly. Your wallet hasn\'t been charged."'));
});
test("a queued reel says how many reels are ahead", () => {
  assert.ok(html.includes('r.ahead?`${r.ahead} ${r.ahead === 1 ? "reel" : "reels"} ahead of yours`:r.status==="queued"?"In the queue"'));
});

test("the top-up sheet pays abroad and online", () => {
  assert.ok(html.includes("Outside India"));
  assert.ok(html.includes("Pay now"));
  assert.ok(html.includes('"api/wallet/razorpay/verify"'));
});

test("the policy pages Razorpay asks for: linked, served and saying what they must", () => {
  for (const page of ["privacy", "refunds", "delivery", "contact"]) {
    assert.match(html, new RegExp(`href="/${page}"`), page + " linked from the footer");
    assert.match(read("server.mjs"), new RegExp(`"/${page}"`), page + " served by the server");
  }
  const refunds = read("public/refunds.html"), delivery = read("public/delivery.html"), contact = read("public/contact.html");
  assert.match(refunds, /non-refundable/); assert.match(refunds, /never expires/); assert.match(refunds, /7 working days/);
  assert.match(refunds, /isn't charged/); assert.match(refunds, /goes back to your wallet/);
  assert.match(delivery, /the moment the payment is confirmed/); assert.match(delivery, /within one working day/);
  assert.match(contact, /api\/business\/contact/);
  assert.doesNotMatch(read("public/privacy.html"), /Higgsfield|MaxFusion/i);
});

test("after a checkout succeeds, a failed check keeps Pay now off and says not to pay again", () => {
  assert.match(html, /resp => \{ paidOnce = true; return sapi\("api\/wallet\/razorpay\/verify"/);
  assert.match(html, /if\(paidOnce\)\{/);
  assert.match(html, /Your payment went through\. Your credit appears within a few minutes, and your invoice comes by email\. Don't pay again\./);
});
