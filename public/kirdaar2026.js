/* Kirdaar 2026 Frontend Wiring: Hero URL -> #make, Scarcity Badges, Server Locks, Character Index, MCP/API Keys */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const inr = n => "₹" + Math.round(Number(n || 0)).toLocaleString("en-IN");

  // 1. Hero URL input -> #make -> auto-run #mRead -> rankCast() top 3 -> storyboard preview
  const heroForm = $("#heroForm");
  if (heroForm) {
    heroForm.addEventListener("submit", e => {
      e.preventDefault();
      const rawUrl = ($("#heroUrl")?.value || "").trim();
      if (!rawUrl) return;
      location.hash = "make";
      setTimeout(() => {
        const mUrl = $("#mUrl");
        if (mUrl) mUrl.value = rawUrl;
        try {
          const u = new URL(rawUrl.startsWith("http") ? rawUrl : "https://" + rawUrl);
          const hostBrand = u.hostname.replace(/^www\./, "").split(".")[0];
          const slug = u.pathname.split("/").filter(Boolean).pop() || hostBrand;
          if ($("#mBrand")) $("#mBrand").value = hostBrand.charAt(0).toUpperCase() + hostBrand.slice(1);
          if ($("#mProduct")) $("#mProduct").value = slug.replace(/[-_]+/g, " ");
        } catch (_) {}
        $("#mRead")?.click();
        renderTop3Recommendations();
      }, 60);
    });
  }

  $("#pricePilotBtn")?.addEventListener("click", () => {
    $("#heroUrl")?.focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  function renderTop3Recommendations() {
    const wrap = $("#mTop3Wrap"), box = $("#mTop3");
    if (!wrap || !box) return;
    try {
      const castJson = JSON.parse($("#castData")?.textContent || "{}");
      const list = (castJson.cast || []).filter(c => !c.paused);
      const words = castJson.categoryWords || {};
      const prod = ($("#mProduct")?.value || "") + " " + ($("#mUrl")?.value || "");
      const text = prod.toLowerCase();
      const hit = (t, w) => new RegExp("(^|[^a-z])" + String(w).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(t);
      let cat = "", bestH = 0;
      for (const [k, ws] of Object.entries(words)) {
        const h = ws.filter(w => hit(text, w)).length;
        if (h > bestH) { bestH = h; cat = k; }
      }
      const ranked = list
        .filter(c => !(cat && (c.blocked || []).includes(cat)))
        .map(c => ({ c, s: (c.keywords || []).filter(k => hit(text, k)).length * 3 + (cat && (c.bestFor || []).includes(cat) ? 2 : 0) }))
        .sort((a, b) => b.s - a.s || (a.c.order ?? 999) - (b.c.order ?? 999))
        .slice(0, 3)
        .map(x => x.c);
      if (!ranked.length) return;
      wrap.hidden = false;
      box.innerHTML = ranked.map((c, idx) =>
        `<button type="button" class="k26-top3-card" data-pick="${esc(c.id)}" aria-pressed="${idx === 0}">` +
        `<img src="/art/${esc(c.id)}-96.webp" alt="">` +
        `<div><strong>#${idx + 1} ${esc(c.name)}</strong><div class="muted" style="font-size:12px">${esc((c.bestFor || []).slice(0, 2).join(" · "))}</div></div></button>`
      ).join("");
      box.querySelectorAll("[data-pick]").forEach(btn => btn.addEventListener("click", () => {
        location.hash = "make/" + btn.dataset.pick;
      }));
    } catch (_) {}
  }

  // 2. Real-time scarcity badges on roster cards
  async function hydrateScarcityBadges() {
    try {
      const r = await fetch("/api/v1/characters?quarter=Q1%202027");
      if (!r.ok) return;
      const { characters } = await r.json();
      const byId = Object.fromEntries((characters || []).map(c => [c.id, c]));
      document.querySelectorAll("#roster .rcard[data-id]").forEach(card => {
        const info = byId[card.dataset.id];
        if (!info || card.querySelector(".scarcity")) return;
        const avail = info.lock_status?.available !== false;
        const badge = document.createElement("div");
        badge.className = "scarcity " + (avail ? "avail" : "locked");
        badge.textContent = info.lock_status?.badge || (avail ? "Available · Q1 2027" : "Locked · Q1 2027");
        card.appendChild(badge);
      });
    } catch (_) {}
  }
  setTimeout(hydrateScarcityBadges, 300);

  // 3. Server-side Category Exclusivity Locks & Checkout Modal
  async function loadServerLocks() {
    const led = $("#ledger");
    if (!led) return;
    try {
      const mkt = $("#cMarket")?.value || "India";
      const r = await fetch("/api/v1/locks?market=" + encodeURIComponent(mkt) + "&include_demo=true");
      if (!r.ok) return;
      const { locks } = await r.json();
      const realLocks = (locks || []).filter(l => !l.is_demo);
      const demoLocks = (locks || []).filter(l => l.is_demo);
      led.innerHTML = "<thead><tr><th>Certificate</th><th>Character</th><th>Brand</th><th>Category</th><th>Market</th><th>Quarter</th><th>Status</th><th>Fee</th></tr></thead><tbody>" +
        realLocks.concat(demoLocks).map(l =>
          `<tr><td><a href="/lock/${esc(l.id)}">${esc(l.id)}</a></td><td>${esc(l.character_id)}</td><td>${esc(l.brand_name)}</td><td>${esc(l.category)}</td><td>${esc(l.market)}</td><td>${esc(l.quarter)}</td>` +
          `<td><span class="idx-badge ${l.is_demo ? "sample" : "live"}">${l.is_demo ? "Example / Demo" : esc(l.status)}</span></td><td>${inr(l.price_inr)}</td></tr>`
        ).join("") + "</tbody>";
    } catch (_) {}
  }

  const clearanceWrap = $("#clearance .wrap");
  if (clearanceWrap && !$("#k26LockCta")) {
    const cta = document.createElement("div");
    cta.style.cssText = "margin:16px 0;display:flex;gap:10px;flex-wrap:wrap;align-items:center";
    cta.innerHTML = `<button class="btn acc" id="k26LockCta" type="button">Lock a legend for my category (₹50,000/quarter)</button>`;
    const mktSel = $("#clearance label.sel");
    if (mktSel) mktSel.after(cta);
    $("#k26LockCta").addEventListener("click", () => {
      const modal = $("#modal");
      if (!modal) return;
      modal.hidden = false;
      modal.innerHTML = `<div class="box" role="dialog" aria-modal="true">
        <button class="x" id="lkClose" type="button">Close</button>
        <h3 class="disp">Lock a legend for your category</h3>
        <form id="lkForm" class="stack">
          <label class="f">Character<select id="lkChar"><option value="birbal">Birbal</option><option value="tenali">Tenali Raman</option><option value="sherlock">Sherlock Holmes</option><option value="alice">Alice</option><option value="dracula">Count Dracula</option></select></label>
          <label class="f">Brand Name<input id="lkBrand" required placeholder="e.g. Lumen Chai"></label>
          <label class="f">Category<select id="lkCat"><option>Food &amp; beverage</option><option>Fintech &amp; payments</option><option>Edtech</option><option>Apparel &amp; beauty</option><option>Travel</option></select></label>
          <label class="f">Market<select id="lkMkt"><option>India</option><option>United States</option><option>United Kingdom</option><option>Southeast Asia</option></select></label>
          <label class="f">Quarter<select id="lkQtr"><option>Q1 2027</option><option>Q2 2027</option><option>Q3 2027</option></select></label>
          <label class="f">Checkout Method<select id="lkPay"><option value="invoice">GST Invoice (Net 7)</option><option value="razorpay">Razorpay Instant Checkout</option></select></label>
          <button class="btn acc" type="submit">Reserve Lock · ₹50,000</button>
        </form>
        <div id="lkRes"></div>
      </div>`;
      $("#lkClose").addEventListener("click", () => { modal.hidden = true; });
      $("#lkForm").addEventListener("submit", async ev => {
        ev.preventDefault();
        const out = $("#lkRes");
        out.textContent = "Checking server lock ledger…";
        try {
          const resp = await fetch("/api/v1/locks/reserve", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              character_id: $("#lkChar").value,
              brand_name: $("#lkBrand").value,
              category: $("#lkCat").value,
              market: $("#lkMkt").value,
              quarter: $("#lkQtr").value,
              payment_method: $("#lkPay").value
            })
          });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.error || "Slot unavailable");
          out.innerHTML = `<div class="note ok"><strong>Reserved!</strong> Lock ID <code>${esc(data.lock.id)}</code>. <a href="/lock/${esc(data.lock.id)}" target="_blank">View Verifiable Lock Certificate →</a></div>`;
          loadServerLocks();
          hydrateScarcityBadges();
        } catch (err) {
          out.innerHTML = `<div class="note bad">${esc(err.message)}</div>`;
        }
      });
    });
  }

  // 4. Live Server-Backed Character Index (#proof)
  async function loadCharacterIndex() {
    const el = $("#liveIndex");
    if (!el) return;
    const catSel = $("#idxCat"), mktSel = $("#idxMkt");
    if (catSel && catSel.options.length <= 1) {
      ["Food & beverage", "Fintech & payments", "Edtech", "Travel", "Apparel & beauty", "Health supplements", "Kids' products"].forEach(c => {
        const o = document.createElement("option"); o.value = c; o.textContent = c; catSel.appendChild(o);
      });
    }
    if (mktSel && mktSel.options.length <= 1) {
      ["India", "United States", "United Kingdom", "Southeast Asia"].forEach(m => {
        const o = document.createElement("option"); o.value = m; o.textContent = m; mktSel.appendChild(o);
      });
    }
    const qs = new URLSearchParams();
    if (catSel?.value) qs.set("category", catSel.value);
    if (mktSel?.value) qs.set("market", mktSel.value);
    try {
      const r = await fetch("/api/v1/index?" + qs.toString());
      if (!r.ok) return;
      const d = await r.json();
      const renderTable = (rows, label, cls) => {
        if (!rows.length) return `<p class="muted" style="margin:8px 0 18px">No ${label.toLowerCase()} records match this filter yet.</p>`;
        return `<div class="tablewrap" style="margin:10px 0 22px"><table class="t"><thead><tr>
          <th>Character</th><th>Category</th><th>Tests Run (n)</th><th>Win Rate vs. Control</th><th>Median CPA Delta</th><th>Median 3s Hook Rate Lift</th><th>Verified Spend</th>
        </tr></thead><tbody>` + rows.map(row =>
          `<tr><td><strong>${esc(row.character_name)}</strong> <span class="idx-badge ${cls}">${esc(label)}</span></td>` +
          `<td>${esc(row.category)} (${esc(row.market)})</td><td>${row.tests_run}</td>` +
          `<td>${Math.round(row.win_rate * 100)}%</td>` +
          `<td style="color:${row.median_cpa_delta < 0 ? "var(--ok)" : "var(--bad)"};font-weight:700">${row.median_cpa_delta > 0 ? "+" : ""}${row.median_cpa_delta}%</td>` +
          `<td>${row.median_hook_rate_lift > 0 ? "+" : ""}${row.median_hook_rate_lift}%</td>` +
          `<td>${inr(row.verified_spend)}</td></tr>`
        ).join("") + `</tbody></table></div>`;
      };
      const banner = d.verified_index_active
        ? `<div class="note ok" style="margin-bottom:14px"><strong>Verified Live Spend Active:</strong> ${d.live_pilots_logged} qualified live holdout pilots, each checked by Kirdaar.</div>`
        : `<div class="note" style="margin-bottom:14px"><strong>Verified Live Spend (${d.live_pilots_logged}/${d.verified_threshold} live pilots verified):</strong> only results Kirdaar has checked count here. Sample / Seeded rows are separated below until at least ${d.verified_threshold} verified live pilots complete.</div>`;
      el.innerHTML = banner +
        `<h3 class="disp" style="font-size:24px;margin:14px 0 4px">Verified Live Spend</h3>` +
        renderTable(d.verified_live || [], "Verified Live Spend", "live") +
        `<h3 class="disp" style="font-size:24px;margin:18px 0 4px">Sample / Seeded Reference</h3>` +
        renderTable(d.sample_seeded || [], "Sample / Seeded", "sample");
    } catch (_) {}
  }
  $("#idxCat")?.addEventListener("change", loadCharacterIndex);
  $("#idxMkt")?.addEventListener("change", loadCharacterIndex);

  // 5. #agents API Key Generation & Copy Buttons
  $("#copyMcpBtn")?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("#mcpConfigCode").textContent); } catch (_) {}
    $("#copyMcpBtn").textContent = "Copied MCP JSON!";
    setTimeout(() => $("#copyMcpBtn").textContent = "Copy MCP JSON", 2000);
  });
  $("#copyCurlBtn")?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("#curlPairCode").textContent); } catch (_) {}
    $("#copyCurlBtn").textContent = "Copied curl!";
    setTimeout(() => $("#copyCurlBtn").textContent = "Copy curl example", 2000);
  });
  $("#apiKeyForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    const out = $("#akOut");
    out.textContent = "Generating scoped API key…";
    try {
      const r = await fetch("/api/v1/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ org_name: $("#akOrg").value, email: $("#akEmail").value })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Key creation failed");
      out.innerHTML = `<div class="note ok"><strong>API Key Created (copy now, shown once):</strong><br><code style="word-break:break-all">${esc(d.api_key)}</code></div>`;
    } catch (err) {
      out.innerHTML = `<div class="note bad">${esc(err.message)}</div>`;
    }
  });

  window.addEventListener("hashchange", () => {
    const h = location.hash.slice(1);
    if (h === "proof") loadCharacterIndex();
    if (h === "clearance") loadServerLocks();
  });
  if (location.pathname === "/index") location.hash = "proof";
  loadCharacterIndex();
  loadServerLocks();
})();
