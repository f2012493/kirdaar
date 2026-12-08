// Shared request helpers for the app modules, in the same shape server.mjs uses.
import crypto from "node:crypto";

export function send(res, status, obj, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(obj));
}

// Thrown by handlers; app-routes turns it into a JSON {code, message} reply.
export function fail(status, code, message) { return Object.assign(new Error(message), { status, code }); }

export async function readBody(req, max = 64 * 1024) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > max) throw fail(413, "too_large", "Request is too large."); chunks.push(c); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw fail(400, "invalid_request", "Body is not JSON."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw fail(400, "invalid_request", "Body must be a JSON object.");
  return body;
}

export function sha256(text) { return crypto.createHash("sha256").update(text).digest("hex"); }

export function sameText(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // 32 symbols, none of I O 0 1
export function base32(n, lower = false) {
  let s = "";
  for (let i = 0; i < n; i++) s += UPPER[crypto.randomInt(32)];
  return lower ? s.toLowerCase() : s;
}

// The public origin the browser used, as seen through a TLS-terminating proxy.
// The visitor's address. Behind Netlify the connection comes from Netlify, so use the address it
// reports; otherwise the first X-Forwarded-For hop (Tailscale Funnel), else the socket.
export function clientIp(req) {
  return String(req.headers["x-nf-client-connection-ip"] || String(req.headers["x-forwarded-for"] || "").split(",")[0] || req.socket?.remoteAddress || "").trim();
}

export function originOf(req) {
  // Behind a public front door (Netlify), links handed to brands use that address.
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "");
  const host = String(req.headers.host || "");
  if (!/^[a-z0-9.-]{1,253}(:\d{1,5})?$/i.test(host)) throw fail(400, "invalid_request", "Bad Host header.");
  return (isHttps(req) ? "https" : "http") + "://" + host.toLowerCase();
}
export function isHttps(req) { return String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https"; }
