// In the Railway container the studio server is the front door. The Kirdaar API (Python: locks, Character
// Index, API keys, /mcp, reports, og cards, the admin desk) runs beside it on KIRDAAR_API_INTERNAL and gets
// its own paths passed through untouched, streamed both ways. Without KIRDAAR_API_INTERNAL nothing is proxied.
import http from "node:http";

const PREFIXES = ["/api/v1/", "/report/", "/og/", "/lock/", "/workflows/"];
const EXACT = new Set(["/", "/index", "/index.html", "/mcp", "/mcp/", "/admin", "/api/v1/health",
  "/openapi.json", "/llms.txt", "/server.json", "/.well-known/mcp/server.json"]);

export const isPythonPath = p => EXACT.has(p) || PREFIXES.some(x => p.startsWith(x));

export function proxyToPython(req, res, url) {
  const target = process.env.KIRDAAR_API_INTERNAL;
  if (!target || !isPythonPath(url.pathname)) return false;
  const t = new URL(target);
  const headers = { ...req.headers, host: t.host, "x-forwarded-host": req.headers.host || "", "x-forwarded-proto": req.headers["x-forwarded-proto"] || "https" };
  const up = http.request({ hostname: t.hostname, port: t.port, method: req.method, path: url.pathname + url.search, headers }, r => {
    res.writeHead(r.statusCode || 502, r.headers);
    r.pipe(res);
  });
  up.setTimeout(60e3, () => up.destroy(new Error("timeout")));
  up.on("error", () => {
    if (!res.headersSent) { res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "api_unavailable" })); }
    else res.destroy();
  });
  req.pipe(up);
  return true;
}
