// The studio GPU's queue. One job renders at a time; every job is a number of clips of about
// MINUTES_PER_CLIP each, so the wait for any job is the clips ahead of it plus its own.
//
// Order: paid jobs go ahead of free ones, oldest first within each. A free job that has waited
// longer than `agingMs` (default 6 hours) counts as paid from then on, so a stream of paid work
// can delay free reels but never starve them. A job that is already rendering is never interrupted.
//
// The numbers it gives are estimates and it says so: a paid job that arrives later can move a free
// job back. `state()` is what the public page shows before anyone commits to a render.
export function createQueue({ minutesPerClip = 5, agingMs = 6 * 3600e3, now = () => Date.now(), onError = e => console.error("queue:", e) } = {}) {
  let items = [];          // waiting: {id, org, tier, clips, at, run}
  // Minutes a clip really takes, from the last few measured: the GPU is shared, so it drifts.
  const base = minutesPerClip, seen = [];
  let running = null;      // {id, org, tier, clips, done, startedAt}

  const rank = (it, t = now()) => (it.tier === "paid" || t - it.at >= agingMs ? 0 : 1);
  function order() {
    const t = now();
    return [...items].sort((a, b) => rank(a, t) - rank(b, t) || a.at - b.at || (a.seq - b.seq));
  }
  const runningLeft = () => (running ? Math.max(0, running.clips - running.done) : 0);
  let seq = 0;

  function pump() {
    if (running || !items.length) return;
    const next = order()[0];
    items = items.filter(x => x !== next);
    running = { id: next.id, org: next.org, tier: next.tier, clips: next.clips, done: 0, startedAt: now() };
    let p;
    try { p = Promise.resolve(next.run()); } catch (e) { p = Promise.reject(e); }
    p.catch(onError).finally(() => { if (running && running.id === next.id) running = null; pump(); });
  }

  return {
    // Adds a job; it starts at once when the GPU is free. Returns false for a duplicate id.
    add({ id, org = "", tier = "free", clips = 1, at = now(), run }) {
      if (typeof run !== "function") throw new Error("queue: run must be a function");
      if (this.has(id)) return false;
      items.push({ id, org, tier: tier === "paid" ? "paid" : "free", clips: Math.max(1, Math.round(clips) || 1), at, seq: seq++, run });
      pump();
      return true;
    },
    // Takes a waiting job out. A job that has started cannot be cancelled here.
    cancel(id) {
      const before = items.length;
      items = items.filter(x => x.id !== id);
      return items.length < before;
    },
    has(id) { return (running && running.id === id) || items.some(x => x.id === id); },
    isRunning(id) { return !!running && running.id === id; },
    progress(id, done) { if (running && running.id === id) running.done = Math.max(0, Math.min(running.clips, done)); },
    // 0 = rendering now, 1 = next, ...; -1 if unknown.
    position(id) {
      if (running && running.id === id) return 0;
      const i = order().findIndex(x => x.id === id);
      return i < 0 ? -1 : i + 1;
    },
    // Clips that will render before this job starts.
    aheadClips(id) {
      if (running && running.id === id) return 0;
      const list = order(), i = list.findIndex(x => x.id === id);
      if (i < 0) return 0;
      return runningLeft() + list.slice(0, i).reduce((n, x) => n + x.clips, 0);
    },
    // Minutes until this job is finished: what is ahead of it plus its own clips.
    etaMinutes(id) {
      if (running && running.id === id) return Math.ceil(runningLeft() * minutesPerClip);
      const it = items.find(x => x.id === id);
      if (!it) return 0;
      return Math.ceil((this.aheadClips(id) + it.clips) * minutesPerClip);
    },
    // How many jobs an org has waiting or rendering.
    activeFor(org) { return items.filter(x => x.org === org).length + (running && running.org === org ? 1 : 0); },
    // What a new job of `clips` would wait, by tier, if it were added now.
    quote(clips = 1, tier = "free") {
      const t = now();
      const ahead = runningLeft() + items.filter(x => tier === "free" || rank(x, t) === 0).reduce((n, x) => n + x.clips, 0);
      return { aheadClips: ahead, minutes: Math.ceil((ahead + Math.max(1, clips)) * minutesPerClip) };
    },
    state() {
      const t = now();
      const paidAhead = items.filter(x => rank(x, t) === 0).reduce((n, x) => n + x.clips, 0);
      const allAhead = items.reduce((n, x) => n + x.clips, 0);
      return {
        busy: !!running, waiting: items.length, queuedClips: allAhead, minutesPerClip,
        startsIn: { paid: Math.ceil((runningLeft() + paidAhead) * minutesPerClip), free: Math.ceil((runningLeft() + allAhead) * minutesPerClip) }
      };
    },
    size() { return items.length + (running ? 1 : 0); },
    // Records how long one clip took. Outliers are clamped; the estimate is the mean of the last 8.
    observe(minutes) {
      if (!Number.isFinite(minutes) || minutes <= 0) return minutesPerClip;
      seen.push(Math.min(base * 6, Math.max(base / 2, minutes)));
      if (seen.length > 8) seen.shift();
      minutesPerClip = +(seen.reduce((a, b) => a + b, 0) / seen.length).toFixed(2);
      return minutesPerClip;
    }
  };
}
