"""Public HTML build verification test asserting zero leaked internal strings."""
from __future__ import annotations

import unittest
from pathlib import Path

PUBLIC_HTML = Path(__file__).resolve().parent.parent / "public" / "index.html"
ADMIN_HTML = Path(__file__).resolve().parent.parent / "admin" / "index.html"


class TestPublicBuildLeakFree(unittest.TestCase):
    def test_public_html_exists_and_contains_zero_internal_leaks(self) -> None:
        self.assertTrue(PUBLIC_HTML.exists(), f"Missing built file: {PUBLIC_HTML}")
        content = PUBLIC_HTML.read_text(encoding="utf-8")

        forbidden = [
            "spark-pc",
            "C:" + chr(92) + "roster",
            "docs/revenue.md",
            "secondary source",
            "Admin Wallet desk",
            "qwen2.5 14B",
            "MiniMax H3",
            'id="plan"',
            'id="wallet"',
            'id="traction"',
        ]
        for token in forbidden:
            self.assertNotIn(token.lower(), content.lower(), f"Leaked internal token found in public/index.html: {token}")

        # Verify required public growth & agent elements are present
        required = [
            "Cast legends people already love. Prove they beat your ads.",
            "Paste your product URL",
            "Make 2 free reels",
            "Free Holdout Pilot",
            "Self-Serve Studio",
            "Category Exclusivity Lock",
            'id="agents"',
            "For Agents (MCP)",
            "Character Index",
            'name="twitter:card"',
        ]
        for token in required:
            self.assertIn(token, content, f"Missing required public element: {token}")

    def test_admin_html_separated_from_public(self) -> None:
        self.assertTrue(ADMIN_HTML.exists(), f"Missing separate admin desk: {ADMIN_HTML}")
        admin_text = ADMIN_HTML.read_text(encoding="utf-8")
        self.assertIn("Kirdaar Admin Desk", admin_text)
        self.assertIn('name="robots" content="noindex,nofollow"', admin_text)


if __name__ == "__main__":
    unittest.main()
