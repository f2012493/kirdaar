// Razorpay Standard Checkout. Without RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET everything here
// stays off and orders keep the invoice flow (the admin marks them paid).
//   POST /api/orders/:id/pay        -> {keyId, razorpayOrderId, amount, currency, name, description, prefill:{email}, orderId}
//   POST /api/orders/:id/paid       {razorpay_order_id, razorpay_payment_id, razorpay_signature} -> {order, campaign:{id,status}}
//   POST /api/razorpay/webhook      X-Razorpay-Signature over the raw body; payment.captured / order.paid mark the order paid
import crypto from "node:crypto";
import * as store from "./store.mjs";
import { userFor } from "./accounts.mjs";
import * as campaigns from "./campaigns.mjs";
import { setPayments, markPaid } from "./campaigns.mjs";
import { send, fail, sameText } from "./http.mjs";

export const UA = "news-reader/0.1";
const MAX_WEBHOOK = 256 * 1024, EVENTS_KEPT = 20;

export function razorpayOn() { return !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET); }
function base() { return (process.env.RAZORPAY_BASE || "https://api.razorpay.com").replace(/\/$/, ""); }
function businessName() { return process.env.ROSTER_BUSINESS_NAME || "Kirdaar"; }

// `payments` is a live binding; keep the invoice adapter itself before replacing it.
const invoice = campaigns.payments;

// The adapter campaigns.mjs calls when an order is placed. Off: exactly the invoice adapter.
const adapter = {
  get method() { return razorpayOn() ? "razorpay" : invoice.method; },
  describe() { return invoice.describe(); },
  create(order) {
    if (!razorpayOn()) return invoice.create(order);
    return { method: "razorpay", pay: `/api/orders/${order.id}/pay`, instructions: "Pay online by card, UPI or netbanking. Your campaign unlocks as soon as the payment goes through." };
  }
};
setPayments(adapter);

export function hmacHex(secret, text) { return crypto.createHmac("sha256", secret).update(text).digest("hex"); }

async function razorpay(method, pathname, body) {
  const auth = Buffer.from(process.env.RAZORPAY_KEY_ID + ":" + process.env.RAZORPAY_KEY_SECRET).toString("base64");
  let r;
  try {
    r = await fetch(base() + pathname, {
      method,
      headers: { authorization: "Basic " + auth, "content-type": "application/json", "user-agent": UA },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000)
    });
  } catch (e) { throw fail(502, "payment_unavailable", "We could not reach Razorpay. Try again in a minute."); }
  let json = null;
  try { json = await r.json(); } catch {}
  if (!r.ok) {
    const why = json?.error?.description;
    console.error("payments: razorpay", r.status, why || "");
    throw fail(502, "payment_failed", why ? "Razorpay: " + why : "Razorpay could not start this payment. Try again in a minute.");
  }
  return json;
}

function ownOrder(req, id) {
  const user = userFor(req);
  if (!user) throw fail(401, "signed_out", "Sign in with your work email first.");
  const o = store.get().orders[id];
  if (!o || o.org !== user.org) throw fail(404, "not_found", "No such order.");
  return { user, o };
}

function result(o) { return { order: o, campaign: { id: o.campaign, status: store.get().campaigns[o.campaign]?.status } }; }

async function pay({ req, res, params }) {
  const { user, o } = ownOrder(req, params.id);
  if (!razorpayOn()) throw fail(409, "payments_manual", "Online payment is not switched on yet. The Kirdaar team will send you an invoice.");
  if (o.status === "paid") throw fail(409, "already_paid", "This order is already paid.");
  const paise = Math.round(o.amount * 100);
  // One Razorpay order per amount; a reopened checkout reuses it.
  if (!o.razorpay || o.razorpay.amount !== paise) {
    const r = await razorpay("POST", "/v1/orders", { amount: paise, currency: o.currency, receipt: o.id, notes: { roster_order: o.id, roster_campaign: o.campaign } });
    if (!r || typeof r.id !== "string") throw fail(502, "payment_failed", "Razorpay did not return an order.");
    o.razorpay = { orderId: r.id, amount: paise, currency: o.currency, createdAt: new Date().toISOString(), events: [] };
    store.save();
  }
  const c = store.get().campaigns[o.campaign];
  return send(res, 200, {
    keyId: process.env.RAZORPAY_KEY_ID, razorpayOrderId: o.razorpay.orderId, amount: o.razorpay.amount, currency: o.razorpay.currency,
    name: businessName(), description: `Order ${o.id}${c ? " · " + c.name : ""}`, prefill: { email: user.email }, orderId: o.id
  });
}

