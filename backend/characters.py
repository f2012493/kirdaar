"""Character registry loader and ranking engine for Kirdaar Studio."""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

CAST_DATA_PATH = Path(__file__).parent / "cast_data.json"
SUPPORTED_LANGUAGES = ["en", "hi", "hinglish"]
DEFAULT_QUARTER = "Q1 2027"
LOCK_PRICE_INR = 50000

QUARTER_END_DATES = {
    "Q1": ("03", "31"),
    "Q2": ("06", "30"),
    "Q3": ("09", "30"),
    "Q4": ("12", "31"),
}

_CACHE: Optional[Dict[str, Any]] = None


def load_cast_data() -> Dict[str, Any]:
    global _CACHE
    if _CACHE is None:
        with CAST_DATA_PATH.open("r", encoding="utf-8") as f:
            _CACHE = json.load(f)
    return _CACHE


def _moods() -> List[str]:
    return list(load_cast_data().get("moodList", []))


def list_all_characters() -> List[Dict[str, Any]]:
    data = load_cast_data()
    chars = []
    for c in data.get("cast", []):
        if c.get("paused") or c.get("status") == "bad":
            continue
        item = dict(c)
        item.setdefault("languages", SUPPORTED_LANGUAGES)
        chars.append(item)
    chars.sort(key=lambda x: x.get("order", 999))
    return chars


def get_character(character_id: str) -> Optional[Dict[str, Any]]:
    for c in list_all_characters():
        if c["id"] == character_id:
            return c
    return None


def quarter_to_expiry_iso(quarter: str) -> str:
    m = re.match(r"^(Q[1-4])\s+(\d{4})$", str(quarter or "").strip())
    if not m:
        raise ValueError(f"Invalid quarter format '{quarter}'. Expected 'Q1 2027'.")
    q, year = m.group(1), m.group(2)
    mm, dd = QUARTER_END_DATES[q]
    return f"{year}-{mm}-{dd}T23:59:59Z"


def format_expiry_human(iso_ts: str) -> str:
    months = [
        "", "Jan", "Feb", "Mar", "Apr", "May", "Jun",
        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ]
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", str(iso_ts or ""))
    if not m:
        return iso_ts
    yr, mo, dy = int(m.group(1)), int(m.group(2)), int(m.group(3))
    return f"{dy} {months[mo]} {yr}"


def _word_hit(text: str, word: str) -> bool:
    pat = r"(^|[^a-z])" + re.escape(word.lower())
    return re.search(pat, text.lower()) is not None


def guess_category(text: str) -> str:
    words_map = load_cast_data().get("categoryWords", {})
    best, best_hits = "", 0
    for cat, words in words_map.items():
        hits = sum(1 for w in words if _word_hit(text, w))
        if hits > best_hits:
            best, best_hits = cat, hits
    return best


def rank_cast(product_text: str, category: str = "", audience: str = "") -> List[Dict[str, Any]]:
    cat = category or guess_category(product_text)
    scored = []
    for c in list_all_characters():
        if cat and cat in c.get("blocked", []):
            continue
        kw_hits = sum(1 for k in c.get("keywords", []) if _word_hit(product_text, k))
        cat_bonus = 2 if (cat and cat in c.get("bestFor", [])) else 0
        aud_bonus = 1 if (audience and c.get("audience") == audience) else 0
        score = kw_hits * 3 + cat_bonus + aud_bonus
        if score > 0:
            scored.append((score, c.get("order", 999), c))
    scored.sort(key=lambda t: (-t[0], t[1]))
    return [t[2] for t in scored]


# The controlled mood vocabulary (from studio/moods.mjs via scripts/sync-moods.mjs).
MOOD_LIST: List[str] = _moods()
