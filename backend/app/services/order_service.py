import hashlib
import json
import logging
import random
import time
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import is_retryable_db_error
from app.errors import (
    ConflictError,
    InsufficientStockError,
    NotFoundError,
    ServiceUnavailableError,
)
from app.models import MovementReason, Order, OrderItem, OrderStatus, StockMovement
from app.repositories import order_repo, product_repo
from app.schemas import (
    OrderCreate,
    OrderItemInput,
    OrderItemsReplace,
    OrderOut,
    OrderSummaryOut,
    PaginatedResponse,
)
from app.services.mappers import paginate_result, to_order_out, to_order_summary_out

logger = logging.getLogger(__name__)


def _merge_items(items: list[OrderItemInput]) -> dict[int, int]:
    merged: dict[int, int] = {}
    for item in items:
        merged[item.product_id] = merged.get(item.product_id, 0) + item.quantity
    return dict(sorted(merged.items()))


def _hash_order_create(customer_ref: str, merged_items: dict[int, int]) -> str:
    canonical = json.dumps(
        {
            "customer_ref": customer_ref,
            "items": [[pid, qty] for pid, qty in merged_items.items()],
        },
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _validate_products_exist(db: Session, product_ids: list[int]) -> None:
    found = product_repo.get_products_by_ids(db, product_ids)
    found_ids = {p.id for p in found}
    missing = [pid for pid in product_ids if pid not in found_ids]
    if missing:
        raise NotFoundError(
            message=f"Referenced product(s) not found: {missing}",
            code="PRODUCT_NOT_FOUND",
            details=[{"product_id": pid} for pid in missing],
        )


def list_orders(
    db: Session,
    *,
    status: str | None = None,
    q: str | None = None,
    page: int = 1,
    page_size: int = 20,
) -> PaginatedResponse[OrderSummaryOut]:
    orders, total = order_repo.list_orders(
        db, status=status, q=q, page=page, page_size=page_size
    )
    return paginate_result(
        [to_order_summary_out(o) for o in orders],
        total=total,
        page=page,
        page_size=page_size,
    )


def get_order(db: Session, order_id: int) -> OrderOut:
    order = order_repo.get_order_by_id(db, order_id)
    if order is None:
        raise NotFoundError(f"Order {order_id} not found.", code="ORDER_NOT_FOUND")
    return to_order_out(order)


def create_order(
    db: Session, payload: OrderCreate, idempotency_key: str | None = None
) -> OrderOut:
    merged_items = _merge_items(payload.items)
    req_hash = _hash_order_create(payload.customer_ref, merged_items)
    cleaned_key = idempotency_key.strip() if idempotency_key else None
    if cleaned_key == "":
        cleaned_key = None

    if cleaned_key is not None:
        existing = order_repo.get_order_by_idempotency_key(db, cleaned_key)
        if existing is not None:
            if existing.request_hash != req_hash:
                raise ConflictError(
                    code="IDEMPOTENCY_CONFLICT",
                    message="Idempotency-Key was already used with a different payload.",
                )
            return to_order_out(existing)

    _validate_products_exist(db, list(merged_items.keys()))

    order = Order(
        customer_ref=payload.customer_ref,
        status=OrderStatus.DRAFT.value,
        idempotency_key=cleaned_key,
        request_hash=req_hash if cleaned_key is not None else None,
        version=0,
    )
    for product_id, quantity in merged_items.items():
        order.items.append(OrderItem(product_id=product_id, quantity=quantity))

    db.add(order)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if cleaned_key is not None:
            existing = order_repo.get_order_by_idempotency_key(db, cleaned_key)
            if existing is not None:
                if existing.request_hash != req_hash:
                    raise ConflictError(
                        code="IDEMPOTENCY_CONFLICT",
                        message="Idempotency-Key was already used with a different payload.",
                    ) from exc
                return to_order_out(existing)
        raise

    loaded = order_repo.get_order_by_id(db, order.id)
    assert loaded is not None
    return to_order_out(loaded)


def replace_order_items(
    db: Session, order_id: int, payload: OrderItemsReplace
) -> OrderOut:
    merged_items = _merge_items(payload.items)
    order = order_repo.get_order_by_id(db, order_id, for_update=True, with_items=False)
    if order is None:
        db.rollback()
        raise NotFoundError(f"Order {order_id} not found.", code="ORDER_NOT_FOUND")

    if order.status != OrderStatus.DRAFT.value:
        db.rollback()
        raise ConflictError(
            code="ORDER_NOT_DRAFT",
            message=f"Cannot replace items on an order with status '{order.status}'.",
        )

    _validate_products_exist(db, list(merged_items.keys()))

    existing_items = list(
        db.execute(select(OrderItem).where(OrderItem.order_id == order.id)).scalars().all()
    )
    for item in existing_items:
        db.delete(item)
    db.flush()

    for product_id, quantity in merged_items.items():
        db.add(OrderItem(order_id=order.id, product_id=product_id, quantity=quantity))

    order.version += 1
    db.commit()

    loaded = order_repo.get_order_by_id(db, order.id)
    assert loaded is not None
    return to_order_out(loaded)


def confirm_order(db: Session, order_id: int) -> OrderOut:
    """Atomically confirm a draft order with deterministic product row locking."""
    max_retries = get_settings().confirm_max_retries

    for attempt in range(max_retries):
        try:
            order = order_repo.get_order_by_id(
                db, order_id, for_update=True, with_items=False
            )
            if order is None:
                db.rollback()
                raise NotFoundError(f"Order {order_id} not found.", code="ORDER_NOT_FOUND")

            if order.status == OrderStatus.CONFIRMED.value:
                db.commit()
                loaded = order_repo.get_order_by_id(db, order.id)
                assert loaded is not None
                return to_order_out(loaded)

            if order.status == OrderStatus.CANCELLED.value:
                db.rollback()
                raise ConflictError(
                    code="ORDER_CANCELLED",
                    message="Cannot confirm a cancelled order.",
                )

            order_items = list(
                db.execute(
                    select(OrderItem)
                    .where(OrderItem.order_id == order.id)
                    .order_by(OrderItem.product_id.asc())
                )
                .scalars()
                .all()
            )
            if not order_items:
                db.rollback()
                raise ConflictError(
                    code="EMPTY_ORDER",
                    message="Cannot confirm an order with no line items.",
                )

            product_ids = [item.product_id for item in order_items]
            locked_products = product_repo.get_products_by_ids_locked(db, product_ids)
            products_by_id = {product.id: product for product in locked_products}

            shortages: list[dict] = []
            for item in order_items:
                product = products_by_id.get(item.product_id)
                if product is None:
                    db.rollback()
                    raise NotFoundError(
                        f"Product {item.product_id} not found.",
                        code="PRODUCT_NOT_FOUND",
                    )
                if product.quantity_on_hand < item.quantity:
                    shortages.append(
                        {
                            "product_id": product.id,
                            "sku": product.sku,
                            "name": product.name,
                            "requested": item.quantity,
                            "available": product.quantity_on_hand,
                            "shortage": item.quantity - product.quantity_on_hand,
                        }
                    )

            if shortages:
                db.rollback()
                logger.info(
                    "order_confirmation_insufficient_stock",
                    extra={"order_id": order_id, "shortage_count": len(shortages)},
                )
                raise InsufficientStockError(shortages)

            confirmed_at = datetime.now(UTC).replace(tzinfo=None)
            for item in order_items:
                product = products_by_id[item.product_id]
                product.quantity_on_hand -= item.quantity
                product.version += 1
                db.add(
                    StockMovement(
                        product_id=product.id,
                        change_qty=-item.quantity,
                        reason=MovementReason.ORDER_DEDUCTION.value,
                        order_id=order.id,
                        note=f"Order #{order.id} ({order.customer_ref})",
                    )
                )

            order.status = OrderStatus.CONFIRMED.value
            order.confirmed_at = confirmed_at
            order.version += 1
            db.commit()

            loaded = order_repo.get_order_by_id(db, order.id)
            assert loaded is not None
            return to_order_out(loaded)

        except Exception as exc:
            db.rollback()
            db.expunge_all()
            if is_retryable_db_error(exc) and attempt < max_retries - 1:
                logger.warning(
                    "order_confirmation_retrying_after_lock_error",
                    extra={"order_id": order_id, "attempt": attempt + 1},
                )
                time.sleep(random.uniform(0.02, 0.08) * (attempt + 1))
                continue
            if is_retryable_db_error(exc):
                raise ServiceUnavailableError() from exc
            raise

    raise ServiceUnavailableError()


def cancel_order(db: Session, order_id: int) -> OrderOut:
    order = order_repo.get_order_by_id(db, order_id, for_update=True, with_items=False)
    if order is None:
        db.rollback()
        raise NotFoundError(f"Order {order_id} not found.", code="ORDER_NOT_FOUND")

    if order.status == OrderStatus.CANCELLED.value:
        db.commit()
        loaded = order_repo.get_order_by_id(db, order.id)
        assert loaded is not None
        return to_order_out(loaded)

    if order.status == OrderStatus.CONFIRMED.value:
        db.rollback()
        raise ConflictError(
            code="ORDER_ALREADY_CONFIRMED",
            message="Cannot cancel an order that has already been confirmed.",
        )

    order.status = OrderStatus.CANCELLED.value
    order.version += 1
    db.commit()

    loaded = order_repo.get_order_by_id(db, order.id)
    assert loaded is not None
    return to_order_out(loaded)
