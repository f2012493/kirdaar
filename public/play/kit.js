/* Kirdaar Play kit: what every game shares, so each one feels finished.
   Load it with <script src="/play/kit.js"></script> in a page whose <html data-game="<id>"> names the game.
     Kit.sfx(name, pitch)      a recorded sound (synth fallback): tap good bad coin perfect combo whoosh win lose land pop
     Kit.music(mood)           background loop: calm upbeat adventure tense race quirky; null stops. Starts by itself on
                               Kit.count("start") with this game's mood (MOOD below), ducks under the end screen.
     Kit.buzz(ms)              vibration on phones that allow it
     Kit.count(step)           counts game_<step> for this game (start, over, level, share, break)
     Kit.best(score, key)      -> {best, isNew}: the player's best on this device
     Kit.get(k, d) / Kit.set(k, v)   per-game storage that never throws
     Kit.share({text, url})    the system share sheet, else WhatsApp
     Kit.end({...})            the shared end screen (see below)
     Kit.breakpoint(kind)      a natural pause (between levels, before a continue). Today it only counts; this is
                               where an advertiser's break or a paid continue goes later.
     Kit.fit(canvas)           sizes a full-screen canvas for the device's pixel ratio; returns {W, H, ctx}
     Kit.hud(title)            the top bar: back to games, the title, a mute button
     Kit.recipe()              -> Promise of the creator recipe for ?r=<id> (docs/recipe.md), or null for our original
     Kit.recipeId              that id, or null
     Kit.daily()               -> {on, day, n, seed}: today's challenge (?daily=1) or a friend's (?daily=YYYY-MM-DD); seed your level with it
     Kit.dailyBest(day, score) -> {best, isNew} for that day's challenge;  Kit.dailyUrl(day) the link that opens it
     Kit.ab(name)              -> "a"|"b": this device's arm of a one-change test; counts are reported per arm
     Kit.playtest / Kit.mark(name, n)   ?pt=<tester> records a playtest trace (scripts/playtest-report.mjs); mark adds a measurement
     Kit.card(opts) / Kit.shareScore({text, url, card})   a picture of the score, shared with the link
     Kit.feedback()            the suggestion box (also on every end screen): what should we add? -> POST /api/play/feedback
     Kit.runEnd()              a run finished without Kit.count("over") or Kit.end (a win): leaving now is not a quit
   Leaving the page in the middle of a run counts "quit" with t = seconds into that run, so we see where players give up.
   Starting a run also notes this game as the device's last played (castly_last) for the home page's "Continue playing".
     Counting also sends a random device id (no personal data) so return rates and the share loop can be measured.
   Every game also: counts start and over, keeps a best score, ends with "Challenge a friend", restarts in one tap. */
