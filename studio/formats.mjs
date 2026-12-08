// The format board: what a growth team can make this week, picked by us so they never write a prompt.
//
// Two kinds of format sit on one board:
//   "edit"    an organic trend edit for the brand's own feed. No dialogue: cinematic shots of a character,
//             cut on the beat of a named audio that the brand adds in the app when it posts, ending on a
//             card. Rendered as `shots` clips and assembled by edit.mjs to the audio's beat grid.
//   "series"  an edit that is one episode of a numbered series ("Desi Dracula, Part 2"). Each brand keeps
//             its own episode count per series and character.
//   "ad"      a measured ad: a character speaks to camera and a plain version is made with it, so the lift
//             can be tested. These come from the Trending catalogue (trends.mjs) and open the ad studio.
//
// Every edit format names the art styles it suits (`styles`); a character whose licensed art is in
// another style is not offered for it, because the clips keep the art's style. `fits` are characters we
// have seen work. `from`/`until` keep the board current: an expired format leaves the board on its own,
// and evergreen formats keep it from ever being empty if nobody updates it.
//
// The audio is never in the file we deliver. `audio.name` is the trending sound to pick in the app,
// `startAt` the second to start it from, `bpm` the tempo the cut follows. When `name` is null, any
// trending sound near that tempo works and the page says so.
//   GET /api/board    this week's formats, newest first, then the ads from Trending
import { send } from "./http.mjs";
import { ranked } from "./trends.mjs";

