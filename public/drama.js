/* Kirdaar short drama, at /short-drama: a brand brief becomes a vertical series starring legends, with the
   brief, the series bible (Script), Cast & world, and Episodes that are written, approved and rendered one
   at a time. Uses the page's helpers through window.Castly and the API in dramas.mjs.
   Routes (hash, on /short-drama): #drama  #drama/<id>[/script|cast|episodes] */
(function(){
"use strict";
const K = () => window.Castly;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const mins = m => m <= 0 ? "now" : m < 60 ? `about ${Math.max(1, Math.round(m))} min` : `about ${(m / 60).toFixed(m < 600 ? 1 : 0).replace(/\.0$/, "")} h`;
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
// The studio site (html.studio) writes scripts but doesn't render episodes yet (studio.mjs refuses them there).
const studioSite = () => document.documentElement.classList.contains("studio");
let CAST = {};
try { for (const c of JSON.parse($("#castData")?.textContent || "{}").cast || []) CAST[c.id] = c; } catch {}
const OPTS_FALLBACK = { styles: { "desi-soap": "Desi soap", thriller: "Thriller", romcom: "Rom-com", period: "Period epic", comedy: "Sitcom" }, languages: { en: "English", hinglish: "Hinglish" }, episodes: [3, 5, 8], shots: 8 };
const S = { opts: null, sample: null, timer: null, list: null, form: { style: "desi-soap", episodes: 5, language: "en", lead: "" }, dirty: false };

async function call(path, body, method) {
  if (K()?.mode && K().mode !== "server") throw { message: "The studio is offline right now. Try again shortly." };
  try { return await K().api(path, body, method); }
  catch (e) { if (e instanceof TypeError || !e?.message) throw { message: "Couldn't reach Kirdaar. Check your connection and try again." }; throw e; }
}
const errorBox = e => `<div class="g-note bad" role="alert">${esc(e?.message || "Something went wrong.")}</div>`;
const track = e => { try { K().track(e, 1); } catch {} };
function stop() { clearTimeout(S.timer); S.timer = null; }
function later(fn, ms) { stop(); S.timer = setTimeout(() => document.hidden ? later(fn, ms) : fn(), ms); }
const avatar = c => c.kind === "legend" ? `<img src="${esc(c.art || `art/${c.who}-480.webp`)}" alt="">` : c.portrait ? `<img src="${esc(c.portrait)}" alt="">` : `<span>${esc((c.name || "?").split(" ").map(w => w[0]).join("").slice(0, 2))}</span>`;
const legendTag = `<span class="g-tag acc" title="Public domain; our licensed art keeps the face the same in every episode">Legend</span>`;

/* ---------- landing: the brief, the sample, the projects */
async function landing() {
  const root = $("#gDrama"); stop();
  track("drama_view");
  const me = K().me;
  root.innerHTML = `<div class="d-hero"><div>
      <p class="g-eyebrow">Microdrama <span class="g-tag ok" style="margin-left:6px">New</span></p>
      <h1 class="g-h2" style="font-size:clamp(32px,5vw,56px)">Your brand's own drama series, starring legends</h1>
      <p class="g-lead">Paste your brief. Kirdaar writes the series, casts characters people already know beside your product, ${studioSite() ? "and writes every episode. Rendering episodes to video is coming soon." : "and makes every episode. You approve each one before it renders."}</p>
      <div class="g-trust" style="text-shadow:none;color:var(--mut)"><span>A brief, not a script</span><span>Faces that hold across episodes</span><span>Your product written into the story</span></div>
    </div></div>
    <div class="d-grid">
      <form class="g-card g-form" id="dBrief" novalidate>
        <h2 class="g-h3">Your brief</h2>
        <div class="g-two"><label class="g-field"><span>Brand</span><input name="brand" maxlength="60" placeholder="Lumen Chai"></label>
          <label class="g-field"><span>What you sell</span><input name="product" maxlength="120" list="dProducts" placeholder="No-sugar masala chai premix"><datalist id="dProducts"></datalist></label></div>
        <label class="g-field"><span>About the brand and what the series should do</span><textarea name="about" maxlength="1200" rows="5" placeholder="Who buys it, what makes it different, the feeling you want people left with. A festival, a launch or a rival to beat, if there is one."></textarea><div class="g-count" id="dAboutCount">0 / 1200</div></label>
        <div class="g-field"><span>Genre</span><div class="g-chips" id="dStyles"></div></div>
        <div class="g-two">
          <div class="g-field"><span>Episodes</span><div class="g-chips" id="dEps"></div><small>About 30 to 45 seconds each.</small></div>
          <div class="g-field"><span>Dialogue</span><div class="g-chips" id="dLang"></div></div>
        </div>
        <label class="g-field"><span>Lead character <small class="g-muted">(optional)</small></span><select name="lead" id="dLead"><option value="">Let Kirdaar cast it</option>${Object.values(CAST).filter(c => !c.paused && c.status !== "bad").sort((a, b) => a.name.localeCompare(b.name)).map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}</select><small>We pick a rival legend and two characters from your brand's world to go with them.</small></label>
        <div class="g-row"><button class="btn acc" type="submit">${me ? "Write my series" : "Sign in and write my series"}</button><span class="g-small g-muted">The script is free. Each episode counts as one video.</span></div>
        <div id="dBriefErr" aria-live="polite"></div>
      </form>
      <aside id="dSample"><div class="g-skel" style="min-height:520px"></div></aside>
    </div>
    <section class="g-sec" aria-labelledby="dHowH"><div class="g-head"><div><p class="g-eyebrow">How it works</p><h2 class="g-h2" id="dHowH">From brief to finished episodes</h2></div></div>
      <div class="g-steps">
        <div class="g-card g-step"><h3 class="g-h3">Script</h3><p>A series bible from your brief: title, logline, characters, places, and every episode with its cliffhanger. Edit any of it.</p></div>
        <div class="g-card g-step"><h3 class="g-h3">Cast & world</h3><p>Two legends lead, with art that keeps their faces the same. Two characters from your world get portraits; places get stills; your product is the hero prop.</p></div>
        <div class="g-card g-step"><h3 class="g-h3">Episodes</h3><p>Each episode's shots and lines, written on demand. ${studioSite() ? "Episode rendering is coming soon; your scripts and cast are saved for it." : `You approve, it renders on our studio with subtitles and a "to be continued" card.`}</p></div>
        <div class="g-card g-step"><h3 class="g-h3">Post and keep score</h3><p>Download, post a part a day, and track every episode on the scoreboard.</p></div>
      </div>
      <p class="g-small g-muted" style="margin-top:14px">${studioSite() ? "Honest timing: the script takes two to three minutes. Rendering episodes into video is coming soon." : "Episodes are generated with MiniMax H3. Honest timing: the script takes two to three minutes. Each episode renders in 30 to 60 minutes on our studio GPU, longer when it is busy; paid plans go first."}</p>
    </section>
    <section class="g-sec" id="dMine" hidden><div class="g-head"><div><h2 class="g-h2" style="font-size:28px">Your series</h2></div></div><div class="g-grid three" id="dMineList"></div></section>`;
  await options();
  drawBriefControls();
  prefill();
  sampleCard();
  if (me) myList();
  const f = $("#dBrief");
  f.about.addEventListener("input", () => { $("#dAboutCount").textContent = `${f.about.value.length} / 1200`; });
  f.lead.value = S.form.lead;
  f.lead.addEventListener("change", () => { S.form.lead = f.lead.value; });
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const out = $("#dBriefErr"), btn = f.querySelector("button[type=submit]");
    const brief = { brand: f.brand.value.trim(), product: f.product.value.trim(), about: f.about.value.trim(), style: S.form.style, episodes: S.form.episodes, language: S.form.language, lead: S.form.lead };
    const need = [!brief.brand && "the brand", !brief.product && "what you sell", brief.about.length < 20 && "a sentence or two about the brand"].filter(Boolean);
    if (need.length) { out.innerHTML = errorBox({ message: `Add ${need.join(", ")}.` }); return; }
    const go = async () => {
      K().setBusy(btn, true); out.innerHTML = "";
      try { const r = await call("api/dramas", brief); track("drama_start"); location.hash = "drama/" + r.drama.id; }
      catch (x) { out.innerHTML = errorBox(x); }
      finally { if (document.body.contains(btn)) K().setBusy(btn, false); }
    };
    if (!K().me) return K().signIn(go, "Sign in with your work email to write your series. The script is free.");
    go();
  });
}
async function options() {
  if (S.opts) return;
  try { S.opts = await (await fetch("api/drama/options")).json(); } catch { S.opts = OPTS_FALLBACK; }
}
function drawBriefControls() {
  const o = S.opts || OPTS_FALLBACK;
  const chips = (el, items, key, cast = v => v) => {
    el.innerHTML = items.map(([v, l]) => `<button type="button" class="g-chip" data-v="${esc(v)}" aria-pressed="${String(S.form[key]) === String(v)}">${esc(l)}</button>`).join("");
    $$("[data-v]", el).forEach(b => b.addEventListener("click", () => { S.form[key] = cast(b.dataset.v); $$("[data-v]", el).forEach(x => x.setAttribute("aria-pressed", x === b)); }));
  };
  chips($("#dStyles"), Object.entries(o.styles), "style");
  chips($("#dEps"), o.episodes.map(n => [n, String(n)]), "episodes", Number);
  chips($("#dLang"), Object.entries(o.languages), "language");
}
async function prefill() {
  if (!K().me) return;
  try {
    const k = (await call("api/brandkit")).kit, f = $("#dBrief");
    if (!f) return;
    if (k.name && !f.brand.value) f.brand.value = k.name;
    $("#dProducts").innerHTML = (k.products || []).map(p => `<option value="${esc(p.name)}">`).join("");
    if (k.products?.[0] && !f.product.value) f.product.value = k.products[0].name;
  } catch {}
}
async function sampleCard() {
  const box = $("#dSample"); if (!box) return;
  try { S.sample ||= await (await fetch("api/drama/sample")).json(); } catch { box.innerHTML = ""; return; }
  const b = S.sample.bible, ep1 = b.episodes[0];
  box.innerHTML = `<div class="g-card d-sample"><div class="g-spread"><p class="g-eyebrow" style="margin:0">Example series</p><span class="g-tag">${esc((S.opts || OPTS_FALLBACK).styles[b.style] || "")}</span></div>
    ${ep1.video ? `<video class="d-player" src="${esc(ep1.video)}" poster="${esc(ep1.poster)}" controls playsinline preload="none"></video>` : `<div class="d-castrow">${b.cast.map(c => `<figure>${avatar(c)}<figcaption>${esc(c.name)}<small>${esc(c.role)}</small></figcaption></figure>`).join("")}</div>`}
    <h3 class="g-h3" style="font-size:22px;margin-top:12px">${esc(b.title)}</h3><p class="g-small g-muted" style="margin:4px 0 12px">${esc(b.logline)}</p>
    <p class="g-small g-muted" style="margin:0 0 8px">For ${esc(S.sample.brief.brand)}, a ${esc(S.sample.brief.product.toLowerCase())}.</p>
    <ol class="d-eps">${b.episodes.map(e => `<li><b>${e.n}. ${esc(e.title)}</b><span>${esc(e.synopsis)}</span>${e.cliffhanger ? `<em>${esc(e.cliffhanger)}</em>` : ""}</li>`).join("")}</ol></div>`;
}
async function myList() {
  try {
    const r = await call("api/dramas");
    const box = $("#dMine"), list = $("#dMineList"); if (!box) return;
    if (!r.dramas.length) return;
    box.hidden = false;
    list.innerHTML = r.dramas.map(d => {
      const eps = d.bible?.episodes || [], done = eps.filter(e => e.status === "done").length;
      return `<a class="g-card tight d-proj" href="#drama/${esc(d.id)}"><div class="d-avs">${(d.bible?.cast || []).slice(0, 4).map(avatar).join("")}</div>
        <b>${esc(d.bible?.title || d.brief.brand + " series")}</b><span class="g-small g-muted">${d.status === "writing" ? "Writing…" : `${done} of ${eps.length} episodes made`} · ${esc(d.brief.brand)}</span></a>`;
    }).join("");
  } catch {}
}

