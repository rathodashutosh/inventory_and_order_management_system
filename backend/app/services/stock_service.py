import random
import time
from datetime import datetime

from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import is_retryable_db_error
from app.errors import NotFoundError, ServiceUnavailableError
from app.models import MovementReason, StockMovement
from app.repositories import movement_repo, product_repo
from app.schemas import (
    PaginatedResponse,
    StockMovementOut,
    StockReceiptCreate,
    StockReceiptResult,
)
from app.services.mappers import paginate_result, to_movement_out, to_product_out


def record_receipt(db: Session, payload: StockReceiptCreate) -> StockReceiptResult:
    max_retries = get_settings().confirm_max_retries

    for attempt in range(max_retries):
        try:
            product = product_repo.get_product_by_id(
                db, payload.product_id, for_update=True
            )
            if product is None:
                db.rollback()
                raise NotFoundError(
                    f"Product {payload.product_id} not found.",
                    code="PRODUCT_NOT_FOUND",
                )

            product.quantity_on_hand += payload.quantity
            product.version += 1

            movement = StockMovement(
                product_id=product.id,
                change_qty=payload.quantity,
                reason=MovementReason.RECEIPT.value,
                order_id=None,
                note=payload.note,
            )
            db.add(movement)
            db.commit()
            db.refresh(product)
            db.refresh(movement)
            movement.product = product
            return StockReceiptResult(
                product=to_product_out(product),
                movement=to_movement_out(movement),
            )
        except Exception as exc:
            db.rollback()
            db.expunge_all()
            if is_retryable_db_error(exc) and attempt < max_retries - 1:
                time.sleep(random.uniform(0.02, 0.08) * (attempt + 1))
                continue
            if is_retryable_db_error(exc):
                raise ServiceUnavailableError() from exc
            raise

    raise ServiceUnavailableError()


def list_movements(
    db: Session,
    *,
    product_id: int | None = None,
    reason: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    page: int = 1,
    page_size: int = 20,
) -> PaginatedResponse[StockMovementOut]:
    if product_id is not None:
        product = product_repo.get_product_by_id(db, product_id)
        if product is None:
            raise NotFoundError(
                f"Product {product_id} not found.", code="PRODUCT_NOT_FOUND"
            )

    items, total = movement_repo.list_movements(
        db,
        product_id=product_id,
        reason=reason,
        date_from=date_from,
        date_to=date_to,
        page=page,
        page_size=page_size,
    )
    return paginate_result(
        [to_movement_out(m) for m in items],
        total=total,
        page=page,
        page_size=page_size,
    )
