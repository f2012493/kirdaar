"""Dynamic 1200x630 OpenGraph / X share cards, Lift Report HTML, and Lock Certificate HTML."""
from __future__ import annotations

import html
from typing import Any, Dict

from .characters import format_expiry_human, get_character



def _status(report: dict) -> str:
    """sample, verified or brand_reported: only reports Kirdaar has checked may say verified."""
    if report.get("is_demo"):
        return "sample"
    return "verified" if report.get("verified") else "brand_reported"

def _esc(val: Any) -> str:
    return html.escape(str(val if val is not None else ""), quote=True)


def _inr(amount: float) -> str:
    n = int(round(float(amount or 0)))
    s = str(abs(n))
    if len(s) > 3:
        last3 = s[-3:]
        rest = s[:-3]
        parts = []
        while len(rest) > 2:
            parts.append(rest[-2:])
            rest = rest[:-2]
        if rest:
            parts.append(rest)
        s = ",".join(reversed(parts)) + "," + last3
    return ("-₹" if n < 0 else "₹") + s


def render_report_og_svg(report: Dict[str, Any]) -> str:
    """Render a crisp 1200x630 OpenGraph / X share card in Kirdaar's casting-office palette."""
    char = get_character(report["character_id"]) or {"name": report["character_id"].title()}
    char_name = char["name"]
    brand = report.get("brand_name") or "Brand Pilot"
    delta = report.get("cpa_delta_pct")
    delta_str = f"{delta:+.0f}% CPA" if delta is not None else "Pending"
    hook_lift = report.get("hook_rate_lift_pct")
    hook_str = f"{hook_lift:+.0f}% 3s Hook" if hook_lift is not None else "—"
    total_spend = float(report.get("char_spend", 0)) + float(report.get("ctrl_spend", 0))
    platform = report.get("platform") or "Meta"
    spend_str = f"{_inr(total_spend)} {platform} Spend"
    status = _status(report)
    badge = {"sample": "SAMPLE / SEEDED PILOT", "verified": "VERIFIED HOLDOUT LIFT", "brand_reported": "BRAND-REPORTED · NOT VERIFIED"}[status]
    badge_bg = {"sample": "#8A5A00", "verified": "#0E7A3D", "brand_reported": "#55554F"}[status]
    char_cpa = _inr(report.get("char_cpa") or 0)
    ctrl_cpa = _inr(report.get("ctrl_cpa") or 0)
    char_hook = f"{float(report.get('char_hook_rate_3s', 0)) * 100:.1f}%"
    ctrl_hook = f"{float(report.get('ctrl_hook_rate_3s', 0)) * 100:.1f}%"

    headline = f"{char_name} vs. Plain Control"
    subline = f"{delta_str} on {spend_str} · {report.get('category', '')} ({report.get('market', 'India')})"

    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#F6F6F3"/>
  <rect x="0" y="0" width="1200" height="10" fill="#C8102E"/>
  <rect x="48" y="44" width="250" height="34" rx="4" fill="{badge_bg}"/>
  <text x="173" y="66" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="700" letter-spacing="1.2" fill="#FFFFFF">{_esc(badge)}</text>
  <text x="1152" y="68" text-anchor="end" font-family="Georgia, serif" font-size="30" fill="#121212">Kirdaar</text>

  <text x="48" y="156" font-family="Georgia, serif" font-size="60" fill="#121212">{_esc(headline)}</text>
  <text x="48" y="204" font-family="system-ui, -apple-system, sans-serif" font-size="26" fill="#55554F">{_esc(subline)}</text>

  <!-- Left Arm: Plain Control -->
  <rect x="48" y="246" width="532" height="270" rx="12" fill="#FFFFFF" stroke="#D6D6CF" stroke-width="2"/>
  <text x="78" y="290" font-family="system-ui, sans-serif" font-size="16" font-weight="700" letter-spacing="1" fill="#55554F">PLAIN CONTROL AD · {_esc(brand.upper())}</text>
  <text x="78" y="366" font-family="Georgia, serif" font-size="64" fill="#121212">{_esc(ctrl_cpa)}</text>
  <text x="78" y="398" font-family="system-ui, sans-serif" font-size="18" fill="#55554F">Cost per Acquisition (CPA)</text>
  <text x="78" y="456" font-family="system-ui, sans-serif" font-size="22" font-weight="600" fill="#121212">3s Hook Rate: {_esc(ctrl_hook)}</text>
  <text x="78" y="490" font-family="system-ui, sans-serif" font-size="18" fill="#55554F">Conversions: {int(report.get('ctrl_conversions', 0))} · Spend: {_esc(_inr(report.get('ctrl_spend', 0)))}</text>

  <!-- Right Arm: Kirdaar Legend -->
  <rect x="620" y="246" width="532" height="270" rx="12" fill="#FFFFFF" stroke="#0E7A3D" stroke-width="3"/>
  <text x="650" y="290" font-family="system-ui, sans-serif" font-size="16" font-weight="700" letter-spacing="1" fill="#0E7A3D">KIRDAAR LEGEND AD · {_esc(char_name.upper())}</text>
  <text x="650" y="366" font-family="Georgia, serif" font-size="64" fill="#0E7A3D">{_esc(char_cpa)}</text>
  <text x="650" y="398" font-family="system-ui, sans-serif" font-size="18" fill="#55554F">CPA ({_esc(delta_str)} vs. control)</text>
  <text x="650" y="456" font-family="system-ui, sans-serif" font-size="22" font-weight="600" fill="#121212">3s Hook Rate: {_esc(char_hook)} ({_esc(hook_str)})</text>
  <text x="650" y="490" font-family="system-ui, sans-serif" font-size="18" fill="#55554F">Conversions: {int(report.get('char_conversions', 0))} · Spend: {_esc(_inr(report.get('char_spend', 0)))}</text>

  <text x="48" y="580" font-family="system-ui, sans-serif" font-size="18" fill="#55554F">Character Index · Matched Holdout Proof · kirdaar-studio.netlify.app/report/{_esc(report['id'])}</text>
  <text x="1152" y="580" text-anchor="end" font-family="system-ui, sans-serif" font-size="18" font-weight="700" fill="#C8102E">ASCI AI-Labelled · First-Party UTMs</text>
