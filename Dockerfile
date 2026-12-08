# One container on Railway: the studio server (Node 22: scripts, stills, reels, wallet, accounts, games API)
# in front on $PORT, the Kirdaar API (Python: locks, Character Index, keys, /mcp, reports) behind it.
# Generation is hosted: Claude for text, Higgsfield for images and video; ffmpeg joins clips and draws captions.
# Debian trixie for ffmpeg 7 (the clip joins read their filter graph with -/filter_complex, new in ffmpeg 7).
FROM node:22-trixie-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 ffmpeg fontconfig fonts-liberation2 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY studio/package.json studio/package-lock.json ./studio/
RUN cd studio && npm ci --omit=dev --no-audit --no-fund

COPY migrations ./migrations
COPY backend ./backend
COPY admin ./admin
COPY public ./public
COPY studio ./studio
COPY scripts ./scripts
RUN sh scripts/assemble-studio.sh

ENV NODE_ENV=production \
    PORT=8080 \
    ROSTER_SITE_MODE=studio \
    PUBLIC_URL=https://kirdaar-studio.netlify.app \
    KIRDAAR_BASE_URL=https://kirdaar-studio.netlify.app \
    DATA_DIR=/data/studio \
    KIRDAAR_DB_PATH=/data/kirdaar.db \
    FFMPEG=ffmpeg
EXPOSE 8080
CMD ["bash", "scripts/start.sh"]