export const EDITS = [
  {
    id: "love-song-edit", kind: "edit", name: "Brooding legend × a love song",
    tagline: "A grim, heroic character cut in slow motion to a tender old love song, played completely straight.",
    why: "The mismatch is the joke and the hook. The audience already knows the song from the Batman edits, and watches the loop twice to catch the cuts.",
    look: "cinematic film, long telephoto lens, shallow depth of field, slow heavy camera, deep red-black shadows, ember-orange firelight against cold moonlit blue, drifting fog and sparks, serious brooding mood",
    styles: ["cinematic", "romance"], fits: ["sherlock", "moriarty", "jekyll", "sherekhan", "merlin", "devdas", "kabuliwala"],
    bestFor: ["Food & beverage", "Apparel & beauty", "Travel"],
    audio: { name: "Sajan Sajan (the Batman edit sound)", bpm: 81, startAt: 8, note: "Search the sound by name in Instagram or YouTube Shorts and start it at 0:08 so the cuts land." },
    shots: [
      { beats: 8, camera: "extreme close-up over the shoulder, firelight on one side and cold blue on the other", does: "{C} turns slowly toward the lens, eyes lifting, as if {he} heard {his} name" },
      { beats: 8, camera: "low angle from behind, slow motion", does: "{C} walks away from camera through fog and floating embers, coat or cape dragging" },
      { beats: 8, camera: "side profile silhouette against a tall fire, slow motion", does: "{C} walks past the fire without looking at it" },
      { beats: 4, camera: "wide shot, the figure small in the frame", does: "{C} stops in front of the one place {he} always comes back to and looks up" },
      { beats: 4, camera: "tight close-up on the eyes, slow push-in", does: "{C} looks up, tired and certain" },
      { beats: 8, camera: "macro close-up in warm light, very shallow focus", does: "a hand closes gently around {P}", product: true },
      { beats: 12, camera: "front medium shot, slow motion", does: "{C} walks toward camera holding {P} close to {his} chest", product: true },
      { beats: 12, camera: "close-up in cold moonlight", does: "{C} closes {his} eyes, exhales, then turns and walks back the way {he} came" }
    ],
    endCard: ["Some things you keep coming back to.", "{brand}"],
    caption: "Always comes back. 🔁 Which legend should we cast next?", tags: ["edit", "slowmo", "lovesong"],
    seconds: 47, from: "2026-11-16", until: "2026-12-21", preview: { video: "formats/vb-loop.mp4", poster: "formats/vb-poster.jpg", credit: "Made with this format: Vikram × Betaal" }
  },
  {
    id: "desi-legend", kind: "series", name: "Desi {name}", title: "The desi legend series", episodeName: "Desi {name}, Part {n}",
    tagline: "A famous character relocated to an Indian village and filmed like a serious drama. Nobody acknowledges the joke.",
    why: "Desi Batman reached 700K views in a week with this exact device. A numbered series gives people a reason to follow and ask for the next part.",
    look: "realist Indian village drama, long lens, handheld, shallow focus, mud lanes and brick walls, monsoon grey light, earthy desaturated grade, dust in the air",
    styles: ["cinematic", "romance"], fits: ["sherlock", "robinhood", "jekyll", "merlin", "midas", "birbal", "kabuliwala"],
    bestFor: ["Food & beverage", "Apps & services", "Fintech & payments", "Travel"],
    audio: { name: null, bpm: 90, startAt: 0, note: "Pick a tense desi folk or dhol track near 90 BPM." },
    shots: [
      { beats: 8, camera: "long lens close-up, very shallow focus", does: "{C} stands in a village lane, villagers blurred behind, staring straight ahead" },
      { beats: 8, camera: "back view, handheld, following", does: "{C} walks down a muddy lane between brick houses while a buffalo passes" },
      { beats: 6, camera: "medium shot through a doorway", does: "an old woman offers {C} a steel glass of chai and {he} takes it very seriously" },
      { beats: 6, camera: "macro close-up", does: "{P} on a wooden charpai in morning light", product: true },
      { beats: 8, camera: "medium close-up, slow push-in", does: "{C} studies {P} with total gravity", product: true },
      { beats: 8, camera: "wide shot, children watching from a wall", does: "{C} walks away into the dusk holding {P}", product: true }
    ],
    endCard: ["{episode}", "{brand}"],
    caption: "Desi version hits different. Part {n}. Who should we bring to the village next?", tags: ["series", "desi", "cinematic"],
    seconds: 32, from: "2026-11-16", until: "2027-01-31"
  },
  {
    id: "the-entrance", kind: "edit", name: "The entrance",
    tagline: "A hero walk-in that ramps into slow motion on the drop, and the product is what they walked in for.",
    why: "Speed ramps on a beat drop are the most rewatched moment in edit culture, and the product gets the hero shot.",
    look: "heroic cinematic music-video edit, low angles, backlight and lens flare, wind in clothes, high contrast, speed-ramped motion",
    styles: null, fits: ["sherlock", "wukong", "robinhood", "aladdin", "sinbad", "queenhearts", "hook"],
    bestFor: ["Apparel & beauty", "Food & beverage", "Apps & services"],
    audio: { name: null, bpm: 120, startAt: 0, note: "Pick any trending phonk or dhol drop near 120 BPM; start it 2 beats before the drop." },
    shots: [
      { beats: 4, camera: "very low angle, backlit doorway", does: "{C} steps into silhouette in a doorway, smoke rolling past" },
      { beats: 4, camera: "close-up on the feet, slow motion", does: "{C} takes one heavy step forward" },
      { beats: 8, camera: "medium shot, the camera tracking backwards", does: "{C} walks toward camera with total confidence" },
      { beats: 8, camera: "hero close-up, lens flare, slow motion", does: "{C} raises {P} into the light", product: true },
      { beats: 8, camera: "orbiting medium shot", does: "{C} holds {P} and gives the lens one knowing look", product: true }
    ],
    endCard: ["{brand}", "Made for an entrance."],
    caption: "Main character energy. Which legend walks in next?", tags: ["edit", "speedramp", "entrance"],
    seconds: 16, evergreen: true
  },
  {
    id: "time-traveller", kind: "edit", name: "{name} lands in 2026", title: "A legend lands in 2026",
    tagline: "A character from another century wakes up in a modern Indian city. Everything confuses them except one thing.",
    why: "Fish-out-of-water reactions travel across languages, and the product is the one thing that makes sense, so it is the punchline.",
    look: "cinematic city edit, busy modern Indian street, neon signs and traffic, handheld, quick reaction close-ups, warm evening light",
    styles: null, fits: ["sherlock", "dracula", "quixote", "fogg", "gulliver", "tenali", "birbal", "midas"],
    bestFor: ["Food & beverage", "Apps & services", "Fintech & payments", "Travel"],
    audio: { name: null, bpm: 100, startAt: 0, note: "Pick a comic trending sound near 100 BPM." },
    shots: [
      { beats: 4, camera: "close-up, eyes snapping open", does: "{C} wakes up on a busy modern Indian street, startled" },
      { beats: 4, camera: "point-of-view whip pan", does: "auto-rickshaws, scooters and neon signs rush past {C}" },
      { beats: 4, camera: "medium close-up", does: "{C} stares at a teenager's phone screen in disbelief" },
      { beats: 4, camera: "medium shot", does: "{C} flinches as a delivery scooter honks right behind {him}" },
      { beats: 8, camera: "close-up, the noise falling away, warm light", does: "{C} picks up {P} and finally relaxes", product: true },
      { beats: 8, camera: "medium shot, slow push-in", does: "{C} holds {P} up to the lens, satisfied", product: true }
    ],
    endCard: ["Some things just make sense.", "{brand}"],
    caption: "Asleep for 130 years and this is the only thing that made sense 😭", tags: ["edit", "timetravel", "comedy"],
    seconds: 20, evergreen: true
  },
  {
    id: "the-riddle", kind: "edit", name: "The riddle",
    tagline: "The character asks the viewer a riddle about the product's world and leaves the answer for the comments.",
    why: "A question on the last frame turns viewers into commenters, and comments are what push a post to more people.",
    look: "moody cinematic edit, candlelight and deep shadow, slow camera, mysterious atmosphere",
    styles: null, fits: ["sherlock", "birbal", "tenali", "merlin", "madhatter", "witches", "nasruddin"],
    bestFor: ["Food & beverage", "Edtech", "Fintech & payments", "Apps & services"],
    audio: { name: null, bpm: 76, startAt: 0, note: "Pick a slow, mysterious trending sound near 76 BPM." },
    shots: [
      { beats: 4, camera: "candlelit close-up, slow push-in", does: "{C} leans toward the lens as if about to share a secret" },
      { beats: 4, camera: "macro close-up", does: "{C}'s hand turns over an old card on a wooden table" },
      { beats: 8, camera: "medium shot, shadows moving", does: "{C} paces slowly around {P} on the table", product: true },
      { beats: 4, camera: "close-up on the eyes", does: "{C} raises one eyebrow, waiting" },
      { beats: 8, camera: "medium close-up", does: "{C} taps {P} twice and smiles", product: true }
    ],
    endCard: ["{riddle}", "Answer in the comments."],
    caption: "Only 1 in 10 get this. Answer below 👇", tags: ["riddle", "comments", "mystery"],
    seconds: 18, evergreen: true, needsRiddle: true
  }
];
export const EDIT = Object.fromEntries(EDITS.map(e => [e.id, e]));

