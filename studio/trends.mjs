// Trending: short-video ad formats that are working on Reels, TikTok and Shorts right now, each
// rebuilt for what our model does well (one character talking to camera, simple camera moves, three
// ~5 s shots). A brand taps one and gets a reel in that format with a character holding its product.
//
// The catalog describes formats only: no song, no creator's video, no real person's likeness.
// `beats` are templates for the script writer and the video prompt: `camera` is the framing and move,
// `does` what the character does, `says` what the line must achieve (the writer fills in the words).
//   GET /api/trends   the catalog, hottest first: curated heat + our own usage + how recently it was seen
// Usage per trend lives in stats.json beside the funnel counts: stats.__trends[day][id] = {pick, render, share}.
import * as store from "./store.mjs";
import { send } from "./http.mjs";

export const TRENDS = [
  {
    id: "pov-2026", name: "POV: it's 2026", format: "pov", heat: "hot",
    tagline: "An everyday moment pushed to absurd 2026 extremes, and your product is the one sane thing in it.",
    why: "Instantly relatable set-up, a laugh in the first two seconds, and the product lands as relief rather than a pitch.",
    seen: { month: "2026-07", source: "Anijam, Instagram Reels trends (\"POV: [ordinary thing] in 2026\")", url: "https://www.anijam.ai/blog/instagram-reels-trends/" },
    bestFor: ["Food & beverage", "Apps & services", "Personal care"], cast: ["sherlock", "frankenstein", "dracula"],
    camera: "Vertical selfie video, phone held at arm's length, handheld sway, natural light, the character talks straight into the lens like a creator",
    beats: [
      { camera: "tight selfie close-up, a quick push-in on the first word", does: "looks into the lens deadpan, as if about to describe an ordinary moment", says: "opens with \"POV:\" and an everyday moment from 2026 made absurd, in character" },
      { camera: "medium selfie shot, the phone still at arm's length", does: "gestures at the ridiculous situation around them, unimpressed", says: "escalates the absurdity in one specific line" },
      { camera: "steady close-up, the product raised beside the face", does: "holds up the product as the one thing that simply works", says: "names the brand as the sane answer and gives the offer" }
    ]
  },
  {
    id: "doc-confessional", name: "Documentary confessional", format: "micro-drama", heat: "hot",
    tagline: "A tiny everyday problem told with true-crime gravity, sat in a chair under one lamp.",
    why: "The mismatch between grave delivery and a trivial subject is the joke; the slow push-in holds attention to the reveal.",
    seen: { month: "2026-07", source: "Anijam and Vaizle, July 2026 Reels trends (documentary chair-sit format)", url: "https://www.anijam.ai/blog/instagram-reels-trends/" },
    bestFor: ["Food & beverage", "Apparel & beauty", "Fintech & payments"], cast: ["sherlock", "devdas", "dracula"],
    camera: "Vertical documentary interview, the character seated in a chair in a dark room lit by one warm lamp, shallow depth of field, slow and still",
    beats: [
      { camera: "locked-off medium shot, the character a little off-centre, eyes just past the lens", does: "sits very still with hands folded, remembering \"the incident\"", says: "a grave confession about a small, everyday problem" },
      { camera: "slow push-in from medium to close-up", does: "leans forward, voice lower, revealing the product as the turning point", says: "how the product changed everything, told like testimony" },
      { camera: "close-up, the product raised from the knee to beside the face", does: "looks straight into the lens for the first time", says: "the brand name and the offer, delivered like the documentary's last line" }
    ]
  },
  {
    id: "worth-the-money", name: "Worth every rupee", format: "pov", heat: "hot",
    tagline: "The character counts off what was actually worth paying for, and your product earns its place.",
    why: "Value framing fits Indian D2C buyers, the list structure promises a payoff, and it is saved and shared as a recommendation.",
    seen: { month: "2026-08", source: "Vaizle, Instagram Reel trends (\"Worth the money\")", url: "https://insights.vaizle.com/instagram-reel-trends/" },
    bestFor: ["Apparel & beauty", "Food & beverage", "Kids' products"], cast: ["scrooge", "tenali", "eliza"],
    camera: "Vertical creator video, phone propped on a table, warm natural light, the character seated and talking to the lens",
    beats: [
      { camera: "medium close-up, slight handheld movement", does: "holds up one finger as if counting", says: "starts \"Things that were actually worth the money\" with one quick in-character item" },
      { camera: "medium shot, the product comes up into frame", does: "picks up the product, nods and turns it toward the lens", says: "why it was worth it: one specific benefit, a number or the price" },
      { camera: "close-up, the product beside the face", does: "taps the product and gives the final verdict", says: "the brand name and the offer, framed as value" }
    ]
  },
  {
    id: "grwm-loading", name: "Get ready with me: loading", format: "pov", heat: "hot",
    tagline: "A get-ready-with-me in three stages, 0%, 50%, 100%, with your product as the step that gets them there.",
    why: "A progress bar is a built-in reason to keep watching, and the routine shows the product in real use.",
    seen: { month: "2026-07", source: "Anijam, Instagram Reels trends (\"Daily GRWM loading\")", url: "https://www.anijam.ai/blog/instagram-reels-trends/" },
    bestFor: ["Apparel & beauty", "Food & beverage", "Health supplements"], cast: ["eliza", "dracula", "rapunzel"],
    camera: "Vertical get-ready-with-me video, phone propped at a dressing-table mirror, soft morning window light",
    beats: [
      { camera: "medium close-up, the character just woken and dishevelled", does: "yawns at the lens, barely awake", says: "\"Zero percent\" and how hopeless the morning is, in character" },
      { camera: "same framing at the dressing table", does: "uses the product mid-routine, perking up", says: "\"Fifty percent\" and what the product does" },
      { camera: "a small step back to a medium shot, fully ready", does: "turns to the lens transformed and holds the product up", says: "\"A hundred percent\", the brand name and the offer" }
    ]
  },
  {
    id: "ranking", name: "Ranking it", format: "pov", heat: "hot",
    tagline: "The character ranks three ways to solve a problem out loud; your product takes the top spot.",
    why: "Viewers stay to see what wins and argue in the comments; the ranking makes the comparison feel earned.",
    seen: { month: "2026-11", source: "Mean CEO, Instagram trends November 2026 (ranking Reels)", url: "https://blog.mean.ceo/instagram-trends-november-2026/" },
    bestFor: ["Food & beverage", "Fintech & payments", "Edtech"], cast: ["sherlock", "goldilocks", "tenali"],
    camera: "Vertical creator video, the character to camera in a medium shot, plain wall behind, natural light",
    beats: [
      { camera: "medium shot, handheld", does: "holds up a plain unbranded alternative and grimaces", says: "puts the usual way of solving the problem at the bottom, with a witty reason (never name a competitor)" },
      { camera: "medium shot, a small shrug", does: "weighs a second plain option in one hand, unconvinced", says: "puts it in the middle, with one fair reason" },
      { camera: "push-in to a close-up, the product raised triumphantly", does: "holds the product up beside the face", says: "the top spot: the brand name, why it wins, and the offer" }
    ]
  },
  {
    id: "street-interview", name: "Stopped on the street", format: "street-interview", heat: "evergreen",
    tagline: "A mic in the face on a busy street, and the character's answer is your product.",
    why: "Reads as real and unscripted, which is what feeds now reward over polish; the question does the hook for you.",
    seen: { month: "2026-01", source: "TikTok Next 2026 Trend Report (\"Reali-TEA\": real over curated)", url: "https://ads.tiktok.com/business/library/TikTok_Next_2026_Trend_Report.pdf" },
    bestFor: ["Food & beverage", "Apps & services", "Apparel & beauty"], cast: ["tenali", "birbal", "eliza"],
    camera: "Vertical street-interview video, a hand holds a fuzzy black microphone into frame from the right, busy city street behind, natural daylight, slight handheld movement",
    question: "Quick one: what's one thing you never leave home without?",
    beats: [
      { camera: "medium close-up, the mic in frame from the right", does: "is stopped mid-walk, surprised, then answers", says: "a surprising, in-character answer to the interviewer's question" },
      { camera: "same framing, slight handheld drift", does: "pulls the product from a bag and gestures with it", says: "explains why, with one specific detail" },
      { camera: "tighter close-up, the mic still in frame", does: "leans toward the lens for a sign-off", says: "the brand name and the offer in one line" }
    ]
  },
  {
    id: "asmr-unbox", name: "Quiet unboxing (ASMR)", format: "unboxing", heat: "hot",
    tagline: "Whispered, close-mic unboxing: every peel and click of your product, no music, no shouting.",
    why: "Slow and quiet is a pattern-break in a loud feed, and the sound of the product sells its texture and quality.",
    seen: { month: "2026-03", source: "Corq Studio, Apple's 2026 TikTok strategy featuring ASMR", url: "https://corq.studio/insights/analysis-in-brief-inside-apples-revamped-neo-focused-surreal-tiktok-strategy-featuring-asmr-and-viral-sounds/" },
    bestFor: ["Apparel & beauty", "Food & beverage", "Kids' products"], cast: ["alice", "kabuliwala", "dracula"],
    camera: "Vertical close-up ASMR unboxing video, soft top light, the character at a wooden table with a parcel, very slow, deliberate hand movements",
    sound: "Close-mic ASMR: cardboard rustle, tape peeling, soft taps. The voice is a gentle whisper.", music: false,
    beats: [
      { camera: "45-degree close-up of the hands and parcel, the character's face at the top of the frame", does: "taps the parcel softly and leans in close", says: "a whispered tease of what is inside" },
      { camera: "macro close-up on the hands", does: "slowly peels the tape and lifts the product out", says: "a whispered reaction that names the brand" },
      { camera: "medium close-up, face and product together", does: "tries the product and closes the eyes in satisfaction", says: "a whispered verdict and the offer" }
    ]
  },
  {
    id: "three-of-me", name: "Three of me", format: "pov", heat: "rising",
    tagline: "The same character in three moods: the sceptic, the convert and the expert settle it.",
    why: "It voices the buyer's real doubt before answering it, and the character switch every shot keeps eyes on screen.",
    seen: { month: "2026-08", source: "Vaizle, Instagram Reel trends (multi-character debate format)", url: "https://insights.vaizle.com/instagram-reel-trends/" },
    bestFor: ["Health supplements", "Edtech", "Fintech & payments"], cast: ["jekyll", "sherlock", "wukong"],
    camera: "Vertical talking-head video, the same room in every shot, the character on a stool, simple flat light",
    beats: [
      { camera: "medium close-up, the character on the left third of the frame, arms crossed", does: "plays the sceptic, frowning at the lens", says: "a doubt a real buyer has about this kind of product" },
      { camera: "mirrored framing, the character on the right third, leaning in", does: "plays the convert, eagerly holding the product", says: "answers the doubt with one piece of proof" },
      { camera: "centred close-up, calm", does: "plays the expert who settles it, the product beside the face", says: "the verdict: the brand name and the offer" }
    ]
  },
  {
    id: "clap-reveal", name: "Clap reveal", format: "micro-drama", heat: "rising",
    tagline: "The problem, one sharp clap, and your product appears in their hand.",
    why: "A physical cue makes the reveal feel like magic and gives viewers a reason to rewatch.",
    seen: { month: "2026-08", source: "Vaizle, Instagram Reel trends (dramatic reveal transition)", url: "https://insights.vaizle.com/instagram-reel-trends/" },
    bestFor: ["Apparel & beauty", "Kids' products", "Food & beverage"], cast: ["godmother", "wukong", "alice"],
    camera: "Vertical transition video, locked-off camera at chest height, the character on the same spot in every shot, bright clean light",
    beats: [
      { camera: "locked-off medium shot", does: "shows a specific everyday problem, exasperated", says: "names the problem in one line" },
      { camera: "same locked-off framing", does: "claps once, sharply, and holds out the product as if it just appeared", says: "a short magic cue and the brand name" },
      { camera: "slow push-in to a close-up", does: "beams, the problem gone, the product beside the face", says: "what changed and the offer" }
    ]
  },
  {
    id: "counter-rule", name: "The absurd counter rule", format: "micro-drama", heat: "rising",
    tagline: "A deadpan shop-counter skit with a made-up rule; your product is the loophole.",
    why: "Deadpan absurdity gets shares, and casting the viewer as the customer pulls them into the scene.",
    seen: { month: "2026-07", source: "Anijam, Instagram Reels trends (absurd-rule service skit)", url: "https://www.anijam.ai/blog/instagram-reels-trends/" },
    bestFor: ["Food & beverage", "Apps & services", "Travel"], cast: ["tenali", "queenhearts", "sherlock"],
    camera: "Vertical sketch video at a small shop counter, eye-level handheld, flat bright shop lighting, the viewer is the customer",
    beats: [
      { camera: "over-the-counter medium shot, the character facing the lens", does: "stands behind the counter and points at a handwritten sign", says: "announces a ridiculous house rule, completely deadpan" },
      { camera: "closer, the character leans over the counter", does: "slides the product across the counter toward the lens", says: "the loophole: the product gets you round the rule" },
      { camera: "close-up, the product beside the face", does: "gives a tiny knowing smile", says: "the brand name and the offer, as the new rule" }
    ]
  },
  {
    id: "bait-switch", name: "The bait and switch", format: "micro-drama", heat: "rising",
    tagline: "Opens like a too-good giveaway, then twists into the real reason to buy.",
    why: "The fake-out hook stops the scroll and the twist rewards it; the honest offer lands harder after the joke.",
    seen: { month: "2026-07", source: "Anijam, Instagram Reels trends (bait-and-switch hook)", url: "https://www.anijam.ai/blog/instagram-reels-trends/" },
    bestFor: ["Food & beverage", "Apparel & beauty", "Edtech"], cast: ["tenali", "lupin", "wukong"],
    camera: "Vertical creator video, the character close to the lens, handheld, warm indoor light",
    beats: [
      { camera: "fast push-in to a close-up", does: "leans in conspiratorially", says: "a grand, obviously-too-good promise that is clearly a joke (never a fake discount)" },
      { camera: "medium shot, a beat of stillness", does: "stops, catches themself and looks sheepish", says: "the twist: what they really meant" },
      { camera: "close-up, the product beside the face", does: "holds up the product with a grin", says: "the brand name and the real, honest offer" }
    ]
  },
  {
    id: "story-time", name: "Storytime confession", format: "pov", heat: "rising",
    tagline: "An honest little confession to camera; your product is the twist ending.",
    why: "Confessions feel personal and unscripted, and a story makes people stay for the ending.",
    seen: { month: "2026-11", source: "Mean CEO, Instagram trends November 2026 (story-led Reels)", url: "https://blog.mean.ceo/instagram-trends-november-2026/" },
    bestFor: ["Apparel & beauty", "Food & beverage", "Health supplements"], cast: ["sinbad", "quixote", "eliza"],
    camera: "Vertical storytime video, the phone propped low on a sofa arm, the character close to the lens, intimate, soft evening light",
    beats: [
      { camera: "close-up from a slightly low angle", does: "glances away, then back at the lens, about to admit something", says: "starts \"Okay, confession:\" with something mildly embarrassing, in character" },
      { camera: "same framing, the product comes into frame", does: "reveals the product, a little sheepish", says: "how the product fixed it" },
      { camera: "close-up, the product beside the face", does: "smiles, the secret out", says: "the brand name and the offer" }
    ]
  },
  {
    id: "first-try", name: "First try reaction", format: "unboxing", heat: "evergreen",
    tagline: "A genuine first-use reaction: doubtful, then won over, never a scripted pitch.",
    why: "Reaction hooks are among the formats still converting in 2026, while polished testimonials now read as ads.",
    seen: { month: "2026-03", source: "Pixis, UGC in 2026: what's working (reaction hook)", url: "https://pixis.ai/blog/ugc-in-2026-whats-working-whats-stale-and-how-to-refresh-your-hook-library/" },
    bestFor: ["Food & beverage", "Apparel & beauty", "Health supplements"], cast: ["tenali", "alice", "sherlock"],
    camera: "Vertical first-try video, the character at a kitchen table, natural window light, handheld",
    beats: [
      { camera: "close-up, the product held near the lens", does: "inspects the product doubtfully", says: "honest, in-character scepticism" },
      { camera: "medium close-up", does: "tries it for the first time and does a real double-take", says: "a surprised, specific reaction" },
      { camera: "close-up, the product beside the face", does: "nods, won over", says: "the verdict, the brand name and the offer" }
    ]
  },
  {
    id: "luxury-hero", name: "Cinematic product hero", format: "pov", heat: "evergreen",
    tagline: "Slow, glossy and premium: the character presents your product like a luxury launch.",
    why: "Premium framing lifts perceived value; a character delivering it with a wink keeps it from feeling stiff.",
    seen: { month: "2026-10", source: "Higgsfield, Ads Studio (lifestyle and ingredient-story ads)", url: "https://higgsfield.ai/blog/6oQMuymwonLq0rmgXfPLPK" },
    bestFor: ["Apparel & beauty", "Food & beverage", "Travel"], cast: ["lupin", "eliza", "dracula"],
    camera: "Vertical cinematic commercial, polished low-key lighting with soft reflections, shallow depth of field, slow deliberate camera",
    sound: "A low cinematic hum, no room noise.",
    beats: [
      { camera: "slow dolly-in from a medium shot to a close-up, a soft rim light", does: "steps out of shadow into the light", says: "a hushed, grand one-line promise" },
      { camera: "slow arc around the character at chest height", does: "raises the product into the light and turns it slowly", says: "one sensory detail about the product" },
      { camera: "locked-off close-up, the product beside the face", does: "looks into the lens with a hint of a smile", says: "the brand name and the offer, delivered like a perfume ad" }
    ]
  },
  {
    id: "bullet-time", name: "Frozen moment orbit", format: "micro-drama", heat: "rising",
    tagline: "Time stops mid-chaos; the camera circles the character, the only one still moving, as they grab your product.",
    why: "An orbit around a frozen moment is pure spectacle in the first second, and it is a single continuous move our model handles well.",
    seen: { month: "2026-11", source: "Higgsfield viral presets (\"Bullet time\")", url: "https://higgsfield.ai/viral-presets" },
    bestFor: ["Food & beverage", "Apps & services", "Kids' products"], cast: ["wukong", "sherlock", "icarus"],
    camera: "Vertical frozen-time shot, everything around the character hangs motionless in mid-air, the camera moves in one slow continuous orbit, crisp light",
    beats: [
      { camera: "the orbit begins, a quarter-circle at eye level", does: "is the only thing moving in a frozen, chaotic everyday moment", says: "a cheeky line about stopping time for this" },
      { camera: "the orbit continues around the character", does: "plucks the product out of the frozen air", says: "the one benefit worth stopping time for" },
      { camera: "the orbit ends front-on in a close-up", does: "holds the product beside the face and snaps their fingers", says: "the brand name and the offer, as time restarts" }
    ]
  }
];

