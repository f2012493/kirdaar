// A tiny JSON document store: one object in memory, written to DATA_DIR as two files.
//   db.json     accounts, campaigns, links, orders, leads, owner listings: written 200 ms after a change
//   stats.json  per-day click and pixel counters: written at most every 5 s, so a busy pixel
//               does not rewrite every account and campaign on each hit
// Each write goes to a .tmp file that is fsynced before the rename, and the last good file is
// kept as .bak, so a power cut cannot leave an empty database. Pending writes are flushed on exit.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MAIN = ["users", "sessions", "codes", "campaigns", "links", "orders", "meta", "leads", "owners", "kits", "boards", "posts", "briefs", "dramas", "reports", "recipes", "creators", "feedback", "polls"];
const COLLECTIONS = [...MAIN, "stats"];
const RENAME_TRIES = 5, RENAME_BACKOFF_MS = 100;
const PARTS = { main: { name: "db.json", keys: MAIN, delay: 200 }, stats: { name: "stats.json", keys: ["stats"], delay: 5000 } };

let dir = null, db = empty();
const timers = { main: null, stats: null }, retries = { main: null, stats: null };

function empty() { return Object.fromEntries(COLLECTIONS.map(k => [k, {}])); }
function dataDir() { return dir || process.env.DATA_DIR || path.join(ROOT, "data"); }
function fileOf(part) { return path.join(dataDir(), PARTS[part].name); }
function isMap(v) { return v && typeof v === "object" && !Array.isArray(v); }

function readJSON(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return { missing: true }; }
  try { return { data: JSON.parse(text) }; } catch { return { bad: true }; }
}

export function load() {
  db = empty();
  for (const part of ["main", "stats"]) {
    const file = fileOf(part);
    let r = readJSON(file);
    if (r.bad) {
      // Keep the unreadable file aside so the next save does not destroy it, then fall back to the last good copy.
      try { fs.copyFileSync(file, file + ".corrupt-" + Date.now()); } catch {}
      const b = readJSON(file + ".bak");
      if (b.data) { console.error(`store: ${PARTS[part].name} was unreadable; loaded the previous copy`); r = b; }
    }
    // db.json from before the split still carries stats; stats.json wins once it exists.
    if (r.data) for (const k of COLLECTIONS) if (isMap(r.data[k]) && (part === "main" || k === "stats")) db[k] = r.data[k];
  }
  return db;
}

export function get() { return db; }

function writeTmp(part) {
  fs.mkdirSync(dataDir(), { recursive: true });
  const body = JSON.stringify(Object.fromEntries(PARTS[part].keys.map(k => [k, db[k]])));
  const fd = fs.openSync(fileOf(part) + ".tmp", "w");
  try { fs.writeSync(fd, body); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function swap(part) {
  const file = fileOf(part);
  try { if (fs.existsSync(file)) fs.copyFileSync(file, file + ".bak"); } catch {}
  fs.renameSync(file + ".tmp", file);
}

// On Windows a rename fails while another process (antivirus, backup, an editor) holds the file open.
function renameLater(part, attempt) {
  try { swap(part); }
  catch (e) {
    if (attempt + 1 >= RENAME_TRIES) { console.error(`store: could not save ${PARTS[part].name}:`, e.message); return schedule(part); }
    retries[part] = setTimeout(() => { retries[part] = null; renameLater(part, attempt + 1); }, RENAME_BACKOFF_MS);
  }
}

function schedule(part) {
  if (timers[part]) return;
  timers[part] = setTimeout(() => {
    timers[part] = null;
    clearTimeout(retries[part]); retries[part] = null;
    try { writeTmp(part); renameLater(part, 0); } catch (e) { console.error(`store: could not save ${PARTS[part].name}:`, e.message); }
  }, PARTS[part].delay);
}

// Accounts, campaigns, links, orders changed.
export function save() { schedule("main"); }
// Counters changed.
export function saveStats() { schedule("stats"); }

function cancelPending() { for (const p of ["main", "stats"]) { clearTimeout(timers[p]); clearTimeout(retries[p]); timers[p] = retries[p] = null; } }

export function flush() {
  cancelPending();
  for (const part of ["main", "stats"]) {
    writeTmp(part);
    for (let attempt = 0; ; attempt++) {
      try { swap(part); break; }
      catch (e) {
        if (attempt + 1 >= RENAME_TRIES) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_BACKOFF_MS);
      }
    }
  }
}

// Write what is pending before the process goes away (Ctrl-C, Ctrl-Break on Windows, kill, crash).
let hooked = false;
export function flushOnExit() {
  if (hooked) return; hooked = true;
  const pending = () => timers.main || timers.stats || retries.main || retries.stats;
  const out = (code) => { try { if (pending()) flush(); } catch (e) { console.error("store: final save failed:", e.message); } process.exit(code); };
  for (const sig of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) { try { process.on(sig, () => out(0)); } catch {} }
  process.on("uncaughtException", e => { console.error("fatal:", e); out(1); });
}

// For tests: drop pending writes, point at `dir` (or keep the current one) and read it afresh.
export function reset(newDir) {
  cancelPending();
  if (newDir) dir = newDir;
  return load();
}
