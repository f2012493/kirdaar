// One entry point for accounts, campaigns and tracking. server.mjs calls handleApp first
// and carries on with its own routes when it returns false.
import * as store from "./store.mjs";
import { routes as accountRoutes } from "./accounts.mjs";
import { routes as campaignRoutes } from "./campaigns.mjs";
import { routes as trackRoutes } from "./track.mjs";
import { routes as paymentRoutes } from "./payments.mjs";
import { routes as metaRoutes } from "./meta.mjs";
import { routes as configRoutes } from "./config.mjs";
import { routes as growthRoutes } from "./growth.mjs";
import { routes as playtestRoutes } from "./playtest.mjs";
import { routes as trendRoutes } from "./trends.mjs";
import { routes as googleRoutes } from "./google.mjs";
import { routes as sampleRoutes } from "./samples.mjs";
import { routes as planRoutes } from "./plans.mjs";
import { routes as brandRoutes } from "./brand.mjs";
import { routes as ownerRoutes } from "./owners.mjs";
import { routes as offerRoutes } from "./offer.mjs";
import { routes as billingRoutes, firePaid } from "./billing.mjs";
import { setFirePaid } from "./campaigns.mjs";
import { routes as liftRoutes } from "./liftreport.mjs";
import { routes as formatRoutes } from "./formats.mjs";
import { routes as matchRoutes } from "./match.mjs";
import { routes as kitRoutes } from "./brandkit.mjs";
import { routes as boardRoutes } from "./boards.mjs";
import { routes as postRoutes } from "./scoreboard.mjs";
import { routes as dfyRoutes } from "./dfy.mjs";
import { routes as dramaRoutes } from "./dramas.mjs";
import { routes as watchRoutes } from "./catalog.mjs";
import { routes as reportRoutes } from "./reports.mjs";
import { routes as pilotRoutes } from "./pilot.mjs";
import { routes as instantRoutes } from "./instant.mjs";
import { routes as recipeRoutes } from "./recipes.mjs";
import { routes as feedbackRoutes } from "./feedback.mjs";
import { routes as discoverRoutes } from "./discover.mjs";
import { routes as walletRoutes } from "./wallet.mjs";
import { routes as contestRoutes } from "./contest.mjs";
import { routes as mcpRoutes } from "./mcp.mjs";
import { send, readBody } from "./http.mjs";
setFirePaid(firePaid);

try { store.load(); } catch (e) { console.error("store: could not load db.json:", e.message); }

// A route may pass {raw: true} to read the request body itself (webhook signatures cover the raw bytes).
const routes = [...accountRoutes, ...mcpRoutes, ...campaignRoutes, ...trackRoutes, ...paymentRoutes, ...metaRoutes, ...configRoutes, ...growthRoutes, ...playtestRoutes, ...trendRoutes, ...googleRoutes, ...planRoutes, ...sampleRoutes, ...brandRoutes, ...offerRoutes, ...ownerRoutes, ...billingRoutes, ...liftRoutes, ...formatRoutes, ...matchRoutes, ...kitRoutes, ...boardRoutes, ...postRoutes, ...dfyRoutes, ...dramaRoutes, ...watchRoutes, ...reportRoutes, ...pilotRoutes, ...instantRoutes, ...recipeRoutes, ...feedbackRoutes, ...discoverRoutes, ...walletRoutes, ...contestRoutes].map(([method, pattern, handler, opts = {}]) => {
  const names = [];
  const re = new RegExp("^" + pattern.replace(/[.]/g, "\\.").replace(/:(\w+)/g, (_, n) => { names.push(n); return "([A-Za-z0-9_-]{1,40})"; }) + "$");
  return { method, re, names, handler, raw: !!opts.raw };
});

export async function handleApp(req, res, url) {
  let match = null;
  const route = routes.find(r => r.method === req.method && (match = r.re.exec(url.pathname)));
  if (!route) return false;
  try {
    const params = Object.fromEntries(route.names.map((n, i) => [n, match[i + 1]]));
    const body = ["POST", "PUT", "PATCH"].includes(req.method) && !route.raw ? await readBody(req) : {};
    await route.handler({ req, res, url, params, body });
  } catch (e) {
    const status = e.status || 500;
    if (!e.status) console.error("app:", req.method, url.pathname, e);
    try {
      if (res.headersSent) res.end();
      // An over-long body is left unread, so the connection cannot be reused.
      else send(res, status, { code: e.code || "server_error", message: e.status ? e.message : "Something went wrong on our side." }, status === 413 ? { connection: "close" } : {});
    } catch {}
  }
  return true;
}
