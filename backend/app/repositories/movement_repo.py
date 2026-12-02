from datetime import datetime

from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session, joinedload

from app.models import StockMovement


def list_movements(
    db: Session,
    *,
    product_id: int | None = None,
    reason: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[StockMovement], int]:
    stmt: Select[tuple[StockMovement]] = select(StockMovement).options(
        joinedload(StockMovement.product),
        joinedload(StockMovement.order),
    )
    count_stmt = select(func.count(StockMovement.id))

    filters = []
    if product_id is not None:
        filters.append(StockMovement.product_id == product_id)
    if reason:
        filters.append(StockMovement.reason == reason)
    if date_from is not None:
        filters.append(StockMovement.created_at >= date_from)
    if date_to is not None:
        filters.append(StockMovement.created_at <= date_to)

    if filters:
        stmt = stmt.where(*filters)
        count_stmt = count_stmt.where(*filters)

    total = int(db.execute(count_stmt).scalar_one())
    offset = (page - 1) * page_size
    items = list(
        db.execute(
            stmt.order_by(StockMovement.created_at.desc(), StockMovement.id.desc())
            .offset(offset)
            .limit(page_size)
        )
        .scalars()
        .all()
    )
    return items, total
