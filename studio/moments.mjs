// Two live signals for the studio, both fetched server-side and cached:
//   moments()  dated calendar moments plus what India is searching for right now (Google Trends RSS)
//   demand()   how many people looked each character up on Wikipedia in the last 30 days
// Outbound requests identify as a generic reader and carry nothing about any person.
import fs from "node:fs";
import path from "node:path";
import { CHARACTERS } from "./characters.mjs";

const UA = { "User-Agent": "news-reader/0.1" };
const DATA = process.env.DATA_DIR || path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "data");

export const CALENDAR = [
  { date: "2026-11-27", name: "Black Friday", angle: "Deals everywhere; the character cuts through the noise or mocks the frenzy." },
  { date: "2026-11-30", name: "Cyber Monday", angle: "The last-chance online sale." },
  { date: "2026-12-25", name: "Christmas", angle: "Gifting, family, generosity." },
  { date: "2026-12-31", name: "New Year's Eve", angle: "Parties, countdowns, the year in review." },
  { date: "2027-01-01", name: "New Year resolutions", angle: "Fresh starts and the habits people swear they'll keep." },
  { date: "2027-01-14", name: "Makar Sankranti and Pongal", angle: "Kites, harvest, sweets, the sun turning north." },
  { date: "2027-01-26", name: "Republic Day", angle: "Pride, parades, long-weekend sales." },
  { date: "2027-02-14", name: "Valentine's Day", angle: "Love, gifting, and people happily single." },
  { date: "2027-03-08", name: "International Women's Day", angle: "Say something true, not something pink." },
  { date: "2027-03-22", name: "Holi", angle: "Colour, mischief, forgiveness." }
];

// Brand-safety filter for live trends: anything that smells of tragedy, crime, politics or health scares is dropped.
const UNSAFE = /\b(dead|death|dies|died|killed|kill|murder|attack|blast|bomb|terror|war|strike|shot|shooting|rape|assault|suicide|crash|accident|collapse|fire|flood|earthquake|cyclone|riot|protest|arrest|scam|fraud|court|verdict|election|minister|parliament|bjp|congress|aap|modi|gandhi|trump|virus|covid|cancer|hospital|injur|missing|hostage|leak\w*|oligarch\w*|sanction\w*|launder\w*|probe|raid\w*|lawsuit|sued|indict\w*|bankrupt\w*|layoff\w*|resign\w*|bank|banks|mms|porn|sex|obituary|funeral|pyre|cremation|mourn|condolence|stampede|lynch|communal|temple|mosque|church)\b/i;

const searches = t => { const m = /([\d,.]+)\s*([KkMm]?)/.exec(String(t || "")); if (!m) return 0; const n = parseFloat(m[1].replace(/,/g, "")); return m[2].toLowerCase() === "k" ? n * 1e3 : m[2].toLowerCase() === "m" ? n * 1e6 : n; };
let trendsCache = { at: 0, items: [] }, trendsFlight = null;
function trends(geo = "IN") {
  if (Date.now() - trendsCache.at < 30 * 60e3) return Promise.resolve(trendsCache.items);
  return trendsFlight ||= fetchTrends(geo).finally(() => { trendsFlight = null; });
}
async function fetchTrends(geo) {
  try {
    const r = await fetch(`https://trends.google.com/trending/rss?geo=${geo}`, { headers: UA, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error("trends " + r.status);
    const xml = await r.text();
    const un = s => String(s || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => {
      const it = m[1], pick = tag => un((it.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)) || [])[1]);
      return { topic: pick("title"), traffic: pick("ht:approx_traffic"), context: pick("ht:news_item_title"), source: pick("ht:news_item_source") };
    })
      // only topics a brand could build on: real words, enough searches, nothing unsafe
      .filter(x => x.topic && x.topic.length >= 3 && searches(x.traffic) >= 1000 && !UNSAFE.test(x.topic + " " + x.context)).slice(0, 12);
    trendsCache = { at: Date.now(), items };
  } catch { trendsCache = { at: Date.now() - 25 * 60e3, items: trendsCache.items }; }
  return trendsCache.items;
}

export async function moments(now = new Date()) {
  const today = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" })); today.setHours(0, 0, 0, 0);
  const calendar = CALENDAR.map(c => ({ ...c, inDays: Math.round((new Date(c.date + "T00:00:00") - today) / 864e5) })).filter(c => c.inDays >= 0 && c.inDays <= 130).slice(0, 6);
  return { calendar, trending: await trends(), trendsSource: "Google Trends, India, daily trending searches", filtered: "News, politics, crime, health and tragedy are filtered out before topics are shown." };
}

export const ARTICLES = Object.fromEntries(CHARACTERS.filter(c => c.tier !== "red").map(c => [c.id, c.wiki]));
const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, "");

// Kept in memory; one fetch at a time however many pages ask; a failed fetch is not retried for 15 minutes.
let demandMem = null, demandFlight = null, demandFailedAt = 0;
export async function demand() {
  if (demandMem && Date.now() - demandMem.at < 12 * 3600e3) return demandMem;
  const file = path.join(DATA, "demand.json");
  if (!demandMem) { try { demandMem = JSON.parse(fs.readFileSync(file, "utf8")); if (Date.now() - demandMem.at < 12 * 3600e3) return demandMem; } catch {} }
  if (Date.now() - demandFailedAt < 15 * 60e3) return demandMem || { at: 0, characters: {} };
  return demandFlight ||= fetchDemand(file).finally(() => { demandFlight = null; });
}
async function fetchDemand(file) {
  const end = new Date(Date.now() - 864e5), start = new Date(end - 29 * 864e5);
  const out = { at: Date.now(), from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10), source: "Wikimedia pageviews API, English Wikipedia, human readers", characters: {} };
  await Promise.all(Object.entries(ARTICLES).map(async ([k, article]) => {
    try {
      const r = await fetch(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(article)}/daily/${ymd(start)}/${ymd(end)}`, { headers: UA, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(String(r.status));
      const series = ((await r.json()).items || []).map(i => i.views);
      out.characters[k] = { article, views30: series.reduce((a, b) => a + b, 0), series };
    } catch { /* leave this character out; the page shows only what was fetched */ }
  }));
  if (!Object.keys(out.characters).length) { demandFailedAt = Date.now(); return demandMem || out; }
  // keep the cast in a fixed order whatever order the fetches finished in
  out.characters = Object.fromEntries(Object.keys(ARTICLES).filter(k => out.characters[k]).map(k => [k, out.characters[k]]));
  demandMem = out;
  try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(file, JSON.stringify(out)); } catch {}
  return out;
}
