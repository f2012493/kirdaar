// Mood tags: how a character makes content feel, in the words a brand uses when it briefs ("we want something
// witty and nostalgic"). One controlled list so tags can be searched and matched. A character gets 3-5 moods,
// most defining first, plus one setting. Used by characters.mjs (every character), plan_trends (match the ideal
// customer and brief to moods), the /cast pages ("This character is ...") and backend/cast_data.json
// (scripts/sync-moods.mjs).

export const MOOD_WORDS = {
  Witty: ["witty", "wit", "clever", "smart", "funny", "humour", "humor", "banter", "sharp"],
  Mischievous: ["mischief", "mischievous", "cheeky", "naughty", "prank", "trick", "sly"],
  Wholesome: ["wholesome", "family", "kind", "gentle", "clean", "safe", "kids"],
  Heartwarming: ["heartwarming", "emotional", "touching", "warm", "love", "grandparent", "grandmother", "mother", "father", "tears"],
  Nostalgic: ["nostalgia", "nostalgic", "childhood", "grew up", "retro", "classic", "old school", "90s", "memories", "throwback"],
  Romantic: ["romantic", "romance", "love", "couple", "couples", "wedding", "valentine", "dating", "date"],
  Dramatic: ["dramatic", "drama", "filmy", "over the top", "bollywood", "theatrical"],
  "Spooky fun": ["spooky", "halloween", "horror", "scary", "night", "dark", "creepy"],
  Adventurous: ["adventure", "adventurous", "outdoor", "outdoors", "explore", "travel", "trek", "journey", "trip"],
  Wise: ["wise", "wisdom", "trust", "trustworthy", "expert", "mentor", "advice", "teacher", "learn"],
  Calm: ["calm", "slow", "relax", "relaxing", "peaceful", "lazy", "mindful", "sleep", "cosy", "cozy"],
  Regal: ["premium", "luxury", "regal", "royal", "grand", "heritage", "elegant", "classy"],
  Underdog: ["underdog", "small", "humble", "first job", "struggle", "hustle", "side hustle", "tier 2", "tier-2"],
  Rebellious: ["rebel", "rebellious", "disrupt", "fair price", "anti", "fight", "against"],
  Whimsical: ["whimsical", "quirky", "odd", "weird", "surreal", "magic", "magical", "wonder"],
  Epic: ["epic", "legendary", "heroic", "mythic", "big", "bold", "cinematic"],
  Festive: ["festive", "festival", "diwali", "eid", "christmas", "holi", "gifting", "gift", "celebration", "party"],
  Curious: ["curious", "discover", "discovery", "explore", "learn", "science", "why"],
  Confident: ["confident", "swagger", "bold", "upgrade", "aspirational", "glow up", "status"],
  Thrifty: ["thrifty", "savings", "save", "deal", "deals", "sale", "discount", "value", "budget", "cheap", "offer", "cashback"],
  Fast: ["fast", "speed", "quick", "instant", "delivery", "10 minute", "rush", "on time"],
  Tender: ["tender", "soft", "caring", "care", "gentle", "baby"],
  Poetic: ["poetic", "poetry", "shayari", "words", "music", "song", "lyrical"],
  Absurd: ["absurd", "silly", "meme", "memes", "chaotic", "chaos", "random", "unhinged"],
  Mysterious: ["mystery", "mysterious", "secret", "hidden", "reveal", "puzzle", "clue"]
};
export const MOOD_LIST = Object.keys(MOOD_WORDS);

