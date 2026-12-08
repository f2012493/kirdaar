// node --test: no served text says anything about rights status (public domain, out of copyright, copyright-free).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { castPublic } from "../characters.mjs";
import * as store from "../store.mjs";

const SRC = path.resolve(import.meta.dirname, "..");
const BAD = /public[\s-]?domain|out of copyright|copyright[\s-]?free/i;
// Third-party studios and marks named in what the studio serves (final review): provenance is said without them.
const NAMES = /disney|universal's|black myth|warner|lugosi|trademark/i;
const hits = (s, re = BAD) => [...String(s).matchAll(new RegExp(re.source, "gi"))].map(m => String(s).slice(Math.max(0, m.index - 30), m.index + 40));
const clean = (what, text) => {
  assert.deepEqual(hits(text), [], what + " has rights wording");
  assert.deepEqual(hits(text, NAMES), [], what + " names a third-party studio or mark");
};

test("castPublic carries no status, statusText or clearance, and no red or paused entries", () => {
  const cast = castPublic().cast;
  assert.ok(cast.length > 10);
  assert.ok(cast.every(c => !("clearance" in c) && !("status" in c) && !("statusText" in c)));
  assert.ok(cast.every(c => c.tier !== "red" && !c.paused));
  clean("castPublic()", JSON.stringify(castPublic()));
});

test("src reads 'From <Author>...' with no year", () => {
  for (const c of castPublic().cast) assert.match(c.src, /^From \S/, c.id + ": " + c.src);
  assert.ok(castPublic().cast.every(c => !/\b1[0-9]{3}\b/.test(c.src)));
});

test("served files have no rights wording", () => {
  for (const f of ["index.html", "growth.js", "terms.html", "privacy.html", "refunds.html", "delivery.html", "contact.html", "mcp.html", "llms.txt"]) {
    const p = path.join(SRC, "public", f);
    assert.ok(fs.existsSync(p), f + " exists");
    clean("public/" + f, fs.readFileSync(p, "utf8"));
  }
});

test("llms.txt describes the studio plainly", () => {
  const t = fs.readFileSync(path.join(SRC, "public", "llms.txt"), "utf8");
  assert.match(t, /Kirdaar/); assert.match(t, /wallet/i); assert.match(t, /500/); assert.match(t, /\/play/); assert.match(t, /\/terms/);
});

// The page Netlify serves is the repo's public/index.html (the studio build script is gone).
test("the served home page has no rights wording", () => {
  clean("public/index.html", fs.readFileSync(path.join(SRC, "public", "index.html"), "utf8"));
});

test("API bodies (cast, board, trends, plans, config, offer, moments) have no rights wording", async () => {
  const saved = { mode: process.env.ROSTER_SITE_MODE, data: process.env.DATA_DIR, fetch: globalThis.fetch };
  process.env.ROSTER_SITE_MODE = "studio";
  store.reset(fs.mkdtempSync(path.join(os.tmpdir(), "cs-data-")));
  globalThis.fetch = async () => { throw new Error("no network in tests"); };
  try {
    const { routes: fmt } = await import("../formats.mjs");
    const { routes: trends } = await import("../trends.mjs");
    const { routes: plans } = await import("../plans.mjs");
    const { routes: config } = await import("../config.mjs");
    const { moments } = await import("../moments.mjs");
    const call = async (routes, p) => {
      const r = routes.find(x => x[0] === "GET" && x[1] === p);
      assert.ok(r, p);
      let out = null;
      const res = { writeHead(s, h) { out = { status: s, headers: h }; }, end(b) { out.body = b || ""; } };
      await r[2]({ req: { headers: {}, socket: {}, method: "GET" }, res, body: {} });
      return out;
    };
    const { routes: offer } = await import("../offer.mjs");
    for (const [p, rs] of [["/api/board", fmt], ["/api/trends", trends], ["/api/plans", plans], ["/api/config", config], ["/api/offer", offer]]) {
      const o = await call(rs, p);
      assert.equal(o.status, 200, p);
      assert.ok(o.body.length > 2, p);
      clean(p, o.body);
    }
    clean("/api/cast", JSON.stringify(castPublic()));
    clean("/api/moments", JSON.stringify(await moments()));
  } finally {
    if (saved.mode === undefined) delete process.env.ROSTER_SITE_MODE; else process.env.ROSTER_SITE_MODE = saved.mode;
    globalThis.fetch = saved.fetch;
  }
});

test("the offer's lock is a character lock", async () => {
  const { publicOffer } = await import("../offer.mjs");
  assert.equal(publicOffer().locks.public.label, "Character lock");
});
