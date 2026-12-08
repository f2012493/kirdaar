// Play-only mode (ROSTER_PLAY_ONLY=1): since the 27 Nov takedown the public face of Kirdaar is Kirdaar Play alone.
// The server answers only the play pages, the cast art, the play counters, misuse reports and the make-your-own-game
// API (recipes.mjs); "/" goes to /play;
// everything else (the ad studio, drama, workspace, APIs) says the site is offline.
// Site modes (ROSTER_SITE_MODE): "play" = Kirdaar Play only; "studio" = Play plus the ad studio and drama scripts (no instant/render);
// "full" = everything. When ROSTER_SITE_MODE is unset, ROSTER_PLAY_ONLY=1 means "play", otherwise "full".
export function mode() {
  const m = process.env.ROSTER_SITE_MODE;
  if (m === "play" || m === "studio" || m === "full") return m;
  return process.env.ROSTER_PLAY_ONLY === "1" ? "play" : "full";
}
export const enabled = () => mode() === "play";
// Studio mode never touches the GPU: every entry point that would start GPU work (ComfyUI, pi-H3, FreeVideo) calls this first.
export function gpuOff() {
  if (mode() === "studio") throw Object.assign(new Error("The GPU is off in studio mode."), { code: "gpu_off" });
}
const POSTS = new Set(["/api/events", "/api/reports", "/api/playtest", "/api/play/feedback"]);
// Make your own game (recipes.mjs): the builder's API, creators' own sign-in, and the token-protected moderation pair.
const ID = "[A-Za-z0-9_-]{1,40}";
const MAKE_POST = new RegExp(`^/api/(make|play/auth/(start|verify|signout)|recipes/${ID}/(publish|report|appeal|delete)|admin/recipes/${ID})$`);
const MAKE_GET = new RegExp(`^/api/(play/(cast|engines|community|me|poll|stats)|admin/feedback|make/${ID}|recipes/${ID}|creators/me|admin/recipes)$`);
export function allowed(method, pathname) {
  if (method === "POST") return POSTS.has(pathname) || MAKE_POST.test(pathname);
  if (method !== "GET" && method !== "HEAD") return false;
  if (MAKE_GET.test(pathname)) return true;
  if (pathname === "/play" || pathname === "/play/" || pathname === "/favicon.ico") return true;
  return /^\/play\/[\w.-]+$/.test(pathname) || /^\/art\/[\w.-]+\.(webp|jpg|png)$/.test(pathname);
}
// Studio mode: the play allow-list plus the studio pages, assets and APIs, and the short-drama desk (owner reopened it
// 2026-12-05 as Microdrama; episode renders stay refused in studio.mjs). Instant and direct render stay closed.
const STUDIO_BLOCKED = /^(\/api\/(render|instant|watch|series)|\/series|\/watch|\/tvf)/; // prefix match, fail closed
const STUDIO_PAGES = new Set(["/", "/index.html", "/growth.js", "/growth.css", "/drama.js", "/short-drama", "/terms", "/llms.txt", "/favicon.svg", "/og.jpg", "/px.gif", "/roster.js", "/castly.js"]);
const STUDIO_DIRS = /^\/(art|show|formats|drama|img|vid|reel|sample|r|s)\/[^/].*$/;
// A path that could climb out of its folder once decoded (".." or an encoded slash or backslash) is refused before any
// prefix is matched: /art/..%2fdrama.js would otherwise pass as /art/ and be served as public/drama.js.
function climbs(pathname) {
  if (/\.\.|%2f|%5c|\\/i.test(pathname)) return true;
  try { return /\.\.|[\\]/.test(decodeURIComponent(pathname)); } catch { return true; }
}
export function allowedStudio(method, pathname) {
  if (climbs(pathname)) return false;
  if (STUDIO_BLOCKED.test(pathname)) return false;
  if (allowed(method, pathname)) return true;
  if (pathname.startsWith("/api/")) return true;
  if (method !== "GET" && method !== "HEAD") return false;
  return STUDIO_PAGES.has(pathname) || STUDIO_DIRS.test(pathname);
}
// Returns true when it has answered the request.
export function gate(req, res, url) {
  const m = mode();
  if (m === "full") return false;
  if (m === "studio") {
    if (allowedStudio(req.method, url.pathname)) return false;
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end("Not here.");
    return true;
  }
  if (url.pathname === "/" && (req.method === "GET" || req.method === "HEAD")) { res.writeHead(302, { location: "/play" + url.search }); res.end(); return true; }
  if (allowed(req.method, url.pathname)) return false;
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  res.end("This site is offline.");
  return true;
}