(function(){
"use strict";
const GAME = document.documentElement.dataset.game || "game";
const K = {};
K.game = GAME;
K.get = (k, d) => { try { const v = localStorage.getItem("castly_" + GAME + "_" + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
K.set = (k, v) => { try { localStorage.setItem("castly_" + GAME + "_" + k, JSON.stringify(v)); } catch {} };
// A creator's recipe (docs/recipe.md): ?r=<id> on the page. Plays of a recipe count against it, for the creator's earnings.
const RID = (() => { try { const r = new URLSearchParams(location.search).get("r"); return /^[a-z0-9]{6,16}$/.test(r || "") ? r : null; } catch { return null; } })();
K.recipeId = RID;
let recipeP = null;
K.recipe = () => recipeP ||= (RID ? fetch("/api/recipes/" + RID).then(r => r.ok ? r.json() : null).then(j => j?.recipe || null).catch(() => null) : Promise.resolve(null));
/* ---------- counting. A device is a random id this browser made: no name, no cookie, no IP kept.
   It lets us see whether players come back, where they drop, and whether a share brings a new player. */
const store = (() => { try { const t = "castly_t"; localStorage.setItem(t, "1"); localStorage.removeItem(t); return localStorage; } catch { return null; } })();
const DID = (() => { try { let d = store?.getItem("castly_did"); if (!/^[a-z0-9]{12}$/.test(d || "")) { const a = new Uint8Array(12); crypto.getRandomValues(a); d = [...a].map(x => "abcdefghijklmnopqrstuvwxyz0123456789"[x % 36]).join(""); store?.setItem("castly_did", d); } return d; } catch { return null; } })();
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const FROM_SHARE = (() => { try { return new URLSearchParams(location.search).get("s") === "1"; } catch { return false; } })();
function firstToday(step){
  try { const k = "castly_u", day = today(); let o = JSON.parse(store?.getItem(k) || "{}"); if (o.day !== day) o = { day, s: {} };
    const key = GAME + ":" + step; if (o.s[key]) return false; o.s[key] = 1; store?.setItem(k, JSON.stringify(o)); return true; } catch { return false; }
}
let started = 0, overs = 0, EXP = "", runAt = 0;
// The home page's "Continue playing" and play counts: this device only, never sent anywhere.
function noteLast(){ try { const p = JSON.parse(store?.getItem("castly_plays") || "{}"); p[GAME] = (p[GAME] || 0) + 1; store?.setItem("castly_plays", JSON.stringify(p));
  const lp = JSON.parse(store?.getItem("castly_lastplay") || "{}"); lp[GAME] = Date.now(); store?.setItem("castly_lastplay", JSON.stringify(lp)); store?.setItem("castly_last", JSON.stringify({ g: GAME, at: Date.now() })); } catch {} }
// Leaving mid-run is a quit: counted once, with how far into the run it happened.
function quitCheck(){ if (!runAt) return; const t = Math.round((Date.now() - runAt) / 1000); runAt = 0; if (t >= 1) K.count("quit", { t }); }
K.count = (step, extra = {}) => {
  ptAdd("c", step);
  if (step === "start") { if (overs > 0) K.count("retry"); started++; runAt = Date.now(); noteLast(); loadRec(); if (musWant === null || musLevel < 1) K.music(musWant || undefined); }
  if (step === "over") { overs++; runAt = 0; }
  try { fetch("/api/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ e: "game_" + step, g: GAME, ...(RID ? { r: RID } : {}), ...(DID ? { d: DID, u: firstToday(step) ? 1 : 0 } : {}), ...(FROM_SHARE ? { src: "share" } : {}), ...(EXP ? { x: EXP } : {}), ...extra }), keepalive: true }).catch(() => {}); } catch {}
};
K.deviceId = DID;

/* ---------- battery saver: draw at 1x instead of the screen's 2x or 3x (a quarter of the pixels or fewer), so older phones
   stay smooth and cool. Every game reads devicePixelRatio when it sizes its canvas, so one switch covers all of them;
   a resize event makes a running game resize at once. Kept on this device ("castly_saver"). */
const DPR_DESC = Object.getOwnPropertyDescriptor(window, "devicePixelRatio") || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(window), "devicePixelRatio");
K.saver = (() => { try { return store?.getItem("castly_saver") === "1"; } catch { return false; } })();
function applySaver(){
  try {
    if (K.saver) Object.defineProperty(window, "devicePixelRatio", { configurable: true, enumerable: true, get: () => 1 });
    else if (DPR_DESC) Object.defineProperty(window, "devicePixelRatio", DPR_DESC);
  } catch {}
}
applySaver();
K.setSaver = on => { K.saver = !!on; try { store?.setItem("castly_saver", on ? "1" : "0"); } catch {} applySaver(); dispatchEvent(new Event("resize")); };
/* ---------- playtest recorder: on only with ?pt=<tester code> (an invite link). It records what a watcher with a stopwatch
   would: taps and keys (position as a share of the screen), the game's counts and sounds, each run's score, and when the
   tab was hidden, all timed from page load. No name, no text typed, no IP kept; the device is the same random id as above.
   The trace goes to /api/playtest every 10 s and when the page is left, so scripts/playtest-report.mjs can build the table. */
const PT = (() => { try { const v = new URLSearchParams(location.search).get("pt"); return /^[a-z0-9]{2,12}$/.test(v || "") ? v : null; } catch { return null; } })();
K.playtest = PT;
const ptLog = [], PT_MAX = 1500, SID = Math.random().toString(36).slice(2, 10);
const ptAdd = (...e) => { if (PT && ptLog.length < PT_MAX) ptLog.push([Math.round(performance.now()), ...e]); };
let ptSent = 0;
function ptFlush(final){
  if (!PT || (ptLog.length === ptSent && !final)) return;
  ptSent = ptLog.length;
  const body = JSON.stringify({ pt: PT, g: GAME, sid: SID, d: DID, x: EXP, w: innerWidth, h: innerHeight, touch: (navigator.maxTouchPoints || 0) > 0, mobile: /Mobi|Android|iPhone|iPad/.test(navigator.userAgent || ""), ev: ptLog });
  try { if (final && navigator.sendBeacon) navigator.sendBeacon("/api/playtest", new Blob([body], { type: "application/json" })); else fetch("/api/playtest", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {}); } catch {}
}
// Kit.mark(name, number): a game's own measurement for the playtest trace (Tower: each drop's timing error in ms).
K.mark = (name, v) => { if (PT && /^[a-z]{1,12}$/.test(name) && Number.isFinite(+v)) ptAdd("m", name, Math.round(+v)); };
if (PT) {
  const pos = e => [Math.round(1000 * e.clientX / Math.max(1, innerWidth)), Math.round(1000 * e.clientY / Math.max(1, innerHeight))];
  addEventListener("pointerdown", e => ptAdd("dn", ...pos(e)), true);
  addEventListener("pointerup", e => ptAdd("up", ...pos(e)), true);
  addEventListener("keydown", e => { if (!e.repeat) ptAdd("key"); }, true);
  document.addEventListener("visibilitychange", () => { ptAdd(document.visibilityState === "hidden" ? "hide" : "show"); if (document.visibilityState === "hidden") ptFlush(true); });
  addEventListener("pagehide", () => { ptAdd("leave"); ptFlush(true); });
  setInterval(() => ptFlush(false), 10000);
  ptAdd("boot");
}
// Play time: seconds the page was visible after the first start, sent when the player leaves or hides the tab.
let visSince = document.visibilityState === "visible" ? Date.now() : 0, played = 0;
function flushTime(){ if (visSince) { played += (Date.now() - visSince) / 1000; visSince = 0; } if (started && played >= 3) { K.count("time", { t: Math.round(played) }); played = 0; } }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushTime(); else visSince = Date.now(); });
addEventListener("pagehide", flushTime);
addEventListener("pagehide", quitCheck);
document.addEventListener("click", e => { if (e.target.closest?.('a[href="/play/"]')) quitCheck(); }, true);
K.runEnd = () => { runAt = 0; };
setTimeout(() => { K.count("load"); if (FROM_SHARE) K.count("arrive"); }, 0);

/* ---------- the daily challenge: the same seeded level for everyone today, so scores compare.
   Kit.daily() -> {on, day, n, seed}. On when the page has ?daily=1 (today) or ?daily=YYYY-MM-DD (a friend's challenge). */
const hash = s => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
/* ---------- one A/B test per page. Kit.ab(name) -> "a" or "b", fixed per device (a hash of its random id), and every count
   after it carries x: "<name>-<arm>" so play-metrics reports the game once per arm. Call it before the first frame, so the
   load is counted in the arm too. No device id (storage blocked) means "a", the control. */
K.ab = (name, arms = ["a", "b"]) => {
  if (!/^[a-z0-9]{1,10}$/.test(name) || !arms.every(a => /^[a-z]$/.test(a))) return arms[0];
  const arm = DID && !/[?&]ab=/.test(location.search) ? arms[hash(DID + ":" + name) % arms.length] : (new URLSearchParams(location.search).get("ab") || arms[0]);
  const a = arms.includes(arm) ? arm : arms[0];
  EXP = name + "-" + a; K.arm = a; return a;
};
K.today = today;
K.dailyFor = day => ({ on: true, day, n: Math.max(1, Math.round((Date.parse(day) - Date.parse("2026-11-30")) / 864e5) + 1), seed: hash(GAME + ":" + day) % 2147483646 + 1 });
K.daily = () => {
  let q = null; try { q = new URLSearchParams(location.search).get("daily"); } catch {}
  if (q === "1") return K.dailyFor(today());
  if (/^\d{4}-\d{2}-\d{2}$/.test(q || "") && q <= today() && q >= "2026-11-01") return K.dailyFor(q);
  return { on: false, day: today(), n: 0, seed: 0 };
};
// Today's best in the daily, per device; recording it returns {best, isNew}.
K.dailyBest = (day, score) => { const k = "daily_" + day, b = K.get(k, 0); if (score != null && score > b) { K.set(k, score); return { best: score, isNew: true }; } return { best: b, isNew: false }; };
K.dailyUrl = (day = today()) => location.origin + location.pathname + "?daily=" + day + "&s=1";
K.buzz = ms => { try { if (!K.muted) navigator.vibrate?.(ms); } catch {} };
K.best = (score, key = "best") => { const b = K.get(key, 0); if (score > b) { K.set(key, score); return { best: score, isNew: b > 0 }; } return { best: b, isNew: false }; };

/* ---------- sound: recorded effects and music in /audio/ (CC0 or public domain; sources in /audio/CREDITS.txt).
   The tiny synths below are the fallback: they play until a file has loaded, or if it never does. */
let ac = null;
K.muted = (() => { try { return localStorage.getItem("castly_muted") === "1"; } catch { return false; } })();
K.musicOn = (() => { try { return localStorage.getItem("castly_music") !== "0"; } catch { return true; } })();
function ctx(){ if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } } if (ac.state === "suspended") ac.resume().catch(() => {}); return ac; }
function tone(f0, f1, dur, type = "sine", vol = .18, delay = 0){
  const a = ctx(); if (!a || K.muted) return;
  const t = a.currentTime + delay, o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + .01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + .02);
}
function noise(dur, vol = .2, hp = 800){
  const a = ctx(); if (!a || K.muted) return;
  const n = a.createBufferSource(), b = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const f = a.createBiquadFilter(); f.type = "highpass"; f.frequency.value = hp;
  const g = a.createGain(); g.gain.value = vol; n.buffer = b; n.connect(f).connect(g).connect(a.destination); n.start();
}
const SFX = {
  tap: p => tone(520 * p, 380 * p, .07, "triangle", .12),
  good: p => { tone(660 * p, 990 * p, .12, "triangle", .16); tone(990 * p, 1320 * p, .1, "sine", .08, .05); },
  bad: p => { tone(220 * p, 90 * p, .25, "sawtooth", .12); noise(.12, .08, 300); },
  coin: p => { tone(988 * p, 988 * p, .06, "square", .07); tone(1319 * p, 1319 * p, .12, "square", .07, .06); },
  perfect: p => { [0, .07, .14].forEach((d, i) => tone([784, 988, 1175][i] * p, [784, 988, 1175][i] * p * 1.01, .14, "triangle", .14, d)); },
  combo: p => tone(600 * p, 1200 * p, .16, "triangle", .14),
  whoosh: () => noise(.25, .12, 1500),
  land: p => { tone(160 * p, 60 * p, .14, "sine", .25); noise(.06, .06, 500); },
  pop: p => tone(900 * p, 300 * p, .08, "sine", .14),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, f, .22, "triangle", .15, i * .11)),
  lose: () => [392, 330, 262, 196].forEach((f, i) => tone(f, f * .97, .28, "sawtooth", .08, i * .14))
};
const AUD = "/audio/", REC = {}; // name -> AudioBuffer once decoded
let recAsked = false, lastRec = {};
function decode(a, ab){ return new Promise((ok, no) => { const p = a.decodeAudioData(ab, ok, no); if (p && p.then) p.then(ok, no); }); }
function loadRec(){
  if (recAsked) return; const a = ctx(); if (!a) return; recAsked = true;
  for (const n of Object.keys(SFX)) fetch(AUD + "sfx/" + n + ".mp3").then(r => r.ok ? r.arrayBuffer() : Promise.reject()).then(ab => decode(a, ab)).then(b => { REC[n] = b; }).catch(() => {});
}
K.sfx = (name, pitch = 1) => {
  ptAdd("s", name);
  try {
    if (K.muted) return;
    const b = REC[name], a = b && ctx();
    if (!a) { SFX[name]?.(pitch); return; }
    const now = a.currentTime; if (now - (lastRec[name] || 0) < .03) return; lastRec[name] = now; // a burst of the same sound plays once
    const src = a.createBufferSource(), g = a.createGain();
    src.buffer = b; src.playbackRate.value = Math.max(.5, Math.min(2, pitch)); g.gain.value = .6;
    src.connect(g).connect(a.destination); src.start();
  } catch {}
};

