from datetime import UTC, datetime
from unittest.mock import MagicMock, patch

import pytest
from pydantic import ValidationError
from sqlalchemy.exc import OperationalError

from app.config import normalize_database_url
from app.db import is_retryable_db_error
from app.errors import (
    ConflictError,
    InsufficientStockError,
    NotFoundError,
    ServiceUnavailableError,
)
from app.models import Order, OrderItem, OrderStatus, Product
from app.schemas import (
    OrderCreate,
    OrderItemInput,
    ProductCreate,
    ProductUpdate,
    StockReceiptCreate,
)
from app.services import order_service


class _FakePgError(Exception):
    def __init__(self, sqlstate: str, message: str = "pg error") -> None:
        super().__init__(message)
        self.sqlstate = sqlstate


def test_normalize_database_url() -> None:
    assert (
        normalize_database_url("postgres://user:pass@dpg-123.oregon-postgres.render.com/appdb")
        == "postgresql+psycopg://user:pass@dpg-123.oregon-postgres.render.com/appdb"
    )
    assert (
        normalize_database_url("postgresql://user:pass@localhost:5432/appdb?sslmode=require")
        == "postgresql+psycopg://user:pass@localhost:5432/appdb?sslmode=require"
    )
    assert (
        normalize_database_url("postgresql+psycopg://user:pass@localhost:5432/appdb")
        == "postgresql+psycopg://user:pass@localhost:5432/appdb"
    )
    assert (
        normalize_database_url("postgresql+psycopg2://user:pass@localhost:5432/appdb")
        == "postgresql+psycopg://user:pass@localhost:5432/appdb"
    )
    assert (
        normalize_database_url("sqlite+pysqlite:///:memory:")
        == "sqlite+pysqlite:///:memory:"
    )


def test_product_create_validation() -> None:
    valid = ProductCreate(sku="SKU-001", name="Widget A", reorder_level=5)
    assert valid.sku == "SKU-001"
    assert valid.name == "Widget A"

    with pytest.raises(ValidationError):
        ProductCreate(sku="-bad", name="Widget")

    with pytest.raises(ValidationError):
        ProductCreate(sku="SKU 001", name="Widget")

    with pytest.raises(ValidationError):
        ProductCreate(sku="SKU-1", name="   ")

    with pytest.raises(ValidationError):
        ProductCreate(sku="SKU-1", name="Widget", reorder_level=-1)

    with pytest.raises(ValidationError):
        ProductCreate(sku="SKU-1", name="Widget", quantity_on_hand=10)  # type: ignore[call-arg]


def test_product_update_forbids_quantity_on_hand() -> None:
    with pytest.raises(ValidationError):
        ProductUpdate(name="Updated", quantity_on_hand=99)  # type: ignore[call-arg]


def test_stock_receipt_requires_positive_quantity() -> None:
    with pytest.raises(ValidationError):
        StockReceiptCreate(product_id=1, quantity=0)

    with pytest.raises(ValidationError):
        StockReceiptCreate(product_id=1, quantity=-5)


def test_order_create_requires_items_and_positive_quantities() -> None:
    with pytest.raises(ValidationError):
        OrderCreate(customer_ref="Acme", items=[])

    with pytest.raises(ValidationError):
        OrderCreate(
            customer_ref="Acme",
            items=[OrderItemInput(product_id=1, quantity=0)],
        )


def test_merge_items_sorts_and_sums_duplicates() -> None:
    merged = order_service._merge_items(
        [
            OrderItemInput(product_id=5, quantity=2),
            OrderItemInput(product_id=1, quantity=3),
            OrderItemInput(product_id=5, quantity=4),
        ]
    )
    assert list(merged.items()) == [(1, 3), (5, 6)]


def test_domain_errors_structure() -> None:
    err = InsufficientStockError(
        [
            {
                "product_id": 1,
                "sku": "SKU-1",
                "name": "Bolt",
                "requested": 7,
                "available": 3,
                "shortage": 4,
            }
        ]
    )
    assert err.status_code == 409
    assert err.code == "INSUFFICIENT_STOCK"
    assert len(err.details) == 1

    assert NotFoundError("missing").status_code == 404
    assert ConflictError("X", "msg").status_code == 409
    assert ServiceUnavailableError().status_code == 503


def test_is_retryable_db_error() -> None:
    deadlock_orig = _FakePgError("40P01", "deadlock detected")
    serialization_orig = _FakePgError("40001", "could not serialize access")
    lock_wait_orig = _FakePgError("55P03", "lock not available")
    unique_orig = _FakePgError("23505", "duplicate key value")

    assert is_retryable_db_error(OperationalError("stmt", {}, deadlock_orig)) is True
    assert is_retryable_db_error(OperationalError("stmt", {}, serialization_orig)) is True
    assert is_retryable_db_error(OperationalError("stmt", {}, lock_wait_orig)) is True
    assert is_retryable_db_error(OperationalError("stmt", {}, unique_orig)) is False
    assert is_retryable_db_error(ValueError("not operational")) is False


def test_confirm_order_retries_on_deadlock_then_succeeds() -> None:
    mock_db = MagicMock()
    deadlock = OperationalError("SELECT", {}, _FakePgError("40P01", "deadlock detected"))

    now = datetime.now(UTC).replace(tzinfo=None)
    order = Order(
        id=1,
        customer_ref="Cust",
        status=OrderStatus.DRAFT.value,
        version=0,
        created_at=now,
        updated_at=now,
    )
    product = Product(
        id=10, sku="SKU-10", name="Part", quantity_on_hand=10, reorder_level=2, version=0
    )
    item = OrderItem(id=1, order_id=1, product_id=10, quantity=4)
    order.items = [item]
    item.product = product

    call_count = {"n": 0}

    def fake_get_order(_db, _oid, *, for_update=False, with_items=True):
        if for_update:
            call_count["n"] += 1
            if call_count["n"] <= 2:
                raise deadlock
        return order

    mock_db.execute.return_value.scalars.return_value.all.return_value = [item]

    with (
        patch("app.services.order_service.order_repo.get_order_by_id", side_effect=fake_get_order),
        patch(
            "app.services.order_service.product_repo.get_products_by_ids_locked",
            return_value=[product],
        ),
        patch("app.services.order_service.time.sleep") as mock_sleep,
    ):
        result = order_service.confirm_order(mock_db, 1)

    assert call_count["n"] == 3
    assert mock_sleep.call_count == 2
    assert result.status == OrderStatus.CONFIRMED
    assert product.quantity_on_hand == 6


def test_confirm_order_returns_503_after_exhausting_retries() -> None:
    mock_db = MagicMock()
    deadlock = OperationalError("SELECT", {}, _FakePgError("40P01", "deadlock detected"))

    with (
        patch("app.services.order_service.order_repo.get_order_by_id", side_effect=deadlock),
        patch("app.services.order_service.time.sleep"),
        pytest.raises(ServiceUnavailableError),
    ):
        order_service.confirm_order(mock_db, 1)
