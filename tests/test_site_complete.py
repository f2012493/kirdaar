"""The Netlify build publishes public/ as the whole site. These checks stop a deploy that would
drop pages, assets or routes, or a home page whose script dies on an element that isn't there.
(8 Dec 2026: a 3-file public/ wiped 712 live files and every /api route.)"""
from __future__ import annotations

import os
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
INDEX = PUBLIC / "index.html"
SCRIPT = ROOT / "scripts" / "build-redirects.sh"

# Ids the home script touches without ?. but only after checking they exist.
GUARDED_IDS = {"slides", "dots", "kpis", "index", "wdBody"}


class TestSiteComplete(unittest.TestCase):
    def test_public_holds_the_whole_site(self) -> None:
        files = [p for p in PUBLIC.rglob("*") if p.is_file()]
        self.assertGreater(len(files), 400, f"public/ has only {len(files)} files; the deploy would wipe the site")
        for rel in [
            "index.html", "kirdaar2026.js", "kirdaar2026.css", "growth.js", "growth.css", "drama.js",
            "privacy.html", "terms.html", "contact.html", "refunds.html", "delivery.html", "mcp.html",
            "llms.txt", "og.jpg", "favicon.svg", "_headers", "play/index.html", "play/heist.html",
            "comics/index.html", "art/home/birbal-lead.webp",
        ]:
            self.assertTrue((PUBLIC / rel).is_file(), f"missing public/{rel}")

    def test_no_mac_junk(self) -> None:
        junk = [str(p) for p in PUBLIC.rglob("._*")] + [str(p) for p in PUBLIC.rglob(".DS_Store")]
        self.assertEqual(junk, [])

    def test_home_static_links_resolve(self) -> None:
        html = INDEX.read_text(encoding="utf-8")
        proxied = ("/api/", "/report/", "/og/", "/mcp", "/lock/", "/admin", "/reel/", "/vid/", "/img/", "/sample/", "/r/", "/s/", "/.netlify/")
        pretty = {"/terms", "/privacy", "/refunds", "/delivery", "/contact", "/contest", "/short-drama", "/mcp-page", "/play"}
        missing = []
        for ref in set(re.findall(r'(?:src|href)="(/[^"#?$]*)', html)):
            if ref.startswith("//") or ref.startswith(proxied) or ref.rstrip("/") in pretty or ref == "/":
                continue
            target = PUBLIC / ref.lstrip("/")
            if not (target.is_file() or (target / "index.html").is_file()):
                missing.append(ref)
        self.assertEqual(sorted(missing), [], "home page links to files public/ doesn't have")

    def test_home_script_only_touches_elements_that_exist(self) -> None:
        html = INDEX.read_text(encoding="utf-8")
        ids = set(re.findall(r'\bid="([^"]+)"', html))
        unsafe = {i for i in re.findall(r'\$\("#([A-Za-z0-9_-]+)"\)\.', html) if i not in ids and i not in GUARDED_IDS}
        self.assertEqual(unsafe, set(), "the home script calls methods on elements the page doesn't have; it will crash on load")

    def test_redirects_built_from_env_in_the_right_order(self) -> None:
        out = PUBLIC / "_redirects"
        existed = out.read_bytes() if out.exists() else None
        try:
            env = {**os.environ, "KIRDAAR_STUDIO_ORIGIN": "https://studio.example:10000/"}
            subprocess.run(["sh", str(SCRIPT)], check=True, env=env, capture_output=True)
            rules = [line.split()[0] for line in out.read_text().splitlines() if line.strip()]
            self.assertLess(rules.index("/api/v1/*"), rules.index("/api/*"), "/api/* would swallow the Railway /api/v1 routes")
            for r in ["/mcp", "/report/*", "/og/*", "/privacy", "/terms", "/contact"]:
                self.assertIn(r, rules)
            self.assertIn("https://studio.example:10000/api/:splat", out.read_text())
            env.pop("KIRDAAR_STUDIO_ORIGIN")
            self.assertNotEqual(subprocess.run(["sh", str(SCRIPT)], env=env, capture_output=True).returncode, 0,
                                "a build without the studio origin must fail, not ship a site without /api")
        finally:
            if existed is None:
                out.unlink(missing_ok=True)
            else:
                out.write_bytes(existed)

    def test_no_private_hosts_in_the_repo_site(self) -> None:
        for p in PUBLIC.rglob("*"):
            if p.is_file() and p.suffix in {".html", ".js", ".css", ".txt", ".json", ""} and p.name != "_redirects":
                text = p.read_text(encoding="utf-8", errors="ignore")
                self.assertNotIn("ts.net", text, f"private tailnet host in {p}")


if __name__ == "__main__":
    unittest.main()
