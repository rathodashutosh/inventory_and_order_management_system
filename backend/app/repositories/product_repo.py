from sqlalchemy import Select, asc, desc, func, or_, select
from sqlalchemy.orm import Session

from app.models import Product


def get_product_by_id(
    db: Session, product_id: int, *, for_update: bool = False
) -> Product | None:
    stmt = select(Product).where(Product.id == product_id)
    if for_update:
        stmt = stmt.with_for_update()
    return db.execute(stmt).scalar_one_or_none()


def get_products_by_ids_locked(db: Session, product_ids: list[int]) -> list[Product]:
    if not product_ids:
        return []
    stmt = (
        select(Product)
        .where(Product.id.in_(sorted(set(product_ids))))
        .order_by(Product.id.asc())
        .with_for_update()
    )
    return list(db.execute(stmt).scalars().all())


def get_products_by_ids(db: Session, product_ids: list[int]) -> list[Product]:
    if not product_ids:
        return []
    stmt = (
        select(Product)
        .where(Product.id.in_(sorted(set(product_ids))))
        .order_by(Product.id.asc())
    )
    return list(db.execute(stmt).scalars().all())


def get_product_by_sku_ci(db: Session, sku: str) -> Product | None:
    stmt = select(Product).where(func.lower(Product.sku) == sku.lower())
    return db.execute(stmt).scalar_one_or_none()


def list_products(
    db: Session,
    *,
    q: str | None = None,
    low_stock: bool | None = None,
    sort_by: str = "id",
    sort_dir: str = "desc",
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[Product], int]:
    stmt: Select[tuple[Product]] = select(Product)
    count_stmt = select(func.count(Product.id))

    filters = []
    if q:
        pattern = f"%{q.strip()}%"
        filters.append(or_(Product.sku.ilike(pattern), Product.name.ilike(pattern)))
    if low_stock is True:
        filters.append(Product.quantity_on_hand <= Product.reorder_level)
    elif low_stock is False:
        filters.append(Product.quantity_on_hand > Product.reorder_level)

    if filters:
        stmt = stmt.where(*filters)
        count_stmt = count_stmt.where(*filters)

    sort_columns = {
        "id": Product.id,
        "sku": Product.sku,
        "name": Product.name,
        "quantity_on_hand": Product.quantity_on_hand,
        "reorder_level": Product.reorder_level,
        "created_at": Product.created_at,
        "updated_at": Product.updated_at,
    }
    sort_col = sort_columns.get(sort_by, Product.id)
    order_fn = asc if sort_dir.lower() == "asc" else desc

    total = int(db.execute(count_stmt).scalar_one())
    offset = (page - 1) * page_size
    items = list(
        db.execute(
            stmt.order_by(order_fn(sort_col), Product.id.asc())
            .offset(offset)
            .limit(page_size)
        )
        .scalars()
        .all()
    )
    return items, total