/* ---------- a project */
const TABS = [["script", "Script"], ["cast", "Cast & world"], ["episodes", "Episodes"]];
async function project(id, tab = "episodes") {
  const root = $("#gDrama"); stop();
  if (!K().me) { root.innerHTML = `<div class="g-empty" style="max-width:560px;margin:40px auto"><h3>Sign in to open this series</h3><button class="btn acc" id="dSi">Sign in</button></div>`; $("#dSi").addEventListener("click", () => K().signIn(() => project(id, tab))); return; }
  let d;
  try { d = (await call("api/dramas/" + encodeURIComponent(id))).drama; }
  catch (e) { root.innerHTML = e.status === 404 ? `<div class="g-empty"><h3>Series not found</h3><p>It may have been deleted, or it belongs to another workspace.</p><a class="btn acc" href="#drama">Start a series</a></div>` : errorBox(e); return; }
  if (d.status === "writing" || !d.bible) {
    root.innerHTML = `<a class="g-small" href="#drama">← Microdrama</a><div class="g-card" style="margin-top:14px;text-align:center;padding:48px 20px"><p class="g-eyebrow">Writing your series</p><h2 class="g-h2" style="font-size:30px">${esc(d.brief.brand)}</h2>
      <p class="g-muted">Casting the legends, building the world and outlining every episode. This takes two to three minutes; you can leave this page and come back.</p><div class="g-progress" style="max-width:320px;margin:18px auto 0"><b class="d-indet"></b></div></div>`;
    return later(() => project(id, tab), 3000);
  }
  if (!TABS.some(t => t[0] === tab)) tab = "episodes";
  const b = d.bible, style = (S.opts || OPTS_FALLBACK).styles[b.style] || "";
  const done = b.episodes.filter(e => e.status === "done").length;
  root.innerHTML = `<a class="g-small" href="#drama">← Microdrama</a>
    <div class="g-wsbar" style="margin-top:10px"><div><p class="g-eyebrow">${esc(style)} · ${b.episodes.length} episodes · ${esc(d.brief.brand)}</p><h1>${esc(b.title)}</h1></div>
      <div class="d-avs big">${b.cast.map(avatar).join("")}</div></div>
    ${d.notice ? `<div class="g-note info" style="margin-bottom:14px">${esc(d.notice)}</div>` : ""}
    <nav class="g-subnav" aria-label="Series">${TABS.map(([k, l]) => `<a href="#drama/${esc(d.id)}/${k}" ${k === tab ? 'aria-current="page"' : ""}>${l}${k === "episodes" ? ` <span class="g-muted">${done}/${b.episodes.length}</span>` : ""}</a>`).join("")}</nav>
    <div id="dBody"></div>`;
  const body = $("#dBody");
  if (tab === "script") script(body, d);
  else if (tab === "cast") castView(body, d);
  else episodes(body, d);
  const active = b.episodes.some(e => ["writing", "queued", "rendering"].includes(e.status));
  if (active && !S.dirty) later(() => { if (location.hash.startsWith("#drama/" + d.id)) project(id, tab); }, b.episodes.some(e => e.status === "writing") ? 3000 : 15000);
}

