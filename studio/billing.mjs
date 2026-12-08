// Plan checkout and credit top-up. Integrates with the Razorpay flow already in payments.mjs:
// the same order/pay/paid/webhook pattern, with a "plan" or "credits" kind instead of "campaign".
//   POST /api/billing/checkout {plan, period:"month"|"year"}  -> {order, payment}
//   POST /api/billing/topup                                   -> {order, payment}
//   POST /api/billing/reel    one more reel, bought singly    -> {order, payment}
//   GET  /api/billing                                         -> {plan, orders}
// payments.mjs fires onPaid hooks when any order is marked paid; billing registers two:
//   plan orders   -> setPlan(org, plan, { months, bonusCredits })
//   credits orders -> addCredits(org, n)
import crypto from "node:crypto";
import * as store from "./store.mjs";
import { userFor } from "./accounts.mjs";
import { send, fail, sameText } from "./http.mjs";
import { plans as allPlans, setPlan, addCredits, addReels, reelPriceInr, planView, TOPUP } from "./plans.mjs";
import { mailer } from "./accounts.mjs";

// ---- onPaid hook registry (campaigns.mjs fires these when any order transitions to paid)
const paidHooks = [];
export function onPaid(fn) { paidHooks.push(fn); }
export function firePaid(order) { for (const fn of paidHooks) { try { fn(order); } catch (e) { console.error("billing: onPaid hook error:", e.message); } } }

// ---- Razorpay adapter from payments.mjs (import lazily to avoid circular)
function razorpayOn() { return !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET); }
function businessName() { return process.env.ROSTER_BUSINESS_NAME || "Kirdaar"; }
function invoiceInstructions() { return process.env.ROSTER_PAY_INSTRUCTIONS || "We will email you an invoice with bank transfer and UPI details. It is switched on as soon as the payment is confirmed."; }

async function createOrder(org, kind, { plan, months, credits, amountInr, label, email }) {
  const db = store.get();
  if (!db.orders) db.orders = {};
  if (!db.meta) db.meta = {};
  if (!db.meta.nextOrder) db.meta.nextOrder = 1001;
  let id;
  do id = "RO-" + db.meta.nextOrder++; while (db.orders[id]);
  const o = { id, org, kind, plan, months, credits, amount: amountInr, currency: "INR", status: "awaiting_payment", createdAt: new Date().toISOString(), label };
  db.orders[id] = o;
  store.save();

  if (!razorpayOn()) {
    // Email the team so they can follow up with an invoice.
    const m = mailer();
    if (m) {
      const to = process.env.LEADS_TO || process.env.SMTP_USER;
      if (to) m.send({ to, subject: `New billing order: ${label}`, text: `Org: ${org}\nOrder: ${id}\nAmount: ₹${amountInr.toLocaleString("en-IN")}\nKind: ${kind}\n\nSend invoice to confirm.` }).catch(() => {});
    }
    return { order: o, payment: { method: "invoice", instructions: invoiceInstructions() } };
  }

  // Create a Razorpay order on behalf of the caller.
  const auth = Buffer.from(process.env.RAZORPAY_KEY_ID + ":" + process.env.RAZORPAY_KEY_SECRET).toString("base64");
  let rz;
  try {
    const r = await fetch((process.env.RAZORPAY_BASE || "https://api.razorpay.com").replace(/\/$/, "") + "/v1/orders", {
      method: "POST", headers: { authorization: "Basic " + auth, "content-type": "application/json", "user-agent": "news-reader/0.1" },
      body: JSON.stringify({ amount: Math.round(amountInr * 100), currency: "INR", receipt: id, notes: { roster_order: id, roster_org: org } }),
      signal: AbortSignal.timeout(15000)
    });
    rz = await r.json();
    if (!r.ok) throw new Error(rz?.error?.description || "razorpay error " + r.status);
  } catch (e) { throw fail(502, "payment_unavailable", "Could not reach Razorpay. Try again or choose invoice."); }

  o.razorpay = { orderId: rz.id, amount: Math.round(amountInr * 100), currency: "INR", createdAt: new Date().toISOString(), events: [] };
  store.save();
  return { order: o, payment: { method: "razorpay", keyId: process.env.RAZORPAY_KEY_ID, razorpayOrderId: rz.id, amount: o.razorpay.amount, currency: "INR", name: businessName(), description: label, prefill: email ? { email } : {}, orderId: id } };
}

