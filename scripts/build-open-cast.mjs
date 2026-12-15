// Writes the free character checker: public/free/characters.json and public/free/index.html.
// It gives away the clearance research (which classic characters are safe to use, and the looks to avoid)
// under CC BY 4.0, so every reuse credits Kirdaar and links back. Rerun after cast or clearance changes:
//   node scripts/build-open-cast.mjs
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { CHARACTERS, RED } from "../studio/characters.mjs";

const root = new URL("../public/", import.meta.url);
const SITE = "https://kirdaar-studio.netlify.app";
const HOLD = new Set(["hamid"]);
const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const TIER = { green: "Safe to use", amber: "Use with care" };

const cast = CHARACTERS.filter(c => !HOLD.has(c.id) && !c.paused).map(c => ({
  id: c.id, name: c.name, from: [c.src?.author, c.src?.year].filter(Boolean).join(", "),
  status: TIER[c.tier] || c.tier, clearance: c.clearance, avoid: c.avoid, moods: c.moods,
  page: `${SITE}/cast/${c.id}/`,
  art: existsSync(new URL(`art/${c.id}-480.webp`, root)) ? `${SITE}/art/${c.id}-480.webp` : null
})).sort((a, b) => a.name.localeCompare(b.name));
const red = RED.map(r => ({ name: r.name, status: "Do not use", reason: r.reason }));

const data = {
  title: "Which classic characters can you use in AI films and ads?",
  by: "Kirdaar", url: `${SITE}/free/`, licence: "CC BY 4.0: free to use and share, credit Kirdaar with a link to " + SITE + "/free/",
  updated: "2026-12-11",
  note: "Research, not legal advice. Copyright and trademark checked for the US and UK; India and EU trademark searches still need a lawyer.",
  characters: cast, do_not_use: red
};
mkdirSync(new URL("free/", root), { recursive: true });
writeFileSync(new URL("free/characters.json", root), JSON.stringify(data, null, 1) + "\n");

const row = c => `<tr data-s="${esc((c.name + " " + c.from + " " + c.moods.join(" ")).toLowerCase())}"><td><a href="/cast/${c.id}/">${esc(c.name)}</a><small>${esc(c.from)}</small></td><td><span class="t ${c.status === "Safe to use" ? "g" : "a"}">${esc(c.status)}</span></td><td>${esc(c.clearance)}<p class="av"><b>Avoid:</b> ${esc(c.avoid)}</p></td></tr>`;
const redRow = r => `<tr data-s="${esc(r.name.toLowerCase())}"><td>${esc(r.name)}</td><td><span class="t r">Do not use</span></td><td>${esc(r.reason)}</td></tr>`;

