// Character matching: three characters for a brand and a format, each with the reasons we picked it.
//
// Signals, strongest first:
//   lift      a completed test in this category where the character beat its plain version, from the
//             Character Index (liftreport.mjs); only rows backed by enough brands are published there
//   keywords  words in the product line that the character's stories are about ("chai", "night", "proof")
//   format    a character we have seen work in this format
//   category  the category is in the character's best-for list
//   audience  the brand's audience matches the character's
// Never offered: paused characters, red-tier characters, characters blocked for the brand's category
// (alcohol, children's products, ...), and, for an edit format, characters whose art is in a style the
// format does not suit, because the clips keep the art's style.
//   GET /api/match?category=&product=&audience=&format=   -> {category, picks:[{id, name, why[]}]}
import { CHARACTERS, CATEGORY_WORDS, CATEGORIES } from "./characters.mjs";
import { indexOf } from "./liftreport.mjs";
import { EDIT } from "./formats.mjs";
import { TREND } from "./trends.mjs";
import { send } from "./http.mjs";

const PAUSED = new Set(["pooh"]);
const hit = (text, w) => new RegExp("(^|[^a-z])" + String(w).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(text);

export function guessCategory(text) {
  const t = String(text || "").toLowerCase();
  let best = "", n = 0;
  for (const [cat, ws] of Object.entries(CATEGORY_WORDS)) { const h = ws.filter(w => hit(t, w)).length; if (h > n) { n = h; best = cat; } }
  return best;
}

// A format id may be an edit ("love-song-edit") or an ad trend ("ad:pov-2026").
export function formatOf(id) {
  if (!id) return null;
  if (Object.hasOwn(EDIT, id)) return { kind: EDIT[id].kind, fits: EDIT[id].fits, styles: EDIT[id].styles, name: EDIT[id].name };
  const t = String(id).startsWith("ad:") ? String(id).slice(3) : id;
  if (Object.hasOwn(TREND, t)) return { kind: "ad", fits: TREND[t].cast || [], styles: null, name: TREND[t].name };
  return null;
}

export function eligible(c, { category = "", format = null } = {}) {
  if (c.tier === "red" || c.paused || PAUSED.has(c.id)) return false;
  if (category && (c.blocked || []).includes(category)) return false;
  if (format?.styles && !format.styles.includes(c.style)) return false;
  return true;
}

export function suggest({ category = "", product = "", audience = "", format = "", exclude = [], limit = 3, index = null } = {}) {
  const f = typeof format === "string" ? formatOf(format) : format;
  const text = String(product || "").toLowerCase();
  const cat = CATEGORIES.includes(category) ? category : guessCategory(text);
  const lifts = (index || safeIndex()).rows || [];
  const skip = new Set(exclude);
  const scored = CHARACTERS.filter(c => !skip.has(c.id) && eligible(c, { category: cat, format: f })).map(c => {
    const why = [];
    let s = 0;
    const row = cat && lifts.find(r => r.category === cat && [c.id, c.name.toLowerCase()].includes(String(r.character || "").toLowerCase()));
    if (row && row.medianLift > 0) { s += 6; why.push(`Beat the plain version in ${row.wins} of ${row.tests} ${cat.toLowerCase()} tests (${row.brands} brands, median lift ${Math.round(row.medianLift * 100)}%)`); }
    const words = (c.keywords || []).filter(k => hit(text, k));
    if (words.length) { s += Math.min(3, words.length) * 3; why.push(`${c.name.split(" ")[0]}'s stories are about ${words.slice(0, 3).join(", ")}`); }
    if (f?.fits?.includes(c.id)) { s += 3; why.push(`Works well in ${f.kind === "ad" ? "this format" : "“" + f.name.replace("{name}", c.name) + "”"}`); }
    if (cat && (c.bestFor || []).includes(cat)) { s += 2; why.push(`A good fit for ${cat.toLowerCase()}`); }
    if (audience && c.audience === audience) { s += 1; why.push("Speaks to your audience"); }
    if (c.why && why.length) why.push(c.why);
    return { c, s, why };
  });
  scored.sort((a, b) => b.s - a.s || (a.c.tier === "green" ? -1 : 0) - (b.c.tier === "green" ? -1 : 0) || a.c.order - b.c.order);
  const picks = scored.filter(x => x.s > 0).slice(0, limit);
  // Too few signals (a new category, a vague product line): fill with the format's proven cast, then the launch cast.
  for (const x of scored) {
    if (picks.length >= limit) break;
    if (!picks.includes(x)) picks.push({ ...x, why: x.why.length ? x.why : [x.c.why || "A well-known face that suits most products"] });
  }
  return { category: cat, picks: picks.map(x => ({ id: x.c.id, name: x.c.name, group: x.c.group, style: x.c.style, tier: x.c.tier, why: x.why.slice(0, 3) })) };
}

function safeIndex() { try { return indexOf(); } catch { return { rows: [] }; } }

function route({ res, url }) {
  const q = url.searchParams, clip = (k, n) => String(q.get(k) || "").slice(0, n);
  const exclude = clip("exclude", 400).split(",").filter(Boolean).slice(0, 20);
  return send(res, 200, suggest({ category: clip("category", 60), product: clip("product", 300), audience: clip("audience", 20), format: clip("format", 60), exclude, limit: Math.min(6, Math.max(1, Number(q.get("limit")) || 3)) }));
}
export const routes = [["GET", "/api/match", route]];
