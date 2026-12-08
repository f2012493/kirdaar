"""Model Context Protocol (MCP) JSON-RPC 2.0 Server for Kirdaar Studio."""
from __future__ import annotations

import json
from typing import Any, Dict, List

from .characters import DEFAULT_QUARTER
from .db import KirdaarDB

MCP_PROTOCOL_VERSION = "2025-03-26"

MCP_TOOLS: List[Dict[str, Any]] = [
    {
        "name": "kirdaar_list_characters",
        "title": "List Kirdaar Characters",
        "description": "List Kirdaar legends filterable by category, market, language, and live lock availability. Returns character specs, bestFor categories, live lock status, and Character Index stats.",
        "annotations": {
            "title": "List Kirdaar Characters",
            "readOnlyHint": True,
            "destructiveHint": False,
            "idempotentHint": True,
            "openWorldHint": False,
        },
        "inputSchema": {
            "type": "object",
            "properties": {
                "category": {"type": "string", "description": "Product category, e.g. 'Food & beverage', 'Fintech & payments', 'Edtech'."},
                "market": {"type": "string", "description": "Target market, e.g. 'India', 'United States', 'United Kingdom', 'Southeast Asia'."},
                "language": {"type": "string", "enum": ["en", "hi", "hinglish"], "description": "Creative language."},
                "available_only": {"type": "boolean", "default": False, "description": "Only return characters unlocked in the requested category & market."},
                "quarter": {"type": "string", "default": DEFAULT_QUARTER, "description": "Quarter window, e.g. 'Q1 2027'."},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "kirdaar_check_lock",
        "title": "Check Category Exclusivity Lock",
        "description": "Check real-time Category Exclusivity Lock availability for a (character_id, category, market, quarter) cell and return pricing + reservation link.",
        "annotations": {
            "title": "Check Category Exclusivity Lock",
            "readOnlyHint": True,
            "destructiveHint": False,
            "idempotentHint": True,
            "openWorldHint": False,
        },
        "inputSchema": {
            "type": "object",
            "required": ["character_id", "category", "market", "quarter"],
            "properties": {
                "character_id": {"type": "string", "description": "Character ID, e.g. 'birbal', 'tenali', 'sherlock'."},
                "category": {"type": "string", "description": "Category name, e.g. 'Fintech & payments'."},
                "market": {"type": "string", "description": "Market name, e.g. 'India'."},
                "quarter": {"type": "string", "description": "Quarter string, e.g. 'Q1 2027'."},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "kirdaar_generate_pair",
        "title": "Generate Legend & Control Creative Pair",
        "description": "Generate 1 Kirdaar Character Reel + 1 Matched No-Character Control Reel (identical offer, format, CTA, length) with unique first-party tracking/UTM links, Meta ad-ready payloads, a render job that returns status spec_ready (reels are rendered in the studio), and ASCI AI-ad compliance metadata.",
        "annotations": {
            "title": "Generate Legend & Control Creative Pair",
            "readOnlyHint": False,
            "destructiveHint": False,
            "idempotentHint": False,
            "openWorldHint": False,
        },
        "inputSchema": {
            "type": "object",
            "required": ["product_url", "brand", "character_id"],
            "properties": {
                "product_url": {"type": "string", "format": "uri"},
                "brand": {"type": "string"},
                "offer": {"type": "string", "default": ""},
                "character_id": {"type": "string"},
                "language": {"type": "string", "enum": ["en", "hi", "hinglish"], "default": "en"},
                "format": {"type": "string", "default": "reel_9x16"},
                "webhook_url": {"type": "string", "format": "uri", "description": "Optional callback URL, stored with the pair. Not called yet: automated MP4 rendering is not live, so jobs end at status spec_ready."},
                "fatigue_context": {
                    "type": "object",
                    "description": "Optional signal from autonomous media buyer (e.g. Converge/Hudson CPA spike or frequency cap).",
                    "additionalProperties": True,
                },
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "kirdaar_report_holdout",
        "title": "Report Holdout Lift Metrics",
        "description": "Ingest real ad-account metrics for both character and control arms, validate minimum spend/conversion thresholds, update the server-side Character Index, and return a shareable Lift Report URL.",
        "annotations": {
            "title": "Report Holdout Lift Metrics",
            "readOnlyHint": False,
            "destructiveHint": False,
            "idempotentHint": False,
            "openWorldHint": False,
        },
        "inputSchema": {
            "type": "object",
            "required": ["character_id", "category", "character", "control"],
            "properties": {
                "pair_id": {"type": "string"},
                "character_id": {"type": "string"},
                "brand_name": {"type": "string"},
                "category": {"type": "string"},
                "market": {"type": "string", "default": "India"},
                "platform": {"type": "string", "default": "Meta"},
                "character": {
                    "type": "object",
                    "required": ["spend", "impressions", "hook_rate_3s", "ctr", "conversions"],
                    "properties": {
                        "spend": {"type": "number", "minimum": 0},
                        "impressions": {"type": "integer", "minimum": 0},
                        "hook_rate_3s": {"type": "number", "minimum": 0, "maximum": 1},
                        "ctr": {"type": "number", "minimum": 0, "maximum": 1},
                        "conversions": {"type": "integer", "minimum": 0},
                        "cpa": {"type": "number", "minimum": 0},
                    },
                },
                "control": {
                    "type": "object",
                    "required": ["spend", "impressions", "hook_rate_3s", "ctr", "conversions"],
                    "properties": {
                        "spend": {"type": "number", "minimum": 0},
                        "impressions": {"type": "integer", "minimum": 0},
                        "hook_rate_3s": {"type": "number", "minimum": 0, "maximum": 1},
                        "ctr": {"type": "number", "minimum": 0, "maximum": 1},
                        "conversions": {"type": "integer", "minimum": 0},
                        "cpa": {"type": "number", "minimum": 0},
                    },
                },
            },
            "additionalProperties": False,
        },
    },
]


def handle_mcp_request(db: KirdaarDB, request: Dict[str, Any]) -> Dict[str, Any]:
    """Process a single MCP JSON-RPC 2.0 request."""
    req_id = request.get("id")
    method = request.get("method")
    params = request.get("params") or {}

    if request.get("jsonrpc") != "2.0" or not method:
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32600, "message": "Invalid JSON-RPC 2.0 request."},
        }

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "kirdaar-studio-mcp", "version": "1.0.0"},
            },
        }

    if method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"tools": MCP_TOOLS},
        }

    if method == "tools/call":
        tool_name = params.get("name")
        args = params.get("arguments") or {}
        try:
            if tool_name == "kirdaar_list_characters":
                out = {
                    "characters": db.query_characters(
                        category=args.get("category"),
                        market=args.get("market"),
                        language=args.get("language"),
                        available_only=bool(args.get("available_only", False)),
                        quarter=args.get("quarter") or DEFAULT_QUARTER,
                    )
                }
            elif tool_name == "kirdaar_check_lock":
                out = db.check_lock(
                    character_id=args["character_id"],
                    category=args["category"],
                    market=args["market"],
                    quarter=args.get("quarter") or DEFAULT_QUARTER,
                )
            elif tool_name == "kirdaar_generate_pair":
                out = db.generate_creative_pair(args)
            elif tool_name == "kirdaar_report_holdout":
                out = db.record_holdout_report(args)
            else:
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32601, "message": f"Unknown tool: {tool_name}"},
                }
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(out, ensure_ascii=False)}],
                    "structuredContent": out,
                    "isError": False,
                },
            }
        except (KeyError, ValueError) as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": str(exc)}],
                    "isError": True,
                },
            }

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }
