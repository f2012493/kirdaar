// The licence check: may this brand use this character, here, then, for this?  Plain code, never a model's judgement,
// so the same question always gets the same answer and a licensor can audit why.
//   check({character, category, brand, text, audience, aimedAtChildren, territory, start, end, use}, now?)
//     -> {character:{id,name}|null, verdict: "allowed"|"needs_approval"|"refused", reasons[], conditions[], checked, version}
// Verdicts, strongest wins: refused > needs_approval > allowed.
// Today every character is Kirdaar's own (the house): India is cleared, other countries are cleared per job, amber
// characters need Kirdaar's review before published use. A licensed character from another owner adds its terms in
// OWNER_TERMS (categories it may appear in, countries, dates, approval, exclusives); the same checks then apply.
import { CHARACTERS, CATEGORIES, RED } from "./characters.mjs";

export const VERSION = "2026-12-05";
export const USES = ["idea", "organic", "paid"];               // idea = pitching only; organic = brand's own feed; paid = boosted / ads
// House bans: never, for any character and any owner.
export const BANNED = {
  "Alcohol": /\b(alcohol|alcoholic|whisk(e)?y|beer|wine(?![- ]?(red|colou?r|shade))|vodka|rum|gin|liquor|brewery|distillery|scotch|tequila)\b/i,
  "Real-money gaming": /\b(betting|bet|casino|poker|rummy|fantasy (sports|cricket|league)|satta|lottery|sportsbook|teen patti)\b/i,
  "Tobacco & vaping": /\b(tobacco|cigarettes?|cigars?|vapes?|vaping|e-?cig(arette)?s?|hookah|gutka|pan masala|zarda|khaini)\b/i,
  "Crypto & trading": /\b(crypto(currency)?|bitcoin|ethereum|altcoins?|nfts?|forex|intraday|options trading|f&o|stock tips|trading app)\b/i,
  "Political": /\b(election|political|politician|manifesto|vote for|mla|rally for)\b/i,
  "Weapons": /\b(guns?|firearms?|ammunition|rifles?|pistols?)\b/i,
  "Adult": /\b(adult content|sex toys?|escort|porn\w*)\b/i,
  "Prescription medicine": /\b(prescription (drug|medicine)s?|schedule h)\b/i
};
export const ALL_CATEGORIES = [...new Set([...CATEGORIES, "Apps & services", "Home & living", ...Object.keys(BANNED), "Other"])];
const HOLD = new Set(["hamid"]);                                 // rights not cleared for brands yet (matches ROSTER_HOLD on the site)
const HOUSE = { owner: "Kirdaar", territories: ["IN"], approval: "amber" };
// Licensed characters from other owners, by character id. Empty until the first deal is signed.
export const OWNER_TERMS = {};
// Characters that only make sense in a season: [first month-day, last month-day] (inclusive, may wrap the year).
const SEASONS = { santa: ["12-01", "01-07", "the Christmas and New Year season (1 Dec to 7 Jan)"] };

const norm = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/^the /, "").trim();
const ALIASES = { "santa": "santa", "santa claus": "santa", "tenali rama": "tenali", "tenali raman": "tenali", "nasruddin": "nasruddin", "hyde": "jekyll", "mr hyde": "jekyll",
  "frankenstein": "frankenstein", "frankensteins monster": "frankenstein", "sun wukong": "wukong", "monkey king": "wukong", "pooh": "pooh", "winnie the pooh": "pooh", "holmes": "sherlock",
  "kanga": "pooh", "roo": "pooh", "piglet": "pooh", "eeyore": "pooh", "tigger": "pooh", "christopher robin": "pooh" };
export function findCharacter(q) {
  const n = norm(q); if (!n) return null;
  if (ALIASES[n]) return CHARACTERS.find(c => c.id === ALIASES[n]) || null;
  const words = n.split(" ").filter(w => w.length > 3);
  return CHARACTERS.find(c => c.id === n.replace(/ /g, "") || norm(c.name) === n) ||
    CHARACTERS.find(c => words.length && words.every(w => norm(c.name).split(" ").includes(w) || c.id === w)) || null;
}
// Names people use for never-offered figures that the RED list only covers as a group.
const RED_WORDS = {
  "hindu-deities": ["hanuman", "ganesh", "ganesha", "ganpati", "krishna", "kanha", "radha", "yashoda", "shiva", "shiv", "mahadev", "parvati", "durga", "kali", "lakshmi", "saraswati", "rama", "ram", "sita", "lakshman", "vishnu", "brahma", "indra", "kartikeya", "murugan", "ayyappa", "jagannath", "balaji", "narasimha"],
  "ravana": ["ravana", "ravan", "kumbhakarna", "narada", "arjuna", "arjun", "bheem", "bhima", "karna", "draupadi", "yudhishthira", "abhimanyu", "drona", "dronacharya", "bhishma", "kunti", "shakuni", "duryodhana", "eklavya", "ekalavya", "prahlad", "dhruv", "dhruva", "savitri", "valmiki", "vyasa", "mahabharata", "ramayana"],
  "other-faiths": ["jesus", "christ", "mary", "prophet", "muhammad", "buddha", "mahavira", "guru nanak", "nanak", "sai baba"]
};
const NOT_RED = new Set(["vishnu sharma", "tenali rama", "tenali ram"]);   // people, not the figures above
function redMatch(q) {
  const n = norm(q); if (!n || NOT_RED.has(n)) return null;
  const direct = RED.find(r => r.id === n.replace(/ /g, "-") || norm(r.name).split(" ").includes(n) || norm(r.name).includes(n) && n.length > 4);
  if (direct) return direct;
  const words = n.split(" ");
  const id = Object.keys(RED_WORDS).find(k => RED_WORDS[k].some(w => w.includes(" ") ? n.includes(w) : words.includes(w)));
  return id ? RED.find(r => r.id === id) : null;
}
// Characters who must stay away from children: blocked from kids' products, or a never-rule says so.
export const kidsBanned = c => (c.blocked || []).includes("Kids' products") || (c.never || []).some(x => /appear in (any )?(children|ads aimed at (children|kids))|frighten children/i.test(x));
const day = s => { if (!s) return null; const d = new Date(String(s).slice(0, 10) + "T00:00:00Z"); return isNaN(d) ? undefined : d; };
const md = d => d.toISOString().slice(5, 10);
const inSeason = ([a, b], d) => a <= b ? md(d) >= a && md(d) <= b : md(d) >= a || md(d) <= b;