function script(body, d) {
  const b = d.bible, editable = e => !["writing", "queued", "rendering", "done"].includes(e.status);
  body.innerHTML = `<form class="g-form" id="dScript" novalidate><div class="g-card g-form">
      <label class="g-field"><span>Title</span><input name="title" maxlength="50" value="${esc(b.title)}"></label>
      <label class="g-field"><span>Logline</span><textarea name="logline" maxlength="240" rows="2">${esc(b.logline)}</textarea></label></div>
    ${b.episodes.map(e => `<div class="g-card tight g-form" data-ep="${e.n}"><div class="g-spread"><b>Episode ${e.n}</b>${epTag(e)}</div>
      <div class="g-two"><label class="g-field"><span>Title</span><input data-k="title" maxlength="50" value="${esc(e.title)}" ${editable(e) ? "" : "readonly"}></label>
      ${e.n < b.episodes.length ? `<label class="g-field"><span>Cliffhanger</span><input data-k="cliffhanger" maxlength="200" value="${esc(e.cliffhanger)}" ${editable(e) ? "" : "readonly"}></label>` : `<div class="g-field"><span>Finale</span><small>Pays everything off.</small></div>`}</div>
      <label class="g-field"><span>What happens</span><textarea data-k="synopsis" maxlength="400" rows="2" ${editable(e) ? "" : "readonly"}>${esc(e.synopsis)}</textarea></label></div>`).join("")}
    <div class="g-row d-savebar"><button class="btn acc" type="submit">Save script</button><span class="g-small g-muted" id="dScriptState">Episodes already rendered can't be changed.</span></div><div id="dScriptErr"></div></form>`;
  const f = $("#dScript");
  f.addEventListener("input", () => { S.dirty = true; $("#dScriptState").textContent = "Unsaved changes"; });
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = f.querySelector("button[type=submit]"); K().setBusy(btn, true);
    const eps = $$("[data-ep]", f).map(x => ({ n: +x.dataset.ep, ...Object.fromEntries($$("[data-k]", x).map(i => [i.dataset.k, i.value])) }));
    try { await call("api/dramas/" + d.id, { title: f.title.value, logline: f.logline.value, episodes: eps }, "PATCH"); S.dirty = false; K().toast("Script saved"); project(d.id, "script"); }
    catch (x) { $("#dScriptErr").innerHTML = errorBox(x); }
    finally { if (document.body.contains(btn)) K().setBusy(btn, false); }
  });
}

