// Caption fonts for ffmpeg drawtext. An env var wins; otherwise the first font that exists on this
// machine: the Montserrat Black shipped in fonts/, the Linux packages the Docker image installs, then Windows (the old spark-pc host), then macOS.
// Last resort: fontconfig's best match. Throws a clear error rather than handing ffmpeg a missing path.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const CANDIDATES = {
  caption: [
    path.join(HERE, "fonts", "Montserrat-Black.ttf"),   // shipped with the code (SIL OFL, fonts/Montserrat-OFL.txt)
    "/usr/share/fonts/opentype/montserrat/Montserrat-Black.otf",
    "/usr/share/fonts/truetype/montserrat/Montserrat-Black.ttf",
    "C:\\Windows\\Fonts\\Montserrat-Black.ttf",
    "/Library/Fonts/Montserrat-Black.ttf",
    "/System/Library/Fonts/Supplemental/Arial Black.ttf"
  ],
  small: [
    "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "C:\\Windows\\Fonts\\arialbd.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
  ]
};
const FC = { caption: "Montserrat:black", small: "Liberation Sans:bold" };
const cache = {};

export function fontFile(kind) {
  if (cache[kind]) return cache[kind];
  const env = kind === "caption" ? process.env.ROSTER_CAPTION_FONT : process.env.ROSTER_FONT_SMALL;
  if (env) return (cache[kind] = env);
  const hit = CANDIDATES[kind].find(f => { try { return fs.statSync(f).isFile(); } catch { return false; } });
  if (hit) return (cache[kind] = hit);
  try {
    const f = execFileSync("fc-match", ["-f", "%{file}", FC[kind]], { encoding: "utf8", timeout: 5000 }).trim();
    if (f && fs.existsSync(f)) return (cache[kind] = f);
  } catch {}
  throw Object.assign(new Error(`no ${kind} font found; set ${kind === "caption" ? "ROSTER_CAPTION_FONT" : "ROSTER_FONT_SMALL"}`), { code: "no_font" });
}
