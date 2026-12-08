#!/bin/sh
# Writes public/_redirects at Netlify build time.
# The studio server's address comes from the site env var KIRDAAR_STUDIO_ORIGIN so it never sits in this
# public repo. No origin, no deploy: a failed build keeps the current site live instead of
# shipping one whose /api/* routes are gone.
set -eu
: "${KIRDAAR_STUDIO_ORIGIN:?set KIRDAAR_STUDIO_ORIGIN in Netlify site env (the studio server for /api/*)}"
O="${KIRDAAR_STUDIO_ORIGIN%/}"
R="https://kirdaar-production.up.railway.app"
OUT="$(dirname "$0")/../public/_redirects"
# Order matters: the Railway routes must come before the /api/* catch-all.
cat > "$OUT" <<RULES
/mcp         $R/mcp  200!
/api/v1/*    $R/api/v1/:splat  200!
/report/*    $R/report/:splat  200!
/og/*        $R/og/:splat  200!
/openapi.json $R/openapi.json  200!
/llms.txt     $R/llms.txt  200!
/server.json  $R/server.json  200!
/.well-known/mcp/server.json $R/.well-known/mcp/server.json  200!
/workflows/*  $R/workflows/:splat  200!
/api/*       $O/api/:splat  200!
/reel/*      $O/reel/:splat  200!
/vid/*       $O/vid/:splat  200!
/img/*       $O/img/:splat  200!
/sample/*    $O/sample/:splat  200!
/r/*         $O/r/:splat  200!
/s/*         $O/s/:splat  200!
/px.gif       $O/px.gif  200!
/roster.js    $O/roster.js  200!
/castly.js    $O/roster.js  200!
/terms        /terms.html  200
/privacy      /privacy.html  200
/refunds      /refunds.html  200
/delivery     /delivery.html  200
/contact      /contact.html  200
/mcp-page     /mcp.html  200
/connector    /connector.html  200
/contest      /#contest  302
/short-drama   /index.html  200
RULES
echo "build-redirects: wrote $(wc -l < "$OUT" | tr -d ' ') rules"
