// The brand kit: what a company tells us once, so every format, storyboard and end card uses it.
//   GET  /api/brandkit   -> {kit, complete, missing[]}            (signed in; an empty kit if none yet)
//   PUT  /api/brandkit   {name, site, category, tone[], audience, offer, products[], logo} -> {kit, complete, missing[]}
// Partial kits save, so a team can fill it in over time; `complete` says whether it is enough to
// make something (a name, a category and one product). Product photos and the logo are uploads
// (POST /api/uploads); an id that is not on disk is refused, so a kit never points at a missing file.
// The page can prefill a kit from the brand's site with GET /api/brand?url= (brand.mjs).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import * as store from "./store.mjs";
import { send, fail } from "./http.mjs";
import { userFor } from "./accounts.mjs";
import { CATEGORIES } from "./characters.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const TONES = ["Playful", "Premium", "Bold", "Warm", "Witty", "Calm"];
export const AUDIENCES = ["genz", "pros", "women", "parents", "kids", "older"];
// Categories we do not make anything for, whatever the character.
export const REFUSED = ["Alcohol", "Real-money gaming", "Political"];
export const MAX_PRODUCTS = 12;
const UPLOAD = /^[a-f0-9]{24}\.(jpg|png|webp)$/;

const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const uploadsDir = () => path.join(process.env.DATA_DIR || path.join(ROOT, "data"), "uploads");
export const uploadExists = id => typeof id === "string" && UPLOAD.test(id) && fs.existsSync(path.join(uploadsDir(), id));

export function normalizeSite(raw) {
  let s = clean(raw, 200);
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  let u;
  try { u = new URL(s); } catch { throw fail(400, "invalid_site", "That website address doesn't look right."); }
  if (!/^https?:$/.test(u.protocol) || !/\.[a-z]{2,}$/i.test(u.hostname) || u.username || u.password) throw fail(400, "invalid_site", "That website address doesn't look right.");
  return u.origin + (u.pathname === "/" ? "" : u.pathname.replace(/\/$/, ""));
}

export function emptyKit() { return { name: "", site: "", category: "", tone: [], audience: "", offer: "", products: [], logo: "" }; }

// Checks and tidies a kit sent by the page. Throws a 400 with a message the page can show.
export function validate(body, previous = emptyKit()) {
  const k = emptyKit();
  k.name = clean(body.name, 60);
  k.site = normalizeSite(body.site);
  const cat = clean(body.category, 60);
  if (cat && REFUSED.includes(cat)) throw fail(400, "refused_category", `Kirdaar doesn't make ads for ${cat.toLowerCase()}.`);
  if (cat && !CATEGORIES.includes(cat)) throw fail(400, "invalid_category", "Pick a category from the list.");
  k.category = cat;
  const tones = Array.isArray(body.tone) ? body.tone.map(t => clean(t, 20)) : [];
  if (tones.some(t => !TONES.includes(t))) throw fail(400, "invalid_tone", "Pick tones from the list.");
  if (new Set(tones).size > 3) throw fail(400, "invalid_tone", "Pick up to three tones.");
  k.tone = [...new Set(tones)];
  const aud = clean(body.audience, 20);
  if (aud && !AUDIENCES.includes(aud)) throw fail(400, "invalid_audience", "Pick an audience from the list.");
  k.audience = aud;
  k.offer = clean(body.offer, 100);
  const logo = clean(body.logo, 40);
  if (logo && !uploadExists(logo)) throw fail(400, "missing_upload", "Upload the logo again.");
  k.logo = logo;
  const items = Array.isArray(body.products) ? body.products : [];
  if (items.length > MAX_PRODUCTS) throw fail(400, "too_many_products", `Keep it to your ${MAX_PRODUCTS} main products.`);
  const known = new Set((previous.products || []).map(p => p.id)), seen = new Set();
  for (const [i, p] of items.entries()) {
    const name = clean(p?.name, 80);
    if (!name) throw fail(400, "invalid_product", `Product ${i + 1} needs a name.`);
    const lower = name.toLowerCase();
    if (seen.has(lower)) throw fail(400, "duplicate_product", `“${name}” is in the list twice.`);
    seen.add(lower);
    const photo = clean(p?.photo, 40);
    if (photo && !uploadExists(photo)) throw fail(400, "missing_upload", `Upload the photo for “${name}” again.`);
    let url = "";
    if (p?.url) { try { url = normalizeSite(p.url); } catch { throw fail(400, "invalid_product", `The link for “${name}” doesn't look right.`); } }
    const id = typeof p?.id === "string" && /^P[0-9a-f]{8}$/.test(p.id) && known.has(p.id) ? p.id : "P" + crypto.randomBytes(4).toString("hex");
    k.products.push({ id, name, photo, url });
  }
  return k;
}

export function missing(k) {
  const m = [];
  if (!k.name) m.push("brand name");
  if (!k.category) m.push("category");
  if (!k.products?.length) m.push("one product");
  return m;
}
export function kitOf(org) { return store.get().kits?.[org] || null; }
export function productOf(org, id) { return (kitOf(org)?.products || []).find(p => p.id === id) || null; }

function view(k) { const kit = k || emptyKit(); return { kit, complete: missing(kit).length === 0, missing: missing(kit) }; }
function me(req) { const u = userFor(req); if (!u) throw fail(401, "signed_out", "Sign in with your work email first."); return u; }

function get({ req, res }) { return send(res, 200, view(kitOf(me(req).org))); }
function put({ req, res, body }) {
  const u = me(req);
  const prev = kitOf(u.org) || emptyKit();
  const k = { ...validate(body || {}, prev), updatedAt: new Date().toISOString(), by: u.email };
  (store.get().kits ||= {})[u.org] = k;
  store.save();
  return send(res, 200, view(k));
}

export const routes = [["GET", "/api/brandkit", get], ["PUT", "/api/brandkit", put], ["POST", "/api/brandkit", put]];