export const TREND = Object.fromEntries(TRENDS.map(t => [t.id, t]));

// ---- usage, per trend per day (IST day, like the funnel)
const KINDS = { trend_pick: "pick", render_start: "render", share_created: "share" };
const istDay = (t = Date.now()) => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10);
export function countTrend(id, step, t = Date.now()) {
  const kind = KINDS[step];
  if (!kind || !Object.hasOwn(TREND, id)) return false;
  const all = (store.get().stats.__trends ||= {});
  const day = (all[istDay(t)] ||= {});
  const row = (day[id] ||= {});
  row[kind] = (row[kind] || 0) + 1;
  // keep 60 days
  const cut = istDay(t - 60 * 864e5);
  for (const d of Object.keys(all)) if (d < cut) delete all[d];
  store.saveStats();
  memo = null;
  return true;
}
function usage(now) {
  const all = store.get().stats.__trends || {}, from = istDay(now - 29 * 864e5), out = {};
  for (const [d, ids] of Object.entries(all)) if (d >= from) for (const [id, r] of Object.entries(ids)) {
    const u = (out[id] ||= { picks: 0, renders: 0, shares: 0 });
    u.picks += r.pick || 0; u.renders += r.render || 0; u.shares += r.share || 0;
  }
  return out;
}

// ---- the score: 40% curated heat, 45% our own usage in the last 30 days, 15% how recently it was seen.
// Usage saturates at about 60 weighted events (pick 1, render 3, share 5), so real use can lift an evergreen
// format above a curated "hot" one; a few taps only nudge it.
const HEAT = { hot: 1, rising: 0.7, evergreen: 0.45 };
export function score(t, u = {}, now = Date.now()) {
  const weighted = (u.picks || 0) + 3 * (u.renders || 0) + 5 * (u.shares || 0);
  const use = Math.min(1, Math.log1p(weighted) / Math.log1p(60));
  const [y, m] = t.seen.month.split("-").map(Number), d = new Date(now);
  const ageMonths = Math.max(0, (d.getUTCFullYear() - y) * 12 + d.getUTCMonth() + 1 - m);
  const recent = Math.max(0, 1 - ageMonths / 12);
  return Math.round(100 * (0.40 * (HEAT[t.heat] ?? 0.45) + 0.45 * use + 0.15 * recent));
}
export function ranked(now = Date.now()) {
  const u = usage(now);
  return TRENDS.map((t, i) => ({ t, i, u: u[t.id] || { picks: 0, renders: 0, shares: 0 } }))
    .map(x => ({ ...x, s: score(x.t, x.u, now) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map(({ t, u, s }) => ({ id: t.id, name: t.name, tagline: t.tagline, why: t.why, heat: t.heat, seen: t.seen, bestFor: t.bestFor, cast: t.cast, format: t.format, poster: t.poster || null, beats: t.beats, score: s, usage: u }));
}

// The same for everyone, so browsers and the CDN may keep it for five minutes.
let memo = null;
function list({ req, res }) {
  if (!memo || Date.now() - memo.at > 60e3) memo = { at: Date.now(), body: { updated: new Date().toISOString(), trends: ranked() } };
  const etag = 'W/"t' + memo.at.toString(36) + '"';
  const head = { "cache-control": "public, max-age=300, stale-while-revalidate=1800", etag };
  if (req.headers["if-none-match"] === etag) { res.writeHead(304, head); return res.end(); }
  return send(res, 200, memo.body, head);
}

export const routes = [["GET", "/api/trends", list]];
