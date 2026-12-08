// Secrets at rest: AES-256-GCM with a key from ROSTER_SECRET, or DATA_DIR/secret.key made once.
// Also a small JSON file store for things that must not sit in db.json (Meta tokens).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const RENAME_TRIES = 5, RENAME_BACKOFF_MS = 100;

export function dataDir() { return process.env.DATA_DIR || path.join(ROOT, "data"); }

let cached = null;   // { source, key }
function keyFile() { return path.join(dataDir(), "secret.key"); }

// ROSTER_SECRET may be any string; it is stretched to 32 bytes with SHA-256 (use 32+ random bytes).
export function masterKey() {
  const env = process.env.ROSTER_SECRET;
  const source = env ? "env:" + env : "file:" + keyFile();
  if (cached && cached.source === source) return cached.key;
  let key;
  if (env) key = crypto.createHash("sha256").update(env, "utf8").digest();
  else {
    fs.mkdirSync(dataDir(), { recursive: true });
    try { fs.writeFileSync(keyFile(), crypto.randomBytes(32).toString("hex") + "\n", { flag: "wx", mode: 0o600 }); }
    catch (e) { if (e.code !== "EEXIST") throw e; }
    const hex = fs.readFileSync(keyFile(), "utf8").trim();
    if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error("vault: " + keyFile() + " is not a 64-character hex key");
    key = Buffer.from(hex, "hex");
  }
  cached = { source, key };
  return key;
}

// A sub-key per purpose, so the state-signing key is never the encryption key.
export function subKey(purpose) { return crypto.createHmac("sha256", masterKey()).update("roster:" + purpose).digest(); }

export function seal(plain, aad = "") {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", subKey("seal"), iv);
  c.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return { v: 1, iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), ct: ct.toString("base64") };
}

export function open(box, aad = "") {
  if (!box || box.v !== 1) throw new Error("vault: unknown box");
  const d = crypto.createDecipheriv("aes-256-gcm", subKey("seal"), Buffer.from(box.iv, "base64"));
  d.setAAD(Buffer.from(aad, "utf8"));
  d.setAuthTag(Buffer.from(box.tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(box.ct, "base64")), d.final()]).toString("utf8");
}

// ---- a whole-file JSON map, written to .tmp and renamed (retrying while Windows holds the file open)
export function readJson(name) {
  try { const v = JSON.parse(fs.readFileSync(path.join(dataDir(), name), "utf8")); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; }
  catch { return {}; }
}

export function writeJson(name, obj) {
  const file = path.join(dataDir(), name);
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(file + ".tmp", JSON.stringify(obj), { mode: 0o600 });
  for (let attempt = 0; ; attempt++) {
    try { return fs.renameSync(file + ".tmp", file); }
    catch (e) {
      if (attempt + 1 >= RENAME_TRIES) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_BACKOFF_MS);
    }
  }
}

// For tests.
export function forgetKey() { cached = null; }
