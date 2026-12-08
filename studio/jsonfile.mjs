// One JSON document on disk, the way plans.mjs keeps billing.json: written 200 ms after a change through a
// fsynced .tmp and a rename (retried: on Windows an open file resists rename), the last good copy kept as .bak,
// and flushed on exit. Reads fail closed: a main file that exists but can't be parsed is never replaced by an empty
// document. If the .bak parses, the bad file is renamed aside (kept, never overwritten), the .bak is used and that is
// logged loudly; otherwise db() throws (code "unreadable") on every call until the file is fixed. A file that can't be
// read at all (locked, no permission) throws too, without touching anything. A missing main file falls back to the .bak.
//   const f = jsonFile("wallet.json", () => ({ledger: {}, ...}));
//   f.db() -> the document; f.save() -> write soon; f.flush() -> write now (throws on failure); f.reset(dir?) -> forget
//   and re-read; f.replace(doc) -> swap the in-memory document (to undo a change whose flush failed).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));

export function jsonFile(name, empty) {
  let doc = null, dir = null, timer = null;
  const file = () => path.join(dir || process.env.DATA_DIR || path.join(ROOT, "data"), name);
  // {state: "missing"} | {state: "ok", data} | {state: "unreadable", error} | {state: "corrupt", error}
  function load(f) {
    let text;
    try { text = fs.readFileSync(f, "utf8"); }
    catch (e) { return e.code === "ENOENT" ? { state: "missing" } : { state: "unreadable", error: e }; }
    try {
      const d = JSON.parse(text);
      if (!d || typeof d !== "object" || Array.isArray(d)) throw new Error("not a JSON object");
      return { state: "ok", data: d };
    } catch (e) { return { state: "corrupt", error: e }; }
  }
  const refuse = (why, cause) => Object.assign(new Error(`${name} ${why}: ${cause?.message || cause}. Refusing to start from an empty ${name}; fix or restore the file.`), { code: "unreadable" });
  function db() {
    if (doc) return doc;
    const f = file(), main = load(f);
    let data = null;
    if (main.state === "ok") data = main.data;
    else if (main.state === "unreadable") throw refuse("can't be read", main.error);
    else {
      const bak = load(f + ".bak");
      if (main.state === "corrupt") {
        if (bak.state !== "ok") throw refuse("is corrupt and there is no good .bak", main.error);
        const kept = `${f}.bad-${new Date().toISOString().replace(/[:.]/g, "-")}`;
        try { fs.renameSync(f, kept); } catch (e) { throw refuse("is corrupt and could not be set aside", e); }
        console.error(`jsonfile: !!! ${name} was corrupt (${main.error.message}). It is kept as ${path.basename(kept)}; using ${name}.bak, which may be one write behind. CHECK IT.`);
        data = bak.data;
      } else if (bak.state === "ok") {
        console.error(`jsonfile: !!! ${name} is missing; using ${name}.bak, which may be one write behind. CHECK IT.`);
        data = bak.data;
      } else if (bak.state !== "missing") throw refuse("is missing and its .bak can't be used", bak.error);
    }
    const d = empty();
    if (data) for (const k of Object.keys(d)) if (data[k] && typeof data[k] === "object") d[k] = data[k];
    doc = d;
    return doc;
  }
  function writeNow() {
    const f = file();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const fd = fs.openSync(f + ".tmp", "w");
    try { fs.writeSync(fd, JSON.stringify(db())); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    for (let i = 0; ; i++) {
      try { if (fs.existsSync(f)) fs.copyFileSync(f, f + ".bak"); fs.renameSync(f + ".tmp", f); return; }
      catch (e) { if (i >= 4) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); }
    }
  }
  function save() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; try { writeNow(); } catch (e) { console.error(`jsonfile: could not save ${name}:`, e.message); } }, 200);
    timer.unref?.();
  }
  function flush() { if (timer) { clearTimeout(timer); timer = null; } writeNow(); }
  // Forget what is in memory and read `newDir` (or the current DATA_DIR) afresh.
  function reset(newDir) { if (timer) { clearTimeout(timer); timer = null; } if (newDir) dir = newDir; doc = null; return db(); }
  function replace(d) { doc = d; }
  process.on("exit", () => { if (timer) { try { flush(); } catch {} } });
  return { db, save, flush, reset, replace, file, dir: () => path.dirname(file()) };
}
