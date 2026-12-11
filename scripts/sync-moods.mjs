// Copies mood tags from studio/moods.mjs into backend/cast_data.json, so the Python API and /mcp carry the same
// moods as the studio. Run after editing moods.mjs:  node scripts/sync-moods.mjs   (tests fail if they drift).
import { readFileSync, writeFileSync } from "node:fs";
import { MOODS, MOOD_LIST } from "../studio/moods.mjs";
const path = new URL("../backend/cast_data.json", import.meta.url);
const data = JSON.parse(readFileSync(path, "utf8"));
data.moodList = MOOD_LIST;
for (const c of data.cast) { const m = MOODS[c.id]; c.moods = m ? m[0] : []; c.setting = m ? m[1] : ""; }
writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
const missing = data.cast.filter(c => !c.moods.length).map(c => c.id);
console.log(`moods synced for ${data.cast.length - missing.length}/${data.cast.length}` + (missing.length ? `; missing: ${missing.join(", ")}` : ""));
