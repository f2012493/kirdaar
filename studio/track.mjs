// First-party tracking with no personal data: only per-day counters keyed by campaign and variant.
//   GET /r/:code                        count a click, redirect to the landing page with UTMs
//   GET /px.gif?rst=<code>&e=<event>    count visit | lead | purchase (v = purchase value, src = meta | google | other)
//   GET /roster.js                      the script a brand pastes on its site
import * as store from "./store.mjs";
import { verdict, earlyRead } from "./offer.mjs";

export const MIN_CLICKS = 100;   // below this on either side, lift is noise
const EVENTS = new Set(["visit", "lead", "purchase"]);
const MAX_VALUE = 1e7;
const SERIES_DAYS = 30;
const CLICK_IDS = ["fbclid", "gclid", "wbraid", "gbraid"];
const BOTS = /bot\b|bot\/|crawl|spider|preview|facebookexternalhit|facebookcatalog|meta-external|Googlebot|AdsBot|Google-InspectionTool|GoogleOther|Mediapartners|bingbot|Slackbot|WhatsApp|TelegramBot|Twitterbot|LinkedInBot|Discordbot|Pinterest|SkypeUriPreview|curl|wget|python-requests|python-urllib|aiohttp|httpx|okhttp|Go-http-client|node-fetch|axios|undici|HeadlessChrome|PhantomJS|Lighthouse|Pingdom|UptimeRobot/i;
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

// India has no daylight saving, so a fixed offset gives the Asia/Kolkata calendar date.
export function istDate(ms = Date.now()) { return new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10); }

export function isBot(req) {
  const ua = String(req.headers["user-agent"] || "");
  if (!ua || BOTS.test(ua)) return true;
  const purpose = [req.headers.purpose, req.headers["sec-purpose"], req.headers["x-purpose"], req.headers["x-moz"]].join(" ");
  return /prefetch|preview/i.test(purpose);
}

function count(link, key, by = 1) {
  const stats = store.get().stats;
  const day = ((stats[link.campaign] ||= {})[link.variant] ||= {})[istDate()] ||= {};
  day[key] = (day[key] || 0) + by;
  store.saveStats();
}

function linkFor(code) {
  if (typeof code !== "string" || !/^[a-z0-9]{8}$/.test(code)) return null;
  const db = store.get(), link = db.links[code];
  return link && db.campaigns[link.campaign] ? link : null;
}

export function slug(label, index) {
  return String(label).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "v" + index;
}

// The tags that tie a landing-page visit back to a variant. Ads carry them directly on the
// landing URL (ad platforms disapprove cross-domain redirects); /r/ adds the same ones.
export function urlTags(campaign, index) {
  const v = campaign.variants[index];
  return new URLSearchParams({ utm_source: "roster", utm_medium: "paid", utm_campaign: campaign.id, utm_content: slug(v.label, index), rst: v.code }).toString();
}
export function directUrl(campaign, index) {
  const to = new URL(campaign.landingUrl);
  for (const [k, v] of new URLSearchParams(urlTags(campaign, index))) to.searchParams.set(k, v);
  return to.href;
}

function redirect({ req, res, url, params }) {
  const link = linkFor(params.code);
  if (!link) { res.writeHead(404, { "content-type": "text/plain", "cache-control": "no-store" }); return res.end("not found"); }
  const c = store.get().campaigns[link.campaign];
  const to = new URL(directUrl(c, link.variant));
  for (const k of CLICK_IDS) { const v = url.searchParams.get(k); if (v) to.searchParams.set(k, v.slice(0, 500)); }
  if (!isBot(req)) count(link, "clicks");
  res.writeHead(302, { location: to.href, "cache-control": "no-store" });
  res.end();
}

function pixel({ req, res, url }) {
  const link = linkFor(url.searchParams.get("rst")), event = url.searchParams.get("e");
  if (link && EVENTS.has(event) && !isBot(req)) {
    count(link, event);
    const src = url.searchParams.get("src");
    if (event === "visit" && (src === "meta" || src === "google")) count(link, "visits_" + src);
    const value = Number(url.searchParams.get("v"));
    if (event === "purchase" && Number.isFinite(value) && value > 0) count(link, "revenue", Math.min(value, MAX_VALUE));
  }
  res.writeHead(200, { "content-type": "image/gif", "content-length": GIF.length, "cache-control": "no-store", "access-control-allow-origin": "*" });
  res.end(GIF);
}

