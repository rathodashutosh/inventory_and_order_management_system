from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import MovementReason
from app.schemas import (
    PaginatedResponse,
    ProductCreate,
    ProductOut,
    ProductUpdate,
    StockMovementOut,
)
from app.services import product_service, stock_service

router = APIRouter(prefix="/products", tags=["products"])


@router.get("", response_model=PaginatedResponse[ProductOut])
def list_products(
    q: str | None = Query(default=None, max_length=120),
    low_stock: bool | None = Query(default=None),
    sort_by: Literal[
        "id", "sku", "name", "quantity_on_hand", "reorder_level", "created_at", "updated_at"
    ] = Query(default="id"),
    sort_dir: Literal["asc", "desc"] = Query(default="desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
) -> PaginatedResponse[ProductOut]:
    return product_service.list_products(
        db,
        q=q,
        low_stock=low_stock,
        sort_by=sort_by,
        sort_dir=sort_dir,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=ProductOut, status_code=status.HTTP_201_CREATED)
def create_product(
    payload: ProductCreate, db: Session = Depends(get_db)
) -> ProductOut:
    return product_service.create_product(db, payload)


@router.get("/{product_id}", response_model=ProductOut)
def get_product(product_id: int, db: Session = Depends(get_db)) -> ProductOut:
    return product_service.get_product(db, product_id)


@router.patch("/{product_id}", response_model=ProductOut)
def update_product(
    product_id: int, payload: ProductUpdate, db: Session = Depends(get_db)
) -> ProductOut:
    return product_service.update_product(db, product_id, payload)


@router.get("/{product_id}/movements", response_model=PaginatedResponse[StockMovementOut])
def list_product_movements(
    product_id: int,
    reason: MovementReason | None = Query(default=None),
    date_from: datetime | None = Query(default=None),
    date_to: datetime | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
) -> PaginatedResponse[StockMovementOut]:
    return stock_service.list_movements(
        db,
        product_id=product_id,
        reason=reason.value if reason else None,
        date_from=date_from,
        date_to=date_to,
        page=page,
        page_size=page_size,
    )
