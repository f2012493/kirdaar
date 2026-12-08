// node --test: the load tools refuse anything but a local draft (review finding 10). renders.mjs records a fake float
// on the server it is pointed at, which on the live site would let reels start without real provider money.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("renders.mjs refuses a server that isn't on this machine", () => {
  // .invalid never resolves, so even a guardless script can't reach anything real.
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/load/renders.mjs"), "http://castly.example.invalid", "1"], { env: { ...process.env, ROSTER_ADMIN_TOKEN: "x" }, encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 2, r.stderr + r.stdout);
  assert.match(r.stderr, /only runs against a draft on this machine/);
});
