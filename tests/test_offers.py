"""Offers are data: served at /api/v1/offers, changed live only with Kirdaar's admin token, and checked so a bad
edit can never break the character pages."""
from __future__ import annotations

import copy
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

from backend.db import KirdaarDB
from backend.offers import DEFAULT_PATH, validate
from backend.server import KirdaarHTTPServer


class Offers(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.mkdtemp()
        self.old = os.environ.get("KIRDAAR_DB_PATH")
        os.environ["KIRDAAR_DB_PATH"] = os.path.join(self.tmp, "kirdaar.db")
        self.db = KirdaarDB(":memory:", seed_demo=False)
        self.srv = KirdaarHTTPServer(("127.0.0.1", 0), self.db, admin_token="real-admin-token")
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        with open(DEFAULT_PATH, encoding="utf-8") as f:
            self.default = json.load(f)

    def tearDown(self) -> None:
        self.srv.shutdown()
        self.srv.server_close()
        self.db.close()
        if self.old is None:
            os.environ.pop("KIRDAAR_DB_PATH", None)
        else:
            os.environ["KIRDAAR_DB_PATH"] = self.old

    def req(self, method, body=None, headers=None):
        data = json.dumps(body).encode() if body is not None else None
        r = urllib.request.Request(self.base + "/api/v1/offers", data=data, method=method,
                                   headers={"Content-Type": "application/json", **(headers or {})})
        try:
            with urllib.request.urlopen(r) as resp:
                return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_default_is_valid_and_matches_public_prices(self):
        validate(self.default)
        self.assertEqual(self.default["offers"]["render"]["price"], "₹500")
        self.assertEqual(self.default["offers"]["pilot"]["price"], "₹0")
        self.assertEqual(self.default["offers"]["comic"]["price"], "₹25,000")

    def test_get_serves_default_until_changed(self):
        status, doc = self.req("GET")
        self.assertEqual(status, 200)
        self.assertEqual(doc["source"], "default")

    def test_only_the_admin_token_changes_offers(self):
        new = copy.deepcopy(self.default)
        new["character_page"]["cta"] = [{"id": "c", "text": "Try {name} free", "weight": 1}]
        self.assertEqual(self.req("POST", new)[0], 403)
        self.assertEqual(self.req("POST", new, {"X-Admin-Token": "wrong"})[0], 403)
        status, doc = self.req("POST", new, {"X-Admin-Token": "real-admin-token"})
        self.assertEqual(status, 200)
        status, doc = self.req("GET")
        self.assertEqual(doc["source"], "live")
        self.assertEqual(doc["character_page"]["cta"][0]["text"], "Try {name} free")

    def test_bad_edits_are_refused_and_change_nothing(self):
        for breaker in (
            lambda d: d.pop("offers"),
            lambda d: d["character_page"].update(lead="nope"),
            lambda d: d["character_page"].update(cta=[]),
            lambda d: d["character_page"].update(cta_url="https://evil.example/"),
            lambda d: d["offers"]["render"].update(price=""),
            lambda d: d["character_page"]["cta"][0].update(weight=-1),
        ):
            bad = copy.deepcopy(self.default)
            breaker(bad)
            status, _ = self.req("POST", bad, {"X-Admin-Token": "real-admin-token"})
            self.assertEqual(status, 400)
        self.assertEqual(self.req("GET")[1]["source"], "default")


class MoodFilter(unittest.TestCase):
    def test_list_characters_filters_and_ranks_by_mood(self):
        db = KirdaarDB(":memory:", seed_demo=False)
        try:
            out = db.query_characters(mood="Spooky fun")
            self.assertTrue(out)
            self.assertTrue(all("Spooky fun" in c["moods"] for c in out))
            self.assertEqual(out[0]["moods"][0], "Spooky fun")
            self.assertTrue(out[0]["page_url"].endswith(f"/cast/{out[0]['id']}/"))
            self.assertEqual(len(db.query_characters()), len(db.query_characters(mood="")))
        finally:
            db.close()


if __name__ == "__main__":
    unittest.main()
