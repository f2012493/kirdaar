#!/bin/bash
# Page load test: 500 connections for 20 s on each read-only page of a Kirdaar site. Prints p97.5 latency and non-2xx.
#   tools/load/pages.sh https://kirdaar-studio.netlify.app [paths...]   (default paths: / /api/config /api/contest)
# Pass: p97.5 under 1000 ms and no non-2xx on every path.
set -u
BASE=${1:?usage: tools/load/pages.sh <base url> [paths...]}; shift
PATHS=("$@"); [ ${#PATHS[@]} -gt 0 ] || PATHS=(/ /api/config /api/contest)
fail=0
for p in "${PATHS[@]}"; do
  out=$(npx --yes autocannon@7 -c "${CONNECTIONS:-500}" -d "${DURATION:-20}" -j "$BASE$p" 2>/dev/null)
  read -r p975 non2xx reqs errs <<<"$(node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(j.latency.p97_5, j.non2xx, j.requests.total, j.errors + j.timeouts)' <<<"$out")"
  printf '%-14s p97.5 %6s ms   non-2xx %5s   errors %4s   requests %6s\n' "$p" "$p975" "$non2xx" "$errs" "$reqs"
  [ "${p975%.*}" -lt 1000 ] && [ "$non2xx" = 0 ] && [ "$errs" = 0 ] || fail=1
done
[ $fail = 0 ] && echo "pages: PASS" || echo "pages: FAIL"
exit $fail