const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Free: which classic characters can you use in AI films and ads?</title>
<meta name="description" content="${cast.length} public-domain characters checked for copyright and trademark, plus ${red.length} you should never use. Free to use and share.">
<link rel="canonical" href="${SITE}/free/">
<meta property="og:type" content="website"><meta property="og:title" content="Which classic characters can you use in AI films and ads?"><meta property="og:description" content="${cast.length} characters checked for copyright and trademark, plus the ones to never use. Free."><meta property="og:url" content="${SITE}/free/"><meta property="og:image" content="${SITE}/og.jpg">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Gloock&family=Hanken+Grotesk:wght@400;600;700&display=swap">
<style>
:root{--bg:#F6F6F3;--s1:#fff;--line:#D6D6CF;--fg:#121212;--mut:#55554F;--acc:#C8102E;--display:"Gloock",Georgia,serif;--body:"Hanken Grotesk",system-ui,-apple-system,sans-serif}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 var(--body)}a{color:inherit}
.top{display:flex;justify-content:space-between;align-items:center;max-width:1080px;margin:0 auto;padding:18px 20px}
.brand{font:700 20px var(--display);text-decoration:none}.top nav a{font-size:14px;color:var(--mut);text-decoration:none;margin-left:18px}
main{max-width:1080px;margin:0 auto;padding:0 20px 80px}
h1{font:400 clamp(34px,5vw,56px)/1.05 var(--display);margin:20px 0 14px;max-width:20ch}
.lede{font-size:19px;max-width:60ch;margin:0 0 8px}.fine{font-size:14px;color:var(--mut);max-width:70ch}
.bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:24px 0}
input{font:16px var(--body);padding:11px 14px;border:1px solid var(--line);border-radius:8px;min-width:260px;flex:1;max-width:420px}
.btn{font:600 15px var(--body);border-radius:999px;padding:11px 18px;text-decoration:none;border:1px solid var(--line);background:var(--s1)}.btn.acc{background:var(--acc);color:#fff;border-color:var(--acc)}
h2{font:400 28px var(--display);margin:36px 0 12px}
table{width:100%;border-collapse:collapse;background:var(--s1);border:1px solid var(--line);border-radius:8px;overflow:hidden}
td{padding:14px;border-top:1px solid var(--line);vertical-align:top;font-size:15px}td:first-child{width:24%;font-weight:600}td:nth-child(2){width:130px}
td small{display:block;font-weight:400;color:var(--mut);font-size:13px}
.av{margin:6px 0 0;color:var(--mut);font-size:14px}
.t{display:inline-block;font-size:12px;font-weight:700;border-radius:999px;padding:3px 10px;white-space:nowrap}.t.g{background:#E3F1E6;color:#1F6B3A}.t.a{background:#FBF0D9;color:#7A5300}.t.r{background:#F8E0E3;color:#8E0F22}
.cta{margin:40px 0 0;padding:24px;border:2px solid var(--fg);border-radius:8px;background:var(--s1)}.cta p{margin:0 0 14px;font-size:18px}
@media(max-width:700px){td{display:block;width:auto!important;border-top:0;padding:6px 14px}tr{display:block;border-top:1px solid var(--line);padding:8px 0}}
footer{max-width:1080px;margin:0 auto;padding:20px;font-size:13px;color:var(--mut)}footer a{margin-right:14px}
</style>
</head><body>
<header class="top"><a class="brand" href="/">Kirdaar</a><nav><a href="/today/">Today's riddle</a><a href="/cast/">All characters</a></nav></header>
<main>
<h1>Which classic characters can you use in AI films and ads?</h1>
<p class="lede">${cast.length} public-domain characters checked for copyright and trademark, the looks that would get you in trouble, and ${red.length} you should never use. Free.</p>
<p class="fine">Free to use and share under CC BY 4.0: credit Kirdaar with a link to this page. Research, not legal advice. Checked for the US and UK on 11 Dec 2026; India and EU trademark searches still need a lawyer.</p>
<div class="bar"><input id="q" type="search" placeholder="Search a character, author or mood" aria-label="Search characters"><a class="btn" href="/free/characters.json" download>Download the data (JSON)</a><a class="btn" href="https://github.com/f2012493/kirdaar/blob/main/studio/docs/cast-clearance.md">Full research on GitHub</a></div>
<h2>Characters you can use</h2>
<table id="ok"><tbody>
${cast.map(row).join("\n")}
</tbody></table>
<h2>Never use these</h2>
<table id="no"><tbody>
${red.map(redRow).join("\n")}
</tbody></table>
<div class="cta"><p>Want one of these in your next ad? Kirdaar writes and makes it, in English or Hindi, with a plain version to compare.</p><a class="btn acc" href="/">Make 2 free reels</a></div>
</main>
<footer><a href="/today/">Today's riddle</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></footer>
<script>
document.getElementById("q").addEventListener("input", function (e) {
  var v = e.target.value.trim().toLowerCase();
  document.querySelectorAll("tr[data-s]").forEach(function (tr) { tr.hidden = v && tr.dataset.s.indexOf(v) < 0; });
});
fetch("/api/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ e: "free_view" }), keepalive: true }).catch(function () {});
</script>
</body></html>
`;
writeFileSync(new URL("free/index.html", root), html);
console.log(`build-open-cast: ${cast.length} characters, ${red.length} never-use entries`);