</svg>"""


def render_report_page_html(report: Dict[str, Any], base_url: str = "https://kirdaar-studio.netlify.app") -> str:
    """Render the standalone shareable Lift Report page (/report/<id>) with OG/Twitter cards."""
    char = get_character(report["character_id"]) or {"name": report["character_id"].title()}
    char_name = char["name"]
    delta = report.get("cpa_delta_pct")
    delta_str = f"{delta:+.0f}% CPA" if delta is not None else "In progress"
    hook_lift = report.get("hook_rate_lift_pct")
    hook_str = f"{hook_lift:+.0f}%" if hook_lift is not None else "—"
    total_spend = float(report.get("char_spend", 0)) + float(report.get("ctrl_spend", 0))
    platform = report.get("platform") or "Meta"
    og_title = f"{char_name} vs. Plain Control · {delta_str} on {_inr(total_spend)} {platform} Spend"
    og_desc = (
        f"Matched holdout test for {report.get('brand_name', 'Brand')} in {report.get('category', '')} "
        f"({report.get('market', 'India')}). 3s Hook lift: {hook_str}. "
        + {"sample": "Sample data.", "verified": "Verified by Kirdaar Character Index.", "brand_reported": "Reported by the brand; not verified by Kirdaar."}[_status(report)]
    )
    report_url = f"{base_url.rstrip('/')}/report/{report['id']}"
    og_img = f"{base_url.rstrip('/')}/og/report/{report['id']}.svg"
    x_post_text = (
        f"{char_name} vs. Plain Control on {_inr(total_spend)} {platform} spend:\n"
        f"• CPA: {_inr(report.get('char_cpa') or 0)} vs {_inr(report.get('ctrl_cpa') or 0)} ({delta_str})\n"
        f"• 3s Hook Rate: {float(report.get('char_hook_rate_3s', 0))*100:.1f}% vs {float(report.get('ctrl_hook_rate_3s', 0))*100:.1f}% ({hook_str})\n\n"
        f"Full matched holdout report on Kirdaar Character Index: {report_url}"
    )
    badge = {"sample": "Sample / Seeded Pilot", "verified": "Verified Live Spend", "brand_reported": "Brand-reported · not verified"}[_status(report)]
    char_vid = report.get("character_video_url") or ""
    ctrl_vid = report.get("control_video_url") or ""

    def video_block(url: str, label: str, fallback_poster: str) -> str:
        if url:
            return f'<video controls playsinline preload="metadata" poster="{_esc(fallback_poster)}" src="{_esc(url)}"></video>'
        return (
            f'<div class="vid-ph"><span>{_esc(label)}</span>'
            f'<small>9:16 Reel · Matched offer, length &amp; CTA · ASCI AI-labelled</small></div>'
        )

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>{_esc(og_title)} · Kirdaar</title>
  <meta name="description" content="{_esc(og_desc)}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="{_esc(og_title)}">
  <meta property="og:description" content="{_esc(og_desc)}">
  <meta property="og:url" content="{_esc(report_url)}">
  <meta property="og:image" content="{_esc(og_img)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="{_esc(og_title)}">
  <meta name="twitter:description" content="{_esc(og_desc)}">
  <meta name="twitter:image" content="{_esc(og_img)}">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Gloock&family=Hanken+Grotesk:wght@400;500;600;700&display=swap">
  <style>
    :root{{--bg:#F6F6F3;--s1:#FFF;--line:#D6D6CF;--fg:#121212;--mut:#55554F;--acc:#C8102E;--ok:#0E7A3D;--warn:#8A5A00}}
    *{{box-sizing:border-box}}body{{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 "Hanken Grotesk",system-ui,sans-serif}}
    .wrap{{max-width:1080px;margin:0 auto;padding:28px 20px 64px}}
    header{{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--line);padding-bottom:14px;margin-bottom:28px}}
    .logo{{font:400 28px "Gloock",Georgia,serif;color:var(--fg);text-decoration:none}}
    .badge{{display:inline-block;padding:4px 10px;border-radius:4px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#fff;background:{ {"sample": "var(--warn)", "verified": "var(--ok)", "brand_reported": "var(--mut)"}[_status(report)] }}}
    h1{{font:400 clamp(32px,5vw,56px)/1.05 "Gloock",Georgia,serif;margin:14px 0 8px}}
    .sub{{color:var(--mut);font-size:18px;margin:0 0 24px}}
    .grid{{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;margin:24px 0}}
    @media(max-width:720px){{.grid{{grid-template-columns:1fr}}}}
    .card{{background:var(--s1);border:1px solid var(--line);border-radius:12px;padding:20px}}
    .card.win{{border:2px solid var(--ok)}}
    .cpa{{font:400 44px "Gloock",Georgia,serif;margin:8px 0 4px}}
    .card.win .cpa{{color:var(--ok)}}
    .vid-ph,video{{width:100%;aspect-ratio:9/16;max-height:420px;border-radius:10px;background:#181818;color:#fff;display:grid;place-content:center;text-align:center;padding:20px;margin-bottom:14px;object-fit:cover}}
    .vid-ph small{{color:#bbb;margin-top:6px}}
    .metrics{{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin-top:12px;font-size:14px}}
    .metrics div{{background:var(--bg);padding:10px;border-radius:8px}}
    .metrics b{{display:block;font-size:18px}}
    .actions{{display:flex;gap:12px;flex-wrap:wrap;margin:20px 0}}
    .btn{{border:0;border-radius:4px;padding:12px 18px;font:600 15px "Hanken Grotesk",sans-serif;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:8px}}
    .btn.acc{{background:var(--acc);color:#fff}}.btn.ghost{{background:#fff;color:var(--fg);border:1px solid var(--line)}}
    .og-preview{{width:100%;max-width:680px;border:1px solid var(--line);border-radius:10px;display:block;margin-top:12px}}
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <a class="logo" href="/">Kirdaar</a>
      <a class="btn ghost" href="/#proof">← Back to Character Index</a>
    </header>
    <span class="badge">{_esc(badge)}</span>
    <h1>{_esc(og_title)}</h1>
    <p class="sub">{_esc(report.get('brand_name', ''))} · {_esc(report.get('category', ''))} · {_esc(report.get('market', 'India'))} · Report ID <code>{_esc(report['id'])}</code></p>

    <div class="actions">
      <button class="btn acc" id="copyX" type="button">Copy X Post + Split Card</button>
      <a class="btn ghost" href="/og/report/{_esc(report['id'])}.svg" target="_blank" rel="noopener">Open 1200×630 Split Card</a>
      <a class="btn ghost" href="/#make/{_esc(report['character_id'])}">Test {_esc(char_name)} on your product →</a>
    </div>

    <div class="grid">
      <div class="card">
        <div style="font-size:12px;font-weight:700;letter-spacing:.08em;color:var(--mut)">PLAIN CONTROL AD</div>
        <div class="cpa">{_esc(_inr(report.get('ctrl_cpa') or 0))} <small style="font:500 14px sans-serif;color:var(--mut)">CPA</small></div>
        {video_block(ctrl_vid, "Plain Control Ad (No Character)", "")}
        <div class="metrics">
          <div>3s Hook Rate<b>{float(report.get('ctrl_hook_rate_3s', 0))*100:.1f}%</b></div>
          <div>CTR<b>{float(report.get('ctrl_ctr', 0))*100:.2f}%</b></div>
          <div>Conversions<b>{int(report.get('ctrl_conversions', 0))}</b></div>
          <div>Spend<b>{_esc(_inr(report.get('ctrl_spend', 0)))}</b></div>
        </div>
      </div>

      <div class="card {'win' if report.get('character_won') else ''}">
        <div style="font-size:12px;font-weight:700;letter-spacing:.08em;color:var(--ok)">KIRDAAR LEGEND AD · {_esc(char_name.upper())}</div>
        <div class="cpa">{_esc(_inr(report.get('char_cpa') or 0))} <small style="font:500 14px sans-serif;color:var(--mut)">CPA ({_esc(delta_str)})</small></div>
        {video_block(char_vid, f"{char_name} Legend Ad", "")}
        <div class="metrics">
          <div>3s Hook Rate<b>{float(report.get('char_hook_rate_3s', 0))*100:.1f}% ({_esc(hook_str)})</b></div>
          <div>CTR<b>{float(report.get('char_ctr', 0))*100:.2f}%</b></div>
          <div>Conversions<b>{int(report.get('char_conversions', 0))}</b></div>
          <div>Spend<b>{_esc(_inr(report.get('char_spend', 0)))}</b></div>
        </div>
      </div>
    </div>

    <div class="card">
      <div style="font-size:12px;font-weight:700;letter-spacing:.08em;color:var(--mut)">1200×630 OPENGRAPH / X SHARE CARD</div>
      <img class="og-preview" src="/og/report/{_esc(report['id'])}.svg" alt="{_esc(og_title)}" width="1200" height="630">
    </div>
  </div>
  <script>
    const xText = {repr(x_post_text)};
    document.getElementById("copyX").addEventListener("click", async () => {{
      try {{ await navigator.clipboard.writeText(xText); }} catch (e) {{}}
      const btn = document.getElementById("copyX");
      btn.textContent = "Copied X post + split card link!";
      setTimeout(() => btn.textContent = "Copy X Post + Split Card", 2400);
    }});
  </script>
</body>
</html>"""