function castView(body, d) {
  const b = d.bible;
  body.innerHTML = `<h2 class="g-h3" style="margin:0 0 10px">Characters</h2>
    <div class="d-cast">${b.cast.map(c => `<div class="g-card tight d-person" data-c="${esc(c.id)}">
      <div class="d-face">${c.kind === "legend" ? `<img src="${esc(c.art)}" alt="${esc(c.name)}">` : c.portrait ? `<img src="${esc(c.portrait)}" alt="${esc(c.name)}">` : `<div class="d-noface">No portrait yet</div>`}</div>
      <div class="g-form" style="gap:10px"><div class="g-spread"><b>${esc(c.name)}</b>${c.kind === "legend" ? legendTag : `<span class="g-tag">Original</span>`}</div>
        ${c.kind === "legend" ? `<p class="g-small g-muted" style="margin:0">Public domain. Our licensed art keeps this face the same in every episode.</p>` : `<label class="g-field"><span>Name</span><input data-k="name" maxlength="40" value="${esc(c.name)}"></label><label class="g-field"><span>Look</span><textarea data-k="look" maxlength="300" rows="3">${esc(c.look)}</textarea><small>Changing the look needs a new portrait.</small></label>`}
        <label class="g-field"><span>Role</span><input data-k="role" maxlength="60" value="${esc(c.role)}"></label>
        <label class="g-field"><span>Voice</span><input data-k="voice" maxlength="100" value="${esc(c.voice || "")}"></label>
        ${c.kind === "original" ? `<button type="button" class="btn ghost sm" data-portrait="${esc(c.id)}">${c.portrait ? "Make a new portrait" : "Make portrait"}</button><small class="g-muted">With a portrait, this face holds across episodes; without one, it is described in words each shot.</small>` : ""}
      </div></div>`).join("")}</div>
    <h2 class="g-h3" style="margin:28px 0 10px">The product</h2>
    <div class="g-card tight"><b>${esc(d.brief.product)}</b> <span class="g-muted">by ${esc(d.brief.brand)}</span>
      <p class="g-small ${d.brief.productPhoto ? "g-muted" : ""}" style="margin:6px 0 0;${d.brief.productPhoto ? "" : "color:var(--warn)"}">${d.brief.productPhoto ? "Your product photo from the brand kit is used in every shot that shows it." : "No product photo: shots describe the product in words and the model may invent the packaging. Add a photo in your brand kit, then start a new series."} <a href="#workspace/kit">Brand kit</a></p></div>
    <h2 class="g-h3" style="margin:28px 0 10px">Places</h2>
    <div class="g-grid three">${b.locations.map(l => `<div class="g-card tight" data-l="${esc(l.id)}"><div class="d-still" style="${l.still ? `background-image:url('${esc(l.still)}')` : ""}">${l.still ? "" : "No still yet"}</div>
      <b style="display:block;margin-top:10px">${esc(l.name)}</b><label class="g-field" style="margin-top:6px"><span class="g-small">Look</span><textarea data-k="look" maxlength="240" rows="2">${esc(l.look)}</textarea></label>
      <button type="button" class="btn ghost sm" data-still="${esc(l.id)}" style="margin-top:8px">${l.still ? "New still" : "Make still"}</button></div>`).join("")}</div>
    <div class="g-row d-savebar"><button class="btn acc" id="dCastSave">Save cast & world</button><span class="g-small g-muted" id="dCastState"></span></div><div id="dCastErr"></div>`;
  body.addEventListener("input", () => { S.dirty = true; $("#dCastState").textContent = "Unsaved changes"; });
  const collect = () => ({ cast: $$("[data-c]", body).map(x => ({ id: x.dataset.c, ...Object.fromEntries($$("[data-k]", x).map(i => [i.dataset.k, i.value])) })), locations: $$("[data-l]", body).map(x => ({ id: x.dataset.l, look: $("[data-k=look]", x).value })) });
  $("#dCastSave").addEventListener("click", async e => {
    const btn = e.currentTarget; K().setBusy(btn, true);
    try { await call("api/dramas/" + d.id, collect(), "PATCH"); S.dirty = false; K().toast("Saved"); project(d.id, "cast"); }
    catch (x) { $("#dCastErr").innerHTML = errorBox(x); }
    finally { if (document.body.contains(btn)) K().setBusy(btn, false); }
  });
  const picture = async (btn, prompt, w, h, save) => {
    K().setBusy(btn, true);
    try {
      if (S.dirty) { await call("api/dramas/" + d.id, collect(), "PATCH"); S.dirty = false; }
      const fresh = (await call("api/dramas/" + d.id)).drama;
      const r = await fetch("api/image", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: prompt(fresh), w, h, seed: 1 + Math.floor(Math.random() * 9999) }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw { message: r.status === 429 ? "The picture maker is at its hourly limit. Try again in a few minutes." : r.status >= 500 ? "Pictures aren't available right now. Episodes still render; this one will be described in words." : j.message || "Couldn't make that picture." };
      await call("api/dramas/" + d.id, save(j.url), "PATCH");
      project(d.id, "cast");
    } catch (x) { K().toast(x.message); }
    finally { if (document.body.contains(btn)) K().setBusy(btn, false); }
  };
  $$("[data-portrait]", body).forEach(btn => btn.addEventListener("click", () => { const id = btn.dataset.portrait; picture(btn, f => f.bible.cast.find(c => c.id === id).portraitPrompt, 768, 1024, url => ({ cast: [{ id, portrait: url }] })); }));
  $$("[data-still]", body).forEach(btn => btn.addEventListener("click", () => { const id = btn.dataset.still; picture(btn, f => f.bible.locations.find(l => l.id === id).stillPrompt, 576, 1024, url => ({ locations: [{ id, still: url }] })); }));
}

