#!/usr/bin/env python3
"""Replay the worked oversell example: 10 units on hand, two concurrent orders of 7 units."""

from __future__ import annotations

import argparse
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

_OPENER = build_opener(ProxyHandler({}))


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
    parser = argparse.ArgumentParser(description="Replay 10-unit, two-orders-of-7 oversell demo.")
    parser.add_argument("--base-url", default="http://localhost:8000", help="API base URL")
    args = parser.parse_args()

    suffix = int(time.time())
    sku = f"DEMO-{suffix}"
    print(f"1. Creating product {sku}...")
    status, product = api_call(
        args.base_url,
        "POST",
        "/products",
        {"sku": sku, "name": "Demo Precision Valve", "reorder_level": 2},
    )
    assert status == 201, f"Product creation failed: {status} {product}"

    print("2. Recording stock receipt of +10 units...")
    status, receipt = api_call(
        args.base_url,
        "POST",
        "/stock/receipts",
        {"product_id": product["id"], "quantity": 10, "note": "Oversell demo seed"},
    )
    assert status == 201, f"Receipt failed: {status} {receipt}"
    print(f"   Stock on hand: {receipt['product']['quantity_on_hand']}")

    print("3. Creating two draft orders of 7 units each...")
    _, order1 = api_call(
        args.base_url,
        "POST",
        "/orders",
        {"customer_ref": "DEMO-CUST-1", "items": [{"product_id": product["id"], "quantity": 7}]},
    )
    _, order2 = api_call(
        args.base_url,
        "POST",
        "/orders",
        {"customer_ref": "DEMO-CUST-2", "items": [{"product_id": product["id"], "quantity": 7}]},
    )

    print("4. Confirming both orders concurrently...")
    with ThreadPoolExecutor(max_workers=2) as pool:
        res1, res2 = list(
            pool.map(
                lambda oid: api_call(args.base_url, "POST", f"/orders/{oid}/confirm"),
                [order1["id"], order2["id"]],
            )
        )

    for idx, (code, body) in enumerate([res1, res2], start=1):
        print(f"   Order #{idx} confirm -> HTTP {code}: {json.dumps(body)}")

    codes = sorted([res1[0], res2[0]])
    assert codes == [200, 409], f"Expected [200, 409], got {codes}"

    _, final_product = api_call(args.base_url, "GET", f"/products/{product['id']}")
    print(f"5. Final quantity_on_hand for {sku}: {final_product['quantity_on_hand']} (expected 3)")
    assert final_product["quantity_on_hand"] == 3
    print("Demo passed: atomic locking prevented overselling.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
