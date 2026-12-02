import re
from datetime import datetime
from typing import Generic, TypeVar

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models import MovementReason, OrderStatus

SKU_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
T = TypeVar("T")


def _strip_non_empty(value: str, field_name: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field_name} cannot be blank")
    return cleaned


class PaginatedResponse(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int
    total_pages: int


class ProductCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sku: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=200)
    reorder_level: int = Field(default=0, ge=0, le=1_000_000)

    @field_validator("sku")
    @classmethod
    def validate_sku(cls, value: str) -> str:
        cleaned = _strip_non_empty(value, "sku")
        if not SKU_PATTERN.match(cleaned):
            raise ValueError(
                "sku must start with an alphanumeric character and contain only "
                "letters, digits, '.', '_' or '-'"
            )
        return cleaned

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return _strip_non_empty(value, "name")


class ProductUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=200)
    reorder_level: int | None = Field(default=None, ge=0, le=1_000_000)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _strip_non_empty(value, "name")


class ProductOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    sku: str
    name: str
    quantity_on_hand: int
    reorder_level: int
    is_low_stock: bool
    version: int
    created_at: datetime
    updated_at: datetime


class StockReceiptCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    product_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=1_000_000)
    note: str | None = Field(default=None, max_length=500)

    @field_validator("note")
    @classmethod
    def clean_note(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class StockMovementOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    product_id: int
    product_sku: str
    product_name: str
    change_qty: int
    reason: MovementReason
    order_id: int | None
    order_customer_ref: str | None = None
    note: str | None
    created_at: datetime


class StockReceiptResult(BaseModel):
    product: ProductOut
    movement: StockMovementOut


class OrderItemInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    product_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=1_000_000)


class OrderCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    customer_ref: str = Field(min_length=1, max_length=120)
    items: list[OrderItemInput] = Field(min_length=1, max_length=100)

    @field_validator("customer_ref")
    @classmethod
    def validate_customer_ref(cls, value: str) -> str:
        return _strip_non_empty(value, "customer_ref")


class OrderItemsReplace(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[OrderItemInput] = Field(min_length=1, max_length=100)


class OrderItemOut(BaseModel):
    id: int
    product_id: int
    product_sku: str
    product_name: str
    quantity: int
    available_quantity: int
    shortage: int


class OrderOut(BaseModel):
    id: int
    customer_ref: str
    status: OrderStatus
    version: int
    created_at: datetime
    confirmed_at: datetime | None
    updated_at: datetime
    items: list[OrderItemOut]


class OrderSummaryOut(BaseModel):
    id: int
    customer_ref: str
    status: OrderStatus
    item_count: int
    total_units: int
    version: int
    created_at: datetime
    confirmed_at: datetime | None
    updated_at: datetime


class DashboardOut(BaseModel):
    total_products: int
    total_units_on_hand: int
    low_stock_count: int
    draft_orders_count: int
    low_stock_items: list[ProductOut]
    recent_movements: list[StockMovementOut]


class HealthOut(BaseModel):
    status: str
    database: str


class ErrorDetail(BaseModel):
    field: str | None = None
    message: str | None = None
    product_id: int | None = None
    sku: str | None = None
    name: str | None = None
    requested: int | None = None
    available: int | None = None
    shortage: int | None = None


class ErrorResponse(BaseModel):
    code: str
    message: str
    details: list[dict] = Field(default_factory=list)