// Monday of this week in India, as YYYY-MM-DD.
export function weekOf(ms = Date.now()) {
  const d = new Date(ms + 5.5 * 3600e3);
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
}
const day = (ms = Date.now()) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);
export function isLive(f, now = Date.now()) {
  const today = day(now);
  if (f.until && today >= f.until) return !!f.evergreen;
  if (f.from && today < f.from) return false;
  return true;
}
export const beatsOf = f => f.shots.reduce((n, s) => n + s.beats, 0);
export const secondsOf = f => Math.round(beatsOf(f) * 60 / f.audio.bpm + 3);

// What the page needs about one edit format.
export function publicEdit(f, now = Date.now()) {
  const isNew = !!f.from && (now - Date.parse(f.from + "T00:00:00+05:30")) < 8 * 86400e3 && day(now) >= f.from;
  return { id: f.id, kind: f.kind, name: f.name, title: f.title || f.name, episodeName: f.episodeName || "", tagline: f.tagline, why: f.why, styles: f.styles, fits: f.fits, bestFor: f.bestFor,
    audio: f.audio, shots: f.shots.length, seconds: secondsOf(f), caption: f.caption, tags: f.tags, preview: f.preview || null, isNew, until: f.evergreen ? null : f.until || null, needsRiddle: !!f.needsRiddle };
}

export function board(now = Date.now()) {
  const edits = EDITS.filter(f => isLive(f, now)).map(f => publicEdit(f, now)).sort((a, b) => Number(b.isNew) - Number(a.isNew));
  const ads = ranked(now).slice(0, 6).map(t => ({ id: "ad:" + t.id, kind: "ad", trend: t.id, name: t.name, tagline: t.tagline, why: t.why, fits: t.cast || [], bestFor: t.bestFor || [], heat: t.heat || "", shots: (t.beats || []).length, seconds: 15 }));
  return { week: weekOf(now), items: [...edits, ...ads] };
}

export const routes = [["GET", "/api/board", ({ res }) => send(res, 200, board(), { "cache-control": "public, max-age=300" })]];
