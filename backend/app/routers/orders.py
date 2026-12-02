from fastapi import APIRouter, Depends, Header, Query, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import OrderStatus
from app.schemas import (
    OrderCreate,
    OrderItemsReplace,
    OrderOut,
    OrderSummaryOut,
    PaginatedResponse,
)
from app.services import order_service

router = APIRouter(prefix="/orders", tags=["orders"])


@router.get("", response_model=PaginatedResponse[OrderSummaryOut])
def list_orders(
    order_status: OrderStatus | None = Query(default=None, alias="status"),
    q: str | None = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
) -> PaginatedResponse[OrderSummaryOut]:
    return order_service.list_orders(
        db,
        status=order_status.value if order_status else None,
        q=q,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=OrderOut, status_code=status.HTTP_201_CREATED)
def create_order(
    payload: OrderCreate,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key", max_length=128),
    db: Session = Depends(get_db),
) -> OrderOut:
    return order_service.create_order(db, payload, idempotency_key=idempotency_key)


@router.get("/{order_id}", response_model=OrderOut)
def get_order(order_id: int, db: Session = Depends(get_db)) -> OrderOut:
    return order_service.get_order(db, order_id)


@router.put("/{order_id}/items", response_model=OrderOut)
def replace_order_items(
    order_id: int, payload: OrderItemsReplace, db: Session = Depends(get_db)
) -> OrderOut:
    return order_service.replace_order_items(db, order_id, payload)


@router.post("/{order_id}/confirm", response_model=OrderOut)
def confirm_order(order_id: int, db: Session = Depends(get_db)) -> OrderOut:
    return order_service.confirm_order(db, order_id)


@router.post("/{order_id}/cancel", response_model=OrderOut)
def cancel_order(order_id: int, db: Session = Depends(get_db)) -> OrderOut:
    return order_service.cancel_order(db, order_id)
