"""OpenAPI 3.1.0, llms.txt, MCP Registry server.json, and n8n workflow generators for Kirdaar Studio."""
from __future__ import annotations

from typing import Any, Dict


def build_openapi_spec(base_url: str = "https://kirdaar-studio.netlify.app") -> Dict[str, Any]:
    root = base_url.rstrip("/")
    return {
        "openapi": "3.1.0",
        "info": {
            "title": "Kirdaar Studio Creative & Holdout API",
            "version": "2026.1.0",
            "description": (
                "Agent-ready creative supply, Category Exclusivity Locks, and verified Legend vs. Control "
                "holdout attribution for autonomous media-buying platforms (Converge/Hudson, Meta Advantage+) "
                "and AI performance agencies."
            ),
        },
        "servers": [{"url": root, "description": "Production"}],
        "paths": {
            "/api/v1/characters": {
                "get": {
                    "operationId": "kirdaarListCharacters",
                    "summary": "List Kirdaar legends with live lock status and Character Index stats",
                    "parameters": [
                        {"name": "category", "in": "query", "schema": {"type": "string"}},
                        {"name": "market", "in": "query", "schema": {"type": "string"}},
                        {"name": "language", "in": "query", "schema": {"type": "string", "enum": ["en", "hi", "hinglish"]}},
                        {"name": "available_only", "in": "query", "schema": {"type": "boolean"}},
                        {"name": "quarter", "in": "query", "schema": {"type": "string", "default": "Q1 2027"}},
                    ],
                    "responses": {"200": {"description": "Filtered list of characters with lock and index stats"}},
                }
            },
            "/api/v1/locks/check": {
                "post": {
                    "operationId": "kirdaarCheckLock",
                    "summary": "Check Category Exclusivity Lock availability for character x category x market x quarter",
                    "requestBody": {
                        "required": True,
                        "content": {
                            "application/json": {
                                "schema": {
                                    "type": "object",
                                    "required": ["character_id", "category", "market", "quarter"],
                                    "properties": {
                                        "character_id": {"type": "string"},
                                        "category": {"type": "string"},
                                        "market": {"type": "string"},
                                        "quarter": {"type": "string"},
                                    },
                                }
                            }
                        },
                    },
                    "responses": {"200": {"description": "Real-time availability, price_inr (50000), and reservation URL"}},
                }
            },
            "/api/v1/locks/reserve": {
                "post": {
                    "operationId": "kirdaarReserveLock",
                    "summary": "Reserve a unique Category Exclusivity Lock slot",
                    "responses": {
                        "201": {"description": "Lock reserved with verifiable certificate URL"},
                        "409": {"description": "Slot already reserved or active"},
                    },
                }
            },
            "/api/v1/creatives/pair": {
                "post": {
                    "operationId": "kirdaarGeneratePair",
                    "summary": "Generate matched Legend Reel + Plain Control Reel with Meta ad payloads, UTMs, render job, and ASCI compliance",
                    "requestBody": {
                        "required": True,
                        "content": {
                            "application/json": {
                                "schema": {
                                    "type": "object",
                                    "required": ["product_url", "brand", "character_id"],
                                    "properties": {
                                        "product_url": {"type": "string", "format": "uri"},
                                        "brand": {"type": "string"},
                                        "offer": {"type": "string"},
                                        "character_id": {"type": "string"},
                                        "language": {"type": "string", "enum": ["en", "hi", "hinglish"], "default": "en"},
                                        "format": {"type": "string", "default": "reel_9x16"},
                                        "webhook_url": {"type": "string", "format": "uri"},
                                        "fatigue_context": {"type": "object"},
                                    },
                                }
                            }
                        },
                    },
                    "responses": {"201": {"description": "Matched creative pair, Meta ad payloads, tracking links, and render job"}},
                }
            },
            "/api/v1/creatives/jobs/{pair_id}": {
                "get": {
                    "operationId": "kirdaarGetCreativeJob",
                    "summary": "Read the job for a generated pair: status spec_ready (terminal; render the reels at studio_render_url), Meta payloads and tracking URLs",
                    "parameters": [
                        {"name": "pair_id", "in": "path", "required": True, "schema": {"type": "string"}}
                    ],
                    "responses": {
                        "200": {"description": "Pair payload with render_job.status = spec_ready, terminal = true, requires_studio_render = true"},
                        "404": {"description": "Creative pair not found"},
                    },
                }
            },
            "/api/v1/holdouts/report": {
                "post": {
                    "operationId": "kirdaarReportHoldout",
                    "summary": "Report Meta/ad-account holdout results for character vs. control arms and update the Character Index",
                    "responses": {"201": {"description": "Evaluated holdout report (verification: brand_reported unless sent with Kirdaar's X-Admin-Token), shareable report URL, and 1200x630 OG card URL"}},
                }
            },
            "/api/v1/holdouts/{report_id}/verify": {
                "post": {
                    "operationId": "kirdaarVerifyHoldout",
                    "summary": "Kirdaar only: mark a brand-reported holdout as checked so it counts toward Verified Live Spend (X-Admin-Token header)",
                    "parameters": [{"name": "report_id", "in": "path", "required": True, "schema": {"type": "string"}}],
                    "responses": {"200": {"description": "Report now verified"}, "403": {"description": "Missing or wrong admin token"}, "404": {"description": "No such report"}},
                }
            },
            "/api/v1/index": {
                "get": {
                    "operationId": "kirdaarGetCharacterIndex",
                    "summary": "Fetch server-side aggregated Character Index (separating Verified Live Spend from Sample/Seeded)",
                    "parameters": [
                        {"name": "category", "in": "query", "schema": {"type": "string"}},
                        {"name": "market", "in": "query", "schema": {"type": "string"}},
                    ],
                    "responses": {"200": {"description": "Aggregated holdout performance table"}},
                }
            },
            "/mcp": {
                "post": {
                    "operationId": "kirdaarMcpJsonRpc",
                    "summary": "Model Context Protocol (MCP) JSON-RPC 2.0 Streamable HTTP endpoint",
                    "responses": {"200": {"description": "MCP JSON-RPC response"}},
                }
            },
        },
    }


