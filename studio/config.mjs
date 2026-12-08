// GET /api/config -> {mode:"play"|"studio"|"full", payments:"razorpay"|"manual", meta:boolean, email:"resend"|"smtp"|"pilot", prices:boolean, publicUrl, googleClientId?}
// What the page should offer, read from the environment on every call.
import { razorpayOn } from "./payments.mjs";
import { metaOn } from "./meta.mjs";
import { send } from "./http.mjs";
import { mailer } from "./accounts.mjs";
import { googleClientId } from "./google.mjs";
import { mode } from "./playonly.mjs";

export function config() {
  return {
    // The site mode (playonly.mjs): the page shows the wallet and hides drama and the admin desks when it is "studio".
    mode: mode(),
    payments: razorpayOn() ? "razorpay" : "manual",
    meta: metaOn(),
    // Show the price ladder on the page. Off until the owner approves publishing prices (ROSTER_SHOW_PRICES=1).
    prices: process.env.ROSTER_SHOW_PRICES === "1",
    // Which mailer accounts.mjs would use now (Resend, then SMTP); pilot shows the code on screen.
    email: mailer()?.kind || "pilot",
    publicUrl: (process.env.PUBLIC_URL || "").replace(/\/$/, "") || null,
    // Public by design (it is in the page's GSI call); present only when Continue with Google is on.
    ...(googleClientId() ? { googleClientId: googleClientId() } : {})
  };
}

export const routes = [["GET", "/api/config", ({ res }) => send(res, 200, config())]];
