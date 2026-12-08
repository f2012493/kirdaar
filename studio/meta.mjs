// Meta (Facebook/Instagram) publishing through the Marketing API, with the brand's own ad account.
//   GET  /api/meta/connect                      -> 302 to the Facebook Login dialog (state tied to the session)
//   GET  /api/meta/callback?code&state          -> 302 back to the page (/?meta=connected | /?meta=error&reason=...)
//   GET  /api/meta/accounts                     -> {connected, adAccounts, pages}
//   POST /api/meta/disconnect                   -> {ok}
//   POST /api/campaigns/:id/publish/meta        {adAccountId, pageId, dailyBudget?, countries?, ageMin?, ageMax?, start?, variant?, instagramUserId?, wait?}
//   GET  /api/campaigns/:id/meta                -> {meta}   progress and ids of the publish
//   GET  /api/campaigns/:id/meta/insights       -> {campaign} with Meta's numbers in variants[i].reported
// Tokens are AES-256-GCM sealed in DATA_DIR/meta.json, one connection per company (org).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "./store.mjs";
import { userFor } from "./accounts.mjs";
import { statsFor, directUrl } from "./track.mjs";
import { seal, open, subKey, readJson, writeJson, dataDir } from "./vault.mjs";
import { send, fail, sameText, sha256 } from "./http.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const UA = "news-reader/0.1";
export const DEFAULT_VERSION = "v26.0";
export const SCOPES = ["ads_management", "ads_read", "business_management", "pages_show_list", "pages_read_engagement", "pages_manage_ads", "instagram_basic"];
const FILE = "meta.json";
const STATE_TTL_MS = 15 * 60e3;
const COOKIE = "roster_session";

// ---- settings, read on every call so tests and the owner can change them without a restart
export function metaOn() { return !!(process.env.META_APP_ID && process.env.META_APP_SECRET && process.env.META_REDIRECT); }
function version() { return /^v\d{1,3}\.\d$/.test(process.env.META_API_VERSION || "") ? process.env.META_API_VERSION : DEFAULT_VERSION; }
function graphBase() { return (process.env.META_GRAPH_BASE || "https://graph.facebook.com").replace(/\/$/, "") + "/" + version(); }
// Direct file uploads go to graph-video; with META_GRAPH_BASE set (tests) they go there too.
function videoBase() { return (process.env.META_VIDEO_BASE || process.env.META_GRAPH_BASE || "https://graph-video.facebook.com").replace(/\/$/, "") + "/" + version(); }
function dialogBase() { return (process.env.META_DIALOG_BASE || "https://www.facebook.com").replace(/\/$/, "") + "/" + version() + "/dialog/oauth"; }
function scopes() { return (process.env.META_SCOPES || SCOPES.join(",")).split(",").map(s => s.trim()).filter(Boolean); }
function pollMs() { return Number(process.env.META_POLL_MS) || 5000; }
function waitMs() { return Number(process.env.META_VIDEO_WAIT_MS) || 15 * 60e3; }
function publicUrl() { return (process.env.PUBLIC_URL || "").replace(/\/$/, ""); }

function notOn() { return fail(503, "meta_off", "Meta publishing is not switched on yet. Use the launch pack to set the ads up in Ads Manager."); }
function signedIn(req) {
  const user = userFor(req);
  if (!user) throw fail(401, "signed_out", "Sign in with your work email first.");
  return user;
}
function sessionHash(req) {
  const m = String(req.headers.cookie || "").match(new RegExp("(?:^|;\\s*)" + COOKIE + "=([0-9a-f]{64})(?:;|$)"));
  return m ? sha256(m[1]) : null;
}

// ---- connections, sealed at rest. The org is the AAD, so a box cannot be moved to another company.
function connections() { return readJson(FILE); }
function saveConnection(org, conn) { const all = connections(); if (conn) all[org] = conn; else delete all[org]; writeJson(FILE, all); }
export function tokenFor(org) {
  const conn = connections()[org];
  if (!conn) return null;
  try { return { ...conn, token: open(conn.token, "meta:" + org) }; }
  catch { console.error("meta: could not open the token for", org); return null; }
}

