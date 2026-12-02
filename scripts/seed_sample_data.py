#!/usr/bin/env python3
"""Seed realistic sample products, stock receipts, and sample orders via the API."""

from __future__ import annotations

import argparse
import json
import sys
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

_OPENER = build_opener(ProxyHandler({}))

SAMPLE_PRODUCTS = [
    {
        "sku": "VALVE-101",
        "name": "Precision Brass Valve 1/2in",
        "reorder_level": 5,
        "initial_stock": 10,
        "note": "PO-2026-1001 (Ideal for 10-unit oversell test)",
    },
    {
        "sku": "BOLT-M8",
        "name": "Stainless Hex Bolt M8x30 (Box)",
        "reorder_level": 20,
        "initial_stock": 85,
        "note": "PO-2026-1002",
    },
    {
        "sku": "SERVO-400",
        "name": "Brushless Servo Motor 400W",
        "reorder_level": 5,
        "initial_stock": 4,
        "note": "PO-2026-1003 (Low stock)",
    },
    {
        "sku": "SENSOR-IR",
        "name": "Optical Proximity Sensor",
        "reorder_level": 10,
        "initial_stock": 32,
        "note": "PO-2026-1004",
    },
    {
        "sku": "GASKET-VIT",
        "name": "Viton O-Ring Gasket Pack",
        "reorder_level": 15,
        "initial_stock": 12,
        "note": "PO-2026-1005 (Low stock)",
    },
    {
        "sku": "PLC-CTRL",
        "name": "Industrial PLC Controller Unit",
        "reorder_level": 3,
        "initial_stock": 0,
        "note": "",
    },
    {
        "sku": "CABLE-CAT6",
        "name": "Shielded Ethernet Cable 5m",
        "reorder_level": 10,
        "initial_stock": 45,
        "note": "PO-2026-1006",
    },
    {
        "sku": "BEARING-6204",
        "name": "Sealed Ball Bearing 6204-2RS",
        "reorder_level": 12,
        "initial_stock": 28,
        "note": "PO-2026-1007",
    },
]


def api_call(base_url: str, method: str, path: str, payload: dict | None = None) -> tuple[int, dict]:
    url = f"{base_url.rstrip('/')}/api{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"}
    req = Request(url, data=data, headers=headers, method=method)
    try:
        with _OPENER.open(req, timeout=10) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            return err.code, json.loads(raw)
        except json.JSONDecodeError:
            return err.code, {"code": "HTTP_ERROR", "message": raw or str(err)}


def main() -> int:
    parser = argparse.ArgumentParser(description="Seed sample products and stock into StockFlow Ops.")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000", help="Backend API base URL")
    args = parser.parse_args()

    status, existing = api_call(args.base_url, "GET", "/products?page=1&page_size=100")
    if status != 200:
        print(f"Failed to query products: HTTP {status} {existing}")
        return 1

    by_sku = {p["sku"].upper(): p for p in existing["items"]}
    created_products: dict[str, dict] = dict(by_sku)

    for item in SAMPLE_PRODUCTS:
        sku = item["sku"]
        if sku.upper() in by_sku:
            print(f"[skip] {sku} already exists (on hand: {by_sku[sku.upper()]['quantity_on_hand']})")
            continue

        code, prod = api_call(
            args.base_url,
            "POST",
            "/products",
            {"sku": sku, "name": item["name"], "reorder_level": item["reorder_level"]},
        )
        if code != 201:
            print(f"[error] Creating {sku}: HTTP {code} {prod}")
            return 1
        created_products[sku.upper()] = prod
        print(f"[created] {sku} — {item['name']}")

        if item["initial_stock"] > 0:
            rcode, rec = api_call(
                args.base_url,
                "POST",
                "/stock/receipts",
                {
                    "product_id": prod["id"],
                    "quantity": item["initial_stock"],
                    "note": item["note"] or "Initial seed stock",
                },
            )
            if rcode != 201:
                print(f"[error] Receiving stock for {sku}: HTTP {rcode} {rec}")
                return 1
            created_products[sku.upper()] = rec["product"]
            print(f"  + received {item['initial_stock']} units (on hand: {rec['product']['quantity_on_hand']})")

    # Seed one confirmed and one draft order if no orders exist yet
    _, existing_orders = api_call(args.base_url, "GET", "/orders?page=1&page_size=10")
    if existing_orders.get("total", 0) == 0:
        bolt = created_products.get("BOLT-M8")
        sensor = created_products.get("SENSOR-IR")
        valve = created_products.get("VALVE-101")
        if bolt and sensor:
            _, o1 = api_call(
                args.base_url,
                "POST",
                "/orders",
                {
                    "customer_ref": "ACME-MFG-101",
                    "items": [
                        {"product_id": bolt["id"], "quantity": 10},
                        {"product_id": sensor["id"], "quantity": 4},
                    ],
                },
            )
            api_call(args.base_url, "POST", f"/orders/{o1['id']}/confirm")
            print(f"[order] Created & confirmed Order #{o1['id']} (ACME-MFG-101)")
        if valve and bolt:
            _, o2 = api_call(
                args.base_url,
                "POST",
                "/orders",
                {
                    "customer_ref": "NORTHSTAR-204",
                    "items": [
                        {"product_id": valve["id"], "quantity": 7},
                        {"product_id": bolt["id"], "quantity": 5},
                    ],
                },
            )
            print(f"[order] Created draft Order #{o2['id']} (NORTHSTAR-204)")

    print("Sample inventory seeded successfully.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
