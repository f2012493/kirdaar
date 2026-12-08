// A reel project as an append-only log, with undo/redo and versioned shot references, and a
// preview-then-approve step before anything renders. The idea is borrowed from Dreamverse Harness
// (records.jsonl; refs like s2@3; story.preview then story.approve); the code is ours.
//   POST /api/projects              {brand, product, shots, holdout, ...brief}   -> {project}
//   GET  /api/projects/:id                                                       -> {project}
//   POST /api/projects/:id/edit     {id:"s2"|"h1", action?, line?}               -> {project}
//   POST /api/projects/:id/undo | /redo                                          -> {project}
//   GET  /api/projects/:id/preview  read-only: which shots changed, what it would cost
//   POST /api/projects/:id/approve  renders the current version; only changed shots cost money
// Records are never deleted. Undo and redo append a "move" record that points the head elsewhere.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const projects = new Map();
let file = null;
const MAX_RECORDS = 500;

const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const shotOf = s => ({ action: clean(s?.action, 220), line: clean(s?.line, 140) });
const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

export function init(dataDir) {
  projects.clear();
  file = path.join(dataDir, "projects.jsonl");
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return; }
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const r = JSON.parse(line);
      if (r.type === "create") projects.set(r.project, { id: r.project, org: r.org, email: r.email, brief: r.brief, records: [] });
      projects.get(r.project)?.records.push(r);
    } catch {}
  }
}

function append(p, rec) {
  const r = { project: p.id, seq: p.records.length + 1, at: new Date().toISOString(), ...rec };
  p.records.push(r);
  if (file) { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, JSON.stringify(r) + "\n"); } catch (e) { console.error("projects: could not save:", e.message); } }
  return r;
}

const isNode = r => r.type === "create" || r.type === "shot";
export function headOf(p) {
  for (let i = p.records.length - 1; i >= 0; i--) {
    const r = p.records[i];
    if (r.type === "move") return r.to;
    if (isNode(r)) return r.seq;
  }
  return 0;
}

// The shots at a record: walk to the root, then apply each edit in order. Each id counts its own versions.
export function stateAt(p, head = headOf(p)) {
  const chain = [];
  for (let s = head; s > 0;) { const r = p.records[s - 1]; chain.push(r); s = r.parent || 0; }
  const shots = {}, order = [];
  for (const r of chain.reverse()) {
    if (r.type === "create") for (const [id, s] of Object.entries(r.shots)) { shots[id] = { id, ...s, v: 1 }; order.push(id); }
    else shots[r.id] = { id: r.id, action: r.action, line: r.line, v: shots[r.id].v + 1 };
  }
  return order.map(id => ({ ...shots[id], ref: `${id}@${shots[id].v}` }));
}

const lastApproval = p => [...p.records].reverse().find(r => r.type === "approve") || null;
function redoTarget(p) {
  const head = headOf(p);
  const kids = p.records.filter(r => r.type === "shot" && r.parent === head);
  return kids.length ? kids[kids.length - 1].seq : 0;
}
const canUndo = p => (p.records[headOf(p) - 1]?.parent || 0) > 0;

export function preview(p, estimateInr = () => 0) {
  const now = stateAt(p), was = new Map((lastApproval(p)?.refs || []).map(ref => [ref.split("@")[0], ref]));
  const changed = now.filter(s => was.get(s.id) !== s.ref).map(s => s.ref);
  return { refs: now.map(s => s.ref), changed, unchanged: now.length - changed.length, approved: !!lastApproval(p), estimateInr: changed.length ? estimateInr(changed.length) : 0,
    note: "Unchanged shots are reused from the clip cache, so only the changed shots cost money." };
}

export function view(p) {
  const shots = stateAt(p);
  return { id: p.id, brand: p.brief.brand, product: p.brief.product, head: headOf(p), records: p.records.length,
    shots: shots.filter(s => s.id[0] === "s"), holdout: shots.filter(s => s.id[0] === "h"),
    canUndo: canUndo(p), canRedo: !!redoTarget(p), approvals: p.records.filter(r => r.type === "approve").map(r => ({ seq: r.seq, at: r.at, refs: r.refs, reel: r.reel || "" })) };
}