// ---- Graph calls
function proof(token) { return crypto.createHmac("sha256", process.env.META_APP_SECRET).update(token).digest("hex"); }

const BUDGET_LOW = /budget[^.]*(too low|too small|minimum|at least)|minimum[^.]*budget/i;

// A Graph error made readable for a marketer. Messages Meta writes for users are kept as they are.
export function readable(err, status) {
  const e = err || {};
  const all = [e.error_user_title, e.error_user_msg, e.message].filter(Boolean).join(" ");
  if (e.code === 190 || e.code === 102) return fail(401, "meta_reconnect", "Your Meta connection has expired or was removed. Connect Meta again.");
  if (/payment method|funding source|billing/i.test(all)) return fail(402, "meta_payment_method", "Your ad account needs a payment method. Add one in Meta Ads Manager under Billing, then publish again.");
  if (e.code === 200 || e.code === 10 || /permission/i.test(all)) return fail(403, "meta_permission", "Meta says this login cannot do that" + (e.error_user_msg || e.message ? ": " + (e.error_user_msg || e.message) : ".") + " Check that you are an admin or advertiser on the ad account and Page, and that you allowed every permission when connecting.");
  if ([4, 17, 32, 613, 80004].includes(e.code)) return fail(429, "meta_rate_limited", "Meta is limiting requests from this ad account. Try again in a few minutes.");
  if (e.code === 368) return fail(403, "meta_blocked", "Meta has temporarily blocked this action: " + (e.error_user_msg || e.message || "policy restriction") + ".");
  if (BUDGET_LOW.test(all)) return fail(400, "meta_budget_too_low", "Meta says the daily budget is too low for this ad account: " + (e.error_user_msg || e.message) + " The budget is split into two equal ad sets (character and holdout), so raise the daily budget and publish again.");
  const msg = e.error_user_msg || e.message || `Meta replied ${status}.`;
  return fail(502, "meta_error", "Meta: " + (e.error_user_title ? e.error_user_title + ". " : "") + msg);
}

function encode(params) {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) out.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  return out;
}

export async function graph(method, pathname, { token, params = {}, form, base = graphBase() } = {}) {
  const url = new URL(base + pathname);
  const headers = { "user-agent": UA };
  if (token) { headers.authorization = "Bearer " + token; url.searchParams.set("appsecret_proof", proof(token)); }
  let body;
  if (method === "GET") for (const [k, v] of encode(params)) url.searchParams.set(k, v);
  else if (form) body = form;
  else { body = encode(params); headers["content-type"] = "application/x-www-form-urlencoded"; }
  let r;
  try { r = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(form ? 10 * 60e3 : 30000) }); }
  catch { throw fail(502, "meta_unreachable", "We could not reach Meta. Try again in a minute."); }
  let json = null;
  try { json = await r.json(); } catch {}
  if (!r.ok || json?.error) {
    console.error("meta:", method, pathname, r.status, json?.error?.code, json?.error?.error_subcode, json?.error?.fbtrace_id || "");
    throw Object.assign(readable(json?.error, r.status), { graph: { code: json?.error?.code, subcode: json?.error?.error_subcode } });
  }
  return json;
}

// ---- connect
function sign(payload) { return crypto.createHmac("sha256", subKey("meta-state")).update(payload).digest("base64url"); }
const usedStates = new Map();   // nonce -> expiry; a state works once

export function makeState(org, sid, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ o: org, s: sid, e: now + STATE_TTL_MS, n: crypto.randomBytes(12).toString("base64url") })).toString("base64url");
  return payload + "." + sign(payload);
}
export function checkState(state, req) {
  if (typeof state !== "string" || state.length > 1000) return null;
  const [payload, mac, extra] = state.split(".");
  if (!payload || !mac || extra !== undefined || !sameText(sign(payload), mac)) return null;
  let p;
  try { p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return null; }
  const sid = sessionHash(req), user = userFor(req), now = Date.now();
  if (!p || p.e < now || !sid || !sameText(p.s, sid) || !user || user.org !== p.o) return null;
  for (const [n, e] of usedStates) if (e < now) usedStates.delete(n);
  if (usedStates.has(p.n)) return null;
  usedStates.set(p.n, p.e);
  return p;
}

