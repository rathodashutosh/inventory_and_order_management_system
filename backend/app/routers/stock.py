from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.schemas import StockReceiptCreate, StockReceiptResult
from app.services import stock_service

router = APIRouter(prefix="/stock", tags=["stock"])


@router.post(
    "/receipts",
    response_model=StockReceiptResult,
    status_code=status.HTTP_201_CREATED,
)
def create_stock_receipt(
    payload: StockReceiptCreate, db: Session = Depends(get_db)
) -> StockReceiptResult:
    return stock_service.record_receipt(db, payload)