def render_lock_certificate_html(lock: Dict[str, Any]) -> str:
    """Render a public, verifiable Category Exclusivity Lock Certificate (/lock/<id>)."""
    char = get_character(lock["character_id"]) or {"name": lock["character_id"].title()}
    char_name = char["name"]
    expires = format_expiry_human(lock["expires_at"])
    status_label = "DEMO EXAMPLE" if lock.get("is_demo") else str(lock.get("status", "active")).upper()
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Exclusivity Lock Certificate · { _esc(char_name) } · Kirdaar</title>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Gloock&family=Hanken+Grotesk:wght@400;500;600;700&display=swap">
  <style>
    :root{{--bg:#F6F6F3;--s1:#FFF;--line:#D6D6CF;--fg:#121212;--mut:#55554F;--acc:#C8102E;--ok:#0E7A3D}}
    body{{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 "Hanken Grotesk",system-ui,sans-serif}}
    .wrap{{max-width:780px;margin:40px auto;padding:0 20px}}
    .cert{{background:var(--s1);border:2px solid var(--fg);border-radius:10px;padding:36px;box-shadow:0 12px 30px rgba(0,0,0,.05)}}
    .top{{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--line);padding-bottom:16px;margin-bottom:24px}}
    .logo{{font:400 28px "Gloock",Georgia,serif;color:var(--fg);text-decoration:none}}
    .pill{{padding:4px 10px;border-radius:4px;font-size:12px;font-weight:700;letter-spacing:.08em;background:var(--ok);color:#fff}}
    h1{{font:400 40px/1.1 "Gloock",Georgia,serif;margin:0 0 10px}}
    dl{{display:grid;grid-template-columns:180px 1fr;gap:10px 18px;margin:24px 0;padding:20px;background:var(--bg);border-radius:8px}}
    dt{{color:var(--mut);font-weight:600}}dd{{margin:0;font-weight:600}}
    .foot{{font-size:13px;color:var(--mut);margin-top:20px;border-top:1px solid var(--line);padding-top:14px}}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="cert">
      <div class="top">
        <a class="logo" href="/">Kirdaar</a>
        <span class="pill">{_esc(status_label)}</span>
      </div>
      <div style="font-size:12px;font-weight:700;letter-spacing:.1em;color:var(--acc);text-transform:uppercase">Category Exclusivity Lock Certificate</div>
      <h1>{_esc(char_name)} × {_esc(lock['brand_name'])}</h1>
      <p style="color:var(--mut);margin:0">Server-verified exclusivity commitment recorded in Kirdaar's production lock ledger.</p>
      <dl>
        <dt>Certificate ID</dt><dd><code>{_esc(lock['id'])}</code></dd>
        <dt>Character</dt><dd>{_esc(char_name)} (<code>{_esc(lock['character_id'])}</code>)</dd>
        <dt>Brand Holder</dt><dd>{_esc(lock['brand_name'])}</dd>
        <dt>Category</dt><dd>{_esc(lock['category'])}</dd>
        <dt>Market</dt><dd>{_esc(lock['market'])}</dd>
        <dt>Quarter</dt><dd>{_esc(lock['quarter'])} (Valid until {_esc(expires)})</dd>
        <dt>Fee</dt><dd>{_esc(_inr(lock.get('price_inr', 50000)))} / quarter ({_esc(lock.get('payment_method', 'invoice'))})</dd>
      </dl>
      <p class="foot">Kirdaar commits not to license, generate, or serve its rendition of {_esc(char_name)} to any competing brand in {_esc(lock['category'])} ({_esc(lock['market'])}) for {_esc(lock['quarter'])}. <a href="/#clearance">View live lock matrix →</a></p>
    </div>
  </div>
</body>
</html>"""
