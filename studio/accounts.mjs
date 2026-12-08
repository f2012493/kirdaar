// Work-email sign-in with a six-digit code.
//   POST /api/auth/start   {email}        -> {ok, pilot, code?}
//   POST /api/auth/verify  {email, code}  -> {ok, user} + session cookie
//   GET  /api/me                          -> {user}
//   POST /api/auth/signout
// Continue with Google lives in google.mjs and ends in signInVerified below, like a verified code.
import crypto from "node:crypto";
import dns from "node:dns";
import * as store from "./store.mjs";
import { send, fail, sha256, sameText, isHttps, clientIp } from "./http.mjs";
import { smtpMailer, codeEmail } from "./mail.mjs";
import { mode } from "./playonly.mjs";

const CODE_TTL_MS = 10 * 60e3, CODE_MAX_ATTEMPTS = 5;
const SESSION_TTL_S = 30 * 24 * 3600;
const PER_EMAIL_PER_HOUR = 5, PER_IP_PER_HOUR = 20;
const MX_TIMEOUT_MS = 3000;
const COOKIE = "roster_session";

const FREE_NAMES = /^(gmail|googlemail|yahoo|ymail|rocketmail|outlook|hotmail|live|msn|icloud|aol|rediffmail|zoho|zohomail|yandex|gmx|protonmail|mailinator|guerrillamail|10minutemail|tempmail|temp-mail|yopmail|trashmail|sharklasers|throwawaymail|getnada|dispostable)\.(com|net|org|[a-z]{2}|com?\.[a-z]{2})$/;
const FREE_EXACT = new Set(["me.com", "mac.com", "mail.com", "proton.me", "pm.me", "email.com", "guerrillamail.info", "grr.la", "maildrop.cc"]);

export function isFreeMail(domain) { return FREE_NAMES.test(domain) || FREE_EXACT.has(domain); }

// The work-email rule, the same for a code and for Google.
// Studio mode lets creators sign in with a personal address; play and full mode stay work-email only.
export function requireWorkEmail(domain) {
  if (mode() === "studio") return;
  if (isFreeMail(domain)) throw fail(400, "not_work_email", `Kirdaar is for brand teams, so please sign in with your work email rather than a ${domain} address.`);
}

export function parseEmail(raw) {
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/.test(email)) throw fail(400, "invalid_email", "Enter a valid email address.");
  return { email, domain: email.slice(email.indexOf("@") + 1) };
}

// ---- rate limits: sliding hour windows, in memory only (IPs are never written to disk)
const windows = new Map();
export function take(key, perHour) {
  const now = Date.now();
  if (windows.size > 5000) for (const [k, v] of windows) if (now - v[v.length - 1] > 3600e3) windows.delete(k);
  const stamps = (windows.get(key) || []).filter(t => now - t <= 3600e3);
  if (stamps.length >= perHour) { windows.set(key, stamps); return false; }
  stamps.push(now); windows.set(key, stamps);
  return true;
}
export function resetLimits() { windows.clear(); textDays.clear(); }