// Music: one looping track per game, streamed through Web Audio so its volume works on iPhones too.
const MOOD = { run: "upbeat", heist: "tense", defence: "adventure", obby: "upbeat", fishing: "calm", tycoon: "quirky", rally: "race",
  shop: "quirky", penalty: "upbeat", swing: "adventure", chase: "tense", lamp: "adventure", tower: "calm", merge: "calm", sort: "calm",
  bridge: "race", archer: "adventure", bubble: "upbeat", blocks: "calm", carrom: "calm", fill: "quirky",
  potion: "calm", croquet: "quirky", porridge: "quirky", nose: "adventure", swarm: "tense" };
const MUS_VOL = .45;
let mus = null, musGain = null, musMood = null, musWant = null, musLevel = 1;
function musRamp(v, sec){ if (!musGain || !ac) return; const t = ac.currentTime; musGain.gain.cancelScheduledValues(t); musGain.gain.setValueAtTime(musGain.gain.value, t); musGain.gain.linearRampToValueAtTime(v, t + sec); }
function musSync(){
  const on = musWant && K.musicOn && !K.muted && document.visibilityState !== "hidden";
  if (!on) { if (mus && !mus.paused) { musRamp(0, .25); setTimeout(() => { if (!(musWant && K.musicOn && !K.muted && document.visibilityState !== "hidden")) mus?.pause(); }, 280); } return; }
  const a = ctx(); if (!a) return;
  if (musMood !== musWant) {
    try { mus?.pause(); } catch {}
    mus = new Audio(AUD + "music/" + musWant + ".mp3"); mus.loop = true; mus.preload = "auto"; mus.crossOrigin = "anonymous";
    musGain = a.createGain(); musGain.gain.value = 0;
    try { a.createMediaElementSource(mus).connect(musGain).connect(a.destination); } catch { musGain = null; mus.volume = .4; }
    musMood = musWant;
  }
  const p = mus.play(); if (p && p.catch) p.catch(() => {});
  musRamp(MUS_VOL * musLevel, 1.2);
}
K._audio = () => ({ rec: Object.keys(REC).length, mood: musMood, want: musWant, muted: K.muted, playing: !!(mus && !mus.paused) }); // for the test gate
K.music = mood => { musWant = mood === undefined ? (MOOD[GAME] || null) : mood; musLevel = 1; musSync(); };
document.addEventListener("visibilitychange", musSync);
addEventListener("pointerdown", () => { if (musWant && mus && mus.paused) musSync(); }, true); // a run that began off a timer starts its music on the next touch
K.toggleMute = () => { K.muted = !K.muted; try { localStorage.setItem("castly_muted", K.muted ? "1" : "0"); } catch {} const b = document.getElementById("kMute"); if (b) b.textContent = K.muted ? "🔇" : "🔊"; musSync(); };
K.setMusic = on => { K.musicOn = !!on; try { localStorage.setItem("castly_music", on ? "1" : "0"); } catch {} musSync(); };

