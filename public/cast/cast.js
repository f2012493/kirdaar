// Character pages: live prices and button wording from /api/v1/offers, one wording per visitor (kept in
// localStorage, picked by weight), and a count of views and clicks per wording via /api/events.
(() => {
  const main = document.querySelector("main[data-id]");
  const grid = document.getElementById("grid");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const send = body => { try { const b = new Blob([JSON.stringify(body)], { type: "application/json" }); if (!navigator.sendBeacon?.("/api/events", b)) fetch("/api/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => {}); } catch (e) {} };

  // Cast index: mood filter chips.
  if (grid) {
    const chips = [...document.querySelectorAll(".chips button")];
    chips.forEach(b => b.addEventListener("click", () => {
      const m = b.dataset.mood;
      chips.forEach(x => x.setAttribute("aria-pressed", String(x === b)));
      grid.querySelectorAll("a").forEach(a => { a.hidden = !!m && !a.dataset.moods.split("|").includes(m); });
    }));
  }
  if (!main) return;

  const id = main.dataset.id, name = main.dataset.name;
  const fill = t => String(t).replace(/\{name\}/g, name).replace(/\{id\}/g, id);
  const buttons = [...document.querySelectorAll("a.cta")];
  let variant = buttons[0]?.dataset.v || "default";

  // The sticky bar shows on small screens once the main button has scrolled away.
  const bar = document.getElementById("bar"), cta = document.getElementById("cta");
  if (bar && cta && "IntersectionObserver" in window) new IntersectionObserver(([e]) => bar.classList.toggle("on", !e.isIntersecting && e.boundingClientRect.top < 0)).observe(cta);

  buttons.forEach(b => b.addEventListener("click", () => send({ e: "castpage_click", v: variant, c: id })));

  const pick = ctas => {
    const key = "kirdaar:castcta";
    try { const kept = localStorage.getItem(key); const k = ctas.find(c => c.id === kept && (c.weight ?? 1) > 0); if (k) return k; } catch (e) {}
    const total = ctas.reduce((s, c) => s + Math.max(0, c.weight ?? 1), 0);
    let r = Math.random() * total, chosen = ctas[0];
    for (const c of ctas) { r -= Math.max(0, c.weight ?? 1); if (r < 0) { chosen = c; break; } }
    try { localStorage.setItem(key, chosen.id); } catch (e) {}
    return chosen;
  };
  const offerHtml = (o, key, lead) => `<div class="offer${lead ? " lead" : ""}" data-offer="${esc(key)}"><h3>${esc(o.label)}</h3><p class="amt">${esc(o.price)}${o.unit ? `<small>${esc(o.unit)}</small>` : ""}</p><ul>${(o.includes || []).map(i => `<li>${esc(i)}</li>`).join("")}</ul></div>`;

  fetch("/api/v1/offers", { headers: { accept: "application/json" } }).then(r => r.ok ? r.json() : null).catch(() => null).then(doc => {
    const cp = doc?.character_page;
    if (cp && doc.offers?.[cp.lead]) {
      const c = pick(cp.cta || []);
      if (c) {
        variant = c.id;
        const href = fill(cp.cta_url || "/#make/{id}");
        if (cta) { cta.textContent = fill(c.text); cta.href = href; cta.dataset.v = c.id; }
        buttons.forEach(b => { b.href = href; b.dataset.v = c.id; });
      }
      const price = document.getElementById("price");
      if (price) price.innerHTML = [cp.lead, ...(cp.also || [])].filter(k => doc.offers[k]).map((k, i) => offerHtml(doc.offers[k], k, i === 0)).join("");
      const gst = document.getElementById("gst");
      if (gst && doc.gst_note) gst.textContent = doc.gst_note;
    }
    send({ e: "castpage_view", v: variant, c: id });
  });
})();