// [moods, setting]
export const MOODS = {
  sherlock: [["Witty", "Mysterious", "Wise", "Confident"], "Victorian London"],
  dracula: [["Spooky fun", "Dramatic", "Absurd", "Regal"], "Gothic castle"],
  wukong: [["Fast", "Confident", "Mischievous", "Epic"], "Chinese myth"],
  eliza: [["Witty", "Romantic", "Confident", "Rebellious"], "Regency England"],
  alice: [["Curious", "Whimsical", "Absurd", "Nostalgic"], "Wonderland"],
  quixote: [["Adventurous", "Heartwarming", "Absurd", "Underdog"], "Old Spain"],
  tenali: [["Witty", "Mischievous", "Nostalgic", "Underdog"], "Vijayanagara court"],
  pooh: [["Wholesome", "Calm", "Nostalgic", "Tender"], "Hundred Acre Wood"],
  birbal: [["Witty", "Wise", "Nostalgic", "Wholesome"], "Mughal court"],
  sheikhchilli: [["Absurd", "Underdog", "Nostalgic", "Whimsical"], "Indian village"],
  nasruddin: [["Witty", "Absurd", "Wise", "Nostalgic"], "Old bazaar"],
  kabuliwala: [["Heartwarming", "Nostalgic", "Tender", "Festive"], "Old Calcutta"],
  devdas: [["Dramatic", "Romantic", "Absurd", "Nostalgic"], "Old Bengal"],
  hamid: [["Heartwarming", "Tender", "Underdog", "Festive"], "Village fair at Eid"],
  heerranjha: [["Romantic", "Rebellious", "Poetic", "Dramatic"], "Punjab"],
  lailamajnu: [["Romantic", "Dramatic", "Poetic", "Absurd"], "Desert romance"],
  shakuntala: [["Romantic", "Tender", "Poetic", "Regal"], "Forest hermitage"],
  tansen: [["Poetic", "Regal", "Epic", "Calm"], "Mughal court"],
  ghalib: [["Poetic", "Witty", "Romantic", "Nostalgic"], "Old Delhi"],
  mowgli: [["Adventurous", "Nostalgic", "Wholesome", "Fast"], "Indian jungle"],
  baloo: [["Calm", "Wise", "Wholesome", "Nostalgic"], "Indian jungle"],
  sherekhan: [["Dramatic", "Regal", "Spooky fun", "Confident"], "Indian jungle"],
  robinhood: [["Rebellious", "Adventurous", "Thrifty", "Underdog"], "Sherwood Forest"],
  fogg: [["Adventurous", "Fast", "Confident", "Regal"], "Around the world, 1872"],
  gulliver: [["Whimsical", "Adventurous", "Absurd", "Curious"], "Lilliput"],
  alibaba: [["Mysterious", "Adventurous", "Underdog", "Festive"], "Arabian Nights"],
  sinbad: [["Adventurous", "Epic", "Absurd", "Confident"], "Arabian seas"],
  aladdin: [["Adventurous", "Underdog", "Whimsical", "Festive"], "Arabian Nights"],
  lupin: [["Mischievous", "Confident", "Mysterious", "Thrifty"], "Belle Époque Paris"],
  moriarty: [["Mysterious", "Dramatic", "Spooky fun", "Witty"], "Victorian London"],
  frankenstein: [["Spooky fun", "Tender", "Absurd", "Underdog"], "Gothic lab"],
  jekyll: [["Dramatic", "Spooky fun", "Absurd", "Mysterious"], "Victorian London"],
  invisible: [["Mysterious", "Absurd", "Spooky fun", "Curious"], "Victorian England"],
  bigbadwolf: [["Absurd", "Spooky fun", "Mischievous", "Nostalgic"], "Fairy tale"],
  queenhearts: [["Dramatic", "Absurd", "Regal", "Whimsical"], "Wonderland"],
  hook: [["Dramatic", "Absurd", "Regal", "Adventurous"], "Neverland"],
  witches: [["Spooky fun", "Mysterious", "Absurd", "Festive"], "Scottish heath"],
  pinocchio: [["Wholesome", "Whimsical", "Nostalgic", "Curious"], "Fairy tale"],
  peterpan: [["Whimsical", "Adventurous", "Rebellious", "Nostalgic"], "Neverland"],
  dorothy: [["Adventurous", "Heartwarming", "Whimsical", "Nostalgic"], "Oz"],
  madhatter: [["Absurd", "Whimsical", "Festive", "Witty"], "Wonderland"],
  humpty: [["Absurd", "Wholesome", "Tender", "Nostalgic"], "Nursery rhyme"],
  rapunzel: [["Confident", "Romantic", "Whimsical", "Regal"], "Fairy-tale tower"],
  tortoisehare: [["Wise", "Underdog", "Calm", "Wholesome"], "Fable"],
  puss: [["Confident", "Mischievous", "Witty", "Regal"], "Fairy tale"],
  godmother: [["Whimsical", "Festive", "Fast", "Heartwarming"], "Fairy tale"],
  goldilocks: [["Curious", "Wholesome", "Whimsical", "Nostalgic"], "Fairy tale"],
  antgrasshopper: [["Wise", "Thrifty", "Calm", "Wholesome"], "Fable"],
  santa: [["Festive", "Heartwarming", "Wholesome", "Fast"], "North Pole"],
  merlin: [["Wise", "Whimsical", "Epic", "Mysterious"], "Camelot"],
  midas: [["Regal", "Dramatic", "Wise", "Absurd"], "Greek myth"],
  icarus: [["Epic", "Adventurous", "Dramatic", "Rebellious"], "Greek myth"],
  scrooge: [["Thrifty", "Absurd", "Festive", "Heartwarming"], "Victorian London"]
};

export const moodsOf = id => (MOODS[id] || [[], ""])[0];
export const settingOf = id => (MOODS[id] || [[], ""])[1];

// Moods a piece of text asks for, by the words people use. Returns mood names, strongest first.
export function moodsIn(text) {
  const t = " " + String(text || "").toLowerCase().replace(/[^a-z0-9\s-]/g, " ") + " ";
  const hits = [];
  for (const [mood, words] of Object.entries(MOOD_WORDS)) {
    const n = words.filter(w => t.includes(" " + w + " ") || t.includes(" " + w + "s ")).length + (t.includes(" " + mood.toLowerCase() + " ") ? 1 : 0);
    if (n) hits.push([mood, n]);
  }
  return hits.sort((a, b) => b[1] - a[1]).map(h => h[0]);
}

// How well a character fits the moods asked for: earlier tags on the character count more.
export function moodScore(id, wanted) {
  const mine = moodsOf(id);
  return wanted.reduce((s, m) => { const i = mine.indexOf(m); return s + (i < 0 ? 0 : 4 - Math.min(i, 3)); }, 0);
}
