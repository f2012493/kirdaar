"""Holdout lift math, minimum-threshold gating, and Character Index aggregation."""
from __future__ import annotations

from statistics import median
from typing import Any, Dict, List, Optional, Tuple

MIN_SPEND_PER_ARM_INR = 5000.0
MIN_CONVERSIONS_PER_ARM = 10
MIN_LIVE_PILOTS_FOR_VERIFIED_INDEX = 3


def compute_arm_cpa(spend: float, conversions: int, provided_cpa: Optional[float] = None) -> Optional[float]:
    if conversions > 0:
        return round(float(spend) / int(conversions), 2)
    if provided_cpa is not None and provided_cpa > 0:
        return round(float(provided_cpa), 2)
    return None


def evaluate_holdout(
    character_arm: Dict[str, Any],
    control_arm: Dict[str, Any],
    min_spend_per_arm: float = MIN_SPEND_PER_ARM_INR,
    min_conversions_per_arm: int = MIN_CONVERSIONS_PER_ARM,
) -> Dict[str, Any]:
    """Evaluate a Character vs. Control holdout test and validate statistical thresholds."""
    c_spend = float(character_arm.get("spend", 0))
    c_imp = int(character_arm.get("impressions", 0))
    c_hook = float(character_arm.get("hook_rate_3s", 0))
    c_ctr = float(character_arm.get("ctr", 0))
    c_conv = int(character_arm.get("conversions", 0))
    c_cpa = compute_arm_cpa(c_spend, c_conv, character_arm.get("cpa"))

    k_spend = float(control_arm.get("spend", 0))
    k_imp = int(control_arm.get("impressions", 0))
    k_hook = float(control_arm.get("hook_rate_3s", 0))
    k_ctr = float(control_arm.get("ctr", 0))
    k_conv = int(control_arm.get("conversions", 0))
    k_cpa = compute_arm_cpa(k_spend, k_conv, control_arm.get("cpa"))

    reasons: List[str] = []
    if c_spend < min_spend_per_arm or k_spend < min_spend_per_arm:
        reasons.append(
            f"Minimum spend threshold not met (requires >= ₹{int(min_spend_per_arm):,} per arm)."
        )
    if c_conv < min_conversions_per_arm or k_conv < min_conversions_per_arm:
        reasons.append(
            f"Minimum conversions threshold not met (requires >= {min_conversions_per_arm} conversions per arm)."
        )
    if c_cpa is None or k_cpa is None or k_cpa <= 0:
        reasons.append("Valid positive CPA required on both arms.")

    cpa_delta_pct: Optional[float] = None
    if c_cpa is not None and k_cpa is not None and k_cpa > 0:
        # Negative delta means lower CPA (better performance for the character ad)
        cpa_delta_pct = round(((c_cpa - k_cpa) / k_cpa) * 100.0, 2)

    hook_rate_lift_pct: Optional[float] = None
    if k_hook > 0:
        hook_rate_lift_pct = round(((c_hook - k_hook) / k_hook) * 100.0, 2)
    elif c_hook > 0:
        hook_rate_lift_pct = 100.0
    else:
        hook_rate_lift_pct = 0.0

    qualified = len(reasons) == 0
    character_won = bool(qualified and cpa_delta_pct is not None and cpa_delta_pct < 0)

    return {
        "character": {
            "spend": round(c_spend, 2),
            "impressions": c_imp,
            "hook_rate_3s": round(c_hook, 4),
            "ctr": round(c_ctr, 4),
            "conversions": c_conv,
            "cpa": c_cpa,
        },
        "control": {
            "spend": round(k_spend, 2),
            "impressions": k_imp,
            "hook_rate_3s": round(k_hook, 4),
            "ctr": round(k_ctr, 4),
            "conversions": k_conv,
            "cpa": k_cpa,
        },
        "cpa_delta_pct": cpa_delta_pct,
        "hook_rate_lift_pct": hook_rate_lift_pct,
        "character_won": character_won,
        "qualified": qualified,
        "disqualification_reason": "; ".join(reasons) if reasons else None,
        "total_spend": round(c_spend + k_spend, 2),
    }


def aggregate_index_rows(tests: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Aggregate qualified holdout_tests into Character Index rows grouped by (character_id, category, market, is_demo)."""
    buckets: Dict[Tuple[str, str, str, int], List[Dict[str, Any]]] = {}
    for t in tests:
        if not t.get("qualified"):
            continue
        key = (
            t["character_id"],
            t["category"],
            t["market"],
            1 if t.get("is_demo") else 0,
        )
        buckets.setdefault(key, []).append(t)

    rows: List[Dict[str, Any]] = []
    for (char_id, category, market, is_demo), items in buckets.items():
        n = len(items)
        wins = sum(1 for x in items if x.get("character_won"))
        cpa_deltas = [float(x["cpa_delta_pct"]) for x in items if x.get("cpa_delta_pct") is not None]
        hook_lifts = [float(x["hook_rate_lift_pct"]) for x in items if x.get("hook_rate_lift_pct") is not None]
        spend = sum(float(x.get("char_spend", 0)) + float(x.get("ctrl_spend", 0)) for x in items)
        rows.append(
            {
                "character_id": char_id,
                "category": category,
                "market": market,
                "is_demo": bool(is_demo),
                "tests_run": n,
                "wins": wins,
                "win_rate": round(wins / n, 4) if n else 0.0,
                "median_cpa_delta": round(float(median(cpa_deltas)), 2) if cpa_deltas else 0.0,
                "median_hook_rate_lift": round(float(median(hook_lifts)), 2) if hook_lifts else 0.0,
                "verified_spend": round(spend, 2),
            }
        )
    rows.sort(key=lambda r: (r["is_demo"], -r["tests_run"], r["median_cpa_delta"]))
    return rows
