"""Automated tests for server-side Category Exclusivity Locks and demo isolation."""
from __future__ import annotations

import unittest

from backend.db import KirdaarDB, LockConflictError


class TestCategoryExclusivityLocks(unittest.TestCase):
    def setUp(self) -> None:
        self.db = KirdaarDB(db_path=":memory:", seed_demo=True)

    def tearDown(self) -> None:
        self.db.close()

    def test_unique_lock_enforcement_blocks_double_booking(self) -> None:
        first = self.db.create_lock(
            character_id="birbal",
            brand_name="Lumen Chai",
            brand_id="lumen-chai",
            category="Food & beverage",
            market="India",
            quarter="Q1 2027",
            status="reserved",
            payment_method="invoice",
        )
        self.assertEqual(first["status"], "reserved")
        self.assertEqual(first["price_inr"], 50000)

        # Second brand attempting the exact same (character, category, market, quarter) must fail
        with self.assertRaises(LockConflictError):
            self.db.create_lock(
                character_id="birbal",
                brand_name="Rival Chai Co",
                brand_id="rival-chai",
                category="Food & beverage",
                market="India",
                quarter="Q1 2027",
                status="reserved",
            )

        # Confirming the first lock keeps the slot unavailable
        confirmed = self.db.confirm_lock(first["id"], payment_ref="RZP-998877")
        self.assertEqual(confirmed["status"], "active")
        chk = self.db.check_lock("birbal", "Food & beverage", "India", "Q1 2027")
        self.assertFalse(chk["available"])
        self.assertIn("Locked in India Food & beverage until 31 Mar 2027", chk["badge"])

    def test_different_quarter_or_market_is_allowed(self) -> None:
        self.db.create_lock("birbal", "Lumen Chai", "lumen", "Food & beverage", "India", "Q1 2027")
        q2 = self.db.create_lock("birbal", "Lumen Chai", "lumen", "Food & beverage", "India", "Q2 2027")
        uk = self.db.create_lock("birbal", "UK Chai", "ukchai", "Food & beverage", "United Kingdom", "Q1 2027")
        self.assertEqual(q2["quarter"], "Q2 2027")
        self.assertEqual(uk["market"], "United Kingdom")

    def test_demo_seed_locks_are_isolated_from_real_bookings(self) -> None:
        # DEMO-LOCK-001 seeds sherlock x Fintech & payments x India x Q1 2027 as is_demo=1
        chk = self.db.check_lock("sherlock", "Fintech & payments", "India", "Q1 2027")
        self.assertTrue(chk["available"])
        real = self.db.create_lock(
            character_id="sherlock",
            brand_name="RealPay India",
            brand_id="realpay",
            category="Fintech & payments",
            market="India",
            quarter="Q1 2027",
            status="active",
        )
        self.assertFalse(real["is_demo"])
        chk_after = self.db.check_lock("sherlock", "Fintech & payments", "India", "Q1 2027")
        self.assertFalse(chk_after["available"])
        self.assertEqual(chk_after["lock"]["brand_name"], "RealPay India")


if __name__ == "__main__":
    unittest.main()