// ---- free text steps in studio mode: N per account per IST calendar day (resets at 00:00 IST).
// In memory only, so a restart resets today's count; that is acceptable for a courtesy cap.
const textDays = new Map();
const IST_MS = 330 * 60e3;
const istDay = () => new Date(Date.now() + IST_MS).toISOString().slice(0, 10);
export const freeTextPerDay = () => Number(process.env.ROSTER_FREE_TEXT_PER_DAY || 5);
export function textLeft(email) {
  const day = istDay(), e = textDays.get(email);
  return Math.max(0, freeTextPerDay() - (e && e.day === day ? e.n : 0));
}
export function useText(email) {
  const day = istDay(), e = textDays.get(email);
  if (!e || e.day !== day) {
    if (textDays.size > 5000) for (const [k, v] of textDays) if (v.day !== day) textDays.delete(k);
    textDays.set(email, { day, n: 1 });
  } else e.n++;
}
// Give back a slot that textGate reserved, when a later check refuses the request.
export function refundText(email) {
  const e = textDays.get(email);
  if (e && e.day === istDay() && e.n > 0) e.n--;
}
// The gate for /api/script, /api/scripts (POST) and /api/llm. Returns the user, or null after sending the refusal.
// The slot is reserved here, in the same tick as the check (before any await), so parallel requests cannot all pass;
// the caller must refundText() if a later cap refuses.
// Outside studio mode it returns true and does nothing, so play and full behave as before.
export function textGate(req, res) {
  if (mode() !== "studio") return true;
  const user = userFor(req);
  if (!user) { send(res, 401, { code: "signed_out", message: "Sign in first." }); return null; }
  if (textLeft(user.email) <= 0) { send(res, 429, { code: "daily_text", message: `You've used today's ${freeTextPerDay()} free scripts. More tomorrow.` }); return null; }
  useText(user.email);
  return user;
}

async function hasMx(domain) {
  if (process.env.ROSTER_SKIP_MX === "1") return true;
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), MX_TIMEOUT_MS); });
  try { return (await Promise.race([dns.promises.resolveMx(domain), timeout])).some(r => r.exchange); }
  catch { return false; }
  finally { clearTimeout(timer); }
}

// ---- delivery. Replace with setMailer({send}) to plug in another provider; null means pilot mode.
// Order: setMailer() > Resend > SMTP > pilot. Resend needs RESEND_API_KEY and a sender on the owner's own
// domain (RESEND_FROM, else ROSTER_MAIL_FROM, else MAIL_FROM). A free-mail sender such as gmail.com cannot
// pass SPF/DKIM through Resend, so it leaves Resend off and Gmail SMTP keeps sending. See docs/email-domain.md.
const addressOf = from => (/<([^>]+)>/.exec(from)?.[1] || from).trim().toLowerCase();
export function resendMailer(env = process.env) {
  const key = env.RESEND_API_KEY, from = env.RESEND_FROM || env.ROSTER_MAIL_FROM || env.MAIL_FROM;
  if (!key || !from) return null;
  const domain = addressOf(from).split("@")[1] || "";
  if (!domain || isFreeMail(domain)) return null;
  return {
    kind: "resend", from,
    async send({ to, subject, text, html }) {
      const r = await fetch(env.RESEND_BASE || "https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: "Bearer " + key, "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({
          from, to, subject, text, ...(html ? { html } : {}),
          ...(env.MAIL_REPLY_TO ? { reply_to: env.MAIL_REPLY_TO } : {}),
          // A machine-sent message, and a unique ref so Gmail does not thread one code under the last.
          headers: { "Auto-Submitted": "auto-generated", "X-Entity-Ref-ID": crypto.randomUUID() }
        }),
        signal: AbortSignal.timeout(10000)
      });
      if (!r.ok) throw new Error("mail provider replied " + r.status);
    }
  };
}
let customMailer;
export function setMailer(m) { customMailer = m; }
export function mailer() { return customMailer !== undefined ? customMailer : (resendMailer() || smtpMailer()); }

function purgeExpired(db) {
  const now = Date.now();
  for (const [k, v] of Object.entries(db.codes)) if (v.expires < now) delete db.codes[k];
  for (const [k, v] of Object.entries(db.sessions)) if (v.expires < now) delete db.sessions[k];
}

