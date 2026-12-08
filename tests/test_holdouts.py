"""Automated tests for holdout lift math, minimum-threshold gating, and Character Index aggregation."""
from __future__ import annotations

import unittest

from backend.db import KirdaarDB
from backend.holdout_math import evaluate_holdout


class TestHoldoutMathAndIndex(unittest.TestCase):
    def test_holdout_lift_math_and_win_detection(self) -> None:
        res = evaluate_holdout(
            character_arm={"spend": 21000, "impressions": 140000, "hook_rate_3s": 0.45, "ctr": 0.025, "conversions": 75},
            control_arm={"spend": 21000, "impressions": 140000, "hook_rate_3s": 0.30, "ctr": 0.015, "conversions": 50},
        )
        self.assertTrue(res["qualified"])
        self.assertTrue(res["character_won"])
        self.assertEqual(res["character"]["cpa"], 280.0)
        self.assertEqual(res["control"]["cpa"], 420.0)
        self.assertAlmostEqual(res["cpa_delta_pct"], -33.33, places=2)
        self.assertAlmostEqual(res["hook_rate_lift_pct"], 50.0, places=2)

    def test_minimum_threshold_gating_disqualifies_low_spend_or_conversions(self) -> None:
        res = evaluate_holdout(
            character_arm={"spend": 2000, "impressions": 10000, "hook_rate_3s": 0.40, "ctr": 0.02, "conversions": 4},
            control_arm={"spend": 2000, "impressions": 10000, "hook_rate_3s": 0.25, "ctr": 0.01, "conversions": 2},
        )
        self.assertFalse(res["qualified"])
        self.assertFalse(res["character_won"])
        self.assertIn("Minimum spend threshold", res["disqualification_reason"])
        self.assertIn("Minimum conversions threshold", res["disqualification_reason"])

    def test_character_index_aggregation_and_verified_separation(self) -> None:
        db = KirdaarDB(db_path=":memory:", seed_demo=True)
        try:
            idx0 = db.get_character_index()
            self.assertFalse(idx0["verified_index_active"])
            self.assertEqual(idx0["live_pilots_logged"], 0)
            self.assertEqual(len(idx0["verified_live"]), 0)
            self.assertGreaterEqual(len(idx0["sample_seeded"]), 3)

            # Log 3 qualified live pilots for Birbal in Food & beverage (2 wins, 1 loss)
            pilots = [
                ({"spend": 10000, "impressions": 80000, "hook_rate_3s": 0.42, "ctr": 0.022, "conversions": 50},
                 {"spend": 10000, "impressions": 80000, "hook_rate_3s": 0.30, "ctr": 0.015, "conversions": 40}),  # -20% CPA (win)
                ({"spend": 12000, "impressions": 90000, "hook_rate_3s": 0.45, "ctr": 0.024, "conversions": 60},
                 {"spend": 12000, "impressions": 90000, "hook_rate_3s": 0.30, "ctr": 0.016, "conversions": 40}),  # -33.33% CPA (win)
                ({"spend": 10000, "impressions": 70000, "hook_rate_3s": 0.28, "ctr": 0.014, "conversions": 20},
                 {"spend": 10000, "impressions": 70000, "hook_rate_3s": 0.30, "ctr": 0.016, "conversions": 25}),  # +25% CPA (loss)
            ]
            # Brand-reported (unverified) results are kept but never count toward Verified Live Spend.
            ids = []
            for i, (char_arm, ctrl_arm) in enumerate(pilots, 1):
                rep = db.record_holdout_report({
                    "character_id": "birbal",
                    "brand_name": f"LiveBrand {i}",
                    "category": "Food & beverage",
                    "market": "India",
                    "character": char_arm,
                    "control": ctrl_arm,
                })
                self.assertEqual(rep["verification"], "brand_reported")
                ids.append(rep["id"])
            idx_unverified = db.get_character_index(category="Food & beverage", market="India")
            self.assertFalse(idx_unverified["verified_index_active"])
            self.assertEqual(idx_unverified["live_pilots_logged"], 0)
            self.assertEqual(idx_unverified["brand_reported_unverified"], 3)
            self.assertEqual(len(idx_unverified["verified_live"]), 0)

            # Kirdaar checks them: now they count.
            for rid in ids:
                self.assertEqual(db.verify_holdout_report(rid)["verification"], "verified")
            self.assertIsNone(db.verify_holdout_report("RPT-NOPE"))

            idx = db.get_character_index(category="Food & beverage", market="India")
            self.assertTrue(idx["verified_index_active"])
            self.assertEqual(idx["live_pilots_logged"], 3)
            self.assertEqual(len(idx["verified_live"]), 1)
            row = idx["verified_live"][0]
            self.assertEqual(row["character_id"], "birbal")
            self.assertEqual(row["tests_run"], 3)
            self.assertAlmostEqual(row["win_rate"], 0.6667, places=3)
            self.assertAlmostEqual(row["median_cpa_delta"], -20.0, places=2)
            self.assertEqual(row["verified_spend"], 64000.0)
        finally:
            db.close()


    def test_verified_flag_at_record_time_and_samples_never_verified(self) -> None:
        db = KirdaarDB(":memory:", seed_demo=False)
        try:
            arms = ({"spend": 10000, "impressions": 80000, "hook_rate_3s": 0.42, "ctr": 0.022, "conversions": 50},
                    {"spend": 10000, "impressions": 80000, "hook_rate_3s": 0.30, "ctr": 0.015, "conversions": 40})
            base = {"character_id": "birbal", "category": "Food & beverage", "character": arms[0], "control": arms[1]}
            self.assertEqual(db.record_holdout_report(dict(base), verified=True)["verification"], "verified")
            self.assertEqual(db.record_holdout_report(dict(base, is_demo=True), verified=True)["verification"], "sample")
            self.assertEqual(db.get_character_index()["live_pilots_logged"], 1)
        finally:
            db.close()


if __name__ == "__main__":
    unittest.main()
