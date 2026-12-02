from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Product, StockMovement


@dataclass(frozen=True)
class ReconciliationMismatch:
    product_id: int
    sku: str
    quantity_on_hand: int
    movements_sum: int


def find_stock_mismatches(db: Session) -> list[ReconciliationMismatch]:
    """Compare every product's quantity_on_hand against the sum of its stock movements."""
    movement_sums = (
        select(
            StockMovement.product_id.label("product_id"),
            func.coalesce(func.sum(StockMovement.change_qty), 0).label("movements_sum"),
        )
        .group_by(StockMovement.product_id)
        .subquery()
    )

    stmt = (
        select(
            Product.id,
            Product.sku,
            Product.quantity_on_hand,
            func.coalesce(movement_sums.c.movements_sum, 0).label("movements_sum"),
        )
        .outerjoin(movement_sums, Product.id == movement_sums.c.product_id)
        .where(
            Product.quantity_on_hand != func.coalesce(movement_sums.c.movements_sum, 0)
        )
        .order_by(Product.id.asc())
    )

    rows = db.execute(stmt).all()
    return [
        ReconciliationMismatch(
            product_id=int(row.id),
            sku=str(row.sku),
            quantity_on_hand=int(row.quantity_on_hand),
            movements_sum=int(row.movements_sum),
        )
        for row in rows
    ]
