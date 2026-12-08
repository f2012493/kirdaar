#!/bin/sh
# Builds studio/public (gitignored) for the studio server: the site's public/ plus the full-size
# reference portraits in studio/art-refs (sent to the video/image provider, not served by Netlify).
set -eu
cd "$(dirname "$0")/.."
rm -rf studio/public
mkdir -p studio/public
cp -R public/. studio/public/
cp -R studio/art-refs/. studio/public/art/
rm -f studio/public/_redirects
echo "assemble-studio: $(find studio/public -type f | wc -l | tr -d ' ') files in studio/public"
