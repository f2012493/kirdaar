// Writes one page per character at public/cast/<id>/index.html, and public/cast/index.html.
// Each page is built to turn a visit into a start: the character, how they feel ("This character is ..."),
// sample clips, the price, and one button. Prices and the button wording come from /api/v1/offers at view
// time (public/cast/cast.js), so they change without a redeploy; the copy baked in here is only the fallback.
// Run after changing characters, moods or samples:  node scripts/build-cast-pages.mjs
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { castPublic, CHARACTERS } from "../studio/characters.mjs";
import { moodScore } from "../studio/moods.mjs";

const root = new URL("../public/", import.meta.url);
const SITE = "https://kirdaar-studio.netlify.app";
const HOLD = new Set(["hamid"]);   // rights not cleared for brands yet (licence.mjs HOLD)
const offers = JSON.parse(readFileSync(new URL("../backend/offers_default.json", import.meta.url), "utf8"));
const show = JSON.parse(readFileSync(new URL("show/show.json", root), "utf8"));
const full = Object.fromEntries(CHARACTERS.map(c => [c.id, c]));
const cast = castPublic().cast.filter(c => !HOLD.has(c.id)).sort((a, b) => a.order - b.order);

const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const list = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
const fill = (t, c) => String(t).replace(/\{name\}/g, c.name).replace(/\{id\}/g, c.id);
const art = (id, kind) => existsSync(new URL(`art/${id}${kind}.webp`, root)) ? `/art/${id}${kind}.webp` : null;

const CSS = `
:root{--bg:#F6F6F3;--s1:#fff;--line:#D6D6CF;--fg:#121212;--mut:#55554F;--acc:#C8102E;--display:"Gloock",Georgia,serif;--body:"Hanken Grotesk",system-ui,-apple-system,sans-serif}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 var(--body)}
a{color:inherit}
.top{display:flex;justify-content:space-between;align-items:center;max-width:1080px;margin:0 auto;padding:18px 20px}
.brand{font:700 20px var(--display);text-decoration:none;letter-spacing:.01em}
.top nav a{font-size:14px;color:var(--mut);text-decoration:none;margin-left:18px}.top nav a:hover{color:var(--fg)}
main{max-width:1080px;margin:0 auto;padding:0 20px 120px}
.hero{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:40px;align-items:center;padding:20px 0 36px}
.hero img{width:100%;height:auto;aspect-ratio:16/10;object-fit:cover;border-radius:6px;display:block;background:#e9e9e3}
.kicker{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);margin:0 0 10px}
h1{font:400 clamp(40px,6vw,64px)/1 var(--display);margin:0 0 16px}
.why{font-size:19px;margin:0 0 20px;max-width:34ch}
.moods{margin:0;color:var(--mut);font-size:15px}.moods b{color:var(--fg);font-weight:600}
.cta{display:inline-block;margin-top:26px;background:var(--acc);color:#fff;text-decoration:none;font-weight:600;font-size:17px;padding:15px 26px;border-radius:999px}
.cta:hover{filter:brightness(1.08)}.cta:focus-visible{outline:3px solid var(--fg);outline-offset:3px}
.sub{font-size:13px;color:var(--mut);margin:10px 0 0}
h2{font:400 30px/1.15 var(--display);margin:0 0 18px}
section{padding:40px 0;border-top:1px solid var(--line)}
.clips{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,260px));gap:20px}
.clip video{width:100%;aspect-ratio:9/16;object-fit:cover;border-radius:6px;background:#111;display:block}
.clip p{margin:8px 0 0;font-size:14px}.clip small{color:var(--mut)}
.noclip{display:flex;gap:24px;align-items:center}.noclip img{width:160px;height:auto;border-radius:6px}
.angles{margin:0;padding:0;list-style:none;display:grid;gap:12px;max-width:70ch}.angles li{padding-left:18px;border-left:3px solid var(--acc)}
.fit{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:24px;margin-top:28px;font-size:15px}.fit h3{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);margin:0 0 6px;font-weight:600}.fit p{margin:0}
.price{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px}
.offer{background:var(--s1);border:1px solid var(--line);border-radius:6px;padding:20px}
.offer.lead{border:2px solid var(--fg)}
.offer h3{margin:0 0 4px;font-size:16px}.offer .amt{font:400 34px/1.1 var(--display);margin:6px 0}.offer .amt small{font:14px var(--body);color:var(--mut);margin-left:6px}
.offer ul{margin:10px 0 0;padding-left:18px;font-size:14px;color:var(--mut)}
.gst{font-size:13px;color:var(--mut);margin:14px 0 0}
.more{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:18px}
.more a{text-decoration:none}.more img{width:100%;height:auto;aspect-ratio:1;object-fit:cover;border-radius:6px;display:block;background:#e9e9e3}.more b{display:block;margin-top:8px}.more span{font-size:13px;color:var(--mut)}
.bar{position:fixed;left:0;right:0;bottom:0;background:var(--s1);border-top:1px solid var(--line);padding:10px 20px;display:none;justify-content:space-between;align-items:center;gap:12px;z-index:5}
.bar .cta{margin:0;padding:11px 18px;font-size:15px}
.bar span{font-size:14px}
@media(max-width:760px){.hero{grid-template-columns:1fr;gap:20px}.bar.on{display:flex}.top nav a:first-child{display:none}}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 24px}.chips button{font:14px var(--body);border:1px solid var(--line);background:var(--s1);border-radius:999px;padding:6px 14px;cursor:pointer}.chips button[aria-pressed=true]{background:var(--fg);color:#fff;border-color:var(--fg)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:22px}
.grid a{text-decoration:none}.grid img{width:100%;height:auto;aspect-ratio:1;object-fit:cover;border-radius:6px;display:block;background:#e9e9e3}.grid b{display:block;margin-top:8px;font-size:17px}.grid span{font-size:13px;color:var(--mut)}
footer{max-width:1080px;margin:0 auto;padding:20px;font-size:13px;color:var(--mut)}footer a{margin-right:14px}
`;

