/* Kirdaar growth workspace: the landing sections, this week's format board, the workspace (brand kit,
   create, storyboards, library, scoreboard) and the done-for-you brief. It uses the page's own helpers
   through window.Castly (sign-in, api, modal, toast, track) and the APIs in formats.mjs, match.mjs,
   brandkit.mjs, boards.mjs, scoreboard.mjs and dfy.mjs.
   Routes: #formats  #workspace[/overview|create[/<format>]|board/<id>|library|scoreboard[/add/<reel>]|kit]  #dfy  #pilot[/statement/<code>] */
(function(){
"use strict";
const K = () => window.Castly;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = n => n == null ? "–" : Number(n).toLocaleString("en-IN");
const compact = n => n == null ? "–" : n >= 1e7 ? (n / 1e7).toFixed(n >= 1e8 ? 0 : 1) + " cr" : n >= 1e5 ? (n / 1e5).toFixed(n >= 1e6 ? 0 : 1) + " L" : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + "K" : String(n);
const pct = x => x == null ? "–" : (x * 100).toFixed(x < 0.1 ? 1 : 0) + "%";
const mins = m => m <= 0 ? "now" : m < 60 ? `about ${Math.max(1, Math.round(m))} min` : `about ${(m / 60).toFixed(m < 600 ? 1 : 0).replace(/\.0$/, "")} h`;
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const dayLabel = d => { try { return new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" }); } catch { return d; } };
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const MIN_PER_CLIP_DEFAULT = 5;
const MIN_PER_CLIP_NOW = () => WS.queue?.minutesPerClip || MIN_PER_CLIP_DEFAULT;

/* ---------- cast (inlined by the server as #castData) */
let CAST = {};
try { for (const c of JSON.parse($("#castData")?.textContent || "{}").cast || []) CAST[c.id] = c; } catch {}
const art = (id, size = "480") => `art/${id}-${size}.webp`;
const nameOf = id => CAST[id]?.name || id;

/* ---------- requests: the page's api() throws {code, message, status} */
async function call(path, body, method) {
  if (K()?.mode && K().mode !== "server") throw { code: "offline", message: "The studio is offline right now. Try again shortly." };
  try { return await K().api(path, body, method); }
  catch (e) { if (e instanceof TypeError || !e?.message) throw { code: "network", message: "Couldn't reach Kirdaar. Check your connection and try again." }; throw e; }
}
const get = p => call(p);
function errorBox(e, retry) {
  const id = "r" + Math.random().toString(36).slice(2, 8);
  setTimeout(() => { const b = document.getElementById(id); if (b && retry) b.addEventListener("click", retry); });
  return `<div class="g-note bad" role="alert">${esc(e?.message || "Something went wrong.")} ${retry ? `<button class="g-link" id="${id}">Try again</button>` : ""}</div>`;
}
const track = (e, x) => { try { K().track(e, x); } catch {} };
// Studio mode (the paid studio, GET /api/config mode): renders are paid per shot from the wallet and trend edits are off.
const studio = () => !!K()?.studio?.();
const EDITS_OFF = "Trend edits are coming back soon. Make a character reel instead.";

/* ---------- data shared by several views */
let BOARD = null, boardP = null;
function loadBoard(force) {
  if (!force && boardP) return boardP;
  return boardP = fetch("api/board").then(r => r.ok ? r.json() : Promise.reject()).then(d => (BOARD = d)).catch(() => { boardP = null; return null; });
}
const edits = () => (BOARD?.items || []).filter(i => i.kind !== "ad");
const ads = () => (BOARD?.items || []).filter(i => i.kind === "ad");
const fmtName = (f, who) => who ? String(f?.name || "").replace("{name}", nameOf(who)) : String(f?.title || f?.name || "").replace("{name}", "a legend");
const weekLabel = w => { try { return new Date(w + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "long" }); } catch { return w; } };

/* ---------- format cards */
function audioChip(a) {
  return a?.name ? `<span class="g-tag acc" title="${esc(a.note)}">♪ ${esc(a.name)}</span><span class="g-tag">${a.bpm} BPM</span>` : `<span class="g-tag" title="${esc(a?.note || "")}">♪ Any trending sound · ${a?.bpm || "?"} BPM</span>`;
}
function kindTag(i) {
  return i.kind === "ad" ? `<span class="g-tag info">Measured ad</span>` : i.kind === "series" ? `<span class="g-tag acc">Series</span>` : `<span class="g-tag acc">Trend edit</span>`;
}
function fmtCard(i, { compact: small, n = 0 } = {}) {
  const all = (i.fits || []).filter(id => CAST[id] && !CAST[id].paused);
  // Start each card on a different face, so a row of cards does not lead with the same character.
  const fits = all.length > 3 ? [...all.slice(n % all.length), ...all.slice(0, n % all.length)].slice(0, 3) : all;
  const media = i.preview?.video
    ? `<video muted loop playsinline preload="none" poster="${esc(i.preview.poster)}" data-src="${esc(i.preview.video)}" aria-label="Example of this format"></video>`
    : `<div class="g-collage">${fits.map(id => `<img src="${art(id)}" alt="" loading="lazy">`).join("")}</div>`;
  const live = i.kind === "ad" ? (i.heat === "hot" ? `<span class="g-tag bad">Hot</span>` : "") : i.isNew ? `<span class="g-tag ok">New this week</span>` : "";
  return `<article class="g-fmt" data-kind="${esc(i.kind)}">
    <div class="g-media">${media}<div class="g-badges">${kindTag(i)}${live}</div>${i.preview?.credit ? `<div class="g-credit">${esc(i.preview.credit)}</div>` : ""}</div>
    <div class="g-body">
      <h3 class="g-h3">${esc(fmtName(i))}</h3>
      <p class="g-tagline">${esc(i.tagline)}</p>
      ${small ? "" : `<div class="g-meta">${i.kind === "ad" ? `<span class="g-tag">${i.shots} shots · talking</span><span class="g-tag">+ plain version</span>` : `${audioChip(i.audio)}<span class="g-tag">${i.shots} shots · ${i.seconds}s</span>`}</div>
      <details><summary>Why it works</summary><p style="margin:6px 0 0">${esc(i.why)}</p></details>`}
      ${fits.length ? `<div class="g-cast"><span>${fits.map(id => `<img src="${art(id, "96")}" alt="${esc(nameOf(id))}" title="${esc(nameOf(id))}">`).join("")}</span>Works with ${esc(fits.map(nameOf).slice(0, 2).join(", "))}${fits.length > 2 ? " and more" : ""}</div>` : ""}
      <div class="g-actions">${i.kind === "ad"
        ? `<button class="btn sm" data-ad="${esc(i.trend)}" data-who="${esc(fits[0] || "")}">Open in the ad studio</button>`
        : `<button class="btn acc sm" data-use="${esc(i.id)}">Use this format</button>`}</div>
    </div></article>`;
}
function wireCards(root) {
  $$("[data-use]", root).forEach(b => b.addEventListener("click", () => startCreate(b.dataset.use)));
  $$("[data-ad]", root).forEach(b => b.addEventListener("click", () => { track("trend_pick", { trend: b.dataset.ad }); K().useTrend(b.dataset.ad, b.dataset.who); }));
  const vids = $$("video[data-src]", root);
  if (!vids.length) return;
  const play = v => { if (!v.src) v.src = v.dataset.src; if (!reduced) v.play().catch(() => {}); };
  if (!("IntersectionObserver" in window)) return vids.forEach(play);
  const io = new IntersectionObserver(es => es.forEach(e => e.isIntersecting ? play(e.target) : e.target.pause()), { threshold: 0.4 });
  vids.forEach(v => io.observe(v));
}
function startCreate(formatId) {
  const go = () => { location.hash = "workspace/create" + (formatId ? "/" + formatId : ""); };
  if (K().me) return go();
  K().signIn(go, studio() ? "Sign in with your email to make this format." : "Sign in with your work email to make this format. Your first 2 videos are free.");
}

/* ---------- landing sections */
let landed = false;
async function renderLanding() {
  if (landed) return; landed = true;
  const top = $("#gLanding");
  // Studio site: the home page sells branded comics; the growth-team pitch and the example scoreboard stay off it.
  if (studio()) {
    if (top) top.innerHTML = "";
    const d = $("#gScoreDemo"); if (d) d.innerHTML = "";
    const t = $("#gLanding2");
    if (t) t.innerHTML = `
    <section class="g-sec" aria-labelledby="gFaqH"><div class="g-head"><div><h2 class="g-h2" id="gFaqH">What brands ask</h2></div></div>
      <div class="g-faq">
        ${[
          ["What can you make for us?", "Comics, browser games, microdrama series, short ads and reels, and licences to put a character on your pack or merch. All star the same cast, in English and Hindi."],
          ["What does it cost?", "Comics start at ₹25,000 for a strip and ₹60,000 for an episode; a monthly series of four episodes is ₹1,80,000. Self-serve ads start at ₹500 a render. Games, microdramas and licences are quoted per brief. You pay half to start and half on delivery."],
          ["How fast is it?", "You get an idea within 2 working days of the brief and a script within 3. A comic strip is ready in 7 days and an episode in 10; other formats get a date with the quote."],
          ["Which characters can we use?", "Characters from folk tales and classic stories, such as Birbal and Tenali Raman, drawn in our own style. We check each one against your category before we pitch it, and some we don't use for brands at all."],
          ["What can we do with it?", "Use it for 12 months on your own channels, website, WhatsApp and paid social in India. Longer terms, other countries and print are priced on request."],
          ["How will we know it worked?", "We report how many people opened it, how many read to the end and how many shared it, from our page and your posts' own numbers."],
          ["Is it labelled?", "Yes. Everything we make for a brand carries an \u201cAd\u201d label up front: on the first panel and every slide of a comic, on screen in a video. That is what ASCI's guidelines ask."],
          ["Can we see your work first?", "Yes. Our own comics and games are free to read and play on this site, and there is a sample branded comic for a made-up chai brand."]
        ].map(([q, a]) => `<details><summary>${esc(q)}</summary><div>${esc(a)}</div></details>`).join("")}
      </div></section>`;
    return;
  }
  if (top) top.innerHTML = `
    <section class="g-sec" aria-labelledby="gProbH">
      <div class="g-head"><div><p class="g-eyebrow">The problem</p><h2 class="g-h2" id="gProbH">Good ads run out before the budget does</h2></div></div>
      <div class="g-grid three">
        <div class="g-card g-prob"><span class="g-big">↘</span><h3 class="g-h3">Ads wear out</h3><p>Same ad every week. Each sale costs more.</p></div>
        <div class="g-card g-prob"><span class="g-big">⏳</span><h3 class="g-h3">New ones are slow</h3><p>Weeks per round, paid for win or lose.</p></div>
        <div class="g-card g-prob"><span class="g-big">?</span><h3 class="g-h3">Nobody knows what worked</h3><p>Clicks get reported. Cheaper sales rarely do.</p></div>
      </div>
    </section>
    <section class="g-sec" aria-labelledby="gLoopH">
      <div class="g-head"><div><p class="g-eyebrow">What Kirdaar does</p><h2 class="g-h2" id="gLoopH">A weekly ad factory</h2></div></div>
      <div class="g-steps">
        <div class="g-card g-step"><h3 class="g-h3">Make</h3><p>New ads starring legends.</p></div>
        <div class="g-card g-step"><h3 class="g-h3">Test</h3><p>Against your ads, same budget.</p></div>
        <div class="g-card g-step"><h3 class="g-h3">Measure</h3><p>Cost per sale, from your ad account.</p></div>
        <div class="g-card g-step"><h3 class="g-h3">Repeat</h3><p>Cut losers, make more winners.</p></div>
      </div>
    </section>
    <section class="g-sec"><div class="g-band"><div><p class="g-eyebrow" style="margin:0 0 6px">The ROI pilot</p><h2 class="g-h2" style="font-size:clamp(24px,3vw,34px)" id="gRoiBandH">A base fee, plus a share of what you save</h2>
      <p id="gRoiBandP">Capped. No savings, no share.</p></div>
      <a class="btn acc" href="#pilot">See the pilot</a></div></section>
    <section class="g-sec" aria-labelledby="gTwoH">
      <div class="g-head"><div><p class="g-eyebrow">Or do it yourself</p><h2 class="g-h2" id="gTwoH">Ads for your account, edits for your feed</h2></div></div>
      <div class="g-grid two">
        <div class="g-card g-way"><span class="g-tag acc">Trend edits</span><h3 class="g-h3">For your feed</h3>
          <ul><li>Cut to this week's trending sounds</li><li>New formats every week</li></ul>
          <div class="g-row"><a class="btn acc sm" href="#formats">This week's formats</a></div></div>
        <div class="g-card g-way"><span class="g-tag info">Measured ads</span><h3 class="g-h3">For your ad account</h3>
          <ul><li>Every ad comes with a plain version</li><li>The lift report says which won</li></ul>
          <div class="g-row"><button class="btn sm" id="gAdStart">Make a measured ad</button><a class="btn ghost sm" href="#report/sample">Sample report</a></div></div>
      </div>
    </section>
    <section class="g-sec" aria-labelledby="gWeekH">
      <div class="g-head"><div><p class="g-eyebrow" id="gWeekEyebrow">This week</p><h2 class="g-h2" id="gWeekH">On the board now</h2>
      <p class="g-lead">What's travelling on Reels and Shorts, ready to make. No prompts.</p></div><a class="btn sm" href="#formats">All formats</a></div>
      <div class="g-grid four" id="gWeekGrid">${'<div class="g-skel" style="min-height:420px"></div>'.repeat(4)}</div>
    </section>`;
  $("#gAdStart")?.addEventListener("click", () => { track("make_click"); K().goMake("#mUrl"); });
  loadPilot().then(P => { if (!P) return; const t = P.terms, h = $("#gRoiBandH"), p = $("#gRoiBandP");
    if (h) h.textContent = `${rs(t.base)} a month + ${Math.round(t.share * 100)}% of what you save`;
    if (p) p.textContent = `Capped at ${rs(t.cap)} a month. No savings, no share.`; });
  const demo = $("#gScoreDemo");
  if (demo) demo.innerHTML = `
    <section class="g-sec" aria-labelledby="gScoreH">
      <div class="g-head"><div><p class="g-eyebrow">The scoreboard</p><h2 class="g-h2" id="gScoreH">Every piece, scored</h2>
      <p class="g-lead">Every post and ad test, in one place.</p></div><a class="btn sm" href="#workspace/scoreboard">Open your scoreboard</a></div>
      <div class="g-score-demo">
        <div class="g-card"><div class="g-spread" style="margin-bottom:12px"><b>Last 7 days</b><span class="g-tag">Example</span></div>
          <div class="g-kpis"><div class="g-kpi"><b>2.4L</b><span>views gained</span></div><div class="g-kpi"><b>6.8%</b><span>median engagement</span></div><div class="g-kpi"><b>11</b><span>posts tracked</span></div><div class="g-kpi"><b>2 of 3</b><span>ad tests won</span></div></div></div>
        <div class="g-card"><div class="g-spread" style="margin-bottom:12px"><b>Median views by format</b><span class="g-tag">Example</span></div>
          <div class="g-bars">${[["Brooding legend × a love song", 86], ["Desi Sherlock Holmes", 64], ["The entrance", 41], ["POV: it's 2026", 22]].map(([n, v]) => `<div class="g-bar"><span>${esc(n)}</span><span class="g-muted">${v}K</span><i><b style="width:${v}%"></b></i></div>`).join("")}</div></div>
      </div>
    </section>`;
  const tail = $("#gLanding2");
  if (tail) tail.innerHTML = `
    <section class="g-sec"><div class="g-band"><div><h2 class="g-h2" style="font-size:clamp(24px,3vw,34px)">Want a series made for you?</h2>
      <p>Send the goal. We make it, you approve it.</p></div>
      <a class="btn acc" href="#dfy">Send a brief</a></div></section>
    <section class="g-sec" aria-labelledby="gFaqH"><div class="g-head"><div><p class="g-eyebrow">Questions</p><h2 class="g-h2" id="gFaqH">What growth teams ask</h2></div></div>
      <div class="g-faq">
        ${[
          ["Can we use the trending song?", "The videos we deliver never contain a commercial song. Each trend edit comes with a cue: the sound's name, the second to start it from and the tempo the cut follows. You add it in Instagram or YouTube when you post, which also lists your post under that sound. Paid ads should use the sound libraries the platforms license for ads."],
          ["Which characters can we use?", "Any character in the Kirdaar cast. We follow each character's usage rules (no Dracula in children's ads, no medical claims from anyone), and we avoid the look of any film or TV version, so you are not borrowing a studio's design. What you get as a buyer is set out in the terms at /terms."],
          studio() ? ["How long does a video take?", "A few minutes a shot once it starts. You see the price of every shot before you render, and pay only for what you render from your wallet."]
            : ["How long does a video take?", "Kirdaar renders on its own studio GPU, about five minutes a shot, so a 6-shot edit takes about half an hour once it starts. You see the wait before you approve. Paid plans go first in the queue; free videos never wait more than a few hours."],
          ["What if the storyboard isn't right?", "Nothing renders until you approve it. Rewrite any shot, make stills to check the look, or pick another character. A waiting render can be cancelled and doesn't count."],
          ["Does it actually work?", "That's what the control group is for. In the ROI pilot your current ads keep running on the same budget as ours, and both are read from your own ad account. If ours don't sell for less, you pay the base and nothing more. We'd rather show you the number than promise one."],
          ["Why a share of savings and not a flat fee?", "Because the point is your cost per sale, not the number of videos. The base pays for the studio and the team; the share is paid only on money you can see you saved, and it is capped, so a great month never becomes a surprise bill."],
          ["Is it labelled as AI?", "Yes. Every video carries “Video created using AI”, following ASCI's guideline, and nothing pretends to be a real person."]
        ].map(([q, a]) => `<details><summary>${esc(q)}</summary><div>${esc(a)}</div></details>`).join("")}
      </div></section>`;
  const b = await loadBoard();
  const grid = $("#gWeekGrid");
  if (!grid) return;
  if (!b) { grid.innerHTML = `<div class="g-empty" style="grid-column:1/-1"><h3>The board is loading slowly</h3><p>See it on the <a href="#formats">formats page</a>.</p></div>`; return; }
  $("#gWeekEyebrow").textContent = "Week of " + weekLabel(b.week);
  grid.innerHTML = [...edits().slice(0, 3), ...ads().slice(0, 1)].map((i, n) => fmtCard(i, { compact: true, n })).join("");
  wireCards(grid);
}

/* ---------- formats page */
let fmtFilter = "all";
async function renderFormats() {
  const root = $("#gFormats"); if (!root) return;
  track("board_view", 1);
  root.innerHTML = `<div class="g-ws"><div class="g-head"><div><p class="g-eyebrow" id="gFmtWeek">This week</p><h1 class="g-h2">This week's formats</h1>
    <p class="g-lead">Trend edits for your feed, numbered series to build a following, and measured ads that come with a plain version to test against. Pick one; we suggest the characters.</p></div></div>
    <div class="g-filter" role="group" aria-label="Show">${[["all", "All"], ["edit", "Trend edits"], ["series", "Series"], ["ad", "Measured ads"]].map(([k, l]) => `<button class="g-chip" data-f="${k}" aria-pressed="${fmtFilter === k}">${l}</button>`).join("")}</div>
    <div class="g-grid three" id="gFmtGrid">${'<div class="g-skel" style="min-height:460px"></div>'.repeat(3)}</div></div>`;
  $$("[data-f]", root).forEach(b => b.addEventListener("click", () => { fmtFilter = b.dataset.f; $$("[data-f]", root).forEach(x => x.setAttribute("aria-pressed", x === b)); draw(); }));
  const d = await loadBoard();
  const grid = $("#gFmtGrid");
  if (!d) { grid.innerHTML = errorBox({ message: "Couldn't load the board." }, () => { boardP = null; renderFormats(); }); return; }
  $("#gFmtWeek").textContent = "Week of " + weekLabel(d.week);
  function draw() {
    const items = d.items.filter(i => fmtFilter === "all" || i.kind === fmtFilter);
    grid.innerHTML = items.length ? items.map((i, n) => fmtCard(i, { n })).join("") : `<div class="g-empty" style="grid-column:1/-1"><h3>Nothing in this group this week</h3><p>New formats arrive every Monday.</p></div>`;
    wireCards(grid);
  }
  draw();
}

/* ---------- workspace */
const WS = { kit: null, plan: null, queue: null, boards: null, reels: null, posts: null, timer: null, dirty: false };
const SUB = [["overview", "Overview"], ["create", "Create"], ["library", "Library"], ["scoreboard", "Scoreboard"], ["kit", "Brand kit"]];
function stopPoll() { clearTimeout(WS.timer); WS.timer = null; }
function poll(fn, ms = 15000) { stopPoll(); WS.timer = setTimeout(() => { if (document.hidden) return poll(fn, ms); fn(); }, ms); }
async function refreshShell() {
  const [plan, queue] = await Promise.allSettled([get("api/plan"), get("api/queue")]);
  if (plan.status === "fulfilled") WS.plan = plan.value.plan;
  if (queue.status === "fulfilled") WS.queue = queue.value;
  const pl = $("#gPlanChip"), qs = $("#gQueueChip");
  if (pl && WS.plan) { const left = WS.plan.left?.drafts ?? 0; pl.innerHTML = `<span class="g-tag ${left ? "" : "warn"}">${esc(WS.plan.label)} · ${left} video${left === 1 ? "" : "s"} left${WS.plan.period === "lifetime" ? "" : " this month"}</span>`; }
  if (qs && WS.queue) { const tier = WS.plan && WS.plan.id !== "free" ? "paid" : "free", m = WS.queue.startsIn[tier]; qs.className = "g-status" + (m ? " busy" : ""); qs.innerHTML = `<i></i>${m ? `Studio busy: a new video starts in ${mins(m)}` : "Studio free: a new video starts now"}`; }
}
function shell(sub) {
  const root = $("#gWorkspace");
  const me = K().me;
  root.innerHTML = `<div class="g-wsbar"><div><p class="g-eyebrow">Workspace</p><h1>${esc(me.org)}</h1></div>
    <div class="g-row"><span id="gPlanChip"></span><span class="g-status" id="gQueueChip"></span><a class="btn acc sm" href="#workspace/create">New video</a></div></div>
    <nav class="g-subnav" aria-label="Workspace">${SUB.map(([k, l]) => `<a href="#workspace/${k}" ${k === sub ? 'aria-current="page"' : ""}>${l}</a>`).join("")}</nav>
    <div id="gWsBody"></div>`;
  refreshShell();
  return $("#gWsBody");
}
async function renderWorkspace(path) {
  stopPoll();
  const root = $("#gWorkspace"); if (!root) return;
  const [sub = "overview", a, b, c] = path;
  if (K().mode && K().mode !== "server") { root.innerHTML = `<div class="g-empty"><h3>The studio is offline</h3><p>The workspace needs the Kirdaar studio. Try again in a few minutes.</p></div>`; return; }
  if (!K().me) {
    root.innerHTML = `<div class="g-empty" style="max-width:620px;margin:40px auto"><h3>Your growth workspace</h3><p>Brand kit, storyboards, your video library and the scoreboard, for your whole team. Sign in with your ${studio() ? "email" : "work email; your first 2 videos are free"}.</p><button class="btn acc" id="gSignIn">Sign in</button></div>`;
    $("#gSignIn").addEventListener("click", () => K().signIn(() => renderWorkspace(path)));
    return;
  }
  const body = shell(sub === "board" ? "create" : sub);
  try {
    if (sub === "create") await viewCreate(body, a);
    else if (sub === "board" && a) await viewBoard(body, a);
    else if (sub === "library") await viewLibrary(body);
    else if (sub === "scoreboard") await viewScore(body, a === "add" ? b : "");
    else if (sub === "kit") await viewKit(body);
    else await viewOverview(body);
  } catch (e) { body.innerHTML = errorBox(e, () => renderWorkspace(path)); }
}

/* -- overview */
async function viewOverview(body) {
  body.innerHTML = `<div class="g-skel"></div>`;
  const [kit, boards, reels, posts] = await Promise.all([get("api/brandkit"), get("api/boards"), get("api/reels"), get("api/posts").catch(() => ({ posts: [], summary: null }))]);
  WS.kit = kit; WS.boards = boards.boards; WS.reels = reels.reels; WS.posts = posts;
  const done = WS.reels.filter(r => r.status === "done"), active = WS.reels.filter(r => r.status === "queued" || r.status === "rendering");
  const steps = [
    [kit.complete, "Set up your brand kit", kit.complete ? "Done. Update it any time." : `Add ${kit.missing.join(", ")}.`, "#workspace/kit", "Open brand kit"],
    [WS.boards.length > 0, "Make your first storyboard", "Pick a format and a character; nothing renders until you approve.", "#workspace/create", "Create"],
    [done.length > 0, "Get your first video", active.length ? `Rendering now: ${mins(active[0].minutesLeft)} left.` : "Approve a storyboard to start the render.", "#workspace/library", "Library"],
    [(posts.posts || []).length > 0, "Log your first post", "Paste the link and its views, and the scoreboard starts counting.", "#workspace/scoreboard", "Scoreboard"]
  ];
  const s = posts.summary;
  body.innerHTML = `<div class="g-grid two" style="align-items:start">
    <div class="g-stack"><h2 class="g-h3">${steps.every(x => x[0]) ? "You're set up" : "Getting started"}</h2>
      <div class="g-checklist">${steps.map(([ok, t, d, href, cta], i) => `<div class="g-check ${ok ? "done" : ""}"><i>${ok ? "✓" : i + 1}</i><div><h3 class="g-h3" style="font-size:15px">${esc(t)}</h3><p>${esc(d)}</p></div><a class="btn ${ok ? "ghost" : "acc"} sm" href="${href}">${esc(cta)}</a></div>`).join("")}</div></div>
    <div class="g-stack"><h2 class="g-h3">In the studio</h2>
      ${active.length ? active.map(r => `<div class="g-card tight"><div class="g-spread"><b>${esc(r.formatLabel || "Video")} · ${esc(r.character || "")}</b>${statusTag(r.status)}</div>
        <p class="g-small g-muted" style="margin:6px 0 8px">${r.status === "queued" ? `Number ${r.position} in the queue · ready in ${mins(r.minutesLeft)}` : `Rendering shot ${Math.min((r.progress?.done || 0) + 1, r.progress?.total || 1)} of ${r.progress?.total || "?"} · ${mins(r.minutesLeft)} left`}</p>
        <div class="g-progress"><b style="width:${Math.round(100 * (r.progress?.done || 0) / Math.max(1, r.progress?.total || 1))}%"></b></div></div>`).join("") : `<div class="g-empty" style="padding:24px"><p style="margin:0">Nothing rendering. <a href="#workspace/create">Start a video</a>.</p></div>`}
      <h2 class="g-h3" style="margin-top:20px">Scoreboard</h2>
      ${s && s.posts ? `<div class="g-kpis"><div class="g-kpi"><b>${compact(s.views7d)}</b><span>views in 7 days</span></div><div class="g-kpi"><b>${pct(s.medianEngagement)}</b><span>median engagement</span></div><div class="g-kpi"><b>${s.posts}</b><span>posts tracked</span></div></div>${s.needsNumbers ? `<p class="g-small g-muted">${s.needsNumbers} post${s.needsNumbers === 1 ? " needs" : "s need"} fresh numbers. <a href="#workspace/scoreboard">Update</a></p>` : ""}`
        : `<div class="g-empty" style="padding:24px"><p style="margin:0">No posts yet. Once you post a video, <a href="#workspace/scoreboard">add it here</a>.</p></div>`}
    </div></div>
    ${done.length ? `<h2 class="g-h3" style="margin:32px 0 12px">Latest videos</h2><div class="g-lib">${done.slice(0, 4).map(libItem).join("")}</div>` : ""}`;
  wireLib(body);
  if (active.length) poll(() => location.hash === "#workspace" || location.hash === "#workspace/overview" ? renderWorkspace(["overview"]) : null, 20000);
}
function statusTag(s) {
  return ({ draft: `<span class="g-tag">Draft</span>`, queued: `<span class="g-tag warn">In the queue</span>`, rendering: `<span class="g-tag warn">Rendering</span>`, done: `<span class="g-tag ok">Ready</span>`, failed: `<span class="g-tag bad">Failed</span>`, cancelled: `<span class="g-tag">Cancelled</span>` })[s] || `<span class="g-tag">${esc(s)}</span>`;
}

/* -- create */
const CR = { format: "", who: "", product: "", riddle: "" };
async function viewCreate(body, formatId) {
  body.innerHTML = `<div class="g-skel"></div>`;
  const [kit] = await Promise.all([get("api/brandkit"), loadBoard()]);
  WS.kit = kit;
  if (!BOARD) throw { message: "Couldn't load this week's formats." };
  if (formatId && edits().some(f => f.id === formatId) && CR.format !== formatId) { CR.format = formatId; CR.who = ""; }
  if (CR.format && !edits().some(f => f.id === CR.format)) CR.format = "";
  const products = kit.kit.products || [];
  if (!products.some(p => p.id === CR.product)) CR.product = products.length === 1 ? products[0].id : "";
  const f = edits().find(x => x.id === CR.format);
  const stage = !f ? 1 : !CR.who ? 2 : 3;
  body.innerHTML = `
    <div class="g-stepper">${["Format", "Character", "Product", "Storyboard"].map((l, i) => `<span class="${i + 1 <= stage ? "on" : ""}"><b>${i + 1}</b>${l}</span>`).join("")}</div>
    ${kit.complete ? "" : `<div class="g-note" style="margin-bottom:20px">Finish your brand kit first: add ${esc(kit.missing.join(", "))}. Storyboards use it for the product, the end card and which characters can appear. <a href="#workspace/kit">Open brand kit</a></div>`}
    <section class="g-stack"><div class="g-spread"><h2 class="g-h3">1. Pick a format</h2><a class="g-small" href="#formats">See the full board</a></div>
      <div class="g-pick">${edits().map(i => `<button class="g-opt" data-fmt="${esc(i.id)}" aria-pressed="${i.id === CR.format}" style="grid-template-columns:1fr">
        <span><b>${esc(fmtName(i))}</b><span class="g-small g-muted">${i.kind === "series" ? "Series" : "Trend edit"} · ${i.shots} shots · ${i.seconds}s · ${i.audio.bpm} BPM</span><span class="g-small" style="display:block;margin-top:6px;color:var(--mut)">${esc(i.tagline)}</span></span></button>`).join("")}</div>
      ${ads().length ? `<p class="g-small g-muted">Want a talking ad with a plain version to test against? <button class="g-link" id="gToAds">Open the ad studio</button></p>` : ""}</section>
    <section class="g-stack" style="margin-top:32px" ${f ? "" : "hidden"} id="gWho"><h2 class="g-h3">2. Pick a character</h2><div id="gMatch"><div class="g-skel" style="min-height:110px"></div></div></section>
    <section class="g-stack" style="margin-top:32px" ${f && CR.who ? "" : "hidden"} id="gProd"><h2 class="g-h3">3. Pick the product</h2>
      ${products.length ? `<div class="g-two"><label class="g-field"><span>Product</span><select id="gProdSel"><option value="">Choose…</option>${products.map(p => `<option value="${esc(p.id)}" ${p.id === CR.product ? "selected" : ""}>${esc(p.name)}${p.photo ? "" : " (no photo)"}</option>`).join("")}</select><small>With a product photo, the product in the video looks like yours. Without one, it's described in words.</small></label>
        ${f?.needsRiddle ? `<label class="g-field"><span>Your riddle (the last card)</span><input id="gRiddle" maxlength="90" value="${esc(CR.riddle)}" placeholder="I'm full of masala but have no sugar. What am I?"><small>The question people answer in the comments.</small></label>` : ""}</div>`
      : `<div class="g-note">Add a product to your brand kit first. <a href="#workspace/kit">Open brand kit</a></div>`}
      <div class="g-row" style="margin-top:8px"><button class="btn acc" id="gMake" ${kit.complete ? "" : "disabled"}>Make the storyboard</button><span class="g-small g-muted">Free to draft. Nothing renders until you approve.</span></div><div id="gMakeErr"></div></section>`;
  $$("[data-fmt]", body).forEach(b => b.addEventListener("click", () => { CR.format = b.dataset.fmt; CR.who = ""; history.replaceState(null, "", "#workspace/create/" + CR.format); viewCreate(body, CR.format); }));
  $("#gToAds")?.addEventListener("click", () => { K().goMake("#mUrl"); });
  $("#gProdSel")?.addEventListener("change", e => { CR.product = e.target.value; });
  $("#gRiddle")?.addEventListener("input", e => { CR.riddle = e.target.value; });
  $("#gMake")?.addEventListener("click", async e => {
    const btn = e.currentTarget, out = $("#gMakeErr");
    if (!CR.product) { out.innerHTML = `<p class="g-err" style="color:var(--bad)">Pick a product.</p>`; return; }
    K().setBusy(btn, true); out.innerHTML = "";
    try { const r = await call("api/boards", { format: CR.format, who: CR.who, product: CR.product, riddle: CR.riddle }); track("board_create"); CR.riddle = ""; location.hash = "workspace/board/" + r.board.id; }
    catch (err) { out.innerHTML = errorBox(err); }
    finally { K().setBusy(btn, false); }
  });
  if (f) await drawMatch(f, kit.kit);
}
async function drawMatch(f, kit) {
  const box = $("#gMatch"); if (!box) return;
  let m;
  try { m = await get(`api/match?format=${encodeURIComponent(f.id)}&category=${encodeURIComponent(kit.category || "")}&product=${encodeURIComponent((kit.products || []).map(p => p.name).join(", "))}&audience=${encodeURIComponent(kit.audience || "")}`); }
  catch (e) { box.innerHTML = errorBox(e, () => drawMatch(f, kit)); return; }
  const others = Object.values(CAST).filter(c => !c.paused && c.status !== "bad" && (!f.styles || f.styles.includes(c.style)) && !(kit.category && (c.blocked || []).includes(kit.category)) && !m.picks.some(p => p.id === c.id)).sort((a, b) => a.name.localeCompare(b.name));
  if (CR.who && !m.picks.some(p => p.id === CR.who) && !others.some(c => c.id === CR.who)) CR.who = "";
  box.innerHTML = `<p class="g-small g-muted" style="margin:0 0 10px">Suggested for ${esc(kit.category || "your brand")}${f.styles ? `. This format's look suits characters drawn in a realistic style` : ""}.</p>
    <div class="g-pick">${m.picks.map(p => `<button class="g-opt" data-who="${esc(p.id)}" aria-pressed="${p.id === CR.who}"><img src="${art(p.id)}" alt="" loading="lazy"><span><b>${esc(p.name)}</b><ul>${p.why.map(w => `<li>${esc(w)}</li>`).join("")}</ul></span></button>`).join("")}</div>
    ${others.length ? `<label class="g-field" style="max-width:360px;margin-top:12px"><span>Or another character</span><select id="gOther"><option value="">Choose…</option>${others.map(c => `<option value="${esc(c.id)}" ${c.id === CR.who ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>` : ""}`;
  const pick = id => { CR.who = id; $$("[data-who]", box).forEach(b => b.setAttribute("aria-pressed", b.dataset.who === id)); const sel = $("#gOther"); if (sel && !others.some(c => c.id === id)) sel.value = ""; $("#gProd").hidden = !id; if (id) $("#gProd").scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" }); };
  $$("[data-who]", box).forEach(b => b.addEventListener("click", () => pick(b.dataset.who)));
  $("#gOther")?.addEventListener("change", e => pick(e.target.value));
}

/* -- storyboard */
async function viewBoard(body, id) {
  body.innerHTML = `<div class="g-skel" style="min-height:420px"></div>`;
  let b;
  try { b = (await get("api/boards/" + encodeURIComponent(id))).board; }
  catch (e) { if (e.status === 404) { body.innerHTML = `<div class="g-empty"><h3>Storyboard not found</h3><p>It may have been deleted, or it belongs to another workspace.</p><a class="btn acc" href="#workspace/library">Go to your library</a></div>`; return; } throw e; }
  drawBoard(body, b);
}
function drawBoard(body, b) {
  const editable = b.status === "draft" || b.status === "failed";
  // Stills are paid in studio mode and a board can't render there (edits are off), so no still is offered.
  const stills = editable && !studio();
  const total = b.seconds || 1, plan = WS.plan;
  const shotsSum = b.shots.reduce((n, s) => n + s.seconds, 0);
  body.innerHTML = `<a class="g-small" href="#workspace/library" style="display:inline-block;margin-bottom:12px">← Library</a>
    <div class="g-board"><div>
      <div class="g-spread" style="margin-bottom:6px"><h2 class="g-h2" style="font-size:clamp(22px,3vw,32px)">${esc(b.title)}</h2>${statusTag(b.status)}</div>
      <p class="g-muted g-small" style="margin:0 0 16px">${esc(b.character)} · ${esc(b.product.name)} · ${b.shots.length} shots · ${Math.round(total)} s${b.product.photo ? "" : ` · <span style="color:var(--warn)">no product photo: the product is described in words</span>`}</p>
      ${b.notice ? `<div class="g-note ${b.status === "failed" ? "bad" : "info"}" style="margin-bottom:16px">${esc(b.notice)}</div>` : ""}
      <div class="g-timeline" aria-label="The cut, shot by shot">${b.shots.map(s => `<span class="${s.product ? "p" : ""}" style="flex:${s.seconds}" title="Shot ${s.i + 1}: ${s.seconds.toFixed(1)} s">${s.i + 1}</span>`).join("")}<span class="end" style="flex:${Math.max(0.5, total - shotsSum)}" title="End card">END</span></div>
      ${editable ? `<div class="g-spread" style="margin-bottom:12px"><span class="g-small g-muted">Rewrite any shot. The number of shots and their timing are the cut, so they stay.</span>${stills ? `<button class="btn ghost sm" id="gStills">Make all stills</button>` : ""}</div>` : ""}
      <div class="g-shots">${b.shots.map(s => `<div class="g-shot" data-i="${s.i}">
        <div class="g-still ${s.still ? "has" : ""}" style="${s.still ? `background-image:url('${esc(s.still)}')` : ""}">${stills ? `<button data-still="${s.i}" aria-label="Make a still for shot ${s.i + 1}">${s.still ? "Remake still" : "Make still"}</button>` : s.still ? "" : "No still"}</div>
        <div><div class="g-head2"><b>Shot ${s.i + 1}</b><span>${s.from.toFixed(1)}–${(s.from + s.seconds).toFixed(1)} s · ${s.beats} beats</span>${s.product ? `<span class="g-tag acc">Product</span>` : ""}</div>
        <textarea data-does="${s.i}" maxlength="220" aria-label="What we see in shot ${s.i + 1}" ${editable ? "" : "readonly"}>${esc(s.does)}</textarea>
        <p class="g-cam">Camera: ${esc(s.camera)}</p></div></div>`).join("")}</div>
      <div class="g-small g-muted" id="gSaveState" aria-live="polite" style="margin-top:8px"></div>
    </div>
    <aside class="g-side">
      <div class="g-card tight" id="gRender"></div>
      <div class="g-card tight"><p class="g-eyebrow" style="color:var(--mut)">The sound</p><div class="g-cue">
        <b>${b.cue.name ? esc(b.cue.name) : "Any trending sound"}</b><span class="g-muted">${b.cue.bpm} BPM${b.cue.startAt ? ` · start it at 0:${String(b.cue.startAt).padStart(2, "0")}` : ""}</span><span class="g-small g-muted">${esc(b.cue.note || "")}</span>
        <span class="g-small g-muted">The video comes with quiet natural sound. Add the trending sound in the app when you post.</span></div></div>
      <div class="g-card tight"><p class="g-eyebrow" style="color:var(--mut)">End card</p><div class="g-row" style="align-items:flex-start;gap:14px"><div class="g-endcard">${b.endCard.map((l, i) => i === b.endCard.length - 1 && b.endCard.length > 1 ? `<b>${esc(l)}</b>` : `<span>${esc(l)}</span>`).join("")}</div>
        ${b.needsRiddle ? `<label class="g-field" style="flex:1;min-width:160px"><span>Riddle</span><textarea id="gRiddleEdit" maxlength="90" ${editable ? "" : "readonly"} style="min-height:80px">${esc(b.riddle)}</textarea></label>` : ""}</div></div>
      <div class="g-card tight"><label class="g-field"><span>Caption to post with</span><textarea id="gCaption" maxlength="300" ${b.status === "draft" || b.status === "failed" ? "" : "readonly"}>${esc(b.caption)}</textarea></label><button class="btn ghost sm" id="gCopyCap" style="margin-top:8px">Copy caption</button></div>
      <div class="g-row" style="margin-top:12px">${b.status !== "queued" && b.status !== "rendering" ? `<button class="btn ghost sm" id="gCopyBoard">${b.kind === "series" ? "Make the next episode" : "Copy this storyboard"}</button><button class="btn ghost sm" id="gDelete">Delete</button>` : ""}</div>
    </aside></div>`;
  drawRender(b);
  // edits save as they happen
  let saveT = null;
  const save = async () => {
    const st = $("#gSaveState"); if (!st) return;
    const shots = $$("[data-does]", body).map(t => ({ does: t.value.trim() }));
    const payload = { shots, caption: $("#gCaption")?.value ?? undefined, ...($("#gRiddleEdit") ? { riddle: $("#gRiddleEdit").value.trim() } : {}) };
    st.textContent = "Saving…";
    try { const r = await call("api/boards/" + b.id, payload, "PATCH"); b = r.board; WS.dirty = false; st.textContent = "Saved"; $$(".g-shot", body).forEach(el => { const s = b.shots[+el.dataset.i]; const box = $(".g-still", el); box.classList.toggle("has", !!s.still); box.style.backgroundImage = s.still ? `url('${s.still}')` : ""; const btn = $("button", box); if (btn) btn.textContent = s.still ? "Remake still" : "Make still"; }); const ec = $(".g-endcard", body); if (ec) ec.innerHTML = b.endCard.map((l, i) => i === b.endCard.length - 1 && b.endCard.length > 1 ? `<b>${esc(l)}</b>` : `<span>${esc(l)}</span>`).join(""); drawRender(b); }
    catch (e) { st.innerHTML = `<span style="color:var(--bad)">${esc(e.message)}</span>`; }
  };
  if (editable) {
    $$("[data-does], #gCaption, #gRiddleEdit", body).forEach(t => {
      t.addEventListener("input", () => { WS.dirty = true; $("#gSaveState").textContent = "Unsaved changes"; clearTimeout(saveT); saveT = setTimeout(save, 1200); });
      t.addEventListener("blur", () => { if (WS.dirty) { clearTimeout(saveT); save(); } });
    });
    $$("[data-still]", body).forEach(btn => btn.addEventListener("click", () => makeStill(b, +btn.dataset.still, btn)));
    $("#gStills")?.addEventListener("click", async e => {
      const btn = e.currentTarget; K().setBusy(btn, true);
      try { for (const s of b.shots) { if (s.still) continue; const ok = await makeStill(b, s.i, $(`[data-still="${s.i}"]`, body), true); if (!ok) break; } }
      finally { K().setBusy(btn, false); }
    });
  }
  $("#gCopyCap")?.addEventListener("click", () => copy($("#gCaption").value, "Caption copied"));
  $("#gCopyBoard")?.addEventListener("click", async e => { K().setBusy(e.currentTarget, true); try { const r = await call(`api/boards/${b.id}/copy`, {}); location.hash = "workspace/board/" + r.board.id; } catch (err) { K().toast(err.message); } finally { K().setBusy(e.currentTarget, false); } });
  $("#gDelete")?.addEventListener("click", () => confirmBox("Delete this storyboard?", b.status === "done" ? "The finished video stays in your library." : "Its edits and stills go with it.", "Delete", async () => { await call("api/boards/" + b.id, undefined, "DELETE"); location.hash = "workspace/library"; }));
  async function makeStill(board, i, btn, quiet) {
    if (studio()) return false;
    const s = b.shots[i], box = btn?.closest(".g-still");
    if (!box) return false;
    box.classList.add("g-skel"); if (btn) btn.disabled = true;
    try {
      const r = await fetch("api/image", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: s.stillPrompt, w: 576, h: 1024, seed: 11 + i }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw { message: r.status === 429 ? "The still maker is at its hourly limit. You can approve without stills." : r.status >= 500 ? "Stills aren't available right now. You can approve without them." : j.message || "Couldn't make that still." };
      const shots = b.shots.map((x, k) => ({ does: $(`[data-does="${k}"]`, body)?.value.trim() || x.does, ...(k === i ? { still: j.url } : {}) }));
      b = (await call("api/boards/" + b.id, { shots }, "PATCH")).board;
      box.classList.add("has"); box.style.backgroundImage = `url('${j.url}')`; if (btn) btn.textContent = "Remake still";
      return true;
    } catch (e) { K().toast(e.message || "Couldn't make that still."); return false; }
    finally { box.classList.remove("g-skel"); if (btn) btn.disabled = false; }
  }
}
function drawRender(b) {
  const box = $("#gRender"); if (!box) return;
  const r = b.reel;
  if ((b.status === "draft" || b.status === "failed") && K().studio?.()) {
    box.innerHTML = `<p class="g-eyebrow" style="color:var(--mut)">Render</p>
      <div class="g-note" style="margin-bottom:10px">${esc(EDITS_OFF)}</div>
      <button class="btn acc" id="gToReel" style="width:100%">Make a character reel</button>`;
    $("#gToReel").addEventListener("click", () => K().goMake("#mUrl"));
    return;
  }
  if (b.status === "draft" || b.status === "failed") {
    const tier = WS.plan && WS.plan.id !== "free" ? "paid" : "free";
    const wait = WS.queue ? WS.queue.startsIn[tier] + b.shots.length * MIN_PER_CLIP_NOW() : b.shots.length * MIN_PER_CLIP_NOW();
    const left = WS.plan?.left?.drafts;
    box.innerHTML = `<p class="g-eyebrow" style="color:var(--mut)">Render</p>
      <p style="margin:0 0 4px"><b>Ready in ${mins(wait)}</b> if you approve now.</p>
      <p class="g-small g-muted" style="margin:0 0 12px">${b.shots.length} shots at about ${Math.round(MIN_PER_CLIP_NOW())} minutes each on the studio GPU${WS.queue?.busy ? ", after the videos ahead of yours" : ""}. ${left ? `Uses 1 of your ${left} video${left === 1 ? "" : "s"} left.` : ""}</p>
      ${b.needsRiddle && !b.riddle ? `<div class="g-note" style="margin-bottom:10px">Write the riddle for the end card first.</div>` : ""}
      ${left === 0 ? `<div class="g-note" style="margin-bottom:10px">You've used the videos on your plan. Approving shows you the options: a bigger plan, or one more video.</div>` : ""}
      <button class="btn acc" id="gApprove" style="width:100%" ${b.needsRiddle && !b.riddle ? "disabled" : ""}>${b.status === "failed" ? "Approve again" : "Approve and render"}</button>
      <p class="g-small g-muted" style="margin:8px 0 0">You can cancel until it starts.</p><div id="gApproveErr"></div>`;
    $("#gApprove").addEventListener("click", () => approve(b));
    return;
  }
  if (b.status === "queued" || b.status === "rendering") {
    const p = r?.progress || { done: 0, total: b.shots.length };
    box.innerHTML = `<p class="g-eyebrow" style="color:var(--mut)">Render</p>
      <p style="margin:0 0 4px"><b>${b.status === "queued" ? `Number ${r?.position ?? "?"} in the queue` : `Rendering shot ${Math.min(p.done + 1, p.total)} of ${p.total}`}</b></p>
      <p class="g-small g-muted" style="margin:0 0 12px">Ready in ${mins(r?.minutesLeft ?? 0)}. ${b.status === "queued" ? "Paid plans go first, so this can move." : "You can leave this page; it keeps going."}</p>
      <div class="g-progress" style="margin-bottom:12px"><b style="width:${Math.round(100 * p.done / Math.max(1, p.total))}%"></b></div>
      ${r?.cancellable ? `<button class="btn ghost sm" id="gCancel">Cancel render</button>` : ""}`;
    $("#gCancel")?.addEventListener("click", () => confirmBox("Cancel this render?", "It hasn't started, so it won't count against your plan. The storyboard goes back to a draft.", "Cancel render", async () => { const x = await call(`api/boards/${b.id}/cancel`, {}); K().toast("Cancelled"); drawBoard($("#gWsBody"), x.board); }));
    poll(async () => { if (!location.hash.startsWith("#workspace/board/" + b.id)) return; try { const x = (await get("api/boards/" + b.id)).board; if (x.status !== b.status || x.reel?.progress?.done !== b.reel?.progress?.done || x.reel?.position !== b.reel?.position) drawBoard($("#gWsBody"), x); else { b = x; drawRender(x); } } catch { poll(() => drawRender(b), 30000); } }, 15000);
    return;
  }
  if (b.status === "done" && r?.video) {
    box.innerHTML = `<p class="g-eyebrow" style="color:var(--ok)">Ready</p>
      <video class="g-video" src="${esc(r.video)}" poster="${esc(r.poster || "")}" controls playsinline preload="metadata"></video>
      <div class="g-row" style="margin-top:10px"><a class="btn acc sm" href="${esc(r.video)}" download="${esc(b.title.replace(/[^\w\- ]+/g, "").trim() || "castly")}.mp4">Download</a><button class="btn ghost sm" id="gShare">Copy share link</button></div>
      <div class="g-note info" style="margin-top:12px"><b>To post:</b> upload the video, ${b.cue.name ? `add the sound “${esc(b.cue.name)}”` : "add a trending sound"}${b.cue.startAt ? ` from 0:${String(b.cue.startAt).padStart(2, "0")}` : ""}, paste the caption. Then <a href="#workspace/scoreboard/add/${esc(r.id)}">log it on the scoreboard</a>.</div>`;
    $("#gShare").addEventListener("click", async e => { try { const x = await call(`api/reels/${r.id}/share`, {}); copy(x.url || location.origin + "/s/" + r.id, "Share link copied"); } catch (err) { K().toast(err.message); } });
  }
}
function approve(b) {
  if (studio()) { K().toast(EDITS_OFF); return; }
  const tier = WS.plan && WS.plan.id !== "free" ? "paid" : "free";
  const wait = WS.queue ? WS.queue.startsIn[tier] + b.shots.length * MIN_PER_CLIP_NOW() : b.shots.length * MIN_PER_CLIP_NOW();
  confirmBox("Approve and render?", `${b.shots.length} shots, ready in ${mins(wait)}. ${WS.plan?.left?.drafts ? `This uses 1 of your ${WS.plan.left.drafts} video${WS.plan.left.drafts === 1 ? "" : "s"} left. ` : ""}You can cancel until it starts.`, "Approve", async () => {
    try { const r = await call(`api/boards/${b.id}/approve`, {}); track("board_approve"); refreshShell(); drawBoard($("#gWsBody"), r.board); }
    catch (e) {
      // The confirm box closes once this returns, so open the plans box just after it.
      if (e.status === 402) { setTimeout(() => quotaBox(e.message), 0); return; }
      throw e;
    }
  });
}
function quotaBox(message) {
  K().modal(`<h3 class="disp">You've used your videos</h3><p style="margin:0">${esc(message)}</p><div class="row" style="margin-top:12px"><button class="btn acc" id="gPlans">See plans</button><a class="btn ghost" href="#dfy" id="gDfyLink">Or have us make it</a></div>`);
  $("#gPlans")?.addEventListener("click", () => { K().closeModal(); K().openBilling?.(); });
  $("#gDfyLink")?.addEventListener("click", () => K().closeModal());
}
function confirmBox(title, text, cta, run) {
  K().modal(`<h3 class="disp">${esc(title)}</h3><p style="margin:0">${esc(text)}</p><div class="row" style="margin-top:14px"><button class="btn acc" id="gYes">${esc(cta)}</button><button class="btn ghost" id="gNo">Back</button></div><div id="gConfErr" aria-live="polite"></div>`);
  $("#gNo").addEventListener("click", () => K().closeModal());
  $("#gYes").addEventListener("click", async e => {
    const btn = e.currentTarget; K().setBusy(btn, true);
    try { await run(); K().closeModal(); }
    catch (err) { const box = $("#gConfErr"); if (box) box.innerHTML = errorBox(err); }
    finally { if (document.body.contains(btn)) K().setBusy(btn, false); }
  });
}
function copy(text, msg) {
  const done = () => K().toast(msg || "Copied");
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => fallback());
  else fallback();
  function fallback() { const t = document.createElement("textarea"); t.value = text; t.style.position = "fixed"; t.style.opacity = "0"; document.body.appendChild(t); t.select(); try { document.execCommand("copy"); done(); } catch { K().toast("Couldn't copy. Select the text and copy it."); } t.remove(); }
}

/* -- library */
let libFilter = "all";
function libItem(r) {
  const label = r.kind === "edit" ? (r.formatLabel || "Trend edit") : `${r.formatLabel || "Ad"} · with plain version`;
  // The character's art sits under the poster, so a missing poster never leaves an empty tile.
  const thumb = `style="background-image:${r.poster ? `url('${esc(r.poster)}'),` : ""}url('${art(r.who || "sherlock")}')"`;
  return `<div class="g-item"><div class="g-thumb" ${thumb}>${statusTag(r.status)}${r.status === "done" && r.video ? `<button class="g-link" data-play="${esc(r.video)}" style="position:absolute;inset:0;opacity:0" aria-label="Play">Play</button>` : r.status === "queued" ? `<span>Number ${r.position} in the queue<br>${mins(r.minutesLeft)}</span>` : r.status === "rendering" ? `<span>Rendering ${r.progress?.done || 0}/${r.progress?.total || "?"}<br>${mins(r.minutesLeft)} left</span>` : r.status === "failed" ? `<span>${esc(r.message || "The render failed.")}</span>` : ""}</div>
    <div class="g-body"><b>${esc(r.character || "")} × ${esc(r.brand || "")}</b><span class="g-muted">${esc(label)}</span><span class="g-muted">${new Date(r.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>
    <div class="g-actions">${r.status === "done" && r.video ? `<a class="btn sm" href="${esc(r.video)}" download>Download</a>` : ""}${r.status === "done" && r.holdoutVideo ? `<a class="btn ghost sm" href="${esc(r.holdoutVideo)}" download>Plain version</a>` : ""}${r.board ? `<a class="btn ghost sm" href="#workspace/board/${esc(r.board)}">Storyboard</a>` : ""}${r.cancellable ? `<button class="btn ghost sm" data-cancel="${esc(r.id)}">Cancel</button>` : ""}${r.status === "done" ? `<a class="btn ghost sm" href="#workspace/scoreboard/add/${esc(r.id)}">Log post</a>` : ""}</div></div></div>`;
}
function wireLib(root) {
  $$("[data-play]", root).forEach(b => b.addEventListener("click", () => { const box = b.closest(".g-thumb"); box.innerHTML = `<video src="${esc(b.dataset.play)}" controls autoplay playsinline></video>`; }));
  $$("[data-cancel]", root).forEach(b => b.addEventListener("click", () => confirmBox("Cancel this render?", "It hasn't started, so it won't count against your plan.", "Cancel render", async () => { await call(`api/reels/${b.dataset.cancel}/cancel`, {}); K().toast("Cancelled"); renderWorkspace(["library"]); })));
}
async function viewLibrary(body) {
  body.innerHTML = `<div class="g-skel"></div>`;
  const [reels, boards] = await Promise.all([get("api/reels"), get("api/boards")]);
  WS.reels = reels.reels; WS.boards = boards.boards;
  const drafts = WS.boards.filter(b => b.status === "draft" || b.status === "failed");
  const draw = () => {
    const list = WS.reels.filter(r => libFilter === "all" || (libFilter === "edit" ? r.kind === "edit" : r.kind !== "edit"));
    body.innerHTML = `${drafts.length ? `<h2 class="g-h3" style="margin:0 0 12px">Drafts</h2><div class="g-grid three" style="margin-bottom:32px">${drafts.slice(0, 9).map(b => `<a class="g-card tight" href="#workspace/board/${esc(b.id)}" style="text-decoration:none;color:inherit"><div class="g-spread"><b>${esc(b.title)}</b>${statusTag(b.status)}</div><p class="g-small g-muted" style="margin:6px 0 0">${esc(b.character)} · ${esc(b.product.name)} · edited ${new Date(b.updatedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</p></a>`).join("")}</div>` : ""}
      <div class="g-spread" style="margin-bottom:12px"><h2 class="g-h3">Videos</h2><div class="g-filter" style="margin:0" role="group" aria-label="Show">${[["all", "All"], ["edit", "Trend edits"], ["ad", "Measured ads"]].map(([k, l]) => `<button class="g-chip" data-lf="${k}" aria-pressed="${libFilter === k}">${l}</button>`).join("")}</div></div>
      ${list.length ? `<div class="g-lib">${list.map(libItem).join("")}</div>` : `<div class="g-empty"><h3>No videos ${libFilter === "all" ? "yet" : "of this kind yet"}</h3><p>Approve a storyboard and the video appears here while it renders.</p><a class="btn acc" href="#workspace/create">Create a video</a></div>`}`;
    $$("[data-lf]", body).forEach(b => b.addEventListener("click", () => { libFilter = b.dataset.lf; draw(); }));
    wireLib(body);
  };
  draw();
  if (WS.reels.some(r => r.status === "queued" || r.status === "rendering")) poll(() => location.hash === "#workspace/library" ? renderWorkspace(["library"]) : null, 20000);
}

/* -- scoreboard */
async function viewScore(body, addReel) {
  body.innerHTML = `<div class="g-skel"></div>`;
  const [posts, reels] = await Promise.all([get("api/posts"), get("api/reels").catch(() => ({ reels: [] }))]);
  await loadBoard();
  const s = posts.summary, list = posts.posts, done = reels.reels.filter(r => r.status === "done");
  const fmtOpts = [...edits().map(f => [f.id, fmtName(f)]), ...ads().map(a => ["ad:" + a.trend, a.name])];
  const charOpts = Object.values(CAST).filter(c => !c.paused).sort((a, b) => a.name.localeCompare(b.name));
  const maxF = Math.max(1, ...s.byFormat.map(x => x.medianViews || 0)), maxC = Math.max(1, ...s.byCharacter.map(x => x.medianViews || 0));
  body.innerHTML = `
    <div class="g-kpis" style="margin-bottom:24px">
      <div class="g-kpi"><b>${compact(s.views7d)}</b><span>views gained, 7 days</span></div>
      <div class="g-kpi"><b>${compact(s.views)}</b><span>views, all posts</span></div>
      <div class="g-kpi"><b>${pct(s.medianEngagement)}</b><span>median engagement</span></div>
      <div class="g-kpi"><b>${s.posts}</b><span>posts tracked</span></div>
      <div class="g-kpi"><b>${s.ads.campaigns ? `${s.ads.won} won` : "–"}</b><span>${s.ads.campaigns ? `${s.ads.running} running · ${s.ads.lost} lost` : "ad tests"} · <a href="#campaigns">open</a></span></div>
    </div>
    <details class="g-card tight" id="gAddPost" ${addReel || !list.length ? "open" : ""}><summary style="cursor:pointer;font-weight:600">Add a post</summary>
      <form class="g-form" id="gPostForm" style="margin-top:14px" novalidate>
        <div class="g-two"><label class="g-field"><span>Link to the post</span><input name="url" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="instagram.com/reel/… or youtube.com/shorts/…" required></label>
          <label class="g-field"><span>Posted on</span><input name="postedAt" type="date" max="${today()}" value="${today()}"></label></div>
        <div class="g-two"><label class="g-field"><span>Which video is it? <small class="g-muted">(optional)</small></span><select name="reel"><option value="">Not made on Kirdaar / skip</option>${done.map(r => `<option value="${esc(r.id)}" ${r.id === addReel ? "selected" : ""}>${esc((r.formatLabel || "Video") + " · " + (r.character || ""))} · ${new Date(r.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</option>`).join("")}</select></label>
          <label class="g-field"><span>Format <small class="g-muted">(optional)</small></span><select name="format"><option value="">–</option>${fmtOpts.map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join("")}</select></label>
          <label class="g-field"><span>Character <small class="g-muted">(optional)</small></span><select name="who"><option value="">–</option>${charOpts.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}</select></label></div>
        <p class="g-small g-muted" style="margin:0">Numbers so far, from Instagram Insights or YouTube Studio (optional; you can add them later):</p>
        <div class="g-two">${["views", "likes", "comments", "shares", "saves"].map(k => `<label class="g-field"><span>${k[0].toUpperCase() + k.slice(1)}</span><input name="${k}" inputmode="numeric" pattern="[0-9,]*" placeholder="0"></label>`).join("")}</div>
        <div class="g-row"><button class="btn acc" type="submit">Add to scoreboard</button><span id="gPostErr" aria-live="polite"></span></div>
      </form></details>
    ${list.length ? `
      <h2 class="g-h3" style="margin:28px 0 12px">Posts</h2>
      <div class="g-tablewrap"><table class="g-table"><thead><tr><th>Post</th><th>Format · character</th><th>Posted</th><th class="n">Views</th><th class="n">Engagement</th><th class="n">Shares</th><th>Updated</th><th></th></tr></thead><tbody>
      ${list.map(p => `<tr><td><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.title)}</a> <span class="g-tag" style="margin-left:4px">${esc(p.platform)}</span>${p.check ? ` <span class="g-tag warn" title="More likes, shares or saves than views is usually a typo">check</span>` : ""}</td>
        <td data-l="" class="g-muted">${esc([p.formatName, p.character].filter(Boolean).join(" · ") || "–")}</td><td data-l="Posted" class="g-muted">${dayLabel(p.postedAt)}</td>
        <td class="n" data-l="Views">${num(p.latest?.views)}</td><td class="n" data-l="Engagement">${pct(p.engagement)}</td><td class="n" data-l="Shares">${num(p.latest?.shares)}</td>
        <td data-l="Updated" class="g-muted">${p.latest ? dayLabel(p.latest.at) : "never"}</td>
        <td class="g-act"><div class="g-row" style="justify-content:flex-end"><button class="btn sm" data-upd="${esc(p.id)}">Update numbers</button><button class="btn ghost sm" data-del="${esc(p.id)}" aria-label="Remove ${esc(p.title)}">Remove</button></div></td></tr>`).join("")}
      </tbody></table></div>
      <div class="g-grid two" style="margin-top:24px">
        <div class="g-card"><b>Median views by format</b><div class="g-bars" style="margin-top:12px">${s.byFormat.length ? s.byFormat.map(x => `<div class="g-bar"><span>${esc(x.name)} <span class="g-muted">(${x.posts})</span></span><span class="g-muted">${compact(x.medianViews)}</span><i><b style="width:${Math.round(100 * (x.medianViews || 0) / maxF)}%"></b></i></div>`).join("") : `<p class="g-small g-muted">Tag posts with a format to compare them.</p>`}</div></div>
        <div class="g-card"><b>Median views by character</b><div class="g-bars" style="margin-top:12px">${s.byCharacter.length ? s.byCharacter.map(x => `<div class="g-bar"><span>${esc(x.name)} <span class="g-muted">(${x.posts})</span></span><span class="g-muted">${compact(x.medianViews)}</span><i><b style="width:${Math.round(100 * (x.medianViews || 0) / maxC)}%"></b></i></div>`).join("") : `<p class="g-small g-muted">Tag posts with a character to compare them.</p>`}</div></div>
      </div>
      <p class="g-small g-muted" style="margin-top:12px">Medians, not averages, so one viral post doesn't hide the rest. Engagement is likes, comments, shares and saves per view.</p>`
    : `<div class="g-empty" style="margin-top:24px"><h3>Nothing on the scoreboard yet</h3><p>When you post a video, paste its link above with the views so far. Come back after a few days and update the numbers; the scoreboard shows what each format and character earns.</p></div>`}`;
  const form = $("#gPostForm");
  form.reel.addEventListener("change", () => { const r = done.find(x => x.id === form.reel.value); if (r) { if (r.kind === "edit" && fmtOpts.some(([k]) => k === r.format)) form.format.value = r.format; else if (r.trend) form.format.value = "ad:" + r.trend; form.who.value = r.who || ""; } });
  if (addReel) { form.reel.dispatchEvent(new Event("change")); setTimeout(() => form.url.focus(), 50); }
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = form.querySelector("button[type=submit]"), err = $("#gPostErr");
    const n = Object.fromEntries(["views", "likes", "comments", "shares", "saves"].map(k => [k, form[k].value.trim()]).filter(([, v]) => v !== ""));
    if (!form.url.value.trim()) { err.innerHTML = `<span style="color:var(--bad)">Paste the link to the post.</span>`; form.url.focus(); return; }
    if (Object.keys(n).length && !("views" in n)) { err.innerHTML = `<span style="color:var(--bad)">Add the views too, or leave all the numbers empty.</span>`; return; }
    K().setBusy(btn, true); err.textContent = "";
    try {
      await call("api/posts", { url: form.url.value.trim(), postedAt: form.postedAt.value, reel: form.reel.value, format: form.format.value, who: form.who.value, ...(Object.keys(n).length ? { numbers: { ...n, at: today() < form.postedAt.value ? form.postedAt.value : today() } } : {}) });
      track("post_added"); K().toast("Added to your scoreboard");
      if (location.hash !== "#workspace/scoreboard") history.replaceState(null, "", "#workspace/scoreboard");
      viewScore(body, "");
    } catch (x) { err.innerHTML = `<span style="color:var(--bad)">${esc(x.message)}</span>`; }
    finally { if (document.body.contains(btn)) K().setBusy(btn, false); }
  });
  $$("[data-upd]", body).forEach(b => b.addEventListener("click", () => updateNumbers(list.find(p => p.id === b.dataset.upd), () => viewScore(body, ""))));
  $$("[data-del]", body).forEach(b => b.addEventListener("click", () => confirmBox("Remove this post?", "Its numbers are removed from the scoreboard. The post itself is not touched.", "Remove", async () => { await call("api/posts/" + b.dataset.del, undefined, "DELETE"); viewScore(body, ""); })));
}
function updateNumbers(p, then) {
  if (!p) return;
  const l = p.latest || {};
  K().modal(`<h3 class="disp">Update numbers</h3><p class="muted" style="margin:0">${esc(p.title)}. Copy them from Instagram Insights or YouTube Studio. One entry a day; entering today again replaces today's.</p>
    <form class="g-form" id="gNumForm" novalidate><label class="g-field"><span>As of</span><input name="at" type="date" min="${esc(p.postedAt)}" max="${today()}" value="${today()}"></label>
    <div class="g-two">${["views", "likes", "comments", "shares", "saves"].map(k => `<label class="g-field"><span>${k[0].toUpperCase() + k.slice(1)}</span><input name="${k}" inputmode="numeric" value="${l[k] ?? ""}" placeholder="0"></label>`).join("")}</div>
    <div class="row"><button class="btn acc" type="submit">Save</button></div><div id="gNumErr" aria-live="polite"></div></form>`);
  const f = $("#gNumForm");
  f.views.focus(); f.views.select();
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = f.querySelector("button"); K().setBusy(btn, true);
    try { await call(`api/posts/${p.id}/numbers`, { at: f.at.value, ...Object.fromEntries(["views", "likes", "comments", "shares", "saves"].map(k => [k, f[k].value.trim()])) }); K().closeModal(); K().toast("Numbers saved"); then(); }
    catch (x) { $("#gNumErr").innerHTML = errorBox(x); }
    finally { if (document.body.contains(btn)) K().setBusy(btn, false); }
  });
}

/* -- brand kit */
const CATS = ["Food & beverage", "Fintech & payments", "Lending & credit", "Edtech", "Travel", "Apparel & beauty", "Health supplements", "Kids' products", "Apps & services"];
const TONES = ["Playful", "Premium", "Bold", "Warm", "Witty", "Calm"];
const AUDS = { genz: "Gen Z, 16–24", pros: "Professionals, 25–45", women: "Women, 25–40", parents: "Parents of young kids", kids: "Kids 6–12 (via parents)", older: "Adults 55+" };
async function viewKit(body) {
  body.innerHTML = `<div class="g-skel"></div>`;
  const r = await get("api/brandkit");
  let kit = JSON.parse(JSON.stringify(r.kit)), saved = JSON.stringify(r.kit);
  const valid = CATS.filter(c => c !== "Apps & services");
  const draw = () => {
    body.innerHTML = `<div class="g-grid two" style="align-items:start">
      <form class="g-form" id="gKit" novalidate>
        <div class="g-card g-form"><h2 class="g-h3">Your brand</h2>
          <div class="g-row" style="align-items:flex-end"><label class="g-field" style="flex:1 1 260px"><span>Website or a product page</span><input name="site" inputmode="url" autocapitalize="off" spellcheck="false" value="${esc(kit.site)}" placeholder="yourbrand.in"></label><button class="btn ghost" type="button" id="gRead">Fill from the page</button></div>
          <div id="gReadOut"></div>
          <div class="g-two"><label class="g-field"><span>Brand name</span><input name="name" maxlength="60" value="${esc(kit.name)}" required></label>
            <label class="g-field"><span>Category</span><select name="category"><option value="">Choose…</option>${valid.map(c => `<option ${c === kit.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select><small>Decides which characters can appear. We don't make ads for alcohol, betting or politics.</small></label></div>
          <div class="g-field"><span>Tone <small class="g-muted">(up to 3)</small></span><div class="g-chips">${TONES.map(t => `<button type="button" class="g-chip" data-tone="${t}" aria-pressed="${kit.tone.includes(t)}">${t}</button>`).join("")}</div></div>
          <div class="g-two"><label class="g-field"><span>Main audience</span><select name="audience"><option value="">Choose…</option>${Object.entries(AUDS).map(([k, l]) => `<option value="${k}" ${k === kit.audience ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
            <label class="g-field"><span>Standing offer <small class="g-muted">(optional)</small></span><input name="offer" maxlength="100" value="${esc(kit.offer)}" placeholder="20% off your first order"><small>Only offers you actually run; ads never invent one.</small></label></div>
          <div class="g-field"><span>Logo <small class="g-muted">(optional)</small></span><div class="g-row">${kit.logo ? `<span class="g-tag ok">Logo added</span><button type="button" class="g-link" id="gLogoDel">Remove</button>` : ""}<label class="btn ghost sm" style="cursor:pointer">Upload logo<input type="file" accept="image/png,image/jpeg,image/webp" id="gLogo" hidden></label></div></div>
        </div>
        <div class="g-card g-form"><div class="g-spread"><h2 class="g-h3">Products</h2><span class="g-small g-muted">${kit.products.length}/12</span></div>
          <p class="g-small g-muted" style="margin:0">A clear photo of each product on a plain background makes it look like yours in the video.</p>
          ${kit.products.map((p, i) => `<div class="g-card tight" data-p="${i}" style="background:var(--s2)"><div class="g-two"><label class="g-field"><span>Product ${i + 1}</span><input data-pn="${i}" maxlength="80" value="${esc(p.name)}" placeholder="No-sugar masala chai premix"></label>
            <label class="g-field"><span>Link <small class="g-muted">(optional)</small></span><input data-pu="${i}" inputmode="url" value="${esc(p.url)}" placeholder="yourbrand.in/products/…"></label></div>
            <div class="g-row" style="margin-top:10px">${p.photo ? `<span class="g-tag ok">Photo added</span>` : `<span class="g-tag warn">No photo</span>`}<label class="btn ghost sm" style="cursor:pointer">${p.photo ? "Replace photo" : "Add photo"}<input type="file" accept="image/png,image/jpeg,image/webp" data-pp="${i}" hidden></label><button type="button" class="g-link" data-pr="${i}" style="margin-left:auto">Remove</button></div></div>`).join("")}
          ${kit.products.length < 12 ? `<button type="button" class="btn ghost sm" id="gAddProd">+ Add a product</button>` : ""}
        </div>
        <div class="g-row" style="position:sticky;bottom:12px;background:color-mix(in srgb,var(--bg) 85%,transparent);backdrop-filter:blur(8px);padding:10px;border-radius:12px;border:1px solid var(--line)"><button class="btn acc" type="submit" id="gKitSave">Save brand kit</button><span class="g-small g-muted" id="gKitState" aria-live="polite">${JSON.stringify(kit) === saved ? "All changes saved" : "Unsaved changes"}</span></div>
        <div id="gKitErr"></div>
      </form>
      <aside class="g-card"><h2 class="g-h3">What we use it for</h2><ul class="g-small g-muted" style="padding-left:18px;line-height:1.7;margin:10px 0 0"><li>The product in every shot, from your photo</li><li>Your brand name on the end card</li><li>Which characters may appear: some are kept out of children's products, supplements or finance</li><li>The tone and audience of every script</li></ul>
        <p class="g-small g-muted">Your kit is shared with everyone signed in from ${esc(K().me.org)}.</p></aside></div>`;
    wireKit();
  };
  const dirty = () => { WS.kitDirty = JSON.stringify(kit) !== saved; const st = $("#gKitState"); if (st) st.textContent = WS.kitDirty ? "Unsaved changes" : "All changes saved"; };
  const wireKit = () => {
    const f = $("#gKit");
    ["site", "name", "category", "audience", "offer"].forEach(k => f[k].addEventListener("input", () => { kit[k] = f[k].value; dirty(); }));
    $$("[data-tone]", f).forEach(b => b.addEventListener("click", () => {
      const t = b.dataset.tone, on = kit.tone.includes(t);
      if (!on && kit.tone.length >= 3) return K().toast("Pick up to three tones.");
      kit.tone = on ? kit.tone.filter(x => x !== t) : [...kit.tone, t]; b.setAttribute("aria-pressed", !on); dirty();
    }));
    $$("[data-pn]", f).forEach(i => i.addEventListener("input", () => { kit.products[+i.dataset.pn].name = i.value; dirty(); }));
    $$("[data-pu]", f).forEach(i => i.addEventListener("input", () => { kit.products[+i.dataset.pu].url = i.value; dirty(); }));
    $$("[data-pr]", f).forEach(b => b.addEventListener("click", () => { kit.products.splice(+b.dataset.pr, 1); dirty(); draw(); }));
    $$("[data-pp]", f).forEach(inp => inp.addEventListener("change", async () => { const id = await upload(inp.files[0]); if (id) { kit.products[+inp.dataset.pp].photo = id; dirty(); draw(); } }));
    $("#gAddProd")?.addEventListener("click", () => { kit.products.push({ name: "", url: "", photo: "" }); dirty(); draw(); setTimeout(() => $(`[data-pn="${kit.products.length - 1}"]`)?.focus(), 30); });
    $("#gLogo")?.addEventListener("change", async e => { const id = await upload(e.target.files[0]); if (id) { kit.logo = id; dirty(); draw(); } });
    $("#gLogoDel")?.addEventListener("click", () => { kit.logo = ""; dirty(); draw(); });
    $("#gRead").addEventListener("click", async e => {
      const url = f.site.value.trim(), out = $("#gReadOut");
      if (!url) { out.innerHTML = `<p class="g-small" style="color:var(--bad)">Paste your website or a product page first.</p>`; return; }
      K().setBusy(e.currentTarget, true); out.innerHTML = "";
      try {
        const d = await get("api/brand?url=" + encodeURIComponent(url));
        const filled = [];
        if (d.brand && !kit.name) { kit.name = d.brand; filled.push("brand name"); }
        if (d.product && !kit.products.some(p => p.name.toLowerCase() === d.product.toLowerCase()) && kit.products.length < 12) { kit.products.push({ name: d.product, url: d.url || "", photo: "" }); filled.push("a product"); }
        if (!kit.category) { const g = guessCat([d.product, d.description].join(" ")); if (g) { kit.category = g; filled.push("category (check it)"); } }
        dirty(); draw();
        $("#gReadOut").innerHTML = `<div class="g-note ${filled.length ? "ok" : "info"}">${filled.length ? `Filled in ${esc(filled.join(", "))} from the page. Check them and add a product photo.` : "We read the page but found nothing new to fill in."}</div>`;
      } catch (x) { out.innerHTML = errorBox(x); }
      finally { const b = $("#gRead"); if (b) K().setBusy(b, false); }
    });
    f.addEventListener("submit", async e => {
      e.preventDefault();
      const btn = $("#gKitSave"), err = $("#gKitErr");
      kit.products = kit.products.filter(p => p.name.trim() || p.photo || p.url.trim());
      K().setBusy(btn, true); err.innerHTML = "";
      try { const x = await call("api/brandkit", kit, "PUT"); kit = JSON.parse(JSON.stringify(x.kit)); saved = JSON.stringify(x.kit); WS.kitDirty = false; WS.kit = x; track("kit_saved"); draw(); K().toast(x.complete ? "Brand kit saved" : `Saved. Still to add: ${x.missing.join(", ")}`); refreshShell(); }
      catch (x) { err.innerHTML = errorBox(x); err.scrollIntoView({ block: "nearest" }); }
      finally { const b = $("#gKitSave"); if (b) K().setBusy(b, false); }
    });
  };
  draw();
}
function guessCat(text) {
  const words = (() => { try { return JSON.parse($("#castData")?.textContent || "{}").categoryWords || {}; } catch { return {}; } })();
  const t = String(text || "").toLowerCase(); let best = "", n = 0;
  for (const [cat, ws] of Object.entries(words)) { const h = ws.filter(w => new RegExp("(^|[^a-z])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(t)).length; if (h > n) { n = h; best = cat; } }
  return CATS.includes(best) ? best : "";
}
// Photos are shrunk in the browser to at most 1600 px, so phone photos fit under the 4 MB limit.
async function upload(file) {
  if (!file) return "";
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { K().toast("Use a JPEG, PNG or WebP photo."); return ""; }
  if (file.size > 25e6) { K().toast("That photo is too large. Use one under 25 MB."); return ""; }
  try {
    const data = await shrink(file);
    const r = await call("api/uploads", { data });
    return r.id;
  } catch (e) { K().toast(e.message || "Couldn't upload that photo."); return ""; }
}
function shrink(file) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement("canvas");
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      ok(c.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => { URL.revokeObjectURL(url); no({ message: "That file isn't a photo we can read." }); };
    img.src = url;
  });
}

/* ---------- done for you */
const DFY_OPTS = { goals: { awareness: "Get noticed: reach and followers", launch: "Launch a product or a season", performance: "Lower cost per sale on ads", series: "A recurring series on our own feed" }, budgets: { "under-50k": "Under ₹50,000", "50k-2l": "₹50,000 to ₹2 lakh", "2l-5l": "₹2 lakh to ₹5 lakh", "5l-plus": "Over ₹5 lakh", unsure: "Not sure yet" }, timelines: { "2-weeks": "Within 2 weeks", month: "This month", quarter: "This quarter", exploring: "Just exploring" } };
let dfySent = null;
async function renderDfy() {
  const root = $("#gDfy"); if (!root) return;
  track("dfy_open", 1);
  if (dfySent) return drawSent(root, dfySent);
  await loadBoard();
  const me = K().me, o = DFY_OPTS;
  root.innerHTML = `<div class="g-dfy"><div><p class="g-eyebrow">Done for you</p><h1 class="g-h2">We make the series, you approve it</h1>
      <p class="g-lead">For launches, festive pushes and recurring series. We pick the trend, cast the character, direct every shot and deliver the episodes, using the same studio and formats you can use yourself.</p>
      <ol class="g-process">
        <li><span><b>Send the brief</b>The goal, the product and when you need it. Five minutes.</span></li>
        <li><span><b>We reply with a plan and a quote</b>Formats, characters and episode count, priced per project.</span></li>
        <li><span><b>You approve every storyboard</b>Nothing renders without your yes, as in the self-serve studio.</span></li>
        <li><span><b>Episodes arrive in your workspace</b>With the sound cue, captions, and the scoreboard ready to track them.</span></li>
      </ol>
      <p class="g-small g-muted" style="margin-top:20px">Prefer to do it yourself? <a href="#formats">This week's formats</a> are open to every plan.</p></div>
    <form class="g-card g-form" id="gDfyForm" novalidate>
      <div class="g-two"><label class="g-field"><span>Your name</span><input name="name" maxlength="80" autocomplete="name" required></label>
        <label class="g-field"><span>Role <small class="g-muted">(optional)</small></span><input name="role" maxlength="80" placeholder="Head of growth" autocomplete="organization-title"></label></div>
      <div class="g-two"><label class="g-field"><span>${studio() ? "Email" : "Work email"}</span><input name="email" type="email" maxlength="254" autocomplete="email" value="${esc(me?.email || "")}" required></label>
        <label class="g-field"><span>Company</span><input name="company" maxlength="80" autocomplete="organization" required></label></div>
      <label class="g-field"><span>Website <small class="g-muted">(optional)</small></span><input name="site" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="yourbrand.in"></label>
      <div class="g-field"><span>What should it do for you?</span><div class="g-choice">${Object.entries(o.goals).map(([k, l]) => `<label><input type="radio" name="goal" value="${k}"><span>${esc(l)}</span></label>`).join("")}</div></div>
      <div class="g-two"><label class="g-field"><span>Budget for this project</span><select name="budget"><option value="">Choose…</option>${Object.entries(o.budgets).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></label>
        <label class="g-field"><span>When do you need it?</span><select name="timeline"><option value="">Choose…</option>${Object.entries(o.timelines).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></label></div>
      ${edits().length ? `<div class="g-field"><span>Formats you like <small class="g-muted">(optional)</small></span><div class="g-chips">${edits().map(f => `<button type="button" class="g-chip" data-df="${esc(f.id)}" aria-pressed="false">${esc(fmtName(f))}</button>`).join("")}</div></div>` : ""}
      <label class="g-field"><span>The brief</span><textarea name="brief" maxlength="2000" rows="6" placeholder="What you sell, who buys it, what you want people to do, any dates or characters in mind." required></textarea><div class="g-count" id="gBriefCount">0 / 2000</div></label>
      <label class="g-hp" aria-hidden="true">Leave this empty<input name="hp" tabindex="-1" autocomplete="off"></label>
      <div class="g-row"><button class="btn acc" type="submit">Send the brief</button><span class="g-small g-muted">We reply by email.</span></div>
      <div id="gDfyErr" aria-live="polite"></div>
    </form></div>`;
  const f = $("#gDfyForm");
  // Booked from a character sheet on the studio roster: start the brief with that character.
  try { const who = sessionStorage.getItem("castly:book"); if (who && f && !f.brief.value) { f.brief.value = `We'd like to book ${who} for `; sessionStorage.removeItem("castly:book"); } } catch (e) {}
  $$("[data-df]", f).forEach(b => b.addEventListener("click", () => b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true")));
  f.brief.addEventListener("input", () => { $("#gBriefCount").textContent = `${f.brief.value.length} / 2000`; });
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = f.querySelector("button[type=submit]"), out = $("#gDfyErr");
    $$(".g-field.err", f).forEach(x => x.classList.remove("err"));
    const need = [["name", "your name"], ["email", "your email"], ["company", "your company"], ["budget", "a budget range"], ["timeline", "when you need it"]].filter(([k]) => !f[k].value.trim());
    if (!f.querySelector("input[name=goal]:checked")) need.push(["goal", "what it should do"]);
    if (f.brief.value.trim().length < 20) need.push(["brief", "a sentence or two of brief"]);
    if (need.length) { need.forEach(([k]) => (f[k]?.closest?.(".g-field") || f.querySelector("input[name=goal]")?.closest(".g-field"))?.classList.add("err")); out.innerHTML = `<div class="g-note bad" role="alert">Add ${esc(need.map(x => x[1]).join(", "))}.</div>`; return; }
    K().setBusy(btn, true); out.innerHTML = "";
    try {
      const r = await call("api/dfy", { name: f.name.value, role: f.role.value, email: f.email.value, company: f.company.value, site: f.site.value, goal: f.querySelector("input[name=goal]:checked").value, budget: f.budget.value, timeline: f.timeline.value, brief: f.brief.value, hp: f.hp.value, formats: $$("[data-df][aria-pressed=true]", f).map(b => b.dataset.df) });
      dfySent = { id: r.id, email: f.email.value, company: f.company.value }; drawSent(root, dfySent); scrollTo({ top: 0 });
    } catch (x) { out.innerHTML = errorBox(x); }
    finally { if (document.body.contains(btn)) K().setBusy(btn, false); }
  });
}
function drawSent(root, d) {
  root.innerHTML = `<div class="g-card g-done" style="max-width:620px;margin:40px auto"><p class="g-eyebrow">Brief received</p><h1 class="g-h2" style="font-size:32px">Thanks. We'll be in touch.</h1>
    <p class="g-lead" style="margin-left:auto;margin-right:auto">We'll reply to ${esc(d.email)} with questions or a plan and quote for ${esc(d.company)}. Your reference is <span class="g-ref">${esc(d.id)}</span>.</p>
    <div class="g-row" style="justify-content:center;margin-top:20px"><a class="btn acc" href="#formats">See this week's formats</a><button class="btn ghost" id="gAnother">Send another brief</button></div></div>`;
  $("#gAnother").addEventListener("click", () => { dfySent = null; renderDfy(); });
}

/* ---------- the ROI pilot (pilot.mjs): terms, a calculator, the application, and shared statements */
const rs = n => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");
const PILOT_FALLBACK = { terms: { base: 49999, share: 0.2, cap: 100000, seats: 5, minMonthlySpend: 300000, adsPerMonth: 12, days: 28 }, text: [], spend: { "under-3l": "Under ₹3 lakh a month", "3l-10l": "₹3 lakh to ₹10 lakh", "10l-50l": "₹10 lakh to ₹50 lakh", "50l-plus": "Over ₹50 lakh" }, access: { read: "Yes, read access to our ad account", export: "We'd rather send an Ads Manager export each week", unsure: "Need to check internally" }, rule: { minConversions: 100, lateConversions: 50, maxDays: 28, budgetTolerance: 0.1 } };
let pilotP = null;
// Plain fetch, like the board: the page may not have settled its mode when the landing first draws.
// Reads that don't need a session; they work before the page has settled its mode.
async function fetchJSON(path) {
  let r; try { r = await fetch(path); } catch { throw { code: "network", message: "Couldn't reach Kirdaar. Check your connection and try again." }; }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw { status: r.status, code: d.code, message: d.message || "Something went wrong." };
  return d;
}
function loadPilot() { return pilotP ||= fetch("api/pilot").then(r => r.ok ? r.json() : Promise.reject()).catch(() => { pilotP = null; return null; }); }
let pilotSent = null;
async function renderPilot(parts) {
  const root = $("#gPilot"); if (!root) return;
  if (parts[0] === "statement" && parts[1]) return renderStatement(root, parts[1]);
  track("roi_open", 1);
  if (pilotSent) return drawPilotSent(root, pilotSent);
  root.innerHTML = `<div class="g-skel" style="min-height:420px"></div>`;
  const P = (await loadPilot()) || PILOT_FALLBACK, t = P.terms, r = P.rule, me = K().me;
  const share = Math.round(t.share * 100);
  root.innerHTML = `<div class="g-pilot">
    <div class="g-dfy"><div><p class="g-eyebrow">ROI pilot · ${t.seats} brands this round</p><h1 class="g-h2">Pay for ads that lower your cost per sale</h1>
      <p class="g-lead">One month. Up to ${t.adsPerMonth} new ads. Tested against yours.</p>
      <div class="g-kpis g-pnums">
        <div class="g-kpi"><b>${rs(t.base)}</b><span>a month, base</span></div>
        <div class="g-kpi"><b>${share}%</b><span>of what you save</span></div>
        <div class="g-kpi"><b>${rs(t.cap)}</b><span>most the share can be</span></div></div>
      <ul class="g-terms"><li>No savings, no share.</li><li>Numbers from your own ad account.</li><li>Stop at the end of any month.</li></ul>
      <details class="g-how"><summary>How we measure</summary>
      <ol class="g-process">
        <li><span><b>Same budget</b>Your ads are the control. Ours get the same spend, within ${Math.round(r.budgetTolerance * 100)}%.</span></li>
        <li><span><b>Your ad account keeps score</b>Read access, or a weekly Ads Manager export.</span></li>
        <li><span><b>All our ads vs all of yours</b>We don't get to pick our best one afterwards.</span></li>
        <li><span><b>Enough sales to tell</b>${r.minConversions} per side (${r.lateConversions} after ${r.maxDays} days), or base only.</span></li>
      </ol></details>
      <p class="g-small g-muted" style="margin-top:16px">Test prices, before tax. We measure results; we don't promise them.</p></div>
    <div class="g-stack">
      <div class="g-card g-form" id="gCalc" aria-labelledby="gCalcH"><h2 class="g-h3" id="gCalcH">What a month could look like</h2>
        <div class="g-two"><label class="g-field"><span>Monthly Meta ad spend (₹)</span><input name="spend" inputmode="numeric" value="1000000"></label>
          <label class="g-field"><span>Your cost per sale today (₹)</span><input name="cpa" inputmode="numeric" value="500"></label></div>
        <label class="g-field"><span>If our ads cost <b id="gLiftV">15% less</b> per sale</span><input name="lift" type="range" min="-30" max="40" step="5" value="15" aria-describedby="gLiftV"></label>
        <div id="gCalcOut" aria-live="polite"><div class="g-skel" style="min-height:120px"></div></div>
        <p class="g-small g-muted" style="margin:0">Illustration: half your spend on each side. Not a forecast.</p></div>
      <form class="g-card g-form" id="gPilotForm" novalidate><h2 class="g-h3">Apply for the pilot</h2>
        <div class="g-two"><label class="g-field"><span>Your name</span><input name="name" maxlength="80" autocomplete="name" required></label>
          <label class="g-field"><span>Role <small class="g-muted">(optional)</small></span><input name="role" maxlength="80" placeholder="Head of growth" autocomplete="organization-title"></label></div>
        <div class="g-two"><label class="g-field"><span>${studio() ? "Email" : "Work email"}</span><input name="email" type="email" maxlength="254" autocomplete="email" value="${esc(me?.email || "")}" required></label>
          <label class="g-field"><span>Brand</span><input name="company" maxlength="80" autocomplete="organization" required></label></div>
        <div class="g-two"><label class="g-field"><span>Website <small class="g-muted">(optional)</small></span><input name="site" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="yourbrand.in"></label>
          <label class="g-field"><span>Category <small class="g-muted">(optional)</small></span><input name="category" maxlength="60" placeholder="Skincare, snacks, apparel…"></label></div>
        <div class="g-two"><label class="g-field"><span>Monthly Meta ad spend</span><select name="spend"><option value="">Choose…</option>${Object.entries(P.spend).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></label>
          <label class="g-field"><span>Cost per sale today, ₹ <small class="g-muted">(optional)</small></span><input name="cpa" inputmode="numeric" maxlength="9"></label></div>
        <div class="g-field"><span>Could we see the numbers?</span><div class="g-choice">${Object.entries(P.access).map(([k, l]) => `<label><input type="radio" name="access" value="${k}"><span>${esc(l)}</span></label>`).join("")}</div></div>
        <label class="g-field"><span>Anything we should know <small class="g-muted">(optional)</small></span><textarea name="note" maxlength="1000" rows="3" placeholder="Your best ad now, how long it has run."></textarea></label>
        <label class="g-hp" aria-hidden="true">Leave this empty<input name="hp" tabindex="-1" autocomplete="off"></label>
        <div class="g-row"><button class="btn acc" type="submit">Apply</button><span class="g-small g-muted">Reply in 2 working days.</span></div>
        <div id="gPilotErr" aria-live="polite"></div>
      </form></div></div></div>`;
  wireCalc(t);
  const f = $("#gPilotForm");
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = f.querySelector("button[type=submit]"), out = $("#gPilotErr");
    $$(".g-field.err", f).forEach(x => x.classList.remove("err"));
    const need = [["name", "your name"], ["email", "your email"], ["company", "your brand"], ["spend", "your monthly ad spend"]].filter(([k]) => !f[k].value.trim());
    if (!f.querySelector("input[name=access]:checked")) need.push(["access", "how we'd see the numbers"]);
    if (need.length) { need.forEach(([k]) => (f[k]?.closest?.(".g-field") || f.querySelector("input[name=access]")?.closest(".g-field"))?.classList.add("err")); out.innerHTML = `<div class="g-note bad" role="alert">Add ${esc(need.map(x => x[1]).join(", "))}.</div>`; return; }
    K().setBusy(btn, true); out.innerHTML = "";
    try {
      const res = await call("api/pilot/apply", { name: f.name.value, role: f.role.value, email: f.email.value, company: f.company.value, site: f.site.value, category: f.category.value, spend: f.spend.value, cpa: f.cpa.value.replace(/[₹,\s]/g, ""), access: f.querySelector("input[name=access]:checked").value, note: f.note.value, hp: f.hp.value });
      pilotSent = { id: res.id, fit: res.fit, email: f.email.value, company: f.company.value, min: t.minMonthlySpend }; drawPilotSent(root, pilotSent); scrollTo({ top: 0 });
    } catch (x) { out.innerHTML = errorBox(x); }
    finally { if (document.body.contains(btn)) K().setBusy(btn, false); }
  });
}
function wireCalc(t) {
  const c = $("#gCalc"); if (!c) return;
  let timer = 0, seq = 0;
  const draw = async () => {
    const lift = Number(c.querySelector("[name=lift]").value) / 100;
    $("#gLiftV").textContent = lift === 0 ? "the same" : lift > 0 ? `${Math.round(lift * 100)}% less` : `${Math.round(-lift * 100)}% more`;
    const spend = c.querySelector("[name=spend]").value.replace(/[₹,\s]/g, ""), cpa = c.querySelector("[name=cpa]").value.replace(/[₹,\s]/g, "");
    const out = $("#gCalcOut"), my = ++seq;
    if (!(Number(spend) > 0) || !(Number(cpa) > 0)) { out.innerHTML = `<div class="g-note">Enter your monthly spend and cost per sale.</div>`; return; }
    try {
      const e = await fetchJSON(`api/pilot/estimate?spend=${encodeURIComponent(spend)}&cpa=${encodeURIComponent(cpa)}&lift=${lift}`);
      if (my !== seq) return;
      out.innerHTML = `<div class="g-kpis">
          <div class="g-kpi"><b>${rs(e.savings)}</b><span>you'd save</span></div>
          <div class="g-kpi"><b>${rs(e.fee.base)}</b><span>base fee</span></div>
          <div class="g-kpi"><b>${rs(e.fee.outcome)}</b><span>share of savings${e.fee.capped ? " (capped)" : ""}</span></div>
          <div class="g-kpi ${e.netToBrand >= 0 ? "pos" : "neg"}"><b>${e.netToBrand < 0 ? "−" : ""}${rs(Math.abs(e.netToBrand))}</b><span>${e.netToBrand >= 0 ? "left with you" : "net cost"}</span></div></div>
        <p class="g-small g-muted" style="margin:10px 0 0">${num(e.arms.castly.conversions)} sales from our half against ${num(e.arms.control.conversions)} from yours, at ${rs(e.arms.castly.spend)} each.${lift <= 0 ? ` If our ads don't win, you pay the base, ${rs(e.fee.base)}, and nothing more.` : ""}</p>
        ${e.belowMinimum ? `<div class="g-note info" style="margin-top:10px">Below about ${rs(t.minMonthlySpend)} a month, a month rarely has enough sales to tell the groups apart. The self-serve studio is the better start.</div>` : ""}`;
    } catch (x) { if (my === seq) out.innerHTML = errorBox(x, draw); }
  };
  c.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(draw, 250); });
  draw();
}
function drawPilotSent(root, d) {
  root.innerHTML = `<div class="g-card g-done" style="max-width:620px;margin:40px auto"><p class="g-eyebrow">Application received</p><h1 class="g-h2" style="font-size:32px">${d.fit === "small" ? "Thanks. Start with the studio." : "Thanks. We'll set up a call."}</h1>
    <p class="g-lead" style="margin-left:auto;margin-right:auto">${d.fit === "small" ? `The pilot needs about ${rs(d.min)} a month of ad spend for a month to show which ads sell for less. ${studio() ? `The self-serve studio lets ${esc(d.company)} pay only for what it renders, with a plain version to test against.` : `The self-serve studio gives ${esc(d.company)} two videos free, with a plain version of each to test against.`}` : `We'll write to ${esc(d.email)} within two working days to book 30 minutes on your current ads and how the control group would run for ${esc(d.company)}.`} Your reference is <span class="g-ref">${esc(d.id)}</span>.</p>
    <div class="g-row" style="justify-content:center;margin-top:20px">${d.fit === "small" ? (studio() ? `<a class="btn acc" href="#make">Make a video</a>` : `<a class="btn acc" href="#formats">Make a free video</a>`) : `<a class="btn acc" href="#formats">See this week's formats</a>`}<button class="btn ghost" id="gPilotAgain">Back to the pilot</button></div></div>`;
  $("#gPilotAgain").addEventListener("click", () => { pilotSent = null; renderPilot([]); });
}
const STATE_LABEL = { won: ["Our ads won", "ok"], lost: ["Your ads won", "bad"], void: ["No fair comparison", "info"], running: ["Not enough sales yet", "info"], none: ["No comparison", "info"] };
async function renderStatement(root, code) {
  root.innerHTML = `<div class="g-skel" style="min-height:420px"></div>`;
  let s;
  try { s = (await fetchJSON("api/pilot/statement/" + encodeURIComponent(code))).statement; }
  catch (x) { root.innerHTML = `<div class="g-empty"><h3>${x?.status === 404 ? "No statement at this link" : "Couldn't load the statement"}</h3><p>${esc(x?.message || "")}</p><p><a href="#pilot">About the ROI pilot</a></p></div>`; return; }
  const [label, tone] = STATE_LABEL[s.verdict.state] || STATE_LABEL.none;
  const row = (n, a) => `<tr><th scope="row">${n}</th><td>${rs(a.spend)}</td><td>${num(a.conversions)}</td><td>${a.cpa == null ? "–" : rs(a.cpa)}</td><td>${a.impressions ? num(a.impressions) : "–"}</td></tr>`;
  root.innerHTML = `<div class="g-stack" style="max-width:820px;margin:0 auto">
    <div><p class="g-eyebrow">ROI pilot statement · ${esc(dayLabel(s.from))} to ${esc(dayLabel(s.to))}</p><h1 class="g-h2">${esc(s.brand)}</h1></div>
    <div class="g-note ${tone}"><b>${esc(label)}.</b> ${esc(s.why)}</div>
    <div class="g-card" style="overflow-x:auto"><table class="g-table"><thead><tr><th></th><th>Spend</th><th>Sales</th><th>Cost per sale</th><th>Impressions</th></tr></thead>
      <tbody>${row("Kirdaar's ads", s.arms.castly)}${row("Your current ads", s.arms.control)}</tbody></table>
      <p class="g-small g-muted" style="margin:10px 0 0">From your ad account's “${esc(s.conversionColumn)}” column. ${s.ignoredRows ? `${s.ignoredRows} row(s) belonged to neither group and were left out.` : ""}</p>
      ${(s.warnings || []).map(w => `<div class="g-note bad" style="margin-top:8px">${esc(w)}</div>`).join("")}</div>
    <div class="g-card"><h2 class="g-h3">This month's fee</h2><div class="g-kpis" style="margin-top:12px">
      <div class="g-kpi"><b>${rs(s.savings)}</b><span>you saved</span></div><div class="g-kpi"><b>${rs(s.fee.base)}</b><span>base</span></div>
      <div class="g-kpi"><b>${rs(s.fee.outcome)}</b><span>${Math.round(s.terms.share * 100)}% of savings${s.fee.capped ? `, capped at ${rs(s.terms.cap)}` : ""}</span></div><div class="g-kpi"><b>${rs(s.fee.total)}</b><span>total, before GST</span></div></div></div>
    <p class="g-small g-muted">A statement from Kirdaar's ROI pilot. Both groups ran in the brand's own Meta ad account on matched budgets; the fee follows the terms on <a href="#pilot">the ROI pilot page</a>.</p></div>`;
}

/* ---------- misuse reports (MiniMax H3 licence, section V.5) */
const REASONS = { likeness: "Looks like a real person", ip: "Copies someone else's work or brand", harmful: "Harmful, hateful or explicit", minors: "Involves or targets children", misleading: "Misleading or not labelled as AI", other: "Something else" };
function misuse() {
  K().modal(`<h3 class="disp">Report misuse</h3><p class="muted" style="margin:0">Tell us about a video made on Kirdaar that shouldn't exist. We review every report and remove what breaks our rules or the law.</p>
    <form class="g-form" id="gMisuse" novalidate style="margin-top:10px">
      <label class="g-field"><span>Which video or page?</span><input name="url" maxlength="500" placeholder="Paste the link, or describe it"></label>
      <label class="g-field"><span>What's wrong?</span><select name="reason"><option value="">Choose…</option>${Object.entries(REASONS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></label>
      <label class="g-field"><span>Details</span><textarea name="details" maxlength="2000" rows="4" placeholder="What did you see, and why is it a problem?"></textarea></label>
      <label class="g-field"><span>Your email <small class="g-muted">(optional, if you want a reply)</small></span><input name="email" type="email" maxlength="254" autocomplete="email"></label>
      <label class="g-hp" aria-hidden="true">Leave empty<input name="hp" tabindex="-1" autocomplete="off"></label>
      <div class="row"><button class="btn acc" type="submit">Send report</button></div><div id="gMisErr" aria-live="polite"></div></form>`);
  const f = $("#gMisuse");
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = f.querySelector("button"); K().setBusy(btn, true);
    try {
      const r = await call("api/reports", { url: f.url.value, what: f.url.value, reason: f.reason.value, details: f.details.value, email: f.email.value, hp: f.hp.value });
      K().modal(`<h3 class="disp">Thanks, we have it</h3><p style="margin:0">Reference <b>${esc(r.id)}</b>. We review reports within two working days.</p>`);
    } catch (x) { $("#gMisErr").innerHTML = errorBox(x); }
    finally { if (document.body.contains(btn)) K().setBusy(btn, false); }
  });
  history.replaceState(null, "", location.pathname + "#studio");
}

/* ---------- routing */
let lastHash = location.hash.slice(1);
function route() {
  const h = location.hash.slice(1);
  const parts = h.split("/");
  // Leaving the brand kit with unsaved changes: ask, and if they stay, put the address and the panel back without re-rendering the form.
  if (WS.kitDirty && h !== lastHash && lastHash.startsWith("workspace/kit")) {
    if (!confirm("Your brand kit has unsaved changes. Leave without saving?")) { history.replaceState(null, "", "#" + lastHash); K().showTab("workspace"); return; }
    WS.kitDirty = false;
  }
  lastHash = h;
  if (parts[0] !== "workspace" || parts[1] !== "board") stopPoll();
  if (parts[0] === "formats") { K().showTab("formats"); renderFormats(); return; }
  if (parts[0] === "workspace") { K().showTab("workspace"); renderWorkspace(parts.slice(1).filter(Boolean)); return; }
  if (parts[0] === "dfy") { K().showTab("dfy"); renderDfy(); return; }
  if (parts[0] === "pilot") { K().showTab("pilot"); renderPilot(parts.slice(1).filter(Boolean)); return; }
  if (parts[0] === "misuse") { misuse(); return; }
  if (!h || h === "studio") renderLanding();
}
addEventListener("hashchange", route);
// The site mode arrives after the first paint: redraw the landing with the studio's copy.
addEventListener("castly:site", () => { landed = false; const h = location.hash.slice(1); if (!h || h === "studio") renderLanding(); });
addEventListener("castly:me", () => { const h = location.hash.slice(1); if (h.startsWith("workspace")) renderWorkspace(h.split("/").slice(1).filter(Boolean)); });
addEventListener("beforeunload", e => { if (WS.kitDirty || WS.dirty) { e.preventDefault(); e.returnValue = ""; } });
// The page script has already routed; take over the routes it does not know, and fill the landing page.
route();
renderLanding();
})();
