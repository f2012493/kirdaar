// Sending email with no dependencies: a small SMTP client (STARTTLS on 587, TLS on 465, AUTH
// PLAIN/LOGIN) that works with Gmail app passwords, Brevo, Zoho, Google Workspace or any relay.
// Settings come from the environment or DATA_DIR/mail.env (KEY=value lines, kept out of git):
//   SMTP_HOST, SMTP_PORT (587), SMTP_USER, SMTP_PASS, MAIL_FROM ("Kirdaar <hello@...>")
import net from "node:net";
import tls from "node:tls";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";

export function loadMailEnv(dataDir, file = "mail.env") {
  try {
    for (const line of fs.readFileSync(path.join(dataDir, file), "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && !line.trim().startsWith("#") && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
    }
  } catch {}
}

export function smtpConfig(env = process.env) {
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS) return null;
  const port = Number(env.SMTP_PORT || 587);
  // Plain text is allowed only to a relay on this machine, and only when asked for (tests, local relays).
  const local = /^(127\.0\.0\.1|localhost|::1)$/.test(env.SMTP_HOST);
  return { host: env.SMTP_HOST, port, secure: port === 465, plain: local && env.SMTP_STARTTLS === "0", user: env.SMTP_USER, pass: env.SMTP_PASS, from: env.MAIL_FROM || env.SMTP_USER, rejectUnauthorized: env.SMTP_INSECURE !== "1" };
}

// A line-based conversation with the server; resolves each reply as {code, text}.
function conversation(socket) {
  let buf = "", waiting = [], replies = [], lines = [];
  const onData = d => {
    buf += d.toString("utf8");
    let i;
    while ((i = buf.indexOf("\r\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      lines.push(line);
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
        const r = { code: Number(line.slice(0, 3)), text: lines.join("\n") }; lines = [];
        const w = waiting.shift(); w ? w(r) : replies.push(r);
      }
    }
  };
  socket.on("data", onData);
  return {
    next() { return replies.length ? Promise.resolve(replies.shift()) : new Promise(r => waiting.push(r)); },
    detach() { socket.off("data", onData); return buf; }
  };
}

const b64 = s => Buffer.from(s, "utf8").toString("base64");
const encWord = s => /^[\x20-\x7e]*$/.test(s) ? s : "=?UTF-8?B?" + b64(s) + "?=";
function address(from) { const m = /<([^>]+)>/.exec(from); return (m ? m[1] : from).trim(); }
function fromHeader(from) { const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from); return m ? `${encWord(m[1].replace(/"/g, ""))} <${m[2]}>` : from; }

export function buildMessage({ from, to, subject, text, html }) {
  const boundary = "=_castly_" + crypto.randomBytes(8).toString("hex");
  const domain = address(from).split("@")[1] || "localhost";
  const wrap = s => b64(s).replace(/.{76}/g, "$&\r\n");
  const head = [
    `From: ${fromHeader(from)}`, `To: <${to}>`, `Subject: ${encWord(subject)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${crypto.randomBytes(12).toString("hex")}@${domain}>`, "MIME-Version: 1.0",
    "Auto-Submitted: auto-generated"
  ];
  const parts = html
    ? [...head, `Content-Type: multipart/alternative; boundary="${boundary}"`, "",
       `--${boundary}`, "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", wrap(text),
       `--${boundary}`, "Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: base64", "", wrap(html),
       `--${boundary}--`, ""]
    : [...head, "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", wrap(text), ""];
  return parts.join("\r\n");
}