async function checkout({ req, res, body }) {
  const user = userFor(req);
  if (!user) throw fail(401, "signed_out", "Sign in first.");
  const p = allPlans()[body.plan];
  if (!p || body.plan === "free" || p.sales) throw fail(400, "invalid_request", p?.sales ? "Contact us for the Brand plan." : "Unknown plan.");
  const annual = body.period === "year";
  const months = annual ? 12 : 1;
  const baseInr = annual ? Math.round(p.priceInr * 10) : p.priceInr;   // 2 months free on annual
  const gstRate = Number(process.env.ROSTER_GST_RATE || 0);
  const amountInr = Math.round(baseInr * (1 + gstRate));
  const label = `${p.label} ${annual ? "annual" : "monthly"} · ${user.org}`;
  const result = await createOrder(user.org, "plan", { plan: body.plan, months, amountInr, label, email: user.email });
  return send(res, 201, result);
}

async function topup({ req, res }) {
  const user = userFor(req);
  if (!user) throw fail(401, "signed_out", "Sign in first.");
  const gstRate = Number(process.env.ROSTER_GST_RATE || 0);
  const amountInr = Math.round(TOPUP.priceInr * (1 + gstRate));
  const label = `${TOPUP.label} · ${user.org}`;
  const result = await createOrder(user.org, "credits", { credits: TOPUP.credits, amountInr, label, email: user.email });
  return send(res, 201, result);
}

async function oneReel({ req, res }) {
  const user = userFor(req);
  if (!user) throw fail(401, "signed_out", "Sign in first.");
  const amountInr = Math.round(reelPriceInr() * (1 + Number(process.env.ROSTER_GST_RATE || 0)));
  return send(res, 201, await createOrder(user.org, "reel", { credits: 1, amountInr, label: `One reel · ${user.org}`, email: user.email }));
}

function billing({ req, res }) {
  const user = userFor(req);
  if (!user) throw fail(401, "signed_out", "Sign in first.");
  const orders = Object.values(store.get().orders || {}).filter(o => o.org === user.org && ["plan", "credits", "reel"].includes(o.kind)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20);
  return send(res, 200, { plan: planView(user.org), orders });
}

function billingPaid({ req, res, params, body }) {
  const user = userFor(req);
  if (!user) throw fail(401, "signed_out", "Sign in first.");
  if (!razorpayOn()) throw fail(409, "payments_manual", "Online payment is not configured.");
  const o = (store.get().orders || {})[params.id];
  if (!o || o.org !== user.org || !["plan", "credits", "reel"].includes(o.kind)) throw fail(404, "not_found", "No such order.");
  if (o.status === "paid") return send(res, 200, { order: o, plan: planView(user.org) });
  const { razorpay_order_id: rzOrder, razorpay_payment_id: rzPayment, razorpay_signature: sig } = body;
  if (![rzOrder, rzPayment, sig].every(v => typeof v === "string" && v.length > 0 && v.length <= 200))
    throw fail(400, "invalid_request", "razorpay_order_id, razorpay_payment_id and razorpay_signature are required.");
  if (!o.razorpay || !sameText(rzOrder, o.razorpay.orderId))
    throw fail(400, "bad_signature", "This payment does not match the order.");
  const expected = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(rzOrder + "|" + rzPayment).digest("hex");
  if (!sameText(expected, sig))
    throw fail(400, "bad_signature", "We could not verify this payment. If money left your account, contact us with the payment id.");
  o.status = "paid"; o.paidAt = new Date().toISOString(); o.razorpay.paymentId = rzPayment;
  store.save();
  firePaid(o);
  return send(res, 200, { order: o, plan: planView(user.org) });
}

export const routes = [
  ["POST", "/api/billing/checkout", checkout],
  ["POST", "/api/billing/topup", topup],
  ["POST", "/api/billing/reel", oneReel],
  ["POST", "/api/billing/paid/:id", billingPaid],
  ["GET", "/api/billing", billing]
];

// ---- hook registrations: plan paid -> setPlan; credits paid -> addCredits
onPaid(o => {
  if (o.kind === "plan" && o.plan && o.org) {
    setPlan(o.org, o.plan, { months: o.months || 1, by: "payment:" + o.id });
    console.log(`billing: plan ${o.plan} activated for ${o.org} (order ${o.id})`);
  }
});
onPaid(o => { if (o.kind === "reel" && o.org) addReels(o.org, o.credits || 1, "payment:" + o.id); });
onPaid(o => {
  if (o.kind === "credits" && o.credits && o.org) {
    addCredits(o.org, o.credits, "payment:" + o.id);
    console.log(`billing: ${o.credits} credits added for ${o.org} (order ${o.id})`);
  }
});
