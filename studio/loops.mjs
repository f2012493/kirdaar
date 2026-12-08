// Light preview loops for the video walls: 6 s, 360x640, silent, ~300 KB, next to each reel as <name>.loop.mp4.
// The walls autoplay these; the full reel (with sound) plays when a tile is tapped.
//   node loops.mjs <dir> [<dir> ...]      e.g. node loops.mjs public/show data/samples
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const FFMPEG = process.env.FFMPEG || "ffmpeg";
export const loopName = f => f.replace(/\.mp4$/, ".loop.mp4");

export function makeLoop(src, dst = loopName(src)) {
  // Start 0.4 s in (past the first frame's fade), keep the burned-in captions, drop the audio.
  execFileSync(FFMPEG, ["-v", "error", "-y", "-ss", "0.4", "-t", "6", "-i", src, "-an", "-vf", "scale=360:640:flags=bicubic,fps=24",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-pix_fmt", "yuv420p", "-movflags", "+faststart", dst]);
  return dst;
}

if (process.argv[1] && process.argv[1].endsWith("loops.mjs")) {
  for (const dir of process.argv.slice(2)) {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".mp4") || f.endsWith(".loop.mp4")) continue;
      const src = path.join(dir, f), dst = loopName(src);
      if (fs.existsSync(dst) && fs.statSync(dst).mtimeMs >= fs.statSync(src).mtimeMs) continue;
      makeLoop(src, dst);
      console.log("loop", dst, Math.round(fs.statSync(dst).size / 1024) + " KB");
    }
  }
}
