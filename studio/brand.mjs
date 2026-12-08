// Reads a brand's product page so the character page can fill in the brand, product, offer and photo.
// GET /api/brand?url=https://brand.in/products/x -> { url, brand, product, description, image, price }
// Safety (docs/prd-character-page.md): http(s) on 80/443 only, every resolved address public, redirects
// re-checked, 6 s, 1.5 MB, HTML only, 20 reads per IP per hour, nothing stored. Same User-Agent as the
// rest of the server; nothing that identifies the visitor.
import dns from "node:dns/promises";
import net from "node:net";
import http from "node:http";
import https from "node:https";
import { send, fail, clientIp } from "./http.mjs";

const UA = "news-reader/0.1";
const MAX = 1.5e6, TIMEOUT = 6000, HOPS = 3, PER_HOUR = 20;

// Addresses we must never fetch: loopback, private, link-local, CGNAT/Tailscale, multicast, reserved.
export function isPublicIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;          // CGNAT, Tailscale
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || b === 0)) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  if (net.isIPv6(ip)) {
    const s = ip.toLowerCase();
    const m = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (m) return isPublicIp(m[1]);
    if (s === "::" || s === "::1") return false;
    if (/^f[c-d]/.test(s) || /^fe[89ab]/.test(s) || /^ff/.test(s)) return false;
    if (s.startsWith("fd7a:115c:a1e0")) return false;            // Tailscale
    return true;
  }
  return false;
}

export function checkUrl(raw) {
  let u; try { u = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw); } catch { throw fail(400, "bad_url", "That doesn't look like a web address."); }
  if (!/^https?:$/.test(u.protocol)) throw fail(400, "bad_url", "Use an http or https link.");
  if (u.port && u.port !== "80" && u.port !== "443") throw fail(400, "bad_url", "Use a normal web address.");
  if (u.username || u.password) throw fail(400, "bad_url", "Use a normal web address.");
  if (net.isIP(u.hostname.replace(/^\[|\]$/g, "")) || !/\.[a-z]{2,}$/i.test(u.hostname)) throw fail(400, "bad_url", "Use the brand's web address.");
  return u;
}

// Resolve once and connect to that exact address, so a DNS answer can't change between check and fetch.
export async function publicAddress(host) {
  const all = await dns.lookup(host, { all: true }).catch(() => { throw fail(400, "no_site", "We couldn't find that site."); });
  if (!all.length || !all.every(a => isPublicIp(a.address))) throw fail(400, "bad_url", "That address isn't a public website.");
  return all[0];
}

function getOnce(u, addr) {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.request({ host: addr.address, family: addr.family, servername: u.hostname, port: u.port || (u.protocol === "https:" ? 443 : 80),
      path: u.pathname + u.search, method: "GET", timeout: TIMEOUT,
      headers: { host: u.host, "user-agent": UA, accept: "text/html,application/xhtml+xml", "accept-language": "en-IN,en;q=0.8" } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return resolve({ redirect: new URL(res.headers.location, u).href }); }
      if (res.statusCode !== 200) { res.resume(); return reject(fail(400, "no_page", `The page answered ${res.statusCode}.`)); }
      if (!/html/i.test(String(res.headers["content-type"] || ""))) { res.resume(); return reject(fail(400, "no_page", "That link isn't a web page.")); }
      let n = 0; const parts = [];
      res.on("data", c => { n += c.length; if (n > MAX) { res.destroy(); resolve({ html: Buffer.concat(parts).toString("utf8") }); } else parts.push(c); });
      res.on("end", () => resolve({ html: Buffer.concat(parts).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(fail(504, "slow_site", "The page took too long to answer.")));
    req.on("error", e => reject(e.status ? e : fail(400, "no_site", "We couldn't reach that site.")));
    req.end();
  });
}

export async function fetchPage(raw, { lookup = publicAddress, get = getOnce } = {}) {
  let u = checkUrl(raw);
  for (let hop = 0; hop <= HOPS; hop++) {
    const r = await get(u, await lookup(u.hostname));
    if (r.html != null) return { url: u.href, html: r.html };
    u = checkUrl(r.redirect);
  }
  throw fail(400, "no_page", "Too many redirects.");
}

const decode = s => String(s || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const clip = (s, n) => { s = decode(s); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s; };

// Pull what we can from the page's own tags: JSON-LD Product first, then Open Graph, then <title>.
export function parseBrand(html, pageUrl) {
  const meta = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0], key = (tag.match(/\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i) || [])[1], val = (tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i) || [])[1];
    if (key && val != null && !(key.toLowerCase() in meta)) meta[key.toLowerCase()] = val;
  }
  let product = null, org = null;
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let j; try { j = JSON.parse(m[1].trim()); } catch { continue; }
    const items = [].concat(j).flatMap(x => x && x["@graph"] ? x["@graph"] : [x]);
    for (const x of items) {
      const t = [].concat(x?.["@type"] || []).map(String);
      if (!product && t.includes("Product")) product = x;
      if (!org && (t.includes("Organization") || t.includes("Brand"))) org = x;
    }
  }
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "";
  const host = new URL(pageUrl).hostname.replace(/^www\./, "");
  const fromHost = host.split(".")[0].replace(/[-_]/g, " ").replace(/\b\w/g, c => c.toUpperCase());
  const brandName = (typeof product?.brand === "string" ? product.brand : product?.brand?.name) || meta["og:site_name"] || org?.name
    || title.split(/\s[|–—-]\s/).slice(-1)[0] || fromHost;
  // Shop titles are often SEO strings ("Buy X Online | 100% Arabica | Brand"): keep the first part, minus the selling words.
  let name = product?.name || String(meta["og:title"] || title).split(/\s[|–—-]\s/)[0] || "";
  if (!product?.name) name = decode(name).replace(/^(buy|shop|order)\s+/i, "").replace(/\s+(online|in india|online in india)$/i, "");
  if (decode(name).toLowerCase() === decode(brandName).toLowerCase()) name = "";
  const offer = [].concat(product?.offers || [])[0] || {};
  const price = offer.price || offer.lowPrice || meta["product:price:amount"] || meta["og:price:amount"] || "";
  const cur = offer.priceCurrency || meta["product:price:currency"] || meta["og:price:currency"] || "";
  let image = [].concat(product?.image || [])[0] || meta["og:image"] || meta["twitter:image"] || "";
  if (image && typeof image === "object") image = image.url || "";
  try { image = image ? new URL(decode(image), pageUrl).href : ""; } catch { image = ""; }
  if (!/^https:\/\//.test(image)) image = "";
  return {
    url: pageUrl,
    brand: clip(brandName, 40),
    product: clip(name, 80),
    description: clip(product?.description || meta["og:description"] || meta.description || "", 240),
    price: price ? `${cur === "INR" || !cur ? "₹" : cur + " "}${Number(price) ? Number(price).toLocaleString("en-IN") : decode(price)}` : "",
    image
  };
}

const hits = new Map();
function limited(ip) {
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 3600e3);
  if (list.length >= PER_HOUR) return true;
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return false;
}

export const routes = [
  ["GET", "/api/brand", async ({ req, res, url }) => {
    const raw = String(url.searchParams.get("url") || "").trim().slice(0, 500);
    if (!raw) throw fail(400, "bad_url", "Paste your product page link.");
    if (limited(clientIp(req))) throw fail(429, "slow_down", "That's a lot of links. Type the details in for now.");
    const page = await fetchPage(raw);
    send(res, 200, parseBrand(page.html, page.url), { "cache-control": "no-store" });
  }]
];
