"""HTTP API, MCP Server, Dynamic Lift Reports, Lock Certificates, and Static Host for Kirdaar Studio."""
from __future__ import annotations

import hmac
import json
import os
import re
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional, Tuple
from urllib.parse import parse_qs, urlparse

from .characters import DEFAULT_QUARTER
from .db import KirdaarDB, LockConflictError
from .mcp_server import MCP_TOOLS, handle_mcp_request
from .offers import load_offers, save_offers
from .og_card import render_lock_certificate_html, render_report_og_svg, render_report_page_html
from .openapi import build_llms_txt, build_mcp_registry_manifest, build_n8n_workflow, build_openapi_spec

ROOT_DIR = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT_DIR / "public"
ADMIN_DIR = ROOT_DIR / "admin"


class KirdaarHTTPServer(ThreadingHTTPServer):
    def __init__(
        self,
        server_address: Tuple[str, int],
        db: KirdaarDB,
        admin_token: Optional[str] = None,
    ):
        super().__init__(server_address, KirdaarRequestHandler)
        self.db = db
        self.admin_token = admin_token or os.environ.get("KIRDAAR_ADMIN_TOKEN", "dev-admin-secret")


class KirdaarRequestHandler(BaseHTTPRequestHandler):
    server: KirdaarHTTPServer

    def log_message(self, format: str, *args: Any) -> None:
        if os.environ.get("KIRDAAR_QUIET_LOGS") != "1":
            super().log_message(format, *args)

    def _send_json(self, payload: Any, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, X-Admin-Token")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def _send_html(self, html_text: str, status: int = 200) -> None:
        body = html_text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_svg(self, svg_text: str, status: int = 200) -> None:
        body = svg_text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "image/svg+xml; charset=utf-8")
        self.send_header("Cache-Control", "public, max-age=300")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or 0)
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            data = json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError as exc:
            raise ValueError(f"Invalid JSON body: {exc}") from exc
        if not isinstance(data, dict):
            raise ValueError("JSON body must be an object.")
        return data

    def _extract_api_key(self) -> Optional[Dict[str, Any]]:
        key = self.headers.get("X-API-Key") or ""
        if not key:
            auth = self.headers.get("Authorization") or ""
            if auth.lower().startswith("bearer "):
                key = auth[7:].strip()
        return self.server.db.verify_api_key(key) if key else None

    def _can_verify(self) -> bool:
        """Only Kirdaar's own admin token, sent as a header, may mark holdout results as verified.
        The built-in development token never verifies."""
        expected = self.server.admin_token or ""
        provided = self.headers.get("X-Admin-Token") or ""
        if not expected or expected == "dev-admin-secret" or not provided:
            return False
        return hmac.compare_digest(provided.encode(), expected.encode())

    def _is_admin(self, qs: Dict[str, Any]) -> bool:
        expected = self.server.admin_token
        if not expected:
            return False
        provided = (
            self.headers.get("X-Admin-Token")
            or self.headers.get("X-Roster-Admin")
            or (qs.get("token", [""])[0] if qs else "")
        )
        return provided == expected

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, X-Admin-Token")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        qs = parse_qs(parsed.query)
        db = self.server.db

        if path == "/api/health" or path == "/api/v1/health":
            self._send_json({"ok": True, "service": "kirdaar-studio", "version": "2026.1"})
            return

        if path == "/api/v1/offers":
            self._send_json(load_offers())
            return

        if path == "/api/v1/characters":
            avail = str(qs.get("available_only", ["false"])[0]).lower() in ("1", "true", "yes")
            chars = db.query_characters(
                category=qs.get("category", [None])[0],
                market=qs.get("market", [None])[0],
                language=qs.get("language", [None])[0],
                available_only=avail,
                quarter=qs.get("quarter", [DEFAULT_QUARTER])[0],
            )
            self._send_json({"count": len(chars), "characters": chars})
            return

        if path == "/api/v1/locks":
            inc_demo = str(qs.get("include_demo", ["true"])[0]).lower() not in ("0", "false", "no")
            locks = db.list_locks(
                include_demo=inc_demo,
                market=qs.get("market", [None])[0],
                quarter=qs.get("quarter", [None])[0],
                character_id=qs.get("character_id", [None])[0],
            )
            self._send_json({"locks": locks})
            return

        m_lock_api = re.match(r"^/api/v1/locks/([A-Za-z0-9_-]+)$", path)
        if m_lock_api:
            lk = db.get_lock(m_lock_api.group(1))
            if not lk:
                self._send_json({"error": "Lock not found"}, status=404)
                return
            self._send_json({"lock": lk})
            return

        if path in ("/api/v1/index", "/api/index"):
            idx = db.get_character_index(
                category=qs.get("category", [None])[0],
                market=qs.get("market", [None])[0],
            )
            self._send_json(idx)
            return

        m_rep_api = re.match(r"^/api/v1/holdouts/([A-Za-z0-9_-]+)$", path)
        if m_rep_api:
            rep = db.get_holdout_report(m_rep_api.group(1))
            if not rep:
                self._send_json({"error": "Holdout report not found"}, status=404)
                return
            self._send_json({"report": rep})
            return

        m_job = re.match(r"^/api/v1/creatives/jobs/([A-Za-z0-9_-]+)$", path)
        if m_job:
            pair = db.get_creative_pair(m_job.group(1))
            if not pair:
                self._send_json({"error": "Creative job not found"}, status=404)
                return
            self._send_json(pair)
            return

        if path == "/openapi.json":
            self._send_json(build_openapi_spec(db.base_url))
            return

        if path in ("/server.json", "/.well-known/mcp/server.json"):
            self._send_json(build_mcp_registry_manifest(db.base_url))
            return

        if path == "/llms.txt":
            body = build_llms_txt(db.base_url).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if path == "/workflows/converge-kirdaar-n8n.json":
            self._send_json(build_n8n_workflow(db.base_url))
            return

        if path == "/mcp":
            self._send_json(
                {
                    "name": "kirdaar-studio-mcp",
                    "transport": "streamable-http",
                    "protocol": "jsonrpc-2.0",
                    "tools": MCP_TOOLS,
                }
            )
            return

        # Public Lock Certificate HTML (/lock/<id>)
        m_lock_page = re.match(r"^/lock/([A-Za-z0-9_-]+)$", path)
        if m_lock_page:
            lk = db.get_lock(m_lock_page.group(1))
            if not lk:
                self._send_html("<h1>Lock certificate not found</h1>", status=404)
                return
            self._send_html(render_lock_certificate_html(lk))
            return

        # Dynamic 1200x630 OpenGraph / X share SVG card (/og/report/<id>.svg)
        m_og = re.match(r"^/og/report/([A-Za-z0-9_-]+)\.svg$", path)
        if m_og:
            rep = db.get_holdout_report(m_og.group(1))
            if not rep:
                self._send_json({"error": "Report not found"}, status=404)
                return
            self._send_svg(render_report_og_svg(rep))
            return

        # Shareable Lift Report Page (/report/<id>)
        m_rep_page = re.match(r"^/report/([A-Za-z0-9_-]+)$", path)
        if m_rep_page:
            rep = db.get_holdout_report(m_rep_page.group(1))
            if not rep:
                self._send_html("<h1>Lift report not found</h1>", status=404)
                return
            self._send_html(render_report_page_html(rep, base_url=db.base_url))
            return

        # Authenticated Admin Route (/admin)
        if path == "/admin":
            if not self._is_admin(qs):
                self._send_html(
                    "<!doctype html><title>Kirdaar Admin · Unauthorized</title>"
                    "<body style='font-family:system-ui;padding:40px'><h1>401 · Admin Authentication Required</h1>"
                    "<p>Provide a valid <code>X-Admin-Token</code> header.</p></body>",
                    status=401,
                )
                return
            admin_file = ADMIN_DIR / "index.html"
            if admin_file.exists():
                self._send_html(admin_file.read_text(encoding="utf-8"))
                return
            self._send_html("<h1>Admin desk not built yet</h1>", status=404)
            return

        # Public SPA entrypoints (/, /index)
        if path in ("/", "/index", "/index.html"):
            pub_file = PUBLIC_DIR / "index.html"
            if pub_file.exists():
                self._send_html(pub_file.read_text(encoding="utf-8"))
                return

        self._send_json({"error": f"Not found: {path}"}, status=404)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        db = self.server.db

        try:
            body = self._read_json()
        except ValueError as exc:
            self._send_json({"error": str(exc)}, status=400)
            return

        if path == "/api/v1/offers":
            if not self._can_verify():
                self._send_json({"error": "Only Kirdaar's admin token (X-Admin-Token header) can change offers."}, status=403)
                return
            try:
                doc = save_offers(body)
            except ValueError as exc:
                self._send_json({"error": str(exc)}, status=400)
                return
            self._send_json(doc, status=200)
            return

        if path == "/mcp":
            resp = handle_mcp_request(db, body)
            self._send_json(resp, status=200)
            return

        if path == "/api/v1/locks/check":
            try:
                res = db.check_lock(
                    character_id=body["character_id"],
                    category=body["category"],
                    market=body["market"],
                    quarter=body.get("quarter") or DEFAULT_QUARTER,
                )
            except (KeyError, ValueError) as exc:
                self._send_json({"error": str(exc)}, status=400)
                return
            self._send_json(res)
            return

        if path == "/api/v1/locks/reserve":
            try:
                lock = db.create_lock(
                    character_id=body["character_id"],
                    brand_name=body["brand_name"],
                    brand_id=body.get("brand_id") or re.sub(r"[^a-z0-9]+", "-", body["brand_name"].lower()).strip("-"),
                    category=body["category"],
                    market=body["market"],
                    quarter=body.get("quarter") or DEFAULT_QUARTER,
                    status="reserved",
                    payment_method=body.get("payment_method") or "invoice",
                    is_demo=False,
                )
            except LockConflictError as exc:
                self._send_json({"error": str(exc), "code": "LOCK_CONFLICT"}, status=409)
                return
            except (KeyError, ValueError) as exc:
                self._send_json({"error": str(exc)}, status=400)
                return
            self._send_json({"lock": lock}, status=201)
            return

        m_confirm = re.match(r"^/api/v1/locks/([A-Za-z0-9_-]+)/confirm$", path)
        if m_confirm:
            try:
                lock = db.confirm_lock(m_confirm.group(1), payment_ref=body.get("payment_ref"))
            except KeyError as exc:
                self._send_json({"error": str(exc)}, status=404)
                return
            self._send_json({"lock": lock})
            return

        if path == "/api/v1/creatives/pair":
            key_rec = self._extract_api_key()
            try:
                pair = db.generate_creative_pair(body, api_key_id=key_rec["id"] if key_rec else None)
            except ValueError as exc:
                self._send_json({"error": str(exc)}, status=400)
                return
            self._send_json(pair, status=201)
            return

        m_verify = re.match(r"^/api/v1/holdouts/([A-Za-z0-9_-]+)/verify$", path)
        if m_verify:
            if not self._can_verify():
                self._send_json({"error": "Only Kirdaar's admin token (X-Admin-Token header) can verify a report."}, status=403)
                return
            rep = db.verify_holdout_report(m_verify.group(1))
            if not rep:
                self._send_json({"error": "Report not found (or it is a sample)."}, status=404)
                return
            self._send_json({"report": rep}, status=200)
            return

        if path == "/api/v1/holdouts/report":
            try:
                report = db.record_holdout_report(body, verified=self._can_verify())
            except ValueError as exc:
                self._send_json({"error": str(exc)}, status=400)
                return
            self._send_json({"report": report, "report_url": report["report_url"], "og_card_url": report["og_card_url"]}, status=201)
            return

        if path == "/api/v1/keys":
            try:
                key_obj = db.create_api_key(body.get("org_name", ""), body.get("email", ""))
            except ValueError as exc:
                self._send_json({"error": str(exc)}, status=400)
                return
            self._send_json(key_obj, status=201)
            return

        self._send_json({"error": f"Not found: {path}"}, status=404)


def run_server(host: str = "127.0.0.1", port: int = 8787, db_path: str = "kirdaar.db") -> None:
    base_url = os.environ.get("KIRDAAR_BASE_URL", f"http://{host}:{port}")
    db = KirdaarDB(db_path=db_path, seed_demo=True, base_url=base_url)
    srv = KirdaarHTTPServer((host, port), db=db)
    print(f"Kirdaar Studio API + MCP server listening on http://{host}:{port}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
        db.close()


if __name__ == "__main__":
    run_server(
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8787")),
        db_path=os.environ.get("KIRDAAR_DB_PATH", str(ROOT_DIR / "kirdaar.db")),
    )