export async function sendSmtp(cfg, msg, { timeoutMs = 20000 } = {}) {
  let socket = cfg.secure
    ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host, rejectUnauthorized: cfg.rejectUnauthorized })
    : net.connect({ host: cfg.host, port: cfg.port });
  // Every socket error, now or after we are done, settles `failed` instead of crashing the process.
  let abort; const failed = new Promise((_, rej) => { abort = rej; }); failed.catch(() => {});
  const watch = s => { s.on("error", e => abort(e)); s.setTimeout(timeoutMs, () => s.destroy(new Error("mail server timed out"))); };
  watch(socket);
  const run = async () => {
    await new Promise((res, rej) => { socket.once(cfg.secure ? "secureConnect" : "connect", res); socket.once("error", rej); });
    let c = conversation(socket);
    const expect = async (ok, what) => { const r = await c.next(); if (!ok.includes(r.code)) throw new Error(`${what}: ${r.text.slice(0, 200)}`); return r; };
    const say = (line, ok, what) => { socket.write(line + "\r\n"); return expect(ok, what); };
    const me = (os.hostname() || "castly").replace(/[^A-Za-z0-9.-]/g, "") || "castly";
    await expect([220], "greeting");
    let ehlo = await say("EHLO " + me, [250], "EHLO");
    if (!cfg.secure && !cfg.plain) {
      if (!/STARTTLS/i.test(ehlo.text)) throw new Error("the mail server does not offer STARTTLS");
      await say("STARTTLS", [220], "STARTTLS");
      c.detach();
      socket = tls.connect({ socket, servername: cfg.host, rejectUnauthorized: cfg.rejectUnauthorized });
      watch(socket);
      await new Promise((res, rej) => { socket.once("secureConnect", res); socket.once("error", rej); });
      c = conversation(socket);
      ehlo = await say("EHLO " + me, [250], "EHLO after STARTTLS");
    }
    if (/AUTH[ =][^\n]*PLAIN/i.test(ehlo.text)) await say("AUTH PLAIN " + b64("\0" + cfg.user + "\0" + cfg.pass), [235], "sign-in");
    else { await say("AUTH LOGIN", [334], "sign-in"); await say(b64(cfg.user), [334], "sign-in"); await say(b64(cfg.pass), [235], "sign-in"); }
    await say(`MAIL FROM:<${address(cfg.from)}>`, [250], "sender");
    await say(`RCPT TO:<${msg.to}>`, [250, 251], "recipient");
    await say("DATA", [354], "DATA");
    const body = buildMessage({ ...msg, from: cfg.from }).replace(/\r\n\./g, "\r\n..");
    await say(body + "\r\n.", [250], "message");
    socket.write("QUIT\r\n");
    socket.end();
  };
  try { await Promise.race([run(), failed]); }
  finally { socket.destroy(); }
}

export function smtpMailer(cfg = smtpConfig()) {
  if (!cfg) return null;
  return { kind: "smtp", send: msg => sendSmtp(cfg, msg) };
}

// The sign-in email. No links: a link to a free hosting subdomain (netlify.app) is a common spam signal,
// and a code email needs none. siteUrl is kept in the signature for callers.
export function codeEmail(code, siteUrl = "") {
  const text = `Your Kirdaar sign-in code is ${code}\n\nIt expires in 10 minutes. Enter it on the page where you asked for it.\n\nIf you didn't ask for this, ignore this email; nobody can sign in without the code.\n\nKirdaar · We represent legends. Book one.`;
  const html = `<!doctype html><html><body style="margin:0;background:#f4f1ea;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td style="background:#070708;padding:20px 24px;color:#ffffff;font-weight:900;font-size:20px;letter-spacing:.04em"><span style="display:inline-block;width:20px;height:20px;background:#FFB21A;border-radius:5px;vertical-align:-3px;margin-right:8px"></span>KIRDAAR</td></tr>
<tr><td style="padding:28px 24px 8px;font-size:16px">Your sign-in code</td></tr>
<tr><td style="padding:0 24px"><div style="font-size:40px;font-weight:800;letter-spacing:.18em;background:#FFF4DC;border-radius:12px;padding:16px 0;text-align:center">${code}</div></td></tr>
<tr><td style="padding:16px 24px 28px;font-size:14px;line-height:1.5;color:#555">It expires in 10 minutes. Enter it on the page where you asked for it.<br><br>If you didn't ask for this, ignore this email; nobody can sign in without the code.</td></tr>
<tr><td style="padding:16px 24px;background:#faf8f3;font-size:12px;color:#888">Kirdaar · We represent legends. Book one.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject: `${code} is your Kirdaar sign-in code`, text, html };
}