async function start({ req, res, body }) {
  const { email, domain } = parseEmail(body.email);
  requireWorkEmail(domain);
  if (!take("ip:" + clientIp(req), PER_IP_PER_HOUR) || !take("email:" + email, PER_EMAIL_PER_HOUR)) throw fail(429, "rate_limited", "Too many sign-in codes requested. Try again in an hour.");
  if (!await hasMx(domain)) throw fail(400, "domain_unverifiable", `We could not confirm that ${domain} receives email. Check the address and try again.`);

  // With no mail set up the code comes back in the reply (pilot mode): fine on a private draft, but on a public
  // server anyone could sign in as anyone and spend their wallet. The production image refuses instead.
  if (!mailer() && process.env.NODE_ENV === "production" && process.env.ROSTER_SHOW_CODES !== "1") throw fail(503, "mail_off", "Email sign-in isn't switched on yet. Try again soon.");

  const code = String(crypto.randomInt(1e6)).padStart(6, "0");
  const db = store.get();
  purgeExpired(db);
  db.codes[email] = { hash: sha256(email + ":" + code), expires: Date.now() + CODE_TTL_MS, attempts: 0 };
  store.save();

  const m = mailer();
  if (!m) return send(res, 200, { ok: true, pilot: true, code });
  try { await m.send({ to: email, ...codeEmail(code, process.env.PUBLIC_URL || "") }); }
  catch (e) { console.error("accounts: mail failed:", e.message || "", e.code || e.errors?.map(x => x.code + " " + (x.address || "") + ":" + (x.port || "")).join(", ") || ""); throw fail(502, "mail_failed", "We could not send the sign-in email. Try again in a minute."); }
  return send(res, 200, { ok: true, pilot: false });
}

function sessionCookie(req, token, maxAge) {
  return `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}` + (isHttps(req) ? "; Secure" : "");
}

function verify({ req, res, body }) {
  const { email, domain } = parseEmail(body.email);
  const code = typeof body.code === "string" ? body.code.trim() : "";
  const db = store.get();
  const rec = db.codes[email];
  if (!rec || rec.expires < Date.now() || rec.attempts >= CODE_MAX_ATTEMPTS) {
    if (rec) { delete db.codes[email]; store.save(); }
    throw fail(401, "code_expired", "That code has expired. Request a new one.");
  }
  rec.attempts++;
  store.save();
  if (!/^\d{6}$/.test(code) || !sameText(sha256(email + ":" + code), rec.hash)) throw fail(401, "bad_code", "That code is not right. Check it and try again.");

  delete db.codes[email];
  return signInVerified(req, res, email, domain);
}

// The one way in once an address is proven (a code here, or a Google ID token in google.mjs).
export function signInVerified(req, res, email, domain) {
  const db = store.get();
  const user = db.users[email] ||= { email, domain, org: mode() === "studio" ? email : domain, createdAt: new Date().toISOString() };
  const token = crypto.randomBytes(32).toString("hex");
  purgeExpired(db);
  db.sessions[sha256(token)] = { email, expires: Date.now() + SESSION_TTL_S * 1000 };
  store.save();
  return send(res, 200, { ok: true, user: { email: user.email, org: user.org } }, { "set-cookie": sessionCookie(req, token, SESSION_TTL_S) });
}

function tokenOf(req) {
  const m = String(req.headers.cookie || "").match(new RegExp("(?:^|;\\s*)" + COOKIE + "=([0-9a-f]{64})(?:;|$)"));
  return m ? m[1] : null;
}

export function userFor(req) {
  const token = tokenOf(req);
  if (!token) return null;
  const db = store.get(), s = db.sessions[sha256(token)];
  if (!s || s.expires < Date.now()) return null;
  return db.users[s.email] || null;
}

function me({ req, res }) {
  const u = userFor(req);
  return send(res, 200, { user: u ? { email: u.email, org: u.org } : null });
}

function signout({ req, res }) {
  const token = tokenOf(req);
  if (token && delete store.get().sessions[sha256(token)]) store.save();
  return send(res, 200, { ok: true }, { "set-cookie": sessionCookie(req, "", 0) });
}

export const routes = [
  ["POST", "/api/auth/start", start],
  ["POST", "/api/auth/verify", verify],
  ["GET", "/api/me", me],
  ["POST", "/api/auth/signout", signout]
];
