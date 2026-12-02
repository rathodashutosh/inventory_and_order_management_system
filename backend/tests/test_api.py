from fastapi.testclient import TestClient


def _create_product(
    client: TestClient, sku: str, name: str, reorder_level: int = 0
) -> dict:
    resp = client.post(
        "/api/products",
        json={"sku": sku, "name": name, "reorder_level": reorder_level},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _receive_stock(
    client: TestClient, product_id: int, quantity: int, note: str | None = None
) -> dict:
    resp = client.post(
        "/api/stock/receipts",
        json={"product_id": product_id, "quantity": quantity, "note": note},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_health_and_request_id_header(client: TestClient) -> None:
    resp = client.get("/api/health", headers={"X-Request-ID": "req-test-123"})
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok", "database": "ok"}
    assert resp.headers["X-Request-ID"] == "req-test-123"


def test_product_crud_sku_conflict_and_filters(client: TestClient) -> None:
    p1 = _create_product(client, "SKU-100", "Steel Bolt", reorder_level=5)
    assert p1["quantity_on_hand"] == 0
    assert p1["is_low_stock"] is True

    # Case-insensitive duplicate SKU conflict
    dup = client.post(
        "/api/products",
        json={"sku": "sku-100", "name": "Duplicate Bolt", "reorder_level": 1},
    )
    assert dup.status_code == 409
    body = dup.json()
    assert body["code"] == "SKU_ALREADY_EXISTS"
    assert isinstance(body["details"], list)

    p2 = _create_product(client, "SKU-200", "Copper Washer", reorder_level=2)
    _receive_stock(client, p2["id"], 10, note="Initial pallet")

    # Cannot edit quantity_on_hand via PATCH
    bad_patch = client.patch(
        f"/api/products/{p2['id']}",
        json={"quantity_on_hand": 999},
    )
    assert bad_patch.status_code == 422
    assert bad_patch.json()["code"] == "VALIDATION_ERROR"

    # Valid PATCH updates name and reorder_level
    patched = client.patch(
        f"/api/products/{p1['id']}",
        json={"name": "Stainless Bolt", "reorder_level": 8},
    )
    assert patched.status_code == 200
    assert patched.json()["name"] == "Stainless Bolt"
    assert patched.json()["reorder_level"] == 8
    assert patched.json()["version"] == 1

    # Search and low_stock filter
    search_res = client.get("/api/products", params={"q": "washer"}).json()
    assert search_res["total"] == 1
    assert search_res["items"][0]["sku"] == "SKU-200"

    low_res = client.get("/api/products", params={"low_stock": True}).json()
    assert low_res["total"] == 1
    assert low_res["items"][0]["sku"] == "SKU-100"


def test_stock_receipts_and_movements_history(client: TestClient) -> None:
    p = _create_product(client, "SKU-REC-1", "Valve", reorder_level=3)
    rec1 = _receive_stock(client, p["id"], 12, note="PO-101")
    assert rec1["product"]["quantity_on_hand"] == 12
    assert rec1["movement"]["change_qty"] == 12
    assert rec1["movement"]["reason"] == "receipt"
    assert rec1["movement"]["note"] == "PO-101"

    rec2 = _receive_stock(client, p["id"], 8, note="PO-102")
    assert rec2["product"]["quantity_on_hand"] == 20

    # Product movements endpoint
    prod_movs = client.get(f"/api/products/{p['id']}/movements").json()
    assert prod_movs["total"] == 2
    assert sum(m["change_qty"] for m in prod_movs["items"]) == 20

    # Global movements endpoint with reason filter
    all_movs = client.get(
        "/api/movements", params={"product_id": p["id"], "reason": "receipt"}
    ).json()
    assert all_movs["total"] == 2

    # Invalid receipt quantity
    bad = client.post(
        "/api/stock/receipts",
        json={"product_id": p["id"], "quantity": 0},
    )
    assert bad.status_code == 422
    assert bad.json()["code"] == "VALIDATION_ERROR"


def test_order_lifecycle_confirm_idempotency_and_oversell_rollback(client: TestClient) -> None:
    p1 = _create_product(client, "SKU-A", "Sensor A", reorder_level=2)
    p2 = _create_product(client, "SKU-B", "Sensor B", reorder_level=2)
    _receive_stock(client, p1["id"], 10, note="Seed A")
    _receive_stock(client, p2["id"], 4, note="Seed B")

    # Create draft order with duplicate product lines -> merged automatically
    order_resp = client.post(
        "/api/orders",
        headers={"Idempotency-Key": "create-order-key-1"},
        json={
            "customer_ref": "ACME-001",
            "items": [
                {"product_id": p1["id"], "quantity": 3},
                {"product_id": p1["id"], "quantity": 4},
                {"product_id": p2["id"], "quantity": 6},
            ],
        },
    )
    assert order_resp.status_code == 201
    order = order_resp.json()
    assert order["status"] == "draft"
    assert len(order["items"]) == 2
    assert order["items"][0]["quantity"] == 7
    assert order["items"][1]["quantity"] == 6
    assert order["items"][1]["shortage"] == 2

    # Idempotency-Key replay with same payload returns same order
    replay = client.post(
        "/api/orders",
        headers={"Idempotency-Key": "create-order-key-1"},
        json={
            "customer_ref": "ACME-001",
            "items": [
                {"product_id": p1["id"], "quantity": 7},
                {"product_id": p2["id"], "quantity": 6},
            ],
        },
    )
    assert replay.status_code == 201
    assert replay.json()["id"] == order["id"]

    # Idempotency-Key reuse with different payload returns 409
    conflict_idem = client.post(
        "/api/orders",
        headers={"Idempotency-Key": "create-order-key-1"},
        json={
            "customer_ref": "ACME-002",
            "items": [{"product_id": p1["id"], "quantity": 1}],
        },
    )
    assert conflict_idem.status_code == 409
    assert conflict_idem.json()["code"] == "IDEMPOTENCY_CONFLICT"

    # Attempt to confirm when p2 is short -> 409 INSUFFICIENT_STOCK and NO deduction on p1!
    fail_confirm = client.post(f"/api/orders/{order['id']}/confirm")
    assert fail_confirm.status_code == 409
    fail_body = fail_confirm.json()
    assert fail_body["code"] == "INSUFFICIENT_STOCK"
    assert len(fail_body["details"]) == 1
    assert fail_body["details"][0]["product_id"] == p2["id"]
    assert fail_body["details"][0]["requested"] == 6
    assert fail_body["details"][0]["available"] == 4
    assert fail_body["details"][0]["shortage"] == 2

    # Verify p1 and p2 were untouched
    assert client.get(f"/api/products/{p1['id']}").json()["quantity_on_hand"] == 10
    assert client.get(f"/api/products/{p2['id']}").json()["quantity_on_hand"] == 4

    # Replace items on draft so p2 fits available stock
    replaced = client.put(
        f"/api/orders/{order['id']}/items",
        json={
            "items": [
                {"product_id": p1["id"], "quantity": 7},
                {"product_id": p2["id"], "quantity": 3},
            ]
        },
    )
    assert replaced.status_code == 200
    assert replaced.json()["items"][1]["shortage"] == 0

    # Confirm succeeds atomically
    confirmed = client.post(f"/api/orders/{order['id']}/confirm")
    assert confirmed.status_code == 200
    confirmed_data = confirmed.json()
    assert confirmed_data["status"] == "confirmed"
    assert confirmed_data["confirmed_at"] is not None

    # Confirm again -> idempotent success, no double deduction
    confirmed_again = client.post(f"/api/orders/{order['id']}/confirm")
    assert confirmed_again.status_code == 200
    assert confirmed_again.json()["status"] == "confirmed"

    assert client.get(f"/api/products/{p1['id']}").json()["quantity_on_hand"] == 3
    assert client.get(f"/api/products/{p2['id']}").json()["quantity_on_hand"] == 1

    # Cannot modify or cancel confirmed order
    edit_after = client.put(
        f"/api/orders/{order['id']}/items",
        json={"items": [{"product_id": p1["id"], "quantity": 1}]},
    )
    assert edit_after.status_code == 409
    assert edit_after.json()["code"] == "ORDER_NOT_DRAFT"

    cancel_after = client.post(f"/api/orders/{order['id']}/cancel")
    assert cancel_after.status_code == 409
    assert cancel_after.json()["code"] == "ORDER_ALREADY_CONFIRMED"

    # Deduction movements link to order_id
    movs = client.get("/api/movements", params={"reason": "order_deduction"}).json()
    assert movs["total"] == 2
    assert all(m["order_id"] == order["id"] for m in movs["items"])
    assert all(m["order_customer_ref"] == "ACME-001" for m in movs["items"])


def test_cancel_draft_order_and_dashboard_summary(client: TestClient) -> None:
    p = _create_product(client, "SKU-D1", "Cable", reorder_level=10)
    _receive_stock(client, p["id"], 5, note="Small batch")

    draft1 = client.post(
        "/api/orders",
        json={"customer_ref": "CANCEL-ME", "items": [{"product_id": p["id"], "quantity": 2}]},
    ).json()
    draft2 = client.post(
        "/api/orders",
        json={"customer_ref": "KEEP-DRAFT", "items": [{"product_id": p["id"], "quantity": 1}]},
    ).json()

    cancelled = client.post(f"/api/orders/{draft1['id']}/cancel")
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"

    # Cancelling again is idempotent
    assert client.post(f"/api/orders/{draft1['id']}/cancel").status_code == 200

    # Confirming cancelled order returns 409
    confirm_cancelled = client.post(f"/api/orders/{draft1['id']}/confirm")
    assert confirm_cancelled.status_code == 409
    assert confirm_cancelled.json()["code"] == "ORDER_CANCELLED"

    # Orders list filtering
    drafts = client.get("/api/orders", params={"status": "draft"}).json()
    assert drafts["total"] == 1
    assert drafts["items"][0]["id"] == draft2["id"]

    # Dashboard metrics
    dash = client.get("/api/dashboard").json()
    assert dash["total_products"] == 1
    assert dash["total_units_on_hand"] == 5
    assert dash["low_stock_count"] == 1
    assert dash["draft_orders_count"] == 1
    assert len(dash["low_stock_items"]) == 1
    assert len(dash["recent_movements"]) == 1