/* ---------- canvas */
K.fit = cv => {
  const c = cv.getContext("2d"), s = { W: 0, H: 0, ctx: c, dpr: 1 };
  const resize = () => { s.dpr = Math.min(2, devicePixelRatio || 1); s.W = innerWidth; s.H = innerHeight; cv.width = s.W * s.dpr; cv.height = s.H * s.dpr; c.setTransform(s.dpr, 0, 0, s.dpr, 0, 0); };
  addEventListener("resize", resize); resize(); return s;
};

/* ---------- shared look: top bar, end screen */
const css = `.k-hud{position:fixed;top:calc(10px + env(safe-area-inset-top));left:12px;right:12px;display:flex;justify-content:space-between;align-items:center;gap:8px;pointer-events:none;z-index:5;font:800 14px system-ui,sans-serif;color:#f6efe2;text-shadow:0 2px 8px #000}
.k-hud a,.k-hud button{pointer-events:auto;color:#f6efe2;text-decoration:none;background:rgba(0,0,0,.45);border:0;padding:7px 12px;border-radius:999px;font:inherit;cursor:pointer}
.k-hud .t{background:rgba(0,0,0,.45);padding:7px 12px;border-radius:999px}
.k-ov{position:fixed;inset:0;z-index:9;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center;background:radial-gradient(circle at 50% 35%,rgba(12,14,22,.6),rgba(12,14,22,.95) 70%);color:#f6efe2;font-family:system-ui,sans-serif;animation:kIn .25s ease-out}
@keyframes kIn{from{opacity:0;transform:scale(.97)}}
.k-ov h2{font:900 40px/1.05 ui-serif,Georgia,serif;margin:0;text-shadow:0 4px 30px #000}
.k-ov .k-big{font:900 66px/1 ui-serif,Georgia,serif;color:#f2b33d}
.k-ov .k-sub{font-size:15px;color:#d9cdb8;max-width:32ch;margin:0}
.k-ov .k-best{font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:#9e927d}
.k-ov .k-new{color:#7dffa8}
.k-ov img{width:88px;height:88px;border-radius:50%;border:3px solid #f2b33d;object-fit:cover}
.k-btn{border:0;border-radius:999px;padding:16px 28px;font:800 17px system-ui,sans-serif;background:#f2b33d;color:#1b1408;min-width:220px;cursor:pointer}
.k-btn.k-g{background:transparent;border:1px solid #5a5040;color:#f6efe2;min-width:0;padding:12px 18px;font-size:15px}
.k-row{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
.k-fb{background:none;border:0;color:#d9cdb8;font:600 14px system-ui,sans-serif;text-decoration:underline;text-underline-offset:3px;cursor:pointer;padding:8px}
.k-sheet{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:flex-end;justify-content:center;background:rgba(8,7,6,.6)}
.k-sheet form{width:min(520px,100%);background:#1c1916;border:1px solid #3a332b;border-radius:20px 20px 0 0;padding:20px 18px calc(18px + env(safe-area-inset-bottom));display:grid;gap:12px;color:#f6efe2;font:15px/1.45 system-ui,sans-serif;animation:kUp .2s ease-out}
@keyframes kUp{from{transform:translateY(30px)}}
.k-sheet h3{margin:0;font:800 22px/1.2 ui-serif,Georgia,serif}.k-sheet p{margin:0;color:#b5a993;font-size:14px}
.k-sheet textarea{font:inherit;color:inherit;background:#12100e;border:1px solid #3a332b;border-radius:12px;padding:12px;min-height:96px;resize:vertical}
.k-sheet .k-chips{display:flex;gap:8px;flex-wrap:wrap}.k-sheet .k-chips button{border:1px solid #3a332b;background:transparent;color:#f6efe2;border-radius:999px;padding:7px 12px;font:600 13px system-ui,sans-serif;cursor:pointer}
.k-hud .k-r{display:flex;gap:6px}
.k-set{display:grid;gap:6px}.k-set b{font-size:14px}.k-set .k-chips button[aria-pressed=true]{background:#f6efe2;color:#12100e;border-color:#f6efe2}
.k-sheet .k-msg{font-size:14px;min-height:1em}.k-sheet .k-hp{position:absolute;left:-9999px}`;
const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