function back(res, query) { res.writeHead(302, { location: "/?" + new URLSearchParams(query) + "#campaigns", "cache-control": "no-store" }); res.end(); }

function connect({ req, res }) {
  if (!metaOn()) throw notOn();
  const user = userFor(req), sid = sessionHash(req);
  if (!user || !sid) return back(res, { meta: "error", reason: "signed_out" });
  const to = new URL(dialogBase());
  to.search = new URLSearchParams({ client_id: process.env.META_APP_ID, redirect_uri: process.env.META_REDIRECT, state: makeState(user.org, sid), scope: scopes().join(","), response_type: "code" });
  res.writeHead(302, { location: to.href, "cache-control": "no-store" });
  res.end();
}

async function listAccounts(token) {
  const [ads, pages] = await Promise.all([
    graph("GET", "/me/adaccounts", { token, params: { fields: "id,account_id,name,currency,account_status,disable_reason", limit: 100 } }),
    graph("GET", "/me/accounts", { token, params: { fields: "id,name,tasks,instagram_business_account{id,username}", limit: 100 } })
  ]);
  return {
    adAccounts: (ads.data || []).map(a => ({ id: a.id, accountId: a.account_id, name: a.name, currency: a.currency, active: a.account_status === 1, accountStatus: a.account_status })),
    pages: (pages.data || []).map(p => ({ id: p.id, name: p.name, canAdvertise: !p.tasks || p.tasks.includes("ADVERTISE"), instagram: p.instagram_business_account ? { id: p.instagram_business_account.id, username: p.instagram_business_account.username } : null }))
  };
}

async function callback({ req, res, url }) {
  if (!metaOn()) throw notOn();
  const state = checkState(url.searchParams.get("state"), req);
  if (!state) return back(res, { meta: "error", reason: "bad_state" });
  if (url.searchParams.get("error")) return back(res, { meta: "error", reason: "denied" });
  const code = url.searchParams.get("code");
  if (!code || code.length > 2000) return back(res, { meta: "error", reason: "no_code" });
  try {
    const app = { client_id: process.env.META_APP_ID, client_secret: process.env.META_APP_SECRET };
    const short = await graph("GET", "/oauth/access_token", { params: { ...app, redirect_uri: process.env.META_REDIRECT, code } });
    const long = await graph("GET", "/oauth/access_token", { params: { ...app, grant_type: "fb_exchange_token", fb_exchange_token: short.access_token } });
    const token = long.access_token || short.access_token;
    const lists = await listAccounts(token);
    const user = userFor(req);
    saveConnection(state.o, {
      token: seal(token, "meta:" + state.o),
      expiresAt: long.expires_in ? new Date(Date.now() + long.expires_in * 1000).toISOString() : null,
      connectedBy: user.email, connectedAt: new Date().toISOString(), scopes: scopes(), ...lists
    });
    return back(res, { meta: "connected" });
  } catch (e) {
    console.error("meta: connect failed:", e.message);
    return back(res, { meta: "error", reason: e.code || "exchange_failed" });
  }
}

async function accounts({ req, res }) {
  const user = signedIn(req);
  if (!metaOn()) return send(res, 200, { connected: false, enabled: false, adAccounts: [], pages: [] });
  const conn = tokenFor(user.org);
  if (!conn) return send(res, 200, { connected: false, enabled: true, adAccounts: [], pages: [] });
  const lists = await listAccounts(conn.token);
  const { token, ...rest } = conn;
  saveConnection(user.org, { ...connections()[user.org], ...lists });
  return send(res, 200, { connected: true, enabled: true, connectedBy: rest.connectedBy, connectedAt: rest.connectedAt, expiresAt: rest.expiresAt, ...lists });
}

function disconnect({ req, res }) {
  const user = signedIn(req);
  saveConnection(user.org, null);
  return send(res, 200, { ok: true });
}

// ---- publish
function invalid(message) { return fail(400, "invalid_request", message); }
function own(req, id) {
  const user = signedIn(req), c = store.get().campaigns[id];
  if (!c || c.org !== user.org) throw fail(404, "not_found", "No such campaign.");
  return { user, c };
}
function view(c) { return { ...c, order: c.order ? store.get().orders[c.order] : null, stats: statsFor(c) }; }

