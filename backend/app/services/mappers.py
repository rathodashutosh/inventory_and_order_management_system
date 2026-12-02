import math
from typing import TypeVar

from app.models import MovementReason, Order, OrderStatus, Product, StockMovement
from app.schemas import (
    OrderItemOut,
    OrderOut,
    OrderSummaryOut,
    PaginatedResponse,
    ProductOut,
    StockMovementOut,
)

T = TypeVar("T")


def paginate_result(
    items: list[T], total: int, page: int, page_size: int
) -> PaginatedResponse[T]:
    total_pages = max(1, math.ceil(total / page_size)) if total > 0 else 1
    return PaginatedResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


def to_product_out(product: Product) -> ProductOut:
    return ProductOut(
        id=product.id,
        sku=product.sku,
        name=product.name,
        quantity_on_hand=product.quantity_on_hand,
        reorder_level=product.reorder_level,
        is_low_stock=product.quantity_on_hand <= product.reorder_level,
        version=product.version,
        created_at=product.created_at,
        updated_at=product.updated_at,
    )


def to_movement_out(movement: StockMovement) -> StockMovementOut:
    return StockMovementOut(
        id=movement.id,
        product_id=movement.product_id,
        product_sku=movement.product.sku,
        product_name=movement.product.name,
        change_qty=movement.change_qty,
        reason=MovementReason(movement.reason),
        order_id=movement.order_id,
        order_customer_ref=movement.order.customer_ref if movement.order else None,
        note=movement.note,
        created_at=movement.created_at,
    )


def to_order_out(order: Order) -> OrderOut:
    is_draft = order.status == OrderStatus.DRAFT.value
    items = [
        OrderItemOut(
            id=item.id,
            product_id=item.product_id,
            product_sku=item.product.sku,
            product_name=item.product.name,
            quantity=item.quantity,
            available_quantity=item.product.quantity_on_hand,
            shortage=max(0, item.quantity - item.product.quantity_on_hand) if is_draft else 0,
        )
        for item in sorted(order.items, key=lambda line: line.product_id)
    ]
    return OrderOut(
        id=order.id,
        customer_ref=order.customer_ref,
        status=OrderStatus(order.status),
        version=order.version,
        created_at=order.created_at,
        confirmed_at=order.confirmed_at,
        updated_at=order.updated_at,
        items=items,
    )


def to_order_summary_out(order: Order) -> OrderSummaryOut:
    return OrderSummaryOut(
        id=order.id,
        customer_ref=order.customer_ref,
        status=OrderStatus(order.status),
        item_count=len(order.items),
        total_units=sum(item.quantity for item in order.items),
        version=order.version,
        created_at=order.created_at,
        confirmed_at=order.confirmed_at,
        updated_at=order.updated_at,
    )