K.hud = title => {
  const d = document.createElement("div"); d.className = "k-hud";
  d.innerHTML = `<a href="/play/">← Games</a><span class="t" id="kTitle">${title || ""}</span><span class="k-r"><button id="kSet" aria-label="Settings">⚙</button><button id="kMute" aria-label="Sound on or off">${K.muted ? "🔇" : "🔊"}</button></span>`;
  document.body.appendChild(d);
  // A tap on these buttons must not also count as a tap in the game underneath.
  for (const id of ["kSet", "kMute"]) for (const ev of ["pointerdown", "mousedown", "touchstart"]) document.getElementById(id).addEventListener(ev, e => e.stopPropagation(), { passive: true });
  document.getElementById("kMute").addEventListener("click", e => { e.stopPropagation(); K.toggleMute(); });
  document.getElementById("kSet").addEventListener("click", e => { e.stopPropagation(); K.settings(); });
  return { set: t => { document.getElementById("kTitle").textContent = t; } };
};

// opts: {title, big, sub, face, best:{best,isNew,label}, primary:{label, fn}, retry:fn, shareText, shareUrl,
//        daily: Kit.daily() when it was today's challenge, card: Kit.card options (default: a card of `big`), gameTitle}
K.end = opts => {
  ptAdd("end", opts.big ?? null); ptFlush(false); runAt = 0; if (musWant) { musLevel = .4; musRamp(MUS_VOL * musLevel, .6); }
  document.querySelector(".k-ov")?.remove();
  const o = document.createElement("div"); o.className = "k-ov";
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  o.innerHTML = `${opts.face ? `<img src="${esc(opts.face)}" alt="">` : ""}${opts.daily ? `<div class="k-best">Daily challenge #${esc(opts.daily.n)}</div>` : ""}<h2>${esc(opts.title)}</h2>${opts.big != null ? `<div class="k-big">${esc(opts.big)}</div>` : ""}
    ${opts.best ? `<div class="k-best ${opts.best.isNew ? "k-new" : ""}">${opts.best.isNew ? "New best!" : `${esc(opts.best.label || "Best")}: ${esc(opts.best.best)}`}</div>` : ""}
    ${opts.sub ? `<p class="k-sub">${esc(opts.sub)}</p>` : ""}
    <button class="k-btn" id="kPrimary">${esc(opts.primary?.label || "Play again")}</button>
    <div class="k-row"><button class="k-btn k-g" id="kShare">${opts.daily ? "Send today's challenge" : "Challenge a friend"}</button>${opts.retry ? `<button class="k-btn k-g" id="kRetry">Retry</button>` : ""}<a class="k-btn k-g" href="/play/" style="text-decoration:none">More games</a></div>
    <button class="k-fb" id="kFb">💬 What should we add to this game?</button>`;
  document.body.appendChild(o);
  const close = () => o.remove();
  document.getElementById("kPrimary").addEventListener("click", async () => { close(); await K.breakpoint("between"); (opts.primary?.fn || opts.retry || (() => location.reload()))(); });
  document.getElementById("kRetry")?.addEventListener("click", () => { close(); opts.retry(); });
  document.getElementById("kFb").addEventListener("click", () => K.feedback());
  document.getElementById("kShare").addEventListener("click", () => K.shareScore({ text: opts.shareText, url: opts.shareUrl, card: opts.card || (opts.big != null ? { title: opts.gameTitle || document.title.split(" · ")[0], score: opts.big, label: opts.best?.label || "", daily: opts.daily } : null) }));
  setTimeout(() => document.getElementById("kPrimary")?.focus(), 50);
};

// The link a share sends: this game (and this creator's recipe), marked so the arrival counts as coming from a share.
K.shareUrl = (url) => { try { const u = new URL(url || location.origin + location.pathname); if (RID && !u.searchParams.has("r")) u.searchParams.set("r", RID); u.searchParams.set("s", "1"); return u.toString(); } catch { return location.href; } };
K.share = async ({ text, url, file } = {}) => {
  url = K.shareUrl(url);
  K.count("share");
  if (file && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], text: (text ? text + " " : "") + url }); return; } catch (e) { if (e.name === "AbortError") return; } }
  if (navigator.share) { try { await navigator.share({ title: document.title, text, url }); return; } catch (e) { if (e.name === "AbortError") return; } }
  window.open("https://wa.me/?text=" + encodeURIComponent((text ? text + " " : "") + url), "_blank", "noopener");
};

/* ---------- the score card: a picture of your score to send, so the share shows something worth tapping.
   Kit.card({title, score, label, line, daily: {n, day}, art}) -> Promise<Blob> (JPEG, 1080x1350). */
const loadImg = src => new Promise(res => { if (!src) return res(null); const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
K.card = async (o = {}) => {
  const W = 1080, H = 1350, c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d");
  const img = (await loadImg(o.art || "/art/cover-" + GAME + "-600.webp")) || (await loadImg(o.face));
  x.fillStyle = "#14110d"; x.fillRect(0, 0, W, H);
  if (img) { const s = Math.max(W / img.width, 900 / img.height), w = img.width * s, h = img.height * s; x.drawImage(img, (W - w) / 2, 0, w, h); }
  const g = x.createLinearGradient(0, 380, 0, H); g.addColorStop(0, "rgba(20,17,13,0)"); g.addColorStop(.45, "rgba(20,17,13,.92)"); g.addColorStop(1, "#14110d"); x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.textAlign = "center"; x.fillStyle = "#f2b33d"; x.font = "800 40px system-ui,sans-serif";
  const tag = o.daily ? `DAILY CHALLENGE #${o.daily.n}` : "MY SCORE"; x.fillText(tag.split("").join(String.fromCharCode(8202)), W / 2, 820);
  x.fillStyle = "#f6efe2"; x.font = "900 76px Georgia,serif"; const t = String(o.title || document.title).slice(0, 34); x.fillText(t, W / 2, 920);
  x.fillStyle = "#f2b33d"; x.font = "900 230px system-ui,-apple-system,sans-serif"; x.fillText(String(o.score ?? "").slice(0, 8), W / 2, 1140);
  x.fillStyle = "#d9cdb8"; x.font = "700 44px system-ui,sans-serif"; x.fillText(String(o.label || "").slice(0, 40), W / 2, 1212);
  x.fillStyle = "#9e927d"; x.font = "600 36px system-ui,sans-serif"; x.fillText(String(o.line || "Can you beat it? Tap the link to play.").slice(0, 60), W / 2, 1290);
  return new Promise(res => c.toBlob(b => res(b), "image/jpeg", .88));
};
K.shareScore = async ({ text, url, card } = {}) => {
  let file = null;
  if (card) { try { const b = await K.card(card); if (b) file = new File([b], GAME + "-score.jpg", { type: "image/jpeg" }); } catch {} }
  return K.share({ text, url, file });
};

