// Continue with Google: the page gets an ID token from Google Identity Services (the GSI button) and posts it here.
//   POST /api/auth/google {credential}  -> {ok, user} + session cookie, exactly like a verified code
// Off until GOOGLE_CLIENT_ID is set (environment or DATA_DIR/google.env). No dependencies: the token is an
// RS256 JWT checked against Google's published keys with node:crypto.
// Policy is the code flow's: work email only, org = email domain. On top of that Google must be authoritative
// for the address, which for a work domain means a Workspace account (`hd` claim equal to the email domain).
// A consumer Google account registered on a company address is not proof the person still owns that inbox
// (Google's own guidance), so it is sent to the email code instead.
import crypto from "node:crypto";
import { fail, clientIp } from "./http.mjs";
import { loadMailEnv } from "./mail.mjs";
import { parseEmail, requireWorkEmail, signInVerified, take, isFreeMail } from "./accounts.mjs";
import { mode } from "./playonly.mjs";

const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const SKEW_S = 120;                       // clock slack for exp / iat
const PER_IP_PER_HOUR = 20;               // same budget as code requests, kept in its own window
const JWKS_DEFAULT = "https://www.googleapis.com/oauth2/v3/certs";
const JWKS_MIN_S = 60, JWKS_MAX_S = 24 * 3600, JWKS_FALLBACK_S = 3600;
const REFETCH_GAP_MS = 60e3;              // an unknown kid triggers at most one refetch a minute

export function loadGoogleEnv(dataDir) { loadMailEnv(dataDir, "google.env"); }

export function googleClientId(env = process.env) {
  const id = String(env.GOOGLE_CLIENT_ID || "").trim();
  return /^[A-Za-z0-9._-]{8,200}\.apps\.googleusercontent\.com$/.test(id) ? id : null;
}

// ---- Google's signing keys, cached for as long as Google's Cache-Control says
let jwksUrl = JWKS_DEFAULT;
let cache = { keys: new Map(), until: 0, fetchedAt: 0 };
export function setJwksUrl(url) { jwksUrl = url || JWKS_DEFAULT; resetKeys(); }
export function resetKeys() { cache = { keys: new Map(), until: 0, fetchedAt: 0 }; seen.clear(); }

async function fetchKeys() {
  const r = await fetch(jwksUrl, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error("Google keys replied " + r.status);
  const body = await r.json();
  const keys = new Map();
  for (const jwk of Array.isArray(body?.keys) ? body.keys : []) {
    if (jwk?.kty !== "RSA" || !jwk.kid || (jwk.alg && jwk.alg !== "RS256") || (jwk.use && jwk.use !== "sig")) continue;
    try { keys.set(jwk.kid, crypto.createPublicKey({ key: { kty: "RSA", n: jwk.n, e: jwk.e }, format: "jwk" })); } catch {}
  }
  const age = Number(/max-age=(\d+)/i.exec(r.headers.get("cache-control") || "")?.[1]);
  const ttl = Number.isFinite(age) ? Math.min(JWKS_MAX_S, Math.max(JWKS_MIN_S, age)) : JWKS_FALLBACK_S;
  cache = { keys, until: Date.now() + ttl * 1000, fetchedAt: Date.now() };
}

async function keyFor(kid) {
  if (Date.now() >= cache.until) await fetchKeys();
  else if (!cache.keys.has(kid) && Date.now() - cache.fetchedAt > REFETCH_GAP_MS) await fetchKeys();   // keys rotated early
  return cache.keys.get(kid) || null;
}

// ---- the token
const bad = () => fail(401, "google_invalid", "Google sign-in didn't go through. Try again, or get a code by email.");
const b64json = part => { try { return JSON.parse(Buffer.from(part, "base64url").toString("utf8")); } catch { return null; } };

// Returns {email, name, hd} for a valid, verified Google ID token issued to clientId; throws a 401 otherwise.
export async function verifyIdToken(token, clientId, now = Date.now()) {
  if (!clientId || typeof token !== "string" || token.length > 8192) throw bad();
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every(p => /^[A-Za-z0-9_-]+$/.test(p))) throw bad();
  const head = b64json(parts[0]), claims = b64json(parts[1]);
  if (!head || !claims || head.alg !== "RS256" || typeof head.kid !== "string") throw bad();
  let key;
  try { key = await keyFor(head.kid); }
  catch (e) { console.error("google: keys:", e.message); throw fail(502, "google_unavailable", "We couldn't reach Google just now. Try again, or get a code by email."); }
  if (!key || !crypto.verify("RSA-SHA256", Buffer.from(parts[0] + "." + parts[1]), key, Buffer.from(parts[2], "base64url"))) throw bad();

  const t = now / 1000;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(clientId) || !ISSUERS.has(claims.iss)) throw bad();
  if (typeof claims.exp !== "number" || claims.exp + SKEW_S < t) throw bad();
  if (typeof claims.iat !== "number" || claims.iat - SKEW_S > t) throw bad();
  if (claims.email_verified !== true && claims.email_verified !== "true") throw fail(401, "google_unverified", "Google hasn't verified that email address. Get a code by email instead.");
  if (typeof claims.email !== "string") throw bad();
  return { email: claims.email, name: typeof claims.name === "string" ? claims.name : "", hd: typeof claims.hd === "string" ? claims.hd.toLowerCase() : "", jti: claims.jti, exp: claims.exp };
}

// Each token signs in once (in memory; a token lives about an hour).
const seen = new Map();
function firstUse(id, exp) {
  if (!id) return true;
  const now = Date.now() / 1000;
  if (seen.size > 5000) for (const [k, e] of seen) if (e + SKEW_S < now) seen.delete(k);
  if (seen.has(id)) return false;
  seen.set(id, exp);
  return true;
}

async function google({ req, res, body }) {
  const clientId = googleClientId();
  if (!clientId) throw fail(404, "google_off", "Google sign-in isn't set up. Get a code by email instead.");
  if (!take("google-ip:" + clientIp(req), PER_IP_PER_HOUR)) throw fail(429, "rate_limited", "Too many sign-in attempts. Try again in an hour.");
  const g = await verifyIdToken(body.credential, clientId);
  const { email, domain } = parseEmail(g.email);
  requireWorkEmail(domain);
  // Studio mode takes personal Google accounts: Google has verified the address, there is no Workspace to check.
  const personal = mode() === "studio" && isFreeMail(domain);
  if (!personal && g.hd !== domain) throw fail(400, "google_not_workspace", `Google can't vouch for ${email} because it isn't a Google Workspace account. Get a code by email instead.`);
  if (!firstUse(g.jti || crypto.createHash("sha256").update(body.credential).digest("hex"), g.exp)) throw bad();
  return signInVerified(req, res, email, domain);
}

export const routes = [["POST", "/api/auth/google", google]];