export function create(user, body) {
  const shots = (Array.isArray(body.shots) ? body.shots : []).slice(0, 4).map(shotOf), holdout = (Array.isArray(body.holdout) ? body.holdout : []).slice(0, 3).map(shotOf);
  const brand = clean(body.brand, 120), product = clean(body.product, 160);
  if (!brand || !product) throw fail(400, "invalid_request", "Add the brand and what you're selling.");
  if (shots.length < 2 || !shots.every(s => s.action && s.line.split(" ").length >= 2)) throw fail(400, "invalid_request", "Each shot needs what we see and what is said.");
  if (holdout.length < 1 || !holdout.every(s => s.line.split(" ").length >= 2)) throw fail(400, "invalid_request", "The holdout needs at least one shot.");
  const brief = { ...body, brand, product };
  delete brief.shots; delete brief.holdout;
  const p = { id: "P" + crypto.randomBytes(5).toString("hex").toUpperCase(), org: user.org, email: user.email, brief, records: [] };
  projects.set(p.id, p);
  const all = {};
  shots.forEach((s, i) => { all["s" + (i + 1)] = s; }); holdout.forEach((s, i) => { all["h" + (i + 1)] = s; });
  append(p, { type: "create", org: p.org, email: p.email, brief, shots: all, parent: 0 });
  return p;
}

export function edit(p, body) {
  const id = String(body.id || "");
  const cur = stateAt(p).find(s => s.id === id);
  if (!cur) throw fail(400, "invalid_request", "No such shot.");
  const action = body.action == null ? cur.action : clean(body.action, 220), line = body.line == null ? cur.line : clean(body.line, 140);
  if (!action || line.split(" ").length < 2) throw fail(400, "invalid_request", "A shot needs what we see and what is said.");
  if (action === cur.action && line === cur.line) return p;
  if (p.records.length >= MAX_RECORDS) throw fail(409, "too_long", "This project has too many edits. Start a new one.");
  append(p, { type: "shot", id, action, line, parent: headOf(p) });
  return p;
}
export function undo(p) { if (!canUndo(p)) throw fail(409, "nothing_to_undo", "Nothing to undo."); append(p, { type: "move", to: p.records[headOf(p) - 1].parent }); return p; }
export function redo(p) { const to = redoTarget(p); if (!to) throw fail(409, "nothing_to_redo", "Nothing to redo."); append(p, { type: "move", to }); return p; }

// The body createReel takes for the current version.
export function reelBody(p) {
  const shots = stateAt(p);
  return { ...p.brief, shots: shots.filter(s => s.id[0] === "s").map(({ action, line }) => ({ action, line })), holdout: shots.filter(s => s.id[0] === "h").map(({ action, line }) => ({ action, line })) };
}
export function markApproved(p, reelId) { append(p, { type: "approve", refs: stateAt(p).map(s => s.ref), reel: reelId }); }

export function own(user, id) {
  const p = projects.get(id);
  if (!p || p.org !== user.org) throw fail(404, "not_found", "No such project.");
  return p;
}

// ctx: {user, send, readBody, createReel(body, onCreated), estimateInr(n)}
export async function handleProjects(req, res, url, ctx) {
  const send = ctx.send;
  try {
    if (url.pathname === "/api/projects" && req.method === "POST") return send(res, 201, { project: view(create(ctx.user, await ctx.readBody(req))) }), true;
    const m = /^\/api\/projects\/(P[0-9A-F]{10})(?:\/(edit|undo|redo|preview|approve))?$/.exec(url.pathname);
    if (!m) return false;
    const p = own(ctx.user, m[1]), act = m[2];
    if (!act && req.method === "GET") return send(res, 200, { project: view(p) }), true;
    if (act === "preview" && req.method === "GET") return send(res, 200, { project: view(p), preview: preview(p, ctx.estimateInr) }), true;
    if (req.method !== "POST") return false;
    if (act === "edit") return send(res, 200, { project: view(edit(p, await ctx.readBody(req))) }), true;
    if (act === "undo") return send(res, 200, { project: view(undo(p)) }), true;
    if (act === "redo") return send(res, 200, { project: view(redo(p)) }), true;
    if (act === "approve") {
      const pv = preview(p);
      if (pv.approved && !pv.changed.length) throw fail(409, "nothing_changed", "Nothing has changed since the last render.");
      await ctx.createReel(reelBody(p), job => markApproved(p, job.id));
      return true;
    }
    return false;
  } catch (e) {
    if (!e.status) throw e;
    send(res, e.status, { code: e.code, message: e.message });
    return true;
  }
}

export const _projects = projects;
