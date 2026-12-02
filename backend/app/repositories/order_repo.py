from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models import Order, OrderItem


def get_order_by_id(
    db: Session,
    order_id: int,
    *,
    for_update: bool = False,
    with_items: bool = True,
) -> Order | None:
    stmt = select(Order).where(Order.id == order_id)
    if with_items:
        stmt = stmt.options(selectinload(Order.items).joinedload(OrderItem.product))
    if for_update:
        stmt = stmt.with_for_update()
    return db.execute(stmt).scalar_one_or_none()


def get_order_by_idempotency_key(db: Session, key: str) -> Order | None:
    stmt = (
        select(Order)
        .where(Order.idempotency_key == key)
        .options(selectinload(Order.items).joinedload(OrderItem.product))
    )
    return db.execute(stmt).scalar_one_or_none()


def list_orders(
    db: Session,
    *,
    status: str | None = None,
    q: str | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[Order], int]:
    stmt: Select[tuple[Order]] = select(Order).options(
        selectinload(Order.items)
    )
    count_stmt = select(func.count(Order.id))

    filters = []
    if status:
        filters.append(Order.status == status)
    if q:
        cleaned = q.strip()
        pattern = f"%{cleaned}%"
        if cleaned.isdigit():
            filters.append(
                or_(Order.customer_ref.ilike(pattern), Order.id == int(cleaned))
            )
        else:
            filters.append(Order.customer_ref.ilike(pattern))

    if filters:
        stmt = stmt.where(*filters)
        count_stmt = count_stmt.where(*filters)

    total = int(db.execute(count_stmt).scalar_one())
    offset = (page - 1) * page_size
    items = list(
        db.execute(
            stmt.order_by(Order.created_at.desc(), Order.id.desc())
            .offset(offset)
            .limit(page_size)
        )
        .scalars()
        .all()
    )
    return items, total