const SCRIPT = `(function () {
  var origin;
  try { origin = new URL(document.currentScript.src).origin; } catch (e) { return; }
  var KEY = "roster_rst", TTL = 30 * 24 * 3600 * 1000, rst = null, landed = false;
  var m = /[?&]rst=([a-z0-9]{8})(?:&|#|$)/.exec(location.search);
  if (m) { rst = m[1]; landed = true; }
  try {
    if (rst) localStorage.setItem(KEY, JSON.stringify({ c: rst, t: Date.now() }));
    else { var s = JSON.parse(localStorage.getItem(KEY) || "null"); if (s && Date.now() - s.t < TTL && /^[a-z0-9]{8}$/.test(s.c)) rst = s.c; }
  } catch (e) {}
  function fire(event, value, src) {
    if (!rst) return;
    var q = "rst=" + rst + "&e=" + encodeURIComponent(event) + (value == null ? "" : "&v=" + encodeURIComponent(value)) + (src ? "&src=" + src : "") + "&t=" + Date.now();
    new Image().src = origin + "/px.gif?" + q;
  }
  window.roster = { track: function (event, value) { fire(event, value); } };
  if (!landed) return;
  try { if (sessionStorage.getItem("roster_seen") === rst) return; sessionStorage.setItem("roster_seen", rst); } catch (e) {}
  // Only whether a click id is present is used; the ids themselves are never read or kept.
  var meta = /[?&]fbclid=/.test(location.search), google = /[?&](gclid|wbraid|gbraid)=/.test(location.search);
  fire("visit", null, meta ? "meta" : google ? "google" : "other");
})();
`;

function script({ res }) {
  res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600" });
  res.end(SCRIPT);
}

export function snippet(origin) {
  return `<script src="${origin}/roster.js"></script>\n<script>/* on your order-confirmation page, with the order value */ roster.track('purchase', 1499)</script>`;
}

// ---- reading the counters back

function ratio(a, b) { return a != null && b > 0 ? a / b : null; }
function relative(v, base) { return v != null && base != null && base > 0 ? (v - base) / base : null; }

function lastDays(n) { const now = Date.now(); return Array.from({ length: n }, (_, i) => istDate(now - (n - 1 - i) * 86400e3)); }

export function statsFor(campaign) {
  const byVariant = store.get().stats[campaign.id] || {};
  const days = lastDays(SERIES_DAYS);
  const variants = campaign.variants.map((v, index) => {
    const perDay = byVariant[index] || {};
    const tracked = { clicks: 0, visits: 0, visits_meta: 0, visits_google: 0, leads: 0, purchases: 0, revenue: 0 };
    for (const d of Object.values(perDay)) {
      tracked.clicks += d.clicks || 0; tracked.visits += d.visit || 0; tracked.leads += d.lead || 0;
      tracked.visits_meta += d.visits_meta || 0; tracked.visits_google += d.visits_google || 0;
      tracked.purchases += d.purchase || 0; tracked.revenue += d.revenue || 0;
    }
    const reported = v.reported || null;
    const impressions = reported?.impressions ?? null, spend = reported?.spend ?? null;
    // Paid clicks go straight to the landing page, so the visit pixel is our own count of them;
    // /r/ clicks only cover organic posts, WhatsApp and email.
    const arrivals = tracked.visits || tracked.clicks;
    const adClicks = reported?.clicks ?? arrivals;                        // the platform's own count when given
    const sales = tracked.purchases || reported?.conversions || 0;
    return {
      index, label: v.label, kind: v.kind, ...tracked, arrivals: Math.max(tracked.visits, tracked.clicks), reported,
      ctr: impressions > 0 ? adClicks / impressions : null,
      cpc: ratio(spend, adClicks),
      cvr: ratio(tracked.purchases, arrivals),
      cpa: ratio(spend, sales),
      series: { clicks: days.map(d => perDay[d]?.clicks || 0), visits: days.map(d => perDay[d]?.visit || 0), purchases: days.map(d => perDay[d]?.purchase || 0) }
    };
  });
  const base = variants.find(v => v.kind === "holdout");
  const lift = !base ? [] : variants.filter(v => v.kind === "character").map(v => ({
    variant: v.index, label: v.label,
    ctr: relative(v.ctr, base.ctr),
    cvr: relative(v.cvr, base.cvr),
    cpa: v.cpa != null && base.cpa > 0 ? (base.cpa - v.cpa) / base.cpa : null,   // positive means cheaper than the holdout
    enough: v.arrivals >= MIN_CLICKS && base.arrivals >= MIN_CLICKS              // counted by us, not reported
  }));
  // A test's age decides which conversion bar applies (offer.winRule: 100 an arm, or 50 after 28 days).
  const age = campaign.createdAt ? Math.floor((Date.now() - Date.parse(campaign.createdAt)) / 864e5) : 0;
  return { minClicks: MIN_CLICKS, days, variants, lift, verdict: verdict(variants, undefined, age), early: earlyRead(variants) };
}

export const routes = [
  ["GET", "/r/:code", redirect],
  ["GET", "/px.gif", pixel],
  ["GET", "/roster.js", script]
];
