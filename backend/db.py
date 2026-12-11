"""Server-side SQLite persistence layer for Kirdaar Studio 2026."""
from __future__ import annotations

import hashlib
import json
import secrets
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlencode

from .characters import (
    DEFAULT_QUARTER,
    LOCK_PRICE_INR,
    SUPPORTED_LANGUAGES,
    format_expiry_human,
    get_character,
    guess_category,
    list_all_characters,
    quarter_to_expiry_iso,
)
from .holdout_math import (
    MIN_LIVE_PILOTS_FOR_VERIFIED_INDEX,
    aggregate_index_rows,
    evaluate_holdout,
)

MIGRATION_SQLITE_PATH = Path(__file__).resolve().parent.parent / "migrations" / "001_kirdaar_2026.sqlite.sql"


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class LockConflictError(Exception):
    """Raised when attempting to double-book an active/reserved lock slot."""


class KirdaarDB:
    def __init__(self, db_path: str = ":memory:", seed_demo: bool = True, base_url: str = "https://kirdaar-studio.netlify.app"):
        self.db_path = db_path
        self.base_url = base_url.rstrip("/")
        self.conn = sqlite3.connect(db_path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.migrate()
        if seed_demo:
            self.seed_demo_data()

    def close(self) -> None:
        self.conn.close()

    def migrate(self) -> None:
        sql = MIGRATION_SQLITE_PATH.read_text(encoding="utf-8")
        self.conn.executescript(sql)
        cols = {r[1] for r in self.conn.execute("PRAGMA table_info(holdout_tests)").fetchall()}
        if "verified" not in cols:  # databases made before reports could be verified
            self.conn.execute("ALTER TABLE holdout_tests ADD COLUMN verified INTEGER NOT NULL DEFAULT 0")
        self.conn.commit()

    def seed_demo_data(self) -> None:
        """Seed clearly-isolated is_demo=1 examples so real customer locks & live pilots are never mixed."""
        existing = self.conn.execute("SELECT COUNT(*) FROM locks WHERE is_demo = 1").fetchone()[0]
        if existing == 0:
            now = _utc_now_iso()
            demo_locks = [
                ("DEMO-LOCK-001", "sherlock", "Example: Ledgerly", "demo-ledgerly", "Fintech & payments", "India", DEFAULT_QUARTER, "active", LOCK_PRICE_INR, "demo", "DEMO-REF-1", 1, now, quarter_to_expiry_iso(DEFAULT_QUARTER)),
                ("DEMO-LOCK-002", "wukong", "Example: Kitebird Travel", "demo-kitebird", "Travel", "Southeast Asia", DEFAULT_QUARTER, "active", LOCK_PRICE_INR, "demo", "DEMO-REF-2", 1, now, quarter_to_expiry_iso(DEFAULT_QUARTER)),
                ("DEMO-LOCK-003", "alice", "Example: Folio Learning", "demo-folio", "Edtech", "United Kingdom", DEFAULT_QUARTER, "active", LOCK_PRICE_INR, "demo", "DEMO-REF-3", 1, now, quarter_to_expiry_iso(DEFAULT_QUARTER)),
            ]
            self.conn.executemany(
                """INSERT OR IGNORE INTO locks
                (id, character_id, brand_name, brand_id, category, market, quarter, status, price_inr, payment_method, payment_ref, is_demo, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                demo_locks,
            )
            self.conn.commit()

        existing_h = self.conn.execute("SELECT COUNT(*) FROM holdout_tests WHERE is_demo = 1").fetchone()[0]
        if existing_h == 0:
            demo_tests = [
                {
                    "id": "sample",
                    "character_id": "birbal",
                    "brand_name": "Sample: Lumen Chai",
                    "category": "Food & beverage",
                    "market": "India",
                    "platform": "Meta",
                    "character": {"spend": 21000, "impressions": 148000, "hook_rate_3s": 0.44, "ctr": 0.024, "conversions": 75},
                    "control": {"spend": 21000, "impressions": 146000, "hook_rate_3s": 0.27, "ctr": 0.015, "conversions": 54},
                    "is_demo": True,
                },
                {
                    "id": "demo-tenali-fintech",
                    "character_id": "tenali",
                    "brand_name": "Sample: ClearTax Demo",
                    "category": "Fintech & payments",
                    "market": "India",
                    "platform": "Meta",
                    "character": {"spend": 18000, "impressions": 112000, "hook_rate_3s": 0.41, "ctr": 0.022, "conversions": 60},
                    "control": {"spend": 18000, "impressions": 110000, "hook_rate_3s": 0.29, "ctr": 0.016, "conversions": 45},
                    "is_demo": True,
                },
                {
                    "id": "demo-sherlock-fnb",
                    "character_id": "sherlock",
                    "brand_name": "Sample: CleanLabel Snacks",
                    "category": "Food & beverage",
                    "market": "India",
                    "platform": "Meta",
                    "character": {"spend": 15000, "impressions": 98000, "hook_rate_3s": 0.39, "ctr": 0.021, "conversions": 50},
                    "control": {"spend": 15000, "impressions": 97000, "hook_rate_3s": 0.28, "ctr": 0.016, "conversions": 40},
                    "is_demo": True,
                },
            ]
            for dt in demo_tests:
                self.record_holdout_report(dt, explicit_id=dt["id"])

    # ---------------- Locks ----------------

    def _row_to_lock(self, row: sqlite3.Row) -> Dict[str, Any]:
        d = dict(row)
        d["is_demo"] = bool(d["is_demo"])
        d["certificate_url"] = f"{self.base_url}/lock/{d['id']}"
        d["expires_human"] = format_expiry_human(d["expires_at"])
        return d

    def list_locks(self, include_demo: bool = True, market: Optional[str] = None, quarter: Optional[str] = None, character_id: Optional[str] = None) -> List[Dict[str, Any]]:
        clauses = ["1=1"]
        params: List[Any] = []
        if not include_demo:
            clauses.append("is_demo = 0")
        if market:
            clauses.append("market = ?")
            params.append(market)
        if quarter:
            clauses.append("quarter = ?")
            params.append(quarter)
        if character_id:
            clauses.append("character_id = ?")
            params.append(character_id)
        rows = self.conn.execute(
            f"SELECT * FROM locks WHERE {' AND '.join(clauses)} ORDER BY is_demo ASC, created_at DESC",
            params,
        ).fetchall()
        return [self._row_to_lock(r) for r in rows]

    def get_lock(self, lock_id: str) -> Optional[Dict[str, Any]]:
        row = self.conn.execute("SELECT * FROM locks WHERE id = ?", (lock_id,)).fetchone()
        return self._row_to_lock(row) if row else None

    def check_lock(self, character_id: str, category: str, market: str, quarter: str = DEFAULT_QUARTER) -> Dict[str, Any]:
        char = get_character(character_id)
        if not char:
            raise ValueError(f"Unknown character_id: {character_id}")
        if category in char.get("blocked", []):
            return {
                "available": False,
                "blocked": True,
                "reason": f"{char['name']} does not permit category '{category}'.",
                "character_id": character_id,
                "category": category,
                "market": market,
                "quarter": quarter,
                "price_inr": LOCK_PRICE_INR,
                "reservation_url": None,
            }
        # Real customer locks take precedence; demo locks never block real availability
        real_row = self.conn.execute(
            """SELECT * FROM locks
               WHERE character_id = ? AND category = ? AND market = ? AND quarter = ?
                 AND status IN ('reserved', 'active') AND is_demo = 0
               LIMIT 1""",
            (character_id, category, market, quarter),
        ).fetchone()
        if real_row:
            lock = self._row_to_lock(real_row)
            return {
                "available": False,
                "blocked": False,
                "character_id": character_id,
                "category": category,
                "market": market,
                "quarter": quarter,
                "price_inr": LOCK_PRICE_INR,
                "lock": lock,
                "badge": f"Locked in {market} {category} until {lock['expires_human']}",
                "reservation_url": None,
            }
        qs = urlencode({"character_id": character_id, "category": category, "market": market, "quarter": quarter})
        return {
            "available": True,
            "blocked": False,
            "character_id": character_id,
            "category": category,
            "market": market,
            "quarter": quarter,
            "price_inr": LOCK_PRICE_INR,
            "badge": f"Available in {market} {category} · {quarter}",
            "reservation_url": f"{self.base_url}/#clearance?{qs}",
        }

    def create_lock(
        self,
        character_id: str,
        brand_name: str,
        brand_id: str,
        category: str,
        market: str,
        quarter: str = DEFAULT_QUARTER,
        status: str = "reserved",
        payment_method: str = "invoice",
        is_demo: bool = False,
    ) -> Dict[str, Any]:
        char = get_character(character_id)
        if not char:
            raise ValueError(f"Unknown character_id: {character_id}")
        if category in char.get("blocked", []):
            raise ValueError(f"{char['name']} is blocked in category '{category}'.")
        if status not in ("reserved", "active"):
            raise ValueError("Initial lock status must be 'reserved' or 'active'.")
        expires_at = quarter_to_expiry_iso(quarter)
        lock_id = f"LOCK-{secrets.token_hex(4).upper()}"
        now = _utc_now_iso()
        payment_ref = f"INV-{secrets.token_hex(3).upper()}" if payment_method == "invoice" else f"RZP-{secrets.token_hex(4).upper()}"
        try:
            self.conn.execute(
                """INSERT INTO locks
                (id, character_id, brand_name, brand_id, category, market, quarter, status, price_inr, payment_method, payment_ref, is_demo, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    lock_id,
                    character_id,
                    brand_name.strip(),
                    brand_id.strip(),
                    category,
                    market,
                    quarter,
                    status,
                    LOCK_PRICE_INR,
                    payment_method,
                    payment_ref,
                    1 if is_demo else 0,
                    now,
                    expires_at,
                ),
            )
            self.conn.commit()
        except sqlite3.IntegrityError as exc:
            raise LockConflictError(
                f"{char['name']} is already locked for {category} in {market} ({quarter})."
            ) from exc
        return self.get_lock(lock_id)  # type: ignore[return-value]

    def confirm_lock(self, lock_id: str, payment_ref: Optional[str] = None) -> Dict[str, Any]:
        row = self.conn.execute("SELECT * FROM locks WHERE id = ?", (lock_id,)).fetchone()
        if not row:
            raise KeyError(f"Lock not found: {lock_id}")
        self.conn.execute(
            "UPDATE locks SET status = 'active', payment_ref = COALESCE(?, payment_ref) WHERE id = ?",
            (payment_ref, lock_id),
        )
        self.conn.commit()
        return self.get_lock(lock_id)  # type: ignore[return-value]

    # ---------------- Characters + Live Locks + Index Stats ----------------

    def query_characters(
        self,
        category: Optional[str] = None,
        market: Optional[str] = None,
        language: Optional[str] = None,
        available_only: bool = False,
        quarter: str = DEFAULT_QUARTER,
        mood: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        chars = list_all_characters()
        wanted = [m.strip().lower() for m in str(mood or "").split(",") if m.strip()]
        if wanted:
            # Characters carrying any wanted mood, strongest fit first (earlier tags on a character count more).
            def _fit(c: Dict[str, Any]) -> int:
                mine = [m.lower() for m in c.get("moods", [])]
                return sum(4 - min(mine.index(w), 3) for w in wanted if w in mine)
            chars = sorted([c for c in chars if _fit(c) > 0], key=lambda c: -_fit(c))
        active_locks = self.list_locks(include_demo=False, quarter=quarter)
        locks_by_char: Dict[str, List[Dict[str, Any]]] = {}
        for lk in active_locks:
            if lk["status"] in ("reserved", "active"):
                locks_by_char.setdefault(lk["character_id"], []).append(lk)

        # Pull aggregated stats (prefer verified live stats, fall back to demo stats flagged clearly)
        stats_rows = self.conn.execute("SELECT * FROM character_index_stats").fetchall()
        live_stats_by_char: Dict[str, List[Dict[str, Any]]] = {}
        demo_stats_by_char: Dict[str, List[Dict[str, Any]]] = {}
        for r in stats_rows:
            d = dict(r)
            if d["is_demo"]:
                demo_stats_by_char.setdefault(d["character_id"], []).append(d)
            else:
                live_stats_by_char.setdefault(d["character_id"], []).append(d)

        results: List[Dict[str, Any]] = []
        for c in chars:
            if category and category in c.get("blocked", []):
                continue
            if language and language.lower() not in [l.lower() for l in c.get("languages", SUPPORTED_LANGUAGES)]:
                continue
            if market and market in c.get("markets", {}):
                continue

            char_locks = locks_by_char.get(c["id"], [])
            slot_locked = False
            matching_lock = None
            if category and market:
                for lk in char_locks:
                    if lk["category"] == category and lk["market"] == market and lk["quarter"] == quarter:
                        slot_locked = True
                        matching_lock = lk
                        break
            if available_only and slot_locked:
                continue

            # Compute summary index stats for this character (filtered by category/market if specified)
            def _pick_stats(pool: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
                filtered = [
                    x for x in pool
                    if (not category or x["category"] == category)
                    and (not market or x["market"] == market)
                ]
                if not filtered:
                    return None
                n = sum(x["tests_run"] for x in filtered)
                wins = sum(x["wins"] for x in filtered)
                spend = sum(x["verified_spend"] for x in filtered)
                # Weighted average of medians across matching buckets (exact median when 1 bucket)
                med_cpa = round(sum(x["median_cpa_delta"] * x["tests_run"] for x in filtered) / n, 2) if n else None
                return {
                    "win_rate": round(wins / n, 4) if n else None,
                    "median_cpa_delta": med_cpa,
                    "sample_size": n,
                    "verified_spend": round(spend, 2),
                }

            live_s = _pick_stats(live_stats_by_char.get(c["id"], []))
            demo_s = _pick_stats(demo_stats_by_char.get(c["id"], []))
            index_stats = live_s if live_s else {
                "win_rate": None,
                "median_cpa_delta": None,
                "sample_size": 0,
                "verified_spend": 0.0,
                "sample_reference": demo_s,
            }

            default_cat = category or (c.get("bestFor") or ["Food & beverage"])[0]
            default_mkt = market or "India"
            if matching_lock:
                badge = f"Locked in {default_mkt} {default_cat} until {matching_lock['expires_human']}"
            else:
                badge = f"Available in {default_mkt} {default_cat} · {quarter}"

            results.append(
                {
                    "id": c["id"],
                    "name": c["name"],
                    "group": c.get("group"),
                    "style": c.get("style"),
                    "audience": c.get("audience"),
                    "languages": c.get("languages", SUPPORTED_LANGUAGES),
                    "bestFor": c.get("bestFor", []),
                    "blocked": c.get("blocked", []),
                    "why": c.get("why", ""),
                    "angles": c.get("angles", []),
                    "moods": c.get("moods", []),
                    "setting": c.get("setting", ""),
                    "page_url": f"https://kirdaar-studio.netlify.app/cast/{c['id']}/",
                    "lock_status": {
                        "quarter": quarter,
                        "available": not slot_locked,
                        "badge": badge,
                        "active_locks": char_locks,
                    },
                    "index_stats": index_stats,
                }
            )
        return results

    # ---------------- Creative Pair Generation ----------------

    def generate_creative_pair(self, payload: Dict[str, Any], api_key_id: Optional[str] = None) -> Dict[str, Any]:
        product_url = str(payload.get("product_url") or "").strip()
        brand = str(payload.get("brand") or "").strip()
        offer = str(payload.get("offer") or "Try it today").strip()
        character_id = str(payload.get("character_id") or "").strip()
        language = str(payload.get("language") or "en").strip().lower()
        fmt = str(payload.get("format") or "reel_9x16").strip()
        fatigue_context = payload.get("fatigue_context") or {}

        if not product_url or not brand or not character_id:
            raise ValueError("product_url, brand, and character_id are required.")
        char = get_character(character_id)
        if not char:
            raise ValueError(f"Unknown character_id: {character_id}")
        if language not in SUPPORTED_LANGUAGES:
            raise ValueError(f"Unsupported language '{language}'. Use one of {SUPPORTED_LANGUAGES}.")

        pair_id = f"PAIR-{secrets.token_hex(4).upper()}"
        now = _utc_now_iso()
        cta = offer if len(offer) <= 36 else "Shop now"
        duration_sec = 15

        # Matched 3-shot structure: identical duration, offer, format, and CTA across both arms
        if language == "hi":
            hook_char = f"{char['name']}: रुकिए, {brand} का यह राज़ देखा?"
            hook_ctrl = f"{brand}: {offer}"
            cta_line = f"{brand} आज़माएँ। {offer}"
        else:
            hook_char = f"{char['name']}: Stop scrolling. {brand} solved what your old ads couldn't."
            hook_ctrl = f"{brand}: {offer}"
            cta_line = f"Get {brand}. {offer}"

        character_reel = {
            "arm": "character",
            "character_id": char["id"],
            "character_name": char["name"],
            "brand": brand,
            "offer": offer,
            "cta": cta_line,
            "format": fmt,
            "language": language,
            "duration_sec": duration_sec,
            "shots": [
                {"shot": 1, "sec": 5, "visual": f"{char['name']} reacts to the category pain point ({char.get('style', 'cinematic')})", "line": hook_char},
                {"shot": 2, "sec": 5, "visual": f"{char['name']} holds {brand} product", "line": f"Why settle? {brand} delivers {offer}."},
                {"shot": 3, "sec": 5, "visual": f"Product hero packshot + {char['name']} nod", "line": cta_line},
            ],
            "preview_url": f"{self.base_url}/#make/{char['id']}?pair={pair_id}&arm=character",
        }
        control_reel = {
            "arm": "control",
            "character_id": None,
            "character_name": None,
            "brand": brand,
            "offer": offer,
            "cta": cta_line,
            "format": fmt,
            "language": language,
            "duration_sec": duration_sec,
            "shots": [
                {"shot": 1, "sec": 5, "visual": f"Clean product studio opener for {brand}", "line": hook_ctrl},
                {"shot": 2, "sec": 5, "visual": f"Close-up feature demo of {brand}", "line": f"Why settle? {brand} delivers {offer}."},
                {"shot": 3, "sec": 5, "visual": f"Product hero packshot + clean end card", "line": cta_line},
            ],
            "preview_url": f"{self.base_url}/#make/{char['id']}?pair={pair_id}&arm=control",
        }

        sep = "&" if "?" in product_url else "?"
        char_utm = urlencode({"utm_source": "kirdaar", "utm_medium": "paid_social", "utm_campaign": pair_id, "utm_content": f"character_{char['id']}"})
        ctrl_utm = urlencode({"utm_source": "kirdaar", "utm_medium": "paid_social", "utm_campaign": pair_id, "utm_content": "control_plain"})
        tracking = {
            "pair_id": pair_id,
            "character_arm": {
                "first_party_url": f"{self.base_url}/t/{pair_id}/character",
                "destination_utm_url": f"{product_url}{sep}{char_utm}",
                "utm_content": f"character_{char['id']}",
            },
            "control_arm": {
                "first_party_url": f"{self.base_url}/t/{pair_id}/control",
                "destination_utm_url": f"{product_url}{sep}{ctrl_utm}",
                "utm_content": "control_plain",
            },
        }

        compliance = {
            "asci_ai_label": "Video created using AI",
            "asci_compliant": True,
            "disclosure_placement": "persistent_overlay_and_caption",
            "content_credentials": {
                "spec": "c2pa.v2",
                "issuer": "Kirdaar Studio",
                "pair_id": pair_id,
                "character_id": char["id"],
                "character_source": char.get("src", ""),
                "generated_at": now,
                "assertions": [
                    "c2pa.actions.created_with_ai",
                    "kirdaar.character_spec.verified",
                    "kirdaar.holdout_pair.matched_control",
                ],
            },
        }

        meta_ad_payload = {
            "character_arm": {
                "name": f"{brand} - {char['name']} ({pair_id})",
                "aspect_ratio": "9:16",
                "call_to_action_type": "SHOP_NOW",
                "primary_text": f"{hook_char} {offer} [Video created using AI]",
                "headline": f"{brand} · {cta}",
                "destination_url": tracking["character_arm"]["destination_utm_url"],
                "url_tags": char_utm,
                "asci_disclosure": compliance["asci_ai_label"],
            },
            "control_arm": {
                "name": f"{brand} - Plain Control ({pair_id})",
                "aspect_ratio": "9:16",
                "call_to_action_type": "SHOP_NOW",
                "primary_text": f"{hook_ctrl} [Video created using AI]",
                "headline": f"{brand} · {cta}",
                "destination_url": tracking["control_arm"]["destination_utm_url"],
                "url_tags": ctrl_utm,
                "asci_disclosure": compliance["asci_ai_label"],
            },
        }
        render_job = self._render_job(pair_id, char["id"], payload.get("webhook_url"))
        tracking["meta_ad_payload"] = meta_ad_payload
        tracking["render_job"] = render_job

        self.conn.execute(
            """INSERT INTO creative_pairs
            (id, character_id, brand, product_url, offer, language, format, fatigue_context_json,
             character_reel_json, control_reel_json, tracking_json, compliance_json, api_key_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                pair_id,
                char["id"],
                brand,
                product_url,
                offer,
                language,
                fmt,
                json.dumps(fatigue_context),
                json.dumps(character_reel),
                json.dumps(control_reel),
                json.dumps(tracking),
                json.dumps(compliance),
                api_key_id,
                now,
            ),
        )
        self.conn.commit()

        return {
            "pair_id": pair_id,
            "created_at": now,
            "fatigue_context": fatigue_context,
            "character_reel": character_reel,
            "control_reel": control_reel,
            "tracking": tracking,
            "meta_ad_payload": meta_ad_payload,
            "render_job": render_job,
            "compliance": compliance,
            "report_endpoint": f"{self.base_url}/api/v1/holdouts/report",
        }

    def _render_job(self, pair_id: str, character_id: str, webhook_url: Optional[str] = None) -> Dict[str, Any]:
        """Job state for a pair. MP4s are not rendered automatically yet: the pair ends at "spec_ready"
        (scripts, shots, Meta payloads and tracking are final) and the reels are made in the studio.
        The status is terminal, so polling loops stop on the first read."""
        return {
            "job_id": f"JOB-{pair_id}",
            "pair_id": pair_id,
            "status": "spec_ready",
            "terminal": True,
            "requires_studio_render": True,
            "studio_render_url": {
                "character_arm": f"{self.base_url}/#make/{character_id}?pair={pair_id}&arm=character",
                "control_arm": f"{self.base_url}/#make/{character_id}?pair={pair_id}&arm=control",
            },
            "status_url": f"{self.base_url}/api/v1/creatives/jobs/{pair_id}",
            "webhook_url": webhook_url,
            "webhook_sent": False,
            "note": "Automated MP4 rendering is not live yet. The pair spec is final; render both reels in the studio, then upload them with meta_ad_payload.",
        }

    def get_creative_pair(self, pair_id: str) -> Optional[Dict[str, Any]]:
        row = self.conn.execute("SELECT * FROM creative_pairs WHERE id = ?", (pair_id,)).fetchone()
        if not row:
            return None
        d = dict(row)
        tracking = json.loads(d["tracking_json"])
        return {
            "pair_id": d["id"],
            "character_id": d["character_id"],
            "brand": d["brand"],
            "product_url": d["product_url"],
            "offer": d["offer"],
            "language": d["language"],
            "format": d["format"],
            "created_at": d["created_at"],
            "fatigue_context": json.loads(d["fatigue_context_json"]),
            "character_reel": json.loads(d["character_reel_json"]),
            "control_reel": json.loads(d["control_reel_json"]),
            "tracking": tracking,
            "meta_ad_payload": tracking.get("meta_ad_payload"),
            "render_job": self._render_job(d["id"], d["character_id"], (tracking.get("render_job") or {}).get("webhook_url")),
            "compliance": json.loads(d["compliance_json"]),
            "report_endpoint": f"{self.base_url}/api/v1/holdouts/report",
        }

    # ---------------- Holdouts & Character Index ----------------

    def record_holdout_report(self, payload: Dict[str, Any], explicit_id: Optional[str] = None, verified: bool = False) -> Dict[str, Any]:
        """Store a holdout report. Only reports Kirdaar has checked (verified=True, set by the admin token)
        count toward Verified Live Spend; anything else is kept and shown as brand-reported."""
        character_id = str(payload.get("character_id") or "").strip()
        if not character_id and payload.get("pair_id"):
            prow = self.conn.execute("SELECT character_id, brand FROM creative_pairs WHERE id = ?", (payload["pair_id"],)).fetchone()
            if prow:
                character_id = prow["character_id"]
                payload.setdefault("brand_name", prow["brand"])
        if not character_id or not get_character(character_id):
            raise ValueError(f"Valid character_id is required (got '{character_id}').")

        brand_name = str(payload.get("brand_name") or payload.get("brand") or "Anonymous Brand").strip()
        category = str(payload.get("category") or guess_category(brand_name) or "Food & beverage").strip()
        market = str(payload.get("market") or "India").strip()
        platform = str(payload.get("platform") or "Meta").strip()
        is_demo = bool(payload.get("is_demo", False))

        eval_res = evaluate_holdout(payload.get("character") or {}, payload.get("control") or {})
        report_id = explicit_id or f"RPT-{secrets.token_hex(4).upper()}"
        now = _utc_now_iso()

        c = eval_res["character"]
        k = eval_res["control"]
        self.conn.execute(
            """INSERT OR REPLACE INTO holdout_tests
            (id, pair_id, character_id, brand_name, category, market, platform,
             char_spend, char_impressions, char_hook_rate_3s, char_ctr, char_conversions, char_cpa,
             ctrl_spend, ctrl_impressions, ctrl_hook_rate_3s, ctrl_ctr, ctrl_conversions, ctrl_cpa,
             cpa_delta_pct, hook_rate_lift_pct, character_won, qualified, disqualification_reason,
             is_demo, verified, character_video_url, control_video_url, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                report_id,
                payload.get("pair_id"),
                character_id,
                brand_name,
                category,
                market,
                platform,
                c["spend"], c["impressions"], c["hook_rate_3s"], c["ctr"], c["conversions"], c["cpa"],
                k["spend"], k["impressions"], k["hook_rate_3s"], k["ctr"], k["conversions"], k["cpa"],
                eval_res["cpa_delta_pct"],
                eval_res["hook_rate_lift_pct"],
                1 if eval_res["character_won"] else 0,
                1 if eval_res["qualified"] else 0,
                eval_res["disqualification_reason"],
                1 if is_demo else 0,
                1 if (verified and not is_demo) else 0,
                payload.get("character_video_url"),
                payload.get("control_video_url"),
                now,
            ),
        )
        self.conn.commit()
        self.recompute_character_index()

        report = self.get_holdout_report(report_id)
        assert report is not None
        return report

    def get_holdout_report(self, report_id: str) -> Optional[Dict[str, Any]]:
        row = self.conn.execute("SELECT * FROM holdout_tests WHERE id = ?", (report_id,)).fetchone()
        if not row:
            return None
        d = dict(row)
        d["character_won"] = bool(d["character_won"])
        d["qualified"] = bool(d["qualified"])
        d["is_demo"] = bool(d["is_demo"])
        d["verified"] = bool(d.get("verified"))
        d["verification"] = "sample" if d["is_demo"] else ("verified" if d["verified"] else "brand_reported")
        d["report_url"] = f"{self.base_url}/report/{d['id']}"
        d["og_card_url"] = f"{self.base_url}/og/report/{d['id']}.svg"
        char = get_character(d["character_id"])
        d["character_name"] = char["name"] if char else d["character_id"]
        return d

    def verify_holdout_report(self, report_id: str) -> Optional[Dict[str, Any]]:
        """Mark a brand-reported holdout as checked by Kirdaar, so it counts toward Verified Live Spend."""
        cur = self.conn.execute("UPDATE holdout_tests SET verified = 1 WHERE id = ? AND is_demo = 0", (report_id,))
        self.conn.commit()
        if cur.rowcount == 0:
            return None
        self.recompute_character_index()
        return self.get_holdout_report(report_id)

    def recompute_character_index(self) -> List[Dict[str, Any]]:
        # Samples stay in their own bucket; live rows count only once Kirdaar has verified them.
        rows = [dict(r) for r in self.conn.execute(
            "SELECT * FROM holdout_tests WHERE qualified = 1 AND (is_demo = 1 OR verified = 1)"
        ).fetchall()]
        aggregated = aggregate_index_rows(rows)
        now = _utc_now_iso()
        self.conn.execute("DELETE FROM character_index_stats")
        for r in aggregated:
            self.conn.execute(
                """INSERT INTO character_index_stats
                (character_id, category, market, is_demo, tests_run, wins, win_rate,
                 median_cpa_delta, median_hook_rate_lift, verified_spend, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    r["character_id"],
                    r["category"],
                    r["market"],
                    1 if r["is_demo"] else 0,
                    r["tests_run"],
                    r["wins"],
                    r["win_rate"],
                    r["median_cpa_delta"],
                    r["median_hook_rate_lift"],
                    r["verified_spend"],
                    now,
                ),
            )
        self.conn.commit()
        return aggregated

    def get_character_index(self, category: Optional[str] = None, market: Optional[str] = None) -> Dict[str, Any]:
        clauses = ["1=1"]
        params: List[Any] = []
        if category:
            clauses.append("category = ?")
            params.append(category)
        if market:
            clauses.append("market = ?")
            params.append(market)

        rows = [
            dict(r)
            for r in self.conn.execute(
                f"SELECT * FROM character_index_stats WHERE {' AND '.join(clauses)} ORDER BY is_demo ASC, tests_run DESC, median_cpa_delta ASC",
                params,
            ).fetchall()
        ]
        for r in rows:
            r["is_demo"] = bool(r["is_demo"])
            char = get_character(r["character_id"])
            r["character_name"] = char["name"] if char else r["character_id"]

        live_rows = [r for r in rows if not r["is_demo"]]
        sample_rows = [r for r in rows if r["is_demo"]]
        total_live_pilots = self.conn.execute(
            "SELECT COUNT(*) FROM holdout_tests WHERE is_demo = 0 AND qualified = 1 AND verified = 1"
        ).fetchone()[0]
        brand_reported = self.conn.execute(
            "SELECT COUNT(*) FROM holdout_tests WHERE is_demo = 0 AND verified = 0"
        ).fetchone()[0]

        return {
            "live_pilots_logged": total_live_pilots,
            "brand_reported_unverified": brand_reported,
            "verified_threshold": MIN_LIVE_PILOTS_FOR_VERIFIED_INDEX,
            "verified_index_active": total_live_pilots >= MIN_LIVE_PILOTS_FOR_VERIFIED_INDEX,
            "verified_live": live_rows,
            "sample_seeded": sample_rows,
            "recent_reports": [
                self.get_holdout_report(r["id"])
                for r in self.conn.execute("SELECT id FROM holdout_tests ORDER BY is_demo ASC, created_at DESC LIMIT 10").fetchall()
            ],
        }

    # ---------------- API Keys ----------------

    def create_api_key(self, org_name: str, email: str) -> Dict[str, Any]:
        if not org_name.strip() or not email.strip():
            raise ValueError("org_name and email are required.")
        raw_secret = "kdr_live_" + secrets.token_urlsafe(24)
        key_prefix = raw_secret[:14]
        key_hash = hashlib.sha256(raw_secret.encode("utf-8")).hexdigest()
        key_id = f"KEY-{secrets.token_hex(4).upper()}"
        now = _utc_now_iso()
        self.conn.execute(
            """INSERT INTO api_keys (id, org_name, email, key_prefix, key_hash, created_at)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (key_id, org_name.strip(), email.strip(), key_prefix, key_hash, now),
        )
        self.conn.commit()
        return {
            "id": key_id,
            "org_name": org_name.strip(),
            "email": email.strip(),
            "api_key": raw_secret,  # Returned once on creation
            "key_prefix": key_prefix,
            "created_at": now,
        }

    def verify_api_key(self, raw_key: str) -> Optional[Dict[str, Any]]:
        if not raw_key:
            return None
        key_hash = hashlib.sha256(raw_key.encode("utf-8")).hexdigest()
        row = self.conn.execute(
            "SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL",
            (key_hash,),
        ).fetchone()
        if not row:
            return None
        self.conn.execute("UPDATE api_keys SET last_used_at = ? WHERE id = ?", (_utc_now_iso(), row["id"]))
        self.conn.commit()
        return dict(row)