// The suggestion box: one sentence about what to add or fix. Read by the team; the best ideas ship as the next update.
// Settings: sound and graphics. Changes apply at once, mid-run included.
K.settings = () => {
  document.querySelector(".k-sheet")?.remove();
  const s = document.createElement("div"); s.className = "k-sheet";
  const pair = (name, a, b, onA) => `<div class="k-set" role="group" aria-label="${name}"><b>${name}</b><div class="k-chips"><button type="button" data-v="1" aria-pressed="${onA}">${a}</button><button type="button" data-v="0" aria-pressed="${!onA}">${b}</button></div></div>`;
  s.innerHTML = `<form novalidate><h3>Settings</h3>
    ${pair("Graphics", "Sharp", "Battery saver", !K.saver)}<p>Battery saver draws fewer pixels: smoother on older phones and easier on the battery.</p>
    ${pair("Sound", "On", "Off", !K.muted)}
    ${pair("Music", "On", "Off", K.musicOn)}
    <div class="k-row"><button class="k-btn" type="button" data-x>Done</button></div></form>`;
  document.body.appendChild(s);
  for (const ev of ["pointerdown", "mousedown", "touchstart", "keydown", "click"]) s.addEventListener(ev, e => e.stopPropagation());
  const [gfx, snd, mu] = s.querySelectorAll(".k-set");
  const mark = (grp, on) => grp.querySelectorAll("[data-v]").forEach(b => b.setAttribute("aria-pressed", String((b.dataset.v === "1") === on)));
  gfx.addEventListener("click", e => { const v = e.target.closest("[data-v]"); if (!v) return; K.setSaver(v.dataset.v === "0"); mark(gfx, !K.saver); });
  snd.addEventListener("click", e => { const v = e.target.closest("[data-v]"); if (!v) return; if ((v.dataset.v === "1") === K.muted) K.toggleMute(); mark(snd, !K.muted); });
  mu.addEventListener("click", e => { const v = e.target.closest("[data-v]"); if (!v) return; K.setMusic(v.dataset.v === "1"); mark(mu, K.musicOn); });
  s.addEventListener("click", e => { if (e.target === s || e.target.hasAttribute("data-x")) s.remove(); });
  setTimeout(() => s.querySelector("[data-x]")?.focus(), 60);
};

