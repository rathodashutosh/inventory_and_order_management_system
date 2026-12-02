from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.errors import ConflictError, NotFoundError
from app.models import Product
from app.repositories import product_repo
from app.schemas import PaginatedResponse, ProductCreate, ProductOut, ProductUpdate
from app.services.mappers import paginate_result, to_product_out


def list_products(
    db: Session,
    *,
    q: str | None = None,
    low_stock: bool | None = None,
    sort_by: str = "id",
    sort_dir: str = "desc",
    page: int = 1,
    page_size: int = 20,
) -> PaginatedResponse[ProductOut]:
    products, total = product_repo.list_products(
        db,
        q=q,
        low_stock=low_stock,
        sort_by=sort_by,
        sort_dir=sort_dir,
        page=page,
        page_size=page_size,
    )
    return paginate_result(
        [to_product_out(p) for p in products],
        total=total,
        page=page,
        page_size=page_size,
    )


def get_product(db: Session, product_id: int) -> ProductOut:
    product = product_repo.get_product_by_id(db, product_id)
    if product is None:
        raise NotFoundError(f"Product {product_id} not found.", code="PRODUCT_NOT_FOUND")
    return to_product_out(product)


def create_product(db: Session, payload: ProductCreate) -> ProductOut:
    existing = product_repo.get_product_by_sku_ci(db, payload.sku)
    if existing is not None:
        raise ConflictError(
            code="SKU_ALREADY_EXISTS",
            message=f"Product with SKU '{payload.sku}' already exists.",
            details=[{"field": "sku", "sku": payload.sku}],
        )

    product = Product(
        sku=payload.sku,
        name=payload.name,
        quantity_on_hand=0,
        reorder_level=payload.reorder_level,
        version=0,
    )
    db.add(product)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictError(
            code="SKU_ALREADY_EXISTS",
            message=f"Product with SKU '{payload.sku}' already exists.",
            details=[{"field": "sku", "sku": payload.sku}],
        ) from exc
    db.refresh(product)
    return to_product_out(product)


def update_product(db: Session, product_id: int, payload: ProductUpdate) -> ProductOut:
    product = product_repo.get_product_by_id(db, product_id, for_update=True)
    if product is None:
        db.rollback()
        raise NotFoundError(f"Product {product_id} not found.", code="PRODUCT_NOT_FOUND")

    changed = False
    if payload.name is not None and payload.name != product.name:
        product.name = payload.name
        changed = True
    if payload.reorder_level is not None and payload.reorder_level != product.reorder_level:
        product.reorder_level = payload.reorder_level
        changed = True

    if changed:
        product.version += 1
        db.commit()
        db.refresh(product)
    else:
        db.commit()

    return to_product_out(product)