const head = (title, desc, url, img, ld) => `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${url}">${img ? `<meta property="og:image" content="${SITE}${img}">` : ""}
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Gloock&family=Hanken+Grotesk:wght@400;600;700&display=swap">
<link rel="stylesheet" href="/cast/cast.css">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>
</head><body>
<header class="top"><a class="brand" href="/">Kirdaar</a><nav><a href="/#formats">How it works</a><a href="/cast/">All characters</a></nav></header>`;
const foot = `<footer><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/refunds">Refunds</a><a href="/contact">Contact</a></footer>
<script src="/cast/cast.js" defer></script>
</body></html>
`;

const offerHtml = (key, lead) => {
  const o = offers.offers[key];
  return `<div class="offer${lead ? " lead" : ""}" data-offer="${esc(key)}"><h3>${esc(o.label)}</h3><p class="amt">${esc(o.price)}${o.unit ? `<small>${esc(o.unit)}</small>` : ""}</p><ul>${(o.includes || []).map(i => `<li>${esc(i)}</li>`).join("")}</ul></div>`;
};

function page(c) {
  const f = full[c.id];
  const url = `${SITE}/cast/${c.id}/`;
  const wide = art(c.id, "-wide") || art(c.id, "");
  const sq = art(c.id, "-480") || art(c.id, "");
  const clips = show.filter(s => s.who === c.id);
  const cp = offers.character_page, cta = cp.cta[0];
  const likes = cast.filter(x => x.id !== c.id).map(x => [x, moodScore(x.id, c.moods)]).filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1] || a[0].order - b[0].order).slice(0, 4).map(([x]) => x);
  const desc = `${c.name} for your brand's ads, comics and reels. ${c.why} Your first 2 reels are free.`;
  const ld = { "@context": "https://schema.org", "@type": "CreativeWork", name: `${c.name} on Kirdaar`, url, description: desc,
    about: { "@type": "Thing", name: c.name, description: c.why }, keywords: [...c.moods, c.setting].join(", "), image: wide ? SITE + wide : undefined,
    author: f?.src?.author ? { "@type": "Person", name: f.src.author } : undefined,
    offers: { "@type": "Offer", price: "0", priceCurrency: "INR", description: offers.offers[cp.lead].label } };
  const angles = (c.angles || []).slice(0, 3);
  return head(`${c.name} for your brand · Kirdaar`, desc, url, wide, ld) + `
<main data-id="${esc(c.id)}" data-name="${esc(c.name)}">
<div class="hero">
  ${wide ? `<img src="${wide}" alt="${esc(c.name)}, as drawn by Kirdaar" width="1280" height="800">` : ""}
  <div>
    <p class="kicker">${esc(c.src)}${f?.src?.year ? ", " + esc(f.src.year) : ""}</p>
    <h1>${esc(c.name)}</h1>
    <p class="why">${esc(c.why)}</p>
    <p class="moods">This character is: <b>${esc(list(c.moods))}</b>. Setting: ${esc(c.setting)}.</p>
    <a class="cta" id="cta" href="${esc(fill(cp.cta_url, c))}" data-v="${esc(cta.id)}">${esc(fill(cta.text, c))}</a>
    <p class="sub">No card. Each reel comes with a plain version to test against.${c.tier === "amber" ? " Published use is reviewed by Kirdaar first." : ""}</p>
  </div>
</div>
<section>
  <h2>${clips.length ? `${esc(c.name)} in an ad` : `${esc(c.name)} hasn't starred in a sample yet`}</h2>
  ${clips.length ? `<div class="clips">${clips.map(s => `<figure class="clip" style="margin:0"><video src="/${esc(s.video)}" poster="/${esc(s.poster)}" controls playsinline preload="none"></video><p>${esc(s.headline)}<br><small>Sample ad for ${esc(s.brand)}, a made-up brand · ${Math.round(s.seconds)} s</small></p></figure>`).join("")}</div>`
    : `<div class="noclip">${sq ? `<img src="${sq}" alt="" width="480" height="480" loading="lazy">` : ""}<p>Your brand could be first. The first 2 reels with ${esc(c.name)} are free, so you see one before you pay for anything.</p></div>`}