export function check(q = {}, now = new Date()) {
  const reasons = [], conditions = [];
  let verdict = "allowed";
  const refuse = r => { verdict = "refused"; reasons.push(r); };
  const approve = r => { if (verdict === "refused") return; verdict = "needs_approval"; reasons.push(r); };
  const use = USES.includes(q.use) ? q.use : "paid";
  const out = c => ({ character: c ? { id: c.id, name: c.name } : null, verdict, reasons, conditions, use, checked: now.toISOString(), version: VERSION });

  const c = findCharacter(q.character);
  if (!c) {
    const red = redMatch(q.character);
    refuse(red ? `${red.name}: never offered. ${red.reason}` : `"${String(q.character || "").slice(0, 60)}" is not on Kirdaar's roster.`);
    return out(null);
  }
  if (c.tier === "red") refuse(`${c.name} is not cleared for brands.`);
  if (c.paused) refuse(`${c.name} is paused while a rights question is reviewed.`);
  if (HOLD.has(c.id)) refuse(`${c.name} is held off the brand roster until rights are cleared.`);

  const category = ALL_CATEGORIES.includes(q.category) ? q.category : "Other";
  if (BANNED[category]) refuse(`${category}: Kirdaar characters never appear in this category.`);
  const text = [q.brand, q.text].filter(Boolean).join(" \n ");
  for (const [cat, re] of Object.entries(BANNED)) {
    const m = text.match(re);
    if (m && cat !== category) refuse(`The brief mentions "${m[0]}" (${cat.toLowerCase()}): Kirdaar characters never appear in this category.`);
  }
  if ((c.blocked || []).includes(category) && !BANNED[category]) refuse(`${c.name} is not used for ${category.toLowerCase()}.`);
  const kids = q.aimedAtChildren === true || category === "Kids' products" || q.audience === "kids";
  if (kids && kidsBanned(c)) refuse(`${c.name} never appears in work aimed at children.`);

  const terms = OWNER_TERMS[c.id] || HOUSE;
  if (terms.categories && !terms.categories.includes(category)) refuse(`${terms.owner}'s licence for ${c.name} does not cover ${category.toLowerCase()}.`);

  const s0 = day(q.start), e0 = day(q.end), start = s0 === null ? now : s0, end = e0 === null ? start : e0;
  if (start === undefined || end === undefined) refuse("Dates must look like 2027-01-14.");
  else {
    if (end < start) refuse("The end date is before the start date.");
    if ((end - start) / 864e5 > 366) approve("Runs longer than a year: Kirdaar agrees long terms per job.");
    if (terms.from && start < day(terms.from) || terms.until && end > day(terms.until)) refuse(`${terms.owner}'s licence for ${c.name} runs ${terms.from || "now"} to ${terms.until || "open"}.`);
    const s = SEASONS[c.id];
    if (s && !(inSeason(s, start) && inSeason(s, end))) refuse(`${c.name} only appears in ${s[2]}.`);
    for (const x of terms.exclusive || []) {
      if (x.category === category && norm(x.brand) !== norm(q.brand) && !(x.until && start > day(x.until))) refuse(`${c.name} is booked exclusively in ${category.toLowerCase()} by another brand${x.until ? " until " + x.until : ""}.`);
    }
  }

  if (use !== "idea") {
    const t = String(q.territory || "IN").toUpperCase().slice(0, 2);
    if (!terms.territories.includes(t)) approve(`Cleared for ${terms.territories.join(", ")}; ${t} is cleared per job.`);
    if (terms.approval === "amber" && c.tier === "amber") approve(`${c.name} needs Kirdaar's review before anything is published.`);
    if (terms.approval === "every") approve(`${terms.owner} approves every piece before it is published.`);
    conditions.push("Label it as an ad up front (ASCI).", "Use Kirdaar's design of the character, never a film, TV or comic-book look or an actor's likeness.",
      "Publishing needs a booking: ideas are free, finished art and the right to publish come with the booking.");
  }
  if (verdict !== "refused") conditions.push(...(c.never || []).filter(x => !/disney|universal|warner|marvel|pixar|dreamworks|bbc|depp|lugosi|muppet|del toro|tangled|shrek|karloff|mgm|trademark/i.test(x)).map(x => "Never: " + x));
  return out(c);
}
