"""Offers and prices as data, so they can be changed and A/B tested without a redeploy.

GET  /api/v1/offers   public; the live offers (saved copy if there is one, else offers_default.json)
POST /api/v1/offers   Kirdaar's admin token in X-Admin-Token; body = the whole offers document; saved to
                      offers.json next to the database (the Railway volume), live on the next request.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

DEFAULT_PATH = Path(__file__).parent / "offers_default.json"


def live_path() -> Path:
    db = os.environ.get("KIRDAAR_DB_PATH", str(Path(__file__).parent.parent / "kirdaar.db"))
    return Path(db).parent / "offers.json"


def load_offers() -> Dict[str, Any]:
    p = live_path()
    for path in (p, DEFAULT_PATH):
        try:
            with path.open("r", encoding="utf-8") as f:
                doc = json.load(f)
            validate(doc)
            doc["source"] = "live" if path == p else "default"
            return doc
        except (OSError, ValueError):
            continue
    raise RuntimeError("offers_default.json is missing or invalid")


def validate(doc: Any) -> None:
    """Raise ValueError with a plain reason if the document would break the pages that read it."""
    if not isinstance(doc, dict):
        raise ValueError("Offers must be a JSON object.")
    offers = doc.get("offers")
    if not isinstance(offers, dict) or not offers:
        raise ValueError("'offers' must be an object with at least one offer.")
    for key, o in offers.items():
        if not isinstance(o, dict) or not str(o.get("label", "")).strip() or not str(o.get("price", "")).strip():
            raise ValueError(f"Offer '{key}' needs a label and a price.")
        if not isinstance(o.get("includes", []), list):
            raise ValueError(f"Offer '{key}': 'includes' must be a list.")
    page = doc.get("character_page")
    if not isinstance(page, dict):
        raise ValueError("'character_page' is required.")
    if page.get("lead") not in offers:
        raise ValueError("character_page.lead must name an offer.")
    for k in page.get("also", []):
        if k not in offers:
            raise ValueError(f"character_page.also names unknown offer '{k}'.")
    ctas: List[Any] = page.get("cta", [])
    if not isinstance(ctas, list) or not ctas:
        raise ValueError("character_page.cta needs at least one button.")
    for c in ctas:
        if not isinstance(c, dict) or not str(c.get("id", "")).strip() or not str(c.get("text", "")).strip():
            raise ValueError("Each character_page.cta needs an id and text.")
        w = c.get("weight", 1)
        if not isinstance(w, (int, float)) or w < 0:
            raise ValueError("cta weight must be a number 0 or above.")
    if not sum(c.get("weight", 1) for c in ctas):
        raise ValueError("At least one cta needs a weight above 0.")
    url = str(page.get("cta_url", ""))
    if not url.startswith("/"):
        raise ValueError("character_page.cta_url must be a path on the site, starting with '/'.")


def save_offers(doc: Dict[str, Any]) -> Dict[str, Any]:
    doc = {k: v for k, v in doc.items() if k != "source"}
    validate(doc)
    doc["updated"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    p = live_path()
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(p)
    return load_offers()
