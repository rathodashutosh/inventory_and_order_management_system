from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.models import Order, OrderStatus, Product, StockMovement
from app.schemas import DashboardOut
from app.services.mappers import to_movement_out, to_product_out


def get_dashboard(db: Session) -> DashboardOut:
    total_products, total_units = db.execute(
        select(
            func.count(Product.id),
            func.coalesce(func.sum(Product.quantity_on_hand), 0),
        )
    ).one()

    low_stock_count = int(
        db.execute(
            select(func.count(Product.id)).where(
                Product.quantity_on_hand <= Product.reorder_level
            )
        ).scalar_one()
    )

    draft_orders_count = int(
        db.execute(
            select(func.count(Order.id)).where(Order.status == OrderStatus.DRAFT.value)
        ).scalar_one()
    )

    low_stock_items = list(
        db.execute(
            select(Product)
            .where(Product.quantity_on_hand <= Product.reorder_level)
            .order_by((Product.quantity_on_hand - Product.reorder_level).asc(), Product.id.asc())
            .limit(10)
        )
        .scalars()
        .all()
    )

    recent_movements = list(
        db.execute(
            select(StockMovement)
            .options(
                joinedload(StockMovement.product),
                joinedload(StockMovement.order),
            )
            .order_by(StockMovement.created_at.desc(), StockMovement.id.desc())
            .limit(10)
        )
        .scalars()
        .all()
    )

    return DashboardOut(
        total_products=int(total_products or 0),
        total_units_on_hand=int(total_units or 0),
        low_stock_count=low_stock_count,
        draft_orders_count=draft_orders_count,
        low_stock_items=[to_product_out(p) for p in low_stock_items],
        recent_movements=[to_movement_out(m) for m in recent_movements],
    )
