"""Tests for MCP directory annotations, OpenAPI spec, llms.txt, n8n recipe, and Meta ad job payloads."""
import unittest

from backend.db import KirdaarDB
from backend.mcp_server import MCP_TOOLS, handle_mcp_request
from backend.openapi import (
    build_llms_txt,
    build_mcp_registry_manifest,
    build_n8n_workflow,
    build_openapi_spec,
)


class AgentDistributionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.db = KirdaarDB(":memory:", seed_demo=True)

    def tearDown(self) -> None:
        self.db.close()

    def test_mcp_tools_include_directory_annotations(self) -> None:
        self.assertEqual(len(MCP_TOOLS), 4)
        by_name = {t["name"]: t for t in MCP_TOOLS}
        for name, tool in by_name.items():
            self.assertIn("title", tool, f"Missing title on {name}")
            self.assertIn("annotations", tool, f"Missing annotations on {name}")
            ann = tool["annotations"]
            for key in ("readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"):
                self.assertIn(key, ann, f"Missing {key} on {name}")
        self.assertTrue(by_name["kirdaar_list_characters"]["annotations"]["readOnlyHint"])
        self.assertTrue(by_name["kirdaar_check_lock"]["annotations"]["readOnlyHint"])
        self.assertFalse(by_name["kirdaar_generate_pair"]["annotations"]["readOnlyHint"])
        self.assertFalse(by_name["kirdaar_report_holdout"]["annotations"]["readOnlyHint"])

    def test_creative_pair_returns_meta_payload_and_pollable_job(self) -> None:
        pair = self.db.generate_creative_pair(
            {
                "product_url": "https://example.com/chai",
                "brand": "Lumen Chai",
                "offer": "Flat 20% off",
                "character_id": "birbal",
                "language": "en",
                "fatigue_context": {"trigger": "cpa_spike", "source": "converge_hudson"},
            }
        )
        self.assertIn("meta_ad_payload", pair)
        self.assertIn("character_arm", pair["meta_ad_payload"])
        self.assertIn("control_arm", pair["meta_ad_payload"])
        self.assertEqual(pair["meta_ad_payload"]["character_arm"]["aspect_ratio"], "9:16")
        self.assertIn("render_job", pair)

        polled = self.db.get_creative_pair(pair["pair_id"])
        self.assertIsNotNone(polled)
        assert polled is not None
        self.assertEqual(polled["pair_id"], pair["pair_id"])
        self.assertEqual(polled["render_job"]["job_id"], pair["render_job"]["job_id"])
        for job in (pair["render_job"], polled["render_job"]):
            self.assertEqual(job["status"], "spec_ready")
            self.assertTrue(job["terminal"])
            self.assertTrue(job["requires_studio_render"])
            self.assertIn("arm=character", job["studio_render_url"]["character_arm"])
            self.assertIn("arm=control", job["studio_render_url"]["control_arm"])
            self.assertFalse(job["webhook_sent"])

    def test_mcp_generate_pair_and_report_holdout_end_to_end(self) -> None:
        gen_resp = handle_mcp_request(
            self.db,
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "kirdaar_generate_pair",
                    "arguments": {
                        "product_url": "https://example.com/tax",
                        "brand": "QuickTax",
                        "offer": "File in 3 mins",
                        "character_id": "birbal",
                        "language": "en",
                    },
                },
            },
        )
        self.assertFalse(gen_resp["result"]["isError"])
        pair_id = gen_resp["result"]["structuredContent"]["pair_id"]

        rep_resp = handle_mcp_request(
            self.db,
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {
                    "name": "kirdaar_report_holdout",
                    "arguments": {
                        "pair_id": pair_id,
                        "character_id": "birbal",
                        "brand_name": "QuickTax",
                        "category": "Fintech & payments",
                        "market": "India",
                        "character": {"spend": 12000, "impressions": 80000, "hook_rate_3s": 0.42, "ctr": 0.023, "conversions": 40},
                        "control": {"spend": 12000, "impressions": 80000, "hook_rate_3s": 0.28, "ctr": 0.015, "conversions": 28},
                    },
                },
            },
        )
        self.assertFalse(rep_resp["result"]["isError"])
        report = rep_resp["result"]["structuredContent"]
        self.assertTrue(report["qualified"])
        self.assertTrue(report["character_won"])
        self.assertLess(report["cpa_delta_pct"], 0)

    def test_missing_arguments_get_a_clear_error(self) -> None:
        resp = handle_mcp_request(self.db, {"jsonrpc": "2.0", "id": 9, "method": "tools/call",
                                            "params": {"name": "kirdaar_check_lock", "arguments": {"character_id": "birbal"}}})
        self.assertTrue(resp["result"]["isError"])
        text = resp["result"]["content"][0]["text"]
        self.assertIn("needs: category, market, quarter", text)

    def test_openapi_llms_registry_and_n8n_builders(self) -> None:
        spec = build_openapi_spec()
        self.assertEqual(spec["openapi"], "3.1.0")
        for path in ("/api/v1/characters", "/api/v1/creatives/pair", "/api/v1/creatives/jobs/{pair_id}", "/api/v1/holdouts/report", "/mcp"):
            self.assertIn(path, spec["paths"])

        manifest = build_mcp_registry_manifest()
        self.assertEqual(manifest["remotes"][0]["type"], "streamable-http")
        self.assertTrue(manifest["remotes"][0]["url"].endswith("/mcp"))

        llms = build_llms_txt()
        self.assertIn("/mcp", llms)
        self.assertIn("/openapi.json", llms)
        self.assertIn("INR 50,000/quarter", llms)
        self.assertTrue(llms.startswith("# Kirdaar\n"))
        self.assertLess(llms.index("ad studio for brands"), llms.index("## Core Endpoints"))
        self.assertEqual(manifest["name"], "io.github.f2012493/kirdaar-mcp")

        wf = build_n8n_workflow()
        self.assertEqual(len(wf["nodes"]), 4)


if __name__ == "__main__":
    unittest.main()