def build_mcp_registry_manifest(base_url: str = "https://kirdaar-studio.netlify.app") -> Dict[str, Any]:
    root = base_url.rstrip("/")
    return {
        "$schema": "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
        "name": "io.github.f2012493/kirdaar-mcp",
        "title": "Kirdaar Studio: character ads, tested against plain ones",
        "description": "Cast loved characters in ad reels, check category locks, and prove lift against a plain control.",
        "repository": {"url": "https://github.com/f2012493/kirdaar", "source": "github"},
        "version": "1.0.1",
        "icons": [{"src": f"{root}/icon-512.png", "mimeType": "image/png", "sizes": ["512x512"]}],
        "websiteUrl": f"{root}/#agents",
        "remotes": [{"type": "streamable-http", "url": f"{root}/mcp"}],
    }


def build_llms_txt(base_url: str = "https://kirdaar-studio.netlify.app") -> str:
    root = base_url.rstrip("/")
    return (
        "# Kirdaar\n\n"
        "> Kirdaar is an ad studio for brands and creators. Pick a well-loved character, describe your product, "
        "and Kirdaar makes a short video ad with that character, ready for Instagram and YouTube. Each character ad "
        "can run against a matched plain control ad, so a brand sees whether the character beat its usual creative.\n\n"
        "## How it works\n"
        "- Choose a character audiences already love, such as Sherlock Holmes, Count Dracula or Sun Wukong.\n"
        "- Write a short brief about your product. Kirdaar drafts a storyboard you can edit before anything is made.\n"
        "- Each video is rendered on request and paid per render from a prepaid rupee wallet; prices are shown in rupees "
        "before you approve a render, with GST added on top.\n"
        "- A Category Exclusivity Lock keeps one brand per character, category, market and quarter.\n"
        "- Every video is labelled as made with AI.\n\n"
        "## Pages\n"
        f"- Studio: {root}/\n"
        f"- Kirdaar Play, free browser games: {root}/play\n"
        f"- Terms: {root}/terms\n\n"
        "## For agents and media-buying platforms\n"
        "Matched-control holdout proof for autonomous media buyers (Converge/Hudson, Meta Advantage+, Triple Whale) "
        "and AI performance agencies.\n\n"
        "## Core Endpoints\n"
        f"- MCP Server (Streamable HTTP JSON-RPC 2.0): {root}/mcp\n"
        f"- OpenAPI 3.1 Spec: {root}/openapi.json\n"
        f"- Official MCP Registry Manifest: {root}/server.json\n"
        f"- Character Catalog & Live Availability: GET {root}/api/v1/characters\n"
        f"- Category Exclusivity Lock Check: POST {root}/api/v1/locks/check\n"
        f"- Generate Legend + Matched Control Pair: POST {root}/api/v1/creatives/pair\n"
        f"- Pair Job & Meta Ad Payloads: GET {root}/api/v1/creatives/jobs/{{pair_id}} (status spec_ready is terminal; reels are rendered in the studio)\n"
        f"- Report Holdout Results & Generate Lift Card: POST {root}/api/v1/holdouts/report\n"
        f"- Live Character Index: GET {root}/api/v1/index\n"
        f"- Converge + Kirdaar n8n Workflow JSON: {root}/workflows/converge-kirdaar-n8n.json\n\n"
        "## Pricing\n"
        "- Free test: INR 0. 2 character reels and 1 plain reel to test against (no card needed).\n"
        "- The studio: INR 500 a render (nothing for a failed shot).\n"
        "- Category Exclusivity Lock: INR 50,000/quarter per character x category x market.\n"
    )


