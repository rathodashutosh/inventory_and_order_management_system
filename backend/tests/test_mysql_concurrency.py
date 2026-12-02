from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, select

from app.db import create_session_factory
from app.models import MovementReason, Order, OrderItem, OrderStatus, Product, StockMovement
from app.services.reconciliation_service import find_stock_mismatches
from tests.conftest import get_test_database_url


def _require_mysql() -> None:
    url = get_test_database_url()
    if not url.startswith("mysql"):
        pytest.skip("MySQL concurrency tests require TEST_DATABASE_URL pointing to MySQL")


def test_parallel_oversell_10_units_5_orders_of_7(
    client: TestClient, db_engine: Engine
) -> None:
    """Plan gate test: 10 units, 5 draft orders of 7 units confirmed simultaneously."""
    _require_mysql()

    product = client.post(
        "/api/products",
        json={"sku": "CONC-10", "name": "Limited Rotor", "reorder_level": 2},
    ).json()
    client.post(
        "/api/stock/receipts",
        json={"product_id": product["id"], "quantity": 10, "note": "Seed 10"},
    )

    order_ids = []
    for idx in range(5):
        order = client.post(
            "/api/orders",
            json={
                "customer_ref": f"PARALLEL-{idx}",
                "items": [{"product_id": product["id"], "quantity": 7}],
            },
        ).json()
        order_ids.append(order["id"])

    def _confirm(oid: int) -> tuple[int, dict]:
        resp = client.post(f"/api/orders/{oid}/confirm")
        return resp.status_code, resp.json()

    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(_confirm, order_ids))

    statuses = [code for code, _ in results]
    assert statuses.count(200) == 1
    assert statuses.count(409) == 4
    for code, body in results:
        if code == 409:
            assert body["code"] == "INSUFFICIENT_STOCK"

    updated_product = client.get(f"/api/products/{product['id']}").json()
    assert updated_product["quantity_on_hand"] == 3

    session_factory = create_session_factory(db_engine)
    with session_factory() as db:
        deduction_count = db.execute(
            select(func.count(StockMovement.id)).where(
                StockMovement.product_id == product["id"],
                StockMovement.reason == MovementReason.ORDER_DEDUCTION.value,
            )
        ).scalar_one()
        assert deduction_count == 1
        assert find_stock_mismatches(db) == []


def test_20_parallel_confirmations_never_oversell(
    client: TestClient, db_engine: Engine
) -> None:
    """20 parallel confirmations competing for 15 units (2 units per order)."""
    _require_mysql()

    product = client.post(
        "/api/products",
        json={"sku": "CONC-20", "name": "Controller Board", "reorder_level": 1},
    ).json()
    client.post(
        "/api/stock/receipts",
        json={"product_id": product["id"], "quantity": 15, "note": "Seed 15"},
    )

    order_ids = []
    for idx in range(20):
        order = client.post(
            "/api/orders",
            json={
                "customer_ref": f"BURST-{idx}",
                "items": [{"product_id": product["id"], "quantity": 2}],
            },
        ).json()
        order_ids.append(order["id"])

    def _confirm(oid: int) -> int:
        return client.post(f"/api/orders/{oid}/confirm").status_code

    with ThreadPoolExecutor(max_workers=20) as pool:
        statuses = list(pool.map(_confirm, order_ids))

    assert statuses.count(200) == 7
    assert statuses.count(409) == 13

    updated = client.get(f"/api/products/{product['id']}").json()
    assert updated["quantity_on_hand"] == 1

    session_factory = create_session_factory(db_engine)
    with session_factory() as db:
        assert find_stock_mismatches(db) == []


def test_opposite_line_order_parallel_confirm_no_deadlocks(
    client: TestClient, db_engine: Engine
) -> None:
    """Confirm orders sharing products in opposite line order simultaneously without deadlock."""
    _require_mysql()

    prod_a = client.post(
        "/api/products",
        json={"sku": "DL-A", "name": "Product A", "reorder_level": 5},
    ).json()
    prod_b = client.post(
        "/api/products",
        json={"sku": "DL-B", "name": "Product B", "reorder_level": 5},
    ).json()
    client.post(
        "/api/stock/receipts",
        json={"product_id": prod_a["id"], "quantity": 100, "note": "Seed A"},
    )
    client.post(
        "/api/stock/receipts",
        json={"product_id": prod_b["id"], "quantity": 100, "note": "Seed B"},
    )

    # Create orders directly with opposite insertion order on order_items as well
    session_factory = create_session_factory(db_engine)
    order_ids: list[int] = []
    with session_factory() as db:
        for idx in range(16):
            order = Order(
                customer_ref=f"OPPOSITE-{idx}", status=OrderStatus.DRAFT.value, version=0
            )
            db.add(order)
            db.flush()
            pair = (
                [(prod_a["id"], 1), (prod_b["id"], 2)]
                if idx % 2 == 0
                else [(prod_b["id"], 2), (prod_a["id"], 1)]
            )
            for pid, qty in pair:
                db.add(OrderItem(order_id=order.id, product_id=pid, quantity=qty))
            order_ids.append(order.id)
        db.commit()

    def _confirm(oid: int) -> int:
        return client.post(f"/api/orders/{oid}/confirm").status_code

    with ThreadPoolExecutor(max_workers=16) as pool:
        statuses = list(pool.map(_confirm, order_ids))

    assert all(code == 200 for code in statuses), f"Unexpected statuses: {statuses}"

    final_a = client.get(f"/api/products/{prod_a['id']}").json()
    final_b = client.get(f"/api/products/{prod_b['id']}").json()
    assert final_a["quantity_on_hand"] == 100 - 16
    assert final_b["quantity_on_hand"] == 100 - 32

    with session_factory() as db:
        assert find_stock_mismatches(db) == []
        # Verify Product rows exist and are consistent
        assert db.execute(select(func.count(Product.id))).scalar_one() == 2


def test_parallel_idempotent_confirm_same_order(
    client: TestClient, db_engine: Engine
) -> None:
    """Confirming the same order from 10 threads simultaneously deducts stock only once."""
    _require_mysql()

    product = client.post(
        "/api/products",
        json={"sku": "IDEM-1", "name": "Relay", "reorder_level": 1},
    ).json()
    client.post(
        "/api/stock/receipts",
        json={"product_id": product["id"], "quantity": 10, "note": "Seed 10"},
    )
    order = client.post(
        "/api/orders",
        json={
            "customer_ref": "IDEM-CUST",
            "items": [{"product_id": product["id"], "quantity": 4}],
        },
    ).json()

    def _confirm(_i: int) -> int:
        return client.post(f"/api/orders/{order['id']}/confirm").status_code

    with ThreadPoolExecutor(max_workers=10) as pool:
        statuses = list(pool.map(_confirm, range(10)))

    assert all(code == 200 for code in statuses)
    assert client.get(f"/api/products/{product['id']}").json()["quantity_on_hand"] == 6

    session_factory = create_session_factory(db_engine)
    with session_factory() as db:
        assert find_stock_mismatches(db) == []