function paid({ req, res, params, body }) {
  const { o } = ownOrder(req, params.id);
  if (!razorpayOn()) throw fail(409, "payments_manual", "Online payment is not switched on.");
  const { razorpay_order_id: rzOrder, razorpay_payment_id: rzPayment, razorpay_signature: sig } = body;
  if (![rzOrder, rzPayment, sig].every(v => typeof v === "string" && v.length > 0 && v.length <= 200)) throw fail(400, "invalid_request", "razorpay_order_id, razorpay_payment_id and razorpay_signature are required.");
  if (o.status === "paid") return send(res, 200, result(o));
  // Signed over the Razorpay order id WE created for this order, never the one the browser sends.
  if (!o.razorpay || !sameText(rzOrder, o.razorpay.orderId)) throw fail(400, "bad_signature", "This payment does not belong to this order.");
  if (!sameText(hmacHex(process.env.RAZORPAY_KEY_SECRET, o.razorpay.orderId + "|" + rzPayment), sig)) throw fail(400, "bad_signature", "We could not verify this payment. If money left your account, contact us with the payment id.");
  o.razorpay.paymentId = rzPayment;
  o.method = "razorpay";
  markPaid(o.id);
  return send(res, 200, result(o));
}

async function rawBody(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > MAX_WEBHOOK) throw fail(413, "too_large", "Request is too large."); chunks.push(c); }
  return Buffer.concat(chunks);
}

function orderForRazorpay(rzOrderId, notes) {
  const orders = store.get().orders;
  const byNote = notes && !Array.isArray(notes) && typeof notes.roster_order === "string" ? orders[notes.roster_order] : null;
  if (byNote && byNote.razorpay?.orderId === rzOrderId) return byNote;
  return Object.values(orders).find(o => o.razorpay?.orderId === rzOrderId) || null;
}

async function webhook({ req, res }) {
  const raw = await rawBody(req);
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw fail(503, "webhook_off", "Webhook secret is not configured.");
  const sig = req.headers["x-razorpay-signature"];
  if (typeof sig !== "string" || !sameText(hmacHex(secret, raw), sig)) throw fail(400, "bad_signature", "Signature does not match.");
  let event;
  try { event = JSON.parse(raw.toString("utf8")); } catch { throw fail(400, "invalid_request", "Body is not JSON."); }
  const eventId = typeof req.headers["x-razorpay-event-id"] === "string" ? req.headers["x-razorpay-event-id"].slice(0, 100) : null;

  if (event?.event !== "payment.captured" && event?.event !== "order.paid") return send(res, 200, { ok: true, ignored: true });
  const payment = event.payload?.payment?.entity;
  const rzOrderId = payment?.order_id || event.payload?.order?.entity?.id;
  if (typeof rzOrderId !== "string") return send(res, 200, { ok: true, ignored: true });
  const o = orderForRazorpay(rzOrderId, payment?.notes);
  if (!o) return send(res, 200, { ok: true, ignored: true });   // not ours; a 2xx stops Razorpay retrying

  if (eventId && o.razorpay.events?.includes(eventId)) return send(res, 200, { ok: true, duplicate: true });
  const amount = payment?.amount ?? event.payload?.order?.entity?.amount_paid;
  if (typeof amount !== "number" || amount < o.razorpay.amount || (payment?.currency && payment.currency !== o.razorpay.currency)) {
    console.error("payments: webhook amount mismatch for", o.id, amount);
    return send(res, 200, { ok: true, ignored: true, reason: "amount" });
  }
  if (eventId) o.razorpay.events = [...(o.razorpay.events || []), eventId].slice(-EVENTS_KEPT);
  const alreadyPaid = o.status === "paid";
  if (payment?.id && !o.razorpay.paymentId) o.razorpay.paymentId = payment.id;
  o.method = "razorpay";
  markPaid(o.id);
  store.save();
  return send(res, 200, { ok: true, alreadyPaid });
}

export const routes = [
  ["POST", "/api/orders/:id/pay", pay],
  ["POST", "/api/orders/:id/paid", paid],
  ["POST", "/api/razorpay/webhook", webhook, { raw: true }]
];