def build_n8n_workflow(base_url: str = "https://kirdaar-studio.netlify.app") -> Dict[str, Any]:
    root = base_url.rstrip("/")
    return {
        "name": "Converge Fatigue Alert -> Kirdaar Legend + Control Holdout Refresh",
        "nodes": [
            {
                "id": "1",
                "name": "Fatigue Webhook (Converge / Meta Alert)",
                "type": "n8n-nodes-base.webhook",
                "typeVersion": 2,
                "position": [220, 300],
                "parameters": {"httpMethod": "POST", "path": "kirdaar-fatigue-trigger", "responseMode": "lastNode"},
            },
            {
                "id": "2",
                "name": "Kirdaar: List Unlocked Characters",
                "type": "n8n-nodes-base.httpRequest",
                "typeVersion": 4.2,
                "position": [480, 300],
                "parameters": {
                    "method": "GET",
                    "url": f"{root}/api/v1/characters",
                    "sendQuery": True,
                    "queryParameters": {
                        "parameters": [
                            {"name": "category", "value": "={{$json.body.category || 'Food & beverage'}}"},
                            {"name": "market", "value": "={{$json.body.market || 'India'}}"},
                            {"name": "language", "value": "={{$json.body.language || 'en'}}"},
                            {"name": "available_only", "value": "true"},
                        ]
                    },
                },
            },
            {
                "id": "3",
                "name": "Kirdaar: Generate Legend + Control Pair",
                "type": "n8n-nodes-base.httpRequest",
                "typeVersion": 4.2,
                "position": [760, 300],
                "parameters": {
                    "method": "POST",
                    "url": f"{root}/api/v1/creatives/pair",
                    "sendBody": True,
                    "specifyBody": "json",
                    "jsonBody": "={{ JSON.stringify({ product_url: $('Fatigue Webhook (Converge / Meta Alert)').item.json.body.product_url, brand: $('Fatigue Webhook (Converge / Meta Alert)').item.json.body.brand, offer: $('Fatigue Webhook (Converge / Meta Alert)').item.json.body.offer || 'Try it today', character_id: $json.characters[0].id, language: $('Fatigue Webhook (Converge / Meta Alert)').item.json.body.language || 'en', format: 'reel_9x16', fatigue_context: $('Fatigue Webhook (Converge / Meta Alert)').item.json.body.fatigue_context || { trigger: 'cpa_spike' } }) }}",
                },
            },
            {
                "id": "4",
                "name": "Kirdaar: Poll Render Job & Meta Payloads",
                "type": "n8n-nodes-base.httpRequest",
                "typeVersion": 4.2,
                "position": [1040, 300],
                "parameters": {"method": "GET", "url": "={{$json.render_job.status_url}}"},
            },
        ],
        "connections": {
            "Fatigue Webhook (Converge / Meta Alert)": {"main": [[{"node": "Kirdaar: List Unlocked Characters", "type": "main", "index": 0}]]},
            "Kirdaar: List Unlocked Characters": {"main": [[{"node": "Kirdaar: Generate Legend + Control Pair", "type": "main", "index": 0}]]},
            "Kirdaar: Generate Legend + Control Pair": {"main": [[{"node": "Kirdaar: Poll Render Job & Meta Payloads", "type": "main", "index": 0}]]},
        },
        "settings": {"executionOrder": "v1"},
    }
