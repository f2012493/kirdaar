# Kirdaar studio

The ad studio behind kirdaar-studio.netlify.app: scripts, storyboard stills, reels, wallets, accounts and the
games API. Brands cast licensed characters into short ads; every render is paid from a prepaid wallet.

## How it runs

One Docker image (the repo's `Dockerfile`) on Railway:

| Part | Process | What it uses |
| --- | --- | --- |
| Studio: page, `/api/*`, `/reel/*`, `/img/*`, `/vid/*` | `node server.mjs` on `$PORT` | Node 22, no runtime deps but `@anthropic-ai/sdk` |
| Kirdaar API: `/api/v1/*`, `/mcp`, `/report/*`, `/og/*`, `/lock/*`, `/admin` | `python3 -m backend.server` on 127.0.0.1:8788 | the studio forwards these paths to it (`pyproxy.mjs`) |
| Scripts, game recipes, trend reels | Claude (`claude-opus-5-5`) through the official SDK | `ANTHROPIC_API_KEY` |
| Stills and video clips | MaxFusion Public API | `MAXFUSION_API_KEY` |
| Joining clips, captions, music | ffmpeg in the image, Montserrat and Liberation fonts | none |
| Wallets, accounts, renders | files under `DATA_DIR` | a Railway volume at `/data` |

Netlify serves the static site from `public/` and forwards the API paths here (`scripts/build-redirects.sh`,
Netlify variable `KIRDAAR_STUDIO_ORIGIN` = this service's Railway URL).

`scripts/start.sh` starts both processes; if either exits, the container exits and Railway restarts it.

## Railway variables

Required:

- `ANTHROPIC_API_KEY`: the script writer. Without it the writer falls back to `LLM_BASE_URL` (any OpenAI-compatible endpoint).
- `MAXFUSION_API_KEY`: stills and video. The `mfsk_...` key from app.maxfusion.ai > MCP & API > API (shown once; a new key replaces the old one). Without it renders refuse. A workspace that has never topped up is in demo mode (one generation every 15 minutes), too slow for a reel.
- Run `bash scripts/railway-keys.sh` after `railway login` and `railway link` to enter these with hidden input.
- Railway does not auto-deploy on push here: after merging to `main`, run `railway redeploy --from-source`.
- `ROSTER_ADMIN_TOKEN`: the `x-roster-admin` header for the wallet desk (crediting UPI top-ups, recording the MaxFusion float).
- `KIRDAAR_ADMIN_TOKEN`: the Python API's `/admin`.
- `ROSTER_SECRET`: 32+ random characters; encrypts stored secrets (`vault.mjs`). Without it a key file is made in the volume.
- Email sign-in, one of: `RESEND_API_KEY` + `RESEND_FROM` (a sender on your own domain), or `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`.
  With neither, the production image refuses sign-in (`mail_off`); `ROSTER_SHOW_CODES=1` shows codes on screen instead, for a private draft only.
- Top-ups and invoices: `CASTLY_LEGAL_NAME`, `CASTLY_GSTIN`, `CASTLY_STATE`, `CASTLY_UPI_ID`. Without them top-ups answer `not_configured`.
- Contact page: `CASTLY_CONTACT_EMAIL` (and optionally `CASTLY_CONTACT_PHONE`, `CASTLY_ADDRESS`); without it /contact shows no details.
- A volume mounted at `/data`. Without one, wallets and accounts are lost on every deploy (the start script warns).

Optional:

- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`: card/UPI checkout instead of manual UPI.
- `GOOGLE_CLIENT_ID`: Google sign-in.
- `CLAUDE_MODEL` (default `claude-opus-5-5`), `CLAUDE_EFFORT` (default `medium`).
- `ROSTER_MARGIN` (1.6), `ROSTER_USD_INR`, `ROSTER_MF_VIDEO_MODEL` (seedance-2.0), `ROSTER_MF_IMAGE_MODEL` (nanobanana-pro), `ROSTER_MF_VIDEO_CREDITS_PER_SEC`, `ROSTER_MF_IMAGE_USD`, `ROSTER_CLOUD_CONCURRENCY`: pricing and render settings.
- `PUBLIC_URL`, `KIRDAAR_BASE_URL`: set in the image to https://kirdaar-studio.netlify.app.

## Test

    sh ../scripts/assemble-studio.sh                     # builds studio/public from public/ and art-refs/
    npm ci && npm test                                   # unit tests
    node tools/fakemf.mjs & node tools/fakeclaude.mjs &   # stand-ins for MaxFusion and Claude
    ROSTER_ADMIN_TOKEN=... node tools/smoke.mjs http://127.0.0.1:8094

`tools/smoke.mjs` signs a buyer in, tops up, writes a script, makes a still and a two-shot reel, and checks the
wallet. It only runs against this machine. CI (`.github/workflows/ci.yml`) builds the image and runs it on every
pull request.

## Operating it

- **Credit a manual UPI top-up:** `curl -X POST -H "x-roster-admin: $TOKEN" -H "content-type: application/json" -d '{"ref":"<ref>"}' https://<railway-url>/api/admin/wallet`
- **Record MaxFusion float (USD):** the same call with `{"hfUsd": 50}`. Reels wait until the float covers them.
- **Wallet desk view:** `GET /api/admin/wallet` with the same header.

## Files

- `server.mjs`: routes, static files, `/api/health`, `/api/llm`
- `textmodel.mjs`: the one door to the text model (Claude, or an OpenAI-compatible endpoint)
- `video.mjs`: MaxFusion stills and clips; `reels.mjs`: script prompts, shot prompts, ffmpeg assembly
- `studio.mjs`: scripts, stills, reels, uploads; `wallet.mjs`, `plans.mjs`: wallet, pricing, invoices
- `accounts.mjs`, `store.mjs`, `mail.mjs`: sign-in and sessions; `payments.mjs`: Razorpay
- `recipes.mjs`, `trendreels.mjs`, `drama.mjs`, `edit.mjs`: games, trend reels, microdrama
- `pyproxy.mjs`: forwards the Kirdaar API paths to the Python process
- `fonts.mjs`: caption fonts on Linux, Windows or macOS
- Files that drive a local GPU (`comfy.mjs`, `pih3.mjs`, `freevideo.mjs`, `gpulock.mjs`, `tts/`) are idle on Railway: studio mode renders through MaxFusion.