K.feedback = () => {
  document.querySelector(".k-sheet")?.remove();
  const s = document.createElement("div"); s.className = "k-sheet";
  s.innerHTML = `<form novalidate><h3>What should we add?</h3><p>We read every message. The most-asked ideas become the next update.</p>
    <div class="k-chips">${["More levels", "Harder", "Easier", "A new character", "Something's broken"].map(t => `<button type="button">${t}</button>`).join("")}</div>
    <textarea name="t" maxlength="600" placeholder="Pets, a boss fight, a night level, a bug you found..." aria-label="Your idea"></textarea>
    <input class="k-hp" name="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    <div class="k-msg" aria-live="polite"></div><div class="k-row"><button class="k-btn" type="submit">Send</button><button class="k-btn k-g" type="button" data-x>Close</button></div></form>`;
  document.body.appendChild(s);
  const f = s.querySelector("form"), ta = f.elements.t, msg = s.querySelector(".k-msg");
  const close = () => s.remove();
  s.addEventListener("click", e => { if (e.target === s || e.target.hasAttribute("data-x")) close(); });
  s.querySelectorAll(".k-chips button").forEach(b => b.addEventListener("click", () => { ta.value = (ta.value ? ta.value.replace(/\s*$/, " ") : "") + b.textContent + (b.textContent.endsWith("broken") ? ": " : ""); ta.focus(); }));
  f.addEventListener("keydown", e => e.stopPropagation());
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const text = ta.value.trim();
    if (text.length < 3) { msg.textContent = "Write a few words first."; return; }
    msg.textContent = "Sending...";
    try {
      const r = await fetch("/api/play/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, g: GAME, ...(DID ? { d: DID } : {}), hp: f.elements.hp.value }) });
      if (!r.ok) { const j = await r.json().catch(() => null); msg.textContent = j?.message || "Couldn't send it. Try again in a minute."; return; }
      K.count("feedback");
      f.innerHTML = `<h3>Got it. Thank you!</h3><p>We read every one. Check "What's new" on the home page to see what shipped.</p><div class="k-row"><button class="k-btn" type="button" data-x>Back to the game</button></div>`;
    } catch { msg.textContent = "Couldn't send it. Check your connection."; }
  });
  setTimeout(() => ta.focus(), 60);
};

// A natural pause. Counted now so we learn how many breaks a session has; an ad or a paid continue plugs in here later.
let breaks = 0;
K.breakpoint = kind => { breaks++; K.count("break"); return Promise.resolve({ kind, n: breaks, shown: false }); };

// Unlock audio on the first touch (phones block sound until the player interacts).
// Capture phase, so a game that stops propagation on its own buttons cannot keep the sounds from loading.
for (const ev of ["pointerdown", "touchstart", "keydown"]) addEventListener(ev, () => { ctx(); loadRec(); }, { once: true, capture: true, passive: true });
window.Kit = K;
})();
