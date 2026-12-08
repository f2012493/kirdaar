"""Over HTTP, only Kirdaar's admin token (as a header) can mark holdout results verified."""
from __future__ import annotations

import json
import threading
import unittest
import urllib.error
import urllib.request

from backend.db import KirdaarDB
from backend.mcp_server import handle_mcp_request
from backend.server import KirdaarHTTPServer

ARMS = {
    "character_id": "birbal",
    "category": "Food & beverage",
    "character": {"spend": 10000, "impressions": 80000, "hook_rate_3s": 0.42, "ctr": 0.022, "conversions": 50},
    "control": {"spend": 10000, "impressions": 80000, "hook_rate_3s": 0.30, "ctr": 0.015, "conversions": 40},
}


class VerifyOverHttp(unittest.TestCase):
    def setUp(self) -> None:
        self.db = KirdaarDB(":memory:", seed_demo=False)
        self.srv = KirdaarHTTPServer(("127.0.0.1", 0), self.db, admin_token="real-admin-token")
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self) -> None:
        self.srv.shutdown()
        self.srv.server_close()
        self.db.close()

    def post(self, path, body, headers=None):
        req = urllib.request.Request(self.base + path, data=json.dumps(body).encode(), method="POST",
                                     headers={"Content-Type": "application/json", **(headers or {})})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_report_without_token_is_brand_reported(self) -> None:
        code, d = self.post("/api/v1/holdouts/report", ARMS)
        self.assertEqual(code, 201)
        self.assertEqual(d["report"]["verification"], "brand_reported")
        code, d = self.post("/api/v1/holdouts/report", ARMS, {"X-Admin-Token": "wrong"})
        self.assertEqual(d["report"]["verification"], "brand_reported")
        self.assertEqual(self.db.get_character_index()["live_pilots_logged"], 0)

    def test_report_with_admin_header_is_verified(self) -> None:
        code, d = self.post("/api/v1/holdouts/report", ARMS, {"X-Admin-Token": "real-admin-token"})
        self.assertEqual(d["report"]["verification"], "verified")
        self.assertEqual(self.db.get_character_index()["live_pilots_logged"], 1)

    def test_verify_route_needs_admin_header(self) -> None:
        _, d = self.post("/api/v1/holdouts/report", ARMS)
        rid = d["report"]["id"]
        code, _ = self.post(f"/api/v1/holdouts/{rid}/verify", {})
        self.assertEqual(code, 403)
        code, d = self.post(f"/api/v1/holdouts/{rid}/verify", {}, {"X-Admin-Token": "real-admin-token"})
        self.assertEqual(code, 200)
        self.assertEqual(d["report"]["verification"], "verified")

    def test_dev_default_token_never_verifies(self) -> None:
        dev = KirdaarHTTPServer(("127.0.0.1", 0), self.db, admin_token="dev-admin-secret")
        threading.Thread(target=dev.serve_forever, daemon=True).start()
        try:
            base, self.base = self.base, f"http://127.0.0.1:{dev.server_address[1]}"
            _, d = self.post("/api/v1/holdouts/report", ARMS, {"X-Admin-Token": "dev-admin-secret"})
            self.assertEqual(d["report"]["verification"], "brand_reported")
        finally:
            self.base = base
            dev.shutdown()
            dev.server_close()

    def test_mcp_reports_are_never_verified(self) -> None:
        resp = handle_mcp_request(self.db, {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                            "params": {"name": "kirdaar_report_holdout", "arguments": ARMS}})
        self.assertEqual(resp["result"]["structuredContent"]["verification"], "brand_reported")


if __name__ == "__main__":
    unittest.main()
