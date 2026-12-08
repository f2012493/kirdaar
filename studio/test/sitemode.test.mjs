import test from "node:test";
import assert from "node:assert/strict";
import { mode, enabled, allowed, allowedStudio, gate } from "../playonly.mjs";

const KEYS = ["ROSTER_SITE_MODE", "ROSTER_PLAY_ONLY"];
function withEnv(env, fn) {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, env);
  try { return fn(); } finally { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
}
function fakeRes() {
  return { status: 0, headers: {}, body: "", writeHead(s, h) { this.status = s; this.headers = h || {}; }, end(b) { this.body = b || ""; } };
}
const run = (method, path) => {
  const res = fakeRes();
  const url = new URL("http://x" + path);
  const handled = gate({ method }, res, url);
  return { handled, res };
};

test("mode resolution", () => {
  assert.equal(withEnv({}, mode), "full");
  assert.equal(withEnv({ ROSTER_PLAY_ONLY: "1" }, mode), "play");
  assert.equal(withEnv({ ROSTER_SITE_MODE: "studio" }, mode), "studio");
  assert.equal(withEnv({ ROSTER_SITE_MODE: "studio", ROSTER_PLAY_ONLY: "1" }, mode), "studio");
  assert.equal(withEnv({ ROSTER_SITE_MODE: "play" }, enabled), true);
  assert.equal(withEnv({ ROSTER_SITE_MODE: "studio" }, enabled), false);
});

test("play mode unchanged", () => withEnv({ ROSTER_SITE_MODE: "play" }, () => {
  assert.equal(allowed("GET", "/play/heist.html"), true);
  const r = run("GET", "/?a=1");
  assert.equal(r.handled, true);
  assert.equal(r.res.status, 302);
  assert.equal(r.res.headers.location, "/play?a=1");
  const b = run("GET", "/api/render");
  assert.equal(b.res.status, 404);
  assert.equal(b.res.body, "This site is offline.");
}));

test("studio allow-list", () => {
  assert.equal(allowedStudio("GET", "/"), true);
  assert.equal(allowedStudio("GET", "/play/heist.html"), true);
  assert.equal(allowedStudio("POST", "/api/play/feedback"), true);
  assert.equal(allowedStudio("POST", "/api/reels"), true);
  assert.equal(allowedStudio("GET", "/api/unknown/thing"), true);
  assert.equal(allowedStudio("GET", "/growth.js"), true);
  assert.equal(allowedStudio("GET", "/reel/abc.mp4"), true);
  assert.equal(allowedStudio("GET", "/px.gif"), true);
  assert.equal(allowedStudio("POST", "/api/render"), false);
  assert.equal(allowedStudio("POST", "/api/instant"), false);
  assert.equal(allowedStudio("GET", "/api/instant/abc"), false);
  assert.equal(allowedStudio("GET", "/api/dramas"), true); // Microdrama reopened 2026-12-05 (renders still refused in studio.mjs)
  assert.equal(allowedStudio("GET", "/api/watch/x"), false);
  assert.equal(allowedStudio("GET", "/api/series"), false);
  assert.equal(allowedStudio("GET", "/short-drama"), true);
  assert.equal(allowedStudio("GET", "/tvf"), false);
  assert.equal(allowedStudio("GET", "/watch"), false);
  assert.equal(allowedStudio("GET", "/series/a"), false);
  assert.equal(allowedStudio("GET", "/drama.js"), true);
  assert.equal(allowedStudio("GET", "/drama/sample-ep1.mp4"), true);
  assert.equal(allowedStudio("GET", "/server.mjs"), false);
  assert.equal(allowedStudio("PUT", "/"), false);
  for (const p of ["/api/render2", "/api/instant-batch", "/api/instantly", "/api/render/", "/api/watch2", "/tvf.html", "/watchlist", "/seriesx"]) assert.equal(allowedStudio("GET", p), false, p);
});

test("studio allow-list refuses paths that climb out of their folder", () => {
  for (const p of ["/art/..%2fdrama.js", "/art/..%2Fdrama.js", "/art/%2e%2e%2fdrama.js", "/art/x%5cdrama.js", "/art/x%5Cy.png", "/show/..%2f..%2fserver.mjs", "/img/a\\b.png"]) {
    assert.equal(allowedStudio("GET", p), false, p);
  }
  assert.equal(allowedStudio("GET", "/art/sherlock.webp"), true);
  withEnv({ ROSTER_SITE_MODE: "studio" }, () => {
    const r = run("GET", "/art/..%2fdrama.js");
    assert.equal(r.handled, true); assert.equal(r.res.status, 404);
  });
});

test("studio gate", () => withEnv({ ROSTER_SITE_MODE: "studio" }, () => {
  assert.equal(run("GET", "/").handled, false);
  const b = run("GET", "/tvf");
  assert.equal(b.handled, true);
  assert.equal(b.res.status, 404);
  assert.equal(b.res.body, "Not here.");
  assert.equal(b.res.headers["content-type"], "text/plain; charset=utf-8");
  assert.equal(b.res.headers["cache-control"], "no-store");
  assert.equal(run("POST", "/api/render").handled, true);
  for (const p of ["/api/render2", "/tvf.html", "/short-dramas"]) { const x = run("GET", p); assert.equal(x.handled, true); assert.equal(x.res.status, 404); }
  assert.equal(run("POST", "/api/reels").handled, false);
}));

test("full mode gate is open", () => withEnv({}, () => {
  assert.equal(run("GET", "/tvf").handled, false);
}));

test("play-only env alone", () => withEnv({ ROSTER_PLAY_ONLY: "1" }, () => {
  assert.equal(mode(), "play");
  assert.equal(run("GET", "/").res.status, 302);
}));