function epTag(e) {
  return ({ outline: `<span class="g-tag">Outline</span>`, writing: `<span class="g-tag info">Writing shots…</span>`, draft: `<span class="g-tag">Ready to approve</span>`, queued: `<span class="g-tag warn">In the queue</span>`, rendering: `<span class="g-tag warn">Rendering</span>`, done: `<span class="g-tag ok">Ready</span>`, failed: `<span class="g-tag bad">Failed</span>` })[e.status] || "";
}
function episodes(body, d) {
  const b = d.bible, byId = Object.fromEntries(b.cast.map(c => [c.id, c]));
  const missingPortraits = b.cast.filter(c => c.kind === "original" && !c.portrait).map(c => c.name);
  body.innerHTML = `${missingPortraits.length ? `<div class="g-note" style="margin-bottom:14px">${esc(missingPortraits.join(" and "))} ${missingPortraits.length > 1 ? "have" : "has"} no portrait, so ${missingPortraits.length > 1 ? "their faces" : "the face"} may change between shots. <a href="#drama/${esc(d.id)}/cast">Make portraits</a></div>` : ""}
    <div class="g-stack">${b.episodes.map(e => `<article class="g-card d-ep" data-n="${e.n}">
      <div class="d-ephead"><div><p class="g-eyebrow" style="margin:0 0 4px;color:var(--mut)">Episode ${e.n}</p><h3 class="g-h3" style="font-size:20px">${esc(e.title)}</h3>
        <p class="g-small g-muted" style="margin:4px 0 0">${esc(e.synopsis)}${e.cliffhanger ? ` <em>Ends: ${esc(e.cliffhanger)}</em>` : ""}</p></div>${epTag(e)}</div>
      ${e.notice ? `<div class="g-note ${e.status === "failed" ? "bad" : "info"}" style="margin-top:10px">${esc(e.notice)}</div>` : ""}
      <div class="d-epbody">${epBody(d, e, byId)}</div></article>`).join("")}</div>`;
  $$("[data-write]", body).forEach(btn => btn.addEventListener("click", async () => { K().setBusy(btn, true); try { await call(`api/dramas/${d.id}/episodes/${btn.dataset.write}/write`, {}); project(d.id, "episodes"); } catch (x) { K().toast(x.message); K().setBusy(btn, false); } }));
  $$("[data-shots]", body).forEach(form => wireShots(form, d));
  $$("[data-approve]", body).forEach(btn => btn.addEventListener("click", () => approve(d, +btn.dataset.approve, btn)));
  $$("[data-cancel]", body).forEach(btn => btn.addEventListener("click", () => confirmBox("Cancel this episode's render?", "It hasn't started, so it won't count against your plan. The shots stay as you left them.", "Cancel render", async () => { await call(`api/dramas/${d.id}/episodes/${btn.dataset.cancel}/cancel`, {}); project(d.id, "episodes"); })));
}
function epBody(d, e, byId) {
  const people = d.bible.cast, locs = d.bible.locations;
  if (e.status === "outline") return `<div class="g-row" style="margin-top:12px"><button class="btn ${e.n === 1 || d.bible.episodes[e.n - 2]?.shots?.length ? "acc" : ""} sm" data-write="${e.n}">Write this episode's shots</button><span class="g-small g-muted">About two minutes. Free.</span></div>`;
  if (e.status === "writing") return `<div class="g-progress" style="margin-top:14px"><b class="d-indet"></b></div>`;
  if (e.status === "queued" || e.status === "rendering") {
    const r = e.reel || {}, p = r.progress || { done: 0, total: e.shots.length };
    return `<p style="margin:12px 0 6px"><b>${e.status === "queued" ? `Number ${r.position ?? "?"} in the queue` : `Rendering shot ${Math.min(p.done + 1, p.total)} of ${p.total}`}</b> · ready in ${mins(r.minutesLeft ?? 0)}</p>
      <div class="g-progress"><b style="width:${Math.round(100 * p.done / Math.max(1, p.total))}%"></b></div>${r.cancellable ? `<button class="btn ghost sm" data-cancel="${e.n}" style="margin-top:10px">Cancel render</button>` : `<p class="g-small g-muted" style="margin:8px 0 0">You can leave this page; it keeps going.</p>`}`;
  }
  if (e.status === "done" && e.reel?.video) {
    const name = `${d.bible.title} - Episode ${e.n}`.replace(/[^\w\- ]+/g, "").trim();
    return `<div class="d-done"><video class="g-video" src="${esc(e.reel.video)}" poster="${esc(e.reel.poster || "")}" controls playsinline preload="metadata"></video>
      <div class="g-stack"><a class="btn acc sm" href="${esc(e.reel.video)}" download="${esc(name)}.mp4">Download episode ${e.n}</a>
        <p class="g-small g-muted" style="margin:0">${Math.round(e.reel.seconds || 0)} seconds, vertical, subtitles in the picture.</p>
        <a class="btn ghost sm" href="#workspace/scoreboard/add/${esc(e.reel.id)}">Log it on the scoreboard</a>
        ${d.bible.episodes[e.n] && d.bible.episodes[e.n].status === "outline" ? `<button class="btn ghost sm" data-write="${e.n + 1}">Write episode ${e.n + 1}</button>` : ""}</div></div>`;
  }
  // draft or failed: the shot editor
  const opt = (list, val, none) => (none ? `<option value="">${none}</option>` : "") + list.map(([v, l]) => `<option value="${esc(v)}" ${v === val ? "selected" : ""}>${esc(l)}</option>`).join("");
  const cast = people.map(c => [c.id, c.name]), places = locs.map(l => [l.name, l.name]);
  return `<form class="d-shots" data-shots="${e.n}" novalidate>
    ${e.shots.map((s, i) => `<div class="d-shot" data-i="${i}"><div class="d-shotno">${i + 1}</div><div class="g-form" style="gap:8px">
      <div class="d-shotrow"><label class="g-field"><span>Who speaks</span><select data-k="speaker">${opt(cast, s.speaker)}</select></label>
        <label class="g-field"><span>Also in frame</span><select data-k="with">${opt(cast, s.with, "Nobody")}</select></label>
        <label class="g-field"><span>Where</span><select data-k="location">${opt(places, s.location)}</select></label></div>
      <label class="g-field"><span>Line</span><input data-k="line" maxlength="140" value="${esc(s.line)}"></label>
      <label class="g-field"><span>What we see</span><input data-k="action" maxlength="220" value="${esc(s.action)}"></label>
      <div class="g-row"><label class="g-small g-muted" style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-k="product" ${s.product ? "checked" : ""} style="accent-color:var(--acc)"> Product in shot</label><span class="g-small g-muted">· ${esc(s.camera)}</span></div>
    </div></div>`).join("")}
    <div class="g-row" style="margin-top:12px"><button type="submit" class="btn sm">Save shots</button><button type="button" class="btn acc sm" data-approve="${e.n}">${e.status === "failed" ? "Approve again" : "Approve and render"}</button><span class="g-small g-muted" data-state></span></div><div data-err></div></form>`;
}
function readShots(form) {
  return $$(".d-shot", form).map(x => Object.fromEntries($$("[data-k]", x).map(i => [i.dataset.k, i.type === "checkbox" ? i.checked : i.value])));
}
function wireShots(form, d) {
  const n = +form.dataset.shots, state = $("[data-state]", form), err = $("[data-err]", form);
  form.addEventListener("input", () => { S.dirty = true; state.textContent = "Unsaved changes"; });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = form.querySelector("button[type=submit]"); K().setBusy(btn, true); err.innerHTML = "";
    try { await call(`api/dramas/${d.id}/episodes/${n}`, { shots: readShots(form) }, "PATCH"); S.dirty = false; state.textContent = "Saved"; }
    catch (x) { err.innerHTML = errorBox(x); }
    finally { K().setBusy(btn, false); }
  });
}
async function approve(d, n, btn) {
  const form = $(`[data-shots="${n}"]`);
  let plan = null, queue = null;
  try { [plan, queue] = await Promise.all([call("api/plan").then(r => r.plan), call("api/queue")]); } catch {}
  const tier = plan && plan.id !== "free" ? "paid" : "free", shots = $$(".d-shot", form).length;
  const wait = queue ? queue.startsIn[tier] + shots * (queue.minutesPerClip || 5) : shots * 5;
  const left = plan?.left?.drafts;
  confirmBox(`Render episode ${n}?`, `${shots} shots, ready in ${mins(wait)}. ${left ? `This uses 1 of your ${left} video${left === 1 ? "" : "s"} left. ` : ""}You can cancel until it starts.`, "Approve", async () => {
    await call(`api/dramas/${d.id}/episodes/${n}`, { shots: readShots(form) }, "PATCH");
    S.dirty = false;
    try { await call(`api/dramas/${d.id}/episodes/${n}/approve`, {}); track("drama_approve"); project(d.id, "episodes"); }
    catch (x) {
      if (x.status === 402) { setTimeout(() => { K().modal(`<h3 class="disp">You've used your videos</h3><p style="margin:0">${esc(x.message)}</p><div class="row" style="margin-top:12px"><button class="btn acc" id="dPlans">See plans</button><a class="btn ghost" href="#dfy" id="dDfy">Or have us make the series</a></div>`); $("#dPlans")?.addEventListener("click", () => { K().closeModal(); K().openBilling?.(); }); $("#dDfy")?.addEventListener("click", () => K().closeModal()); }, 0); return; }
      throw x;
    }
  });
}
function confirmBox(title, text, cta, run) {
  K().modal(`<h3 class="disp">${esc(title)}</h3><p style="margin:0">${esc(text)}</p><div class="row" style="margin-top:14px"><button class="btn acc" id="dYes">${esc(cta)}</button><button class="btn ghost" id="dNo">Back</button></div><div id="dConfErr" aria-live="polite"></div>`);
  $("#dNo").addEventListener("click", () => K().closeModal());
  $("#dYes").addEventListener("click", async e => {
    const btn = e.currentTarget; K().setBusy(btn, true);
    try { await run(); K().closeModal(); }
    catch (x) { const box = $("#dConfErr"); if (box) box.innerHTML = errorBox(x); }
    finally { if (document.body.contains(btn)) K().setBusy(btn, false); }
  });
}

