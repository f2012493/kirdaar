// Taste notes for the model that matches characters to brands (mcp.mjs). These are worked examples, not rules:
// the model reads the brand and decides. Hard limits live in licence.mjs, never here.
// Source: ~/Downloads/castly-brand/MCP-VIBE-MAP.md (owner-editable draft, 5 Dec 2026).
export const GUIDE = [
  "How brands borrow love from characters:",
  "- Borrowed affection: people already like the character; pick one whose known trait is the brand's own promise.",
  "- Hero or foil: the brand can BE like the character (hero), or the character can be the problem, critic or rival the brand beats or wins over (foil). Villains work best as foils, so the brand never has to be the villain.",
  "- Recurrence beats one-offs: a character who can return every week (a series) builds a habit; say how the character could recur.",
  "- Story first, product second: the character has a small adventure and the product sits inside it.",
  "- Ride a moment: a festival, season or cultural moment gives people a reason to care today.",
  "- Honest labelling: brand work is labelled as an ad up front; never claim a character endorses anything.",
  "- Fit the audience: who already knows and loves this story (parents, Gen Z, professionals, older buyers)?",
  "Before recommending a character for published work, call check_licence for it with the brand's category, audience and dates."
].join("\n");

// [vibe, hero ids, foil ids, why it lands]
export const VIBES = [
  ["Witty, clever", ["birbal", "tenali", "nasruddin", "ghalib"], ["queenhearts"], "the product is the clever twist"],
  ["Wise, trustworthy, expert", ["merlin", "sherlock", "baloo", "tortoisehare"], ["moriarty"], "wisdom borrowed from a mentor; proof turned into a reveal"],
  ["Honest, transparent", ["pinocchio", "sherlock", "goldilocks"], ["invisible"], "the character is the proof device (only for claims the brand can prove)"],
  ["Bold challenger", ["wukong", "robinhood", "eliza"], ["sherekhan", "scrooge"], "underdog beats the giant"],
  ["Warm, homely, nostalgic", ["kabuliwala", "dorothy", "baloo", "heerranjha"], ["bigbadwolf"], "childhood stories carry childhood warmth"],
  ["Romantic, heartfelt", ["heerranjha", "lailamajnu", "shakuntala"], ["devdas"], "India's own love stories; heartbreak played for laughs"],
  ["Adventurous, free", ["sinbad", "fogg", "mowgli", "peterpan", "quixote"], ["icarus"], "say yes to the trip"],
  ["Premium, aspirational", ["midas", "godmother", "aladdin", "puss", "tansen"], ["scrooge"], "wishes, gold and glamour without saying luxury"],
  ["Playful, quirky, Gen Z", ["madhatter", "dracula", "sheikhchilli", "witches", "devdas"], ["hook"], "absurd, meme-able, built for reels"],
  ["Magical, innovative", ["merlin", "alice", "aladdin", "invisible"], ["frankenstein"], "feels like magic without overclaiming"],
  ["Value, smart money", ["antgrasshopper", "tortoisehare", "gulliver", "scrooge"], ["lupin"], "savings stories people know by heart (never promise returns)"],
  ["Reliable, protective, on time", ["fogg", "humpty"], ["bigbadwolf", "hook"], "durability, safety, delivery"],
  ["Confident, self-choosing", ["eliza", "rapunzel", "heerranjha", "shakuntala", "godmother"], ["queenhearts"], "characters who choose for themselves, never rescued"],
  ["Curious, learning", ["alice", "baloo", "tortoisehare", "birbal"], [], "streaks, habits, keep going"],
  ["Dual, 2-in-1", ["jekyll", "gulliver", "godmother"], ["frankenstein"], "two-sided products; before/after for things, never bodies"]
];
export const vibesOf = id => VIBES.flatMap(([v, hero, foil]) => [...(hero.includes(id) ? [`${v} (hero)`] : []), ...(foil.includes(id) ? [`${v} (foil)`] : [])]);
export const MISMATCHES = [
  "Thieves (Robin Hood, Ali Baba, Lupin) never front money, payments or lending.",
  "Icarus is for heat (sunscreen, cooling), never airlines or flight safety: his story ends in a fall.",
  "Villains never appear in work aimed at children.",
  "Pinocchio only for claims the brand can prove; the nose test backfires otherwise.",
  "No before/after for bodies, and no health claims, with any character.",
  "Santa only in the Christmas and New Year season."
];