const CTA = [[/shop/i, "SHOP_NOW"], [/buy/i, "BUY_NOW"], [/order/i, "ORDER_NOW"], [/sign ?up|register|join/i, "SIGN_UP"], [/subscribe/i, "SUBSCRIBE"], [/download|install/i, "DOWNLOAD"], [/book/i, "BOOK_NOW"], [/contact|call/i, "CONTACT_US"], [/offer|deal/i, "GET_OFFER"]];
export function ctaType(text) { for (const [re, t] of CTA) if (re.test(text || "")) return t; return "LEARN_MORE"; }

// Where a variant's video lives on disk: vid/, img/ and reel/ (DATA_DIR/reels) in DATA_DIR, anything else under public/.
const DIRS = { vid: "vid", img: "img", reel: "reels" };
export function localFile(rel) {
  let clean;
  try { clean = decodeURIComponent(String(rel || "").split(/[?#]/)[0]).replace(/^\/+/, ""); } catch { return null; }
  if (clean.includes("\0")) return null;
  const m = /^(vid|img|reel)\/(.+)$/.exec(clean);
  const baseDir = m ? path.join(dataDir(), DIRS[m[1]]) : path.join(ROOT, "public");
  const file = path.normalize(path.join(baseDir, m ? m[2] : clean));
  if (!file.startsWith(baseDir + path.sep)) return null;
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
}
function absolute(rel) { return publicUrl() ? new URL(String(rel).replace(/^\/+/, ""), publicUrl() + "/").href : null; }

function publishInput(c, conn, b) {
  const adAccountId = String(b.adAccountId || "").replace(/^act_/, "");
  if (!/^\d{1,25}$/.test(adAccountId)) throw invalid("adAccountId must be one of your ad accounts, such as act_1234567890.");
  if (!conn.adAccounts?.some(a => a.id === "act_" + adAccountId)) throw invalid("That ad account is not one this Meta login can use. Reload your accounts and pick one from the list.");
  const pageId = String(b.pageId || "");
  if (!/^\d{1,25}$/.test(pageId) || !conn.pages?.some(p => p.id === pageId)) throw invalid("pageId must be one of the Facebook Pages this Meta login manages.");
  const instagramUserId = b.instagramUserId == null || b.instagramUserId === "" ? undefined : String(b.instagramUserId);
  if (instagramUserId !== undefined && !/^\d{1,25}$/.test(instagramUserId)) throw invalid("instagramUserId must be a numeric Instagram account id.");
  const dailyBudget = b.dailyBudget == null ? c.dailyBudget : b.dailyBudget;
  if (typeof dailyBudget !== "number" || !Number.isFinite(dailyBudget) || dailyBudget < 100 || dailyBudget > 1e7) throw invalid("dailyBudget must be a number of rupees from 100 to 1,00,00,000.");
  const countries = b.countries == null ? ["IN"] : b.countries;
  if (!Array.isArray(countries) || !countries.length || countries.length > 25 || countries.some(x => typeof x !== "string" || !/^[A-Za-z]{2}$/.test(x))) throw invalid("countries must be a list of two-letter country codes, such as [\"IN\"].");
  const ageMin = b.ageMin == null ? 18 : b.ageMin, ageMax = b.ageMax == null ? 65 : b.ageMax;
  if (![ageMin, ageMax].every(a => Number.isInteger(a) && a >= 18 && a <= 65) || ageMin > ageMax) throw invalid("ageMin and ageMax must be whole numbers from 18 to 65, with ageMin no more than ageMax.");
  const character = b.variant == null ? c.variants.findIndex(v => v.kind === "character") : b.variant;
  if (!Number.isInteger(character) || c.variants[character]?.kind !== "character") throw invalid("variant must be the index of one of this campaign's character variants.");
  const holdout = c.variants.findIndex(v => v.kind === "holdout");
  for (const i of [character, holdout]) {
    const v = c.variants[i];
    if (!v.video) throw invalid(`Variant "${v.label}" has no finished video yet.`);
    if (!absolute(v.video) && !localFile(v.video)) throw invalid(`We cannot find the video file for "${v.label}".`);
  }
  return { adAccountId, pageId, instagramUserId, dailyBudget, countries: countries.map(x => x.toUpperCase()), ageMin, ageMax, start: b.start === true, arms: [character, holdout] };
}

const running = new Map();   // campaign id -> promise

async function uploadVideo(act, token, v, name) {
  const url = absolute(v.video);
  if (url) return (await graph("POST", `/act_${act}/advideos`, { token, params: { file_url: url, name } })).id;
  const file = localFile(v.video);
  const form = new FormData();
  form.set("name", name);
  form.set("source", await fs.openAsBlob(file, { type: "video/mp4" }), path.basename(file));
  return (await graph("POST", `/act_${act}/advideos`, { token, form, base: videoBase() })).id;
}

// The poster rendered next to a reel (reel/<key>.mp4 -> reel/<key>.jpg, else .webp), when there is one.
export function posterFor(video) {
  const m = /^\/*(reel\/[A-Za-z0-9._-]{1,120})\.mp4$/.exec(String(video || "").split(/[?#]/)[0]);
  // Meta takes JPEG or PNG thumbnails; reels write a .jpg beside the .webp the page uses.
  if (m && localFile(m[1] + ".jpg")) return m[1] + ".jpg";
  return m && localFile(m[1] + ".webp") ? m[1] + ".webp" : null;
}

// Meta fetches our poster from PUBLIC_URL; without one the file is uploaded and used by hash.
async function uploadImage(act, token, rel) {
  const file = localFile(rel);
  const form = new FormData();
  form.set("filename", await fs.openAsBlob(file, { type: "image/webp" }), path.basename(file));
  const r = await graph("POST", `/act_${act}/adimages`, { token, form });
  const img = Object.values(r.images || {})[0];
  if (!img?.hash) throw fail(502, "meta_error", "Meta did not accept the poster image.");
  return img.hash;
}

async function waitForVideo(token, id) {
  const until = Date.now() + waitMs();
  for (;;) {
    const r = await graph("GET", "/" + id, { token, params: { fields: "status,picture" } });
    const st = r.status?.video_status;
    if (st === "ready") return r.picture || null;
    if (st === "error") throw fail(502, "meta_video_failed", "Meta could not process one of the videos. Check that it is an MP4 under 4 GB and try again.");
    if (Date.now() > until) throw fail(504, "meta_video_slow", "Meta is still processing the videos. Publish again in a few minutes; finished steps are not repeated.");
    await new Promise(r => setTimeout(r, pollMs()));
  }
}

function rupees(paise) { return "₹" + (paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 }); }

// The ad account's minimum daily budget in paise: min_daily_budget, else the figure in Meta's message.
async function minimumBudget(act, token, err) {
  try {
    const r = await graph("GET", `/act_${act}`, { token, params: { fields: "min_daily_budget,currency" } });
    const n = Number(r.min_daily_budget);
    if (Number.isInteger(n) && n > 0) return n;
  } catch {}
  const m = /(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/i.exec(err.message);
  return m ? Math.ceil(Number(m[1].replace(/,/g, "")) * 100) : null;
}

// Each finished step is saved, so a publish that fails part-way picks up where it stopped.
async function runPublish(c, token, input) {
  const m = c.meta;
  const status = input.start ? "ACTIVE" : "PAUSED";
  const save = step => { m.step = step; m.updatedAt = new Date().toISOString(); store.save(); };
  const act = input.adAccountId;
  try {
    for (const arm of m.arms) {
      const v = c.variants[arm.variant];
      if (!arm.videoId) { arm.videoId = await uploadVideo(act, token, v, `Roster ${c.id} ${v.label}`.slice(0, 250)); save("video_uploaded"); }
    }
    for (const arm of m.arms) {
      if (arm.ready) continue;
      const picture = await waitForVideo(token, arm.videoId);
      const v = c.variants[arm.variant], poster = posterFor(v.video);
      // The reel's own poster first, then the variant image, then the frame Meta picked.
      if (poster && absolute(poster)) arm.thumbnail = absolute(poster);
      else if (poster) arm.imageHash = await uploadImage(act, token, poster);
      else arm.thumbnail = (v.image && absolute(v.image)) || picture;
      arm.ready = true;
      save("video_ready");
    }
    if (!m.campaignId) {
      m.campaignId = (await graph("POST", `/act_${act}/campaigns`, { token, params: { name: `Roster · ${c.name} · ${c.id}`.slice(0, 400), objective: "OUTCOME_TRAFFIC", status, special_ad_categories: [], is_adset_budget_sharing_enabled: false } })).id;
      save("campaign");
    }
    // One ad set per arm with identical targeting, placements (automatic) and optimisation and half
    // the budget each, so Meta's delivery cannot favour one arm inside a shared ad set.
    m.budgetPerArm ||= Math.ceil(input.dailyBudget * 100 / 2);
    const targeting = { geo_locations: { countries: input.countries }, age_min: input.ageMin, age_max: input.ageMax, targeting_automation: { advantage_audience: 0 } };
    for (const arm of m.arms) {
      if (arm.adsetId) continue;
      const create = () => graph("POST", `/act_${act}/adsets`, { token, params: {
        name: `Roster · ${c.id} · ${arm.kind}`, campaign_id: m.campaignId, status,
        daily_budget: m.budgetPerArm, billing_event: "IMPRESSIONS", optimization_goal: "LINK_CLICKS", bid_strategy: "LOWEST_COST_WITHOUT_CAP", destination_type: "WEBSITE", targeting
      } });
      try { arm.adsetId = (await create()).id; }
      catch (e) {
        if (e.code !== "meta_budget_too_low") throw e;
        const min = await minimumBudget(act, token, e);
        if (!min || min <= m.budgetPerArm) throw e;
        // Both halves go up together, so the arms stay equal.
        m.budgetPerArm = min;
        m.notice = `Meta's minimum daily budget for an ad set on this ad account is ${rupees(min)}, so each of the two ad sets runs at ${rupees(min)} a day (${rupees(2 * min)} in all) instead of half of ${rupees(input.dailyBudget * 100)}.`;
        for (const other of m.arms) if (other.adsetId) { await graph("POST", "/" + other.adsetId, { token, params: { daily_budget: min } }); other.dailyBudget = min; save("adset"); }
        arm.adsetId = (await create()).id;
      }
      arm.dailyBudget = m.budgetPerArm;
      save("adset");
    }
    for (const arm of m.arms) {
      const v = c.variants[arm.variant];
      arm.link = directUrl(c, arm.variant);
      if (!arm.creativeId) {
        const video_data = { video_id: arm.videoId, image_url: arm.imageHash ? undefined : arm.thumbnail || undefined, image_hash: arm.imageHash || undefined, message: v.body || undefined, title: v.headline || undefined, call_to_action: { type: ctaType(v.cta), value: { link: arm.link } } };
        const spec = { page_id: input.pageId, video_data };
        if (input.instagramUserId) spec.instagram_user_id = input.instagramUserId;
        arm.creativeId = (await graph("POST", `/act_${act}/adcreatives`, { token, params: { name: `Roster ${c.id} ${v.label}`.slice(0, 100), object_story_spec: spec } })).id;
        save("creative");
      }
      if (!arm.adId) {
        arm.adId = (await graph("POST", `/act_${act}/ads`, { token, params: { name: `Roster ${c.id} ${v.label} (${v.kind})`.slice(0, 400), adset_id: arm.adsetId, creative: { creative_id: arm.creativeId }, status } })).id;
        save("ad");
      }
    }
    m.state = "done"; m.error = null; m.publishedAt = new Date().toISOString(); m.status = status;
    if (input.start && ["ready", "paused"].includes(c.status)) c.status = "live";
    save("done");
  } catch (e) {
    m.state = "failed"; m.error = { code: e.code || "server_error", message: e.status ? e.message : "Something went wrong on our side." };
    if (!e.status) console.error("meta: publish", c.id, e);
    save(m.step);
  }
  return m;
}

async function publish({ req, res, params, body }) {
  const { c } = own(req, params.id);
  if (!metaOn()) throw notOn();
  const o = c.order ? store.get().orders[c.order] : null;
  if (!o || o.status !== "paid") throw fail(402, "not_paid", "Pay for this campaign before publishing it.");
  if (!["ready", "live", "paused"].includes(c.status)) throw fail(409, "bad_status", `A campaign that is ${c.status.replace("_", " ")} cannot be published.`);
  if (running.has(c.id)) throw fail(409, "publishing", "This campaign is already being published.");
  if (c.meta?.state === "done") throw fail(409, "already_published", "This campaign is already on Meta. Manage it in Ads Manager.");
  const conn = tokenFor(c.org);
  if (!conn) throw fail(409, "meta_not_connected", "Connect your Meta account first.");
  const input = publishInput(c, conn, body);
  // A retry may only continue the same ad account; anything else starts over.
  if (!c.meta || c.meta.adAccountId !== input.adAccountId) c.meta = { adAccountId: input.adAccountId, arms: input.arms.map(variant => ({ variant, kind: c.variants[variant].kind })) };
  Object.assign(c.meta, { pageId: input.pageId, start: input.start, state: "running", error: null, startedAt: new Date().toISOString() });
  store.save();
  const job = runPublish(c, conn.token, input).finally(() => running.delete(c.id));
  running.set(c.id, job);
  if (body.wait === true) { await job; return send(res, c.meta.state === "done" ? 200 : 502, { meta: c.meta, campaign: view(c) }); }
  return send(res, 202, { meta: c.meta });
}

function progress({ req, res, params }) {
  const { c } = own(req, params.id);
  return send(res, 200, { meta: c.meta || null });
}

const PURCHASES = ["purchase", "offsite_conversion.fb_pixel_purchase", "omni_purchase"];
function pick(list, types) {
  if (!Array.isArray(list)) return null;
  for (const t of types) { const a = list.find(x => x.action_type === t); if (a) return Number(a.value) || 0; }
  return null;
}
const num = v => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : 0; };

async function insights({ req, res, params }) {
  const { c } = own(req, params.id);
  if (!metaOn()) throw notOn();
  if (c.meta?.state !== "done") throw fail(409, "not_published", "This campaign has not been published to Meta.");
  const conn = tokenFor(c.org);
  if (!conn) throw fail(409, "meta_not_connected", "Connect your Meta account again to read results.");
  const rows = await Promise.all(c.meta.arms.map(arm => graph("GET", `/${arm.adId}/insights`, { token: conn.token, params: { fields: "impressions,clicks,inline_link_clicks,spend,ctr,cpc,actions,action_values", date_preset: "maximum" } })));
  const now = new Date().toISOString();
  c.meta.arms.forEach((arm, i) => {
    const d = rows[i].data?.[0] || {};
    // Same shape as POST /results, so track.mjs reads it unchanged. Link clicks are the ones that reach the landing page.
    const reported = { impressions: num(d.impressions), spend: num(d.spend), clicks: num(d.inline_link_clicks ?? d.clicks) };
    const conversions = pick(d.actions, PURCHASES), revenue = pick(d.action_values, PURCHASES);
    if (conversions != null) reported.conversions = conversions;
    if (revenue != null) reported.revenue = revenue;
    reported.updatedAt = now;
    reported.source = "meta";
    reported.meta = { adId: arm.adId, clicksAll: num(d.clicks), ctr: d.ctr != null ? num(d.ctr) : null, cpc: d.cpc != null ? num(d.cpc) : null, actions: Array.isArray(d.actions) ? d.actions.slice(0, 50).map(a => ({ type: String(a.action_type).slice(0, 80), value: num(a.value) })) : [] };
    c.variants[arm.variant].reported = reported;
  });
  c.meta.insightsAt = now;
  store.save();
  return send(res, 200, { campaign: view(c) });
}

export const routes = [
  ["GET", "/api/meta/connect", connect],
  ["GET", "/api/meta/callback", callback],
  ["GET", "/api/meta/accounts", accounts],
  ["POST", "/api/meta/disconnect", disconnect],
  ["POST", "/api/campaigns/:id/publish/meta", publish],
  ["GET", "/api/campaigns/:id/meta", progress],
  ["GET", "/api/campaigns/:id/meta/insights", insights]
];

// For tests.
export function _running() { return running; }
