from datetime import datetime

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import MovementReason
from app.schemas import PaginatedResponse, StockMovementOut
from app.services import stock_service

router = APIRouter(prefix="/movements", tags=["movements"])


@router.get("", response_model=PaginatedResponse[StockMovementOut])
def list_movements(
    product_id: int | None = Query(default=None, gt=0),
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