/* ---------- routing: /short-drama and #drama… */
let last = location.hash;
function route() {
  const h = location.hash.slice(1), onPath = location.pathname.replace(/\/$/, "") === "/short-drama";
  if (S.dirty && h !== last.slice(1) && last.startsWith("#drama/")) {
    if (!confirm("You have unsaved changes. Leave without saving?")) { history.replaceState(null, "", location.pathname + last); return; }
    S.dirty = false;
  }
  last = location.hash;
  const m = h.match(/^drama(?:\/([A-Z0-9]{8,20})(?:\/(script|cast|episodes))?)?$/);
  if (m || (onPath && !h)) {
    if (!onPath) history.replaceState(null, "", "/short-drama" + location.hash);
    K().showTab("drama");
    return m && m[1] ? project(m[1], m[2] || "episodes") : landing();
  }
  stop();
  // Leaving the drama pages: drop the /short-drama path so other pages keep their own address.
  if (onPath && h) history.replaceState(null, "", "/" + location.hash);
}
addEventListener("hashchange", route);
addEventListener("castly:me", () => { if (location.hash.startsWith("#drama") || location.pathname.startsWith("/short-drama")) route(); });
addEventListener("castly:ready", () => { if (location.pathname.startsWith("/short-drama") && !location.hash) landing(); });
addEventListener("beforeunload", e => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });
route();
})();
