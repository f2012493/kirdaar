// One GPU, one job: a lock file every Kirdaar process (the server, series and spec batches) holds while it uses
// the GPU through pi-H3 (pih3.mjs) or the shared ComfyUI (comfy.mjs). Queue checks alone leave a gap of a second
// or two between one clip and the next, and two jobs started in that gap overlap on an 8 GB card (spark-pc froze
// on 24 Nov). A lock older than STALE_MS, or one whose process is gone, is taken over.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const LOCK = () => process.env.GPU_LOCK || path.join(os.tmpdir(), "castly-gpu.lock");
export const STALE_MS = 45 * 60e3;
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function tryLock(who, file = LOCK(), now = Date.now()) {
  try { fs.writeFileSync(file, JSON.stringify({ pid: process.pid, who, at: now }), { flag: "wx" }); return true; }
  catch (e) { if (e.code !== "EEXIST") throw e; }
  let held = null; try { held = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
  if (!held || now - held.at > STALE_MS || !alive(held.pid)) { try { fs.unlinkSync(file); } catch {} return tryLock(who, file, now); }
  return false;
}
export function unlock(file = LOCK()) {
  try { const held = JSON.parse(fs.readFileSync(file, "utf8")); if (held.pid === process.pid) fs.unlinkSync(file); } catch {}
}
// Runs fn while holding the lock; waits (polling) up to maxMs for it.
export async function withGpu(who, fn, { maxMs = 3 * 3600e3, every = 1000, file = LOCK() } = {}) {
  const t0 = Date.now();
  while (!tryLock(who, file)) { if (Date.now() - t0 > maxMs) throw new Error("GPU busy for too long"); await sleep(every); }
  try { return await fn(); } finally { unlock(file); }
}
