import logging
import sys

from app.config import get_settings
from app.db import SessionLocal
from app.logging_config import configure_logging
from app.services.reconciliation_service import find_stock_mismatches

logger = logging.getLogger(__name__)


def main() -> int:
    settings = get_settings()
    configure_logging(settings.log_level)

    with SessionLocal() as db:
        mismatches = find_stock_mismatches(db)

    if not mismatches:
        logger.info("reconciliation_passed", extra={"mismatch_count": 0})
        return 0

    for mismatch in mismatches:
        logger.error(
            "reconciliation_mismatch",
            extra={
                "product_id": mismatch.product_id,
                "sku": mismatch.sku,
                "quantity_on_hand": mismatch.quantity_on_hand,
                "movements_sum": mismatch.movements_sum,
            },
        )
    return 1


if __name__ == "__main__":
    sys.exit(main())