</section>
${angles.length ? `<section>
  <h2>Ways a brand can use ${esc(c.name)}</h2>
  <ul class="angles">${angles.map(a => `<li>${esc(a)}</li>`).join("")}</ul>
  <div class="fit">
    ${c.bestFor?.length ? `<div><h3>Best for</h3><p>${esc(list(c.bestFor))}</p></div>` : ""}
    ${c.blocked?.length ? `<div><h3>Never used for</h3><p>${esc(list(c.blocked))}</p></div>` : ""}
  </div>
</section>` : ""}
<section>
  <h2>Price</h2>
  <div class="price" id="price">${offerHtml(cp.lead, true)}${cp.also.map(k => offerHtml(k, false)).join("")}</div>
  <p class="gst" id="gst">${esc(offers.gst_note)}</p>
</section>
${likes.length ? `<section>
  <h2>Feels like ${esc(c.name)}</h2>
  <div class="more">${likes.map(x => `<a href="/cast/${x.id}/">${art(x.id, "-480") ? `<img src="${art(x.id, "-480")}" alt="" width="480" height="480" loading="lazy">` : ""}<b>${esc(x.name)}</b><span>${esc(x.moods.slice(0, 3).join(", "))}</span></a>`).join("")}</div>
</section>` : ""}
</main>
<div class="bar" id="bar"><span>${esc(c.name)}: first 2 reels free</span><a class="cta" href="${esc(fill(cp.cta_url, c))}" data-v="${esc(cta.id)}">Start</a></div>
` + foot;
}

function index() {
  const moods = [...new Set(cast.flatMap(c => c.moods))].sort();
  const desc = `${cast.length} loved story characters for your brand's ads, comics and reels, by mood. Your first 2 reels are free.`;
  const ld = { "@context": "https://schema.org", "@type": "ItemList", name: "Kirdaar characters", itemListElement: cast.map((c, i) => ({ "@type": "ListItem", position: i + 1, url: `${SITE}/cast/${c.id}/`, name: c.name })) };
  return head("Characters for your brand, by mood · Kirdaar", desc, `${SITE}/cast/`, art("birbal", "-wide"), ld) + `
<main>
<div style="padding:20px 0 28px"><p class="kicker">The cast</p><h1>Pick a character by how your ad should feel</h1><p class="why" style="max-width:52ch">${esc(desc)}</p></div>
<div class="chips" role="group" aria-label="Filter by mood"><button type="button" aria-pressed="true" data-mood="">All</button>${moods.map(m => `<button type="button" aria-pressed="false" data-mood="${esc(m)}">${esc(m)}</button>`).join("")}</div>
<div class="grid" id="grid">${cast.map(c => `<a href="/cast/${c.id}/" data-moods="${esc(c.moods.join("|"))}">${art(c.id, "-480") ? `<img src="${art(c.id, "-480")}" alt="" width="480" height="480" loading="lazy">` : ""}<b>${esc(c.name)}</b><span>${esc(c.moods.join(", "))}</span></a>`).join("")}</div>
</main>
` + foot;
}

const out = new URL("cast/", root);
for (const c of cast) {
  if (!c.moods?.length) throw new Error(`no moods for ${c.id}: add them to studio/moods.mjs`);
  const dir = new URL(`${c.id}/`, out);
  mkdirSync(dir, { recursive: true });
  writeFileSync(new URL("index.html", dir), page(c));
}
writeFileSync(new URL("index.html", out), index());
writeFileSync(new URL("cast.css", out), CSS.trim() + "\n");
// A character that left the roster loses its page.
for (const id of CHARACTERS.map(c => c.id)) if (!cast.some(c => c.id === id) && existsSync(new URL(`${id}/`, out))) rmSync(new URL(`${id}/`, out), { recursive: true });
console.log(`build-cast-pages: ${cast.length} character pages + index`);
