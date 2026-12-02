from typing import Any


class DomainError(Exception):
    """Base application exception serialized into the standard API error envelope."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: list[dict[str, Any]] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details or []


class NotFoundError(DomainError):
    def __init__(
        self,
        message: str,
        code: str = "NOT_FOUND",
        details: list[dict[str, Any]] | None = None,
    ) -> None:
        super().__init__(status_code=404, code=code, message=message, details=details)


class ConflictError(DomainError):
    def __init__(
        self,
        code: str,
        message: str,
        details: list[dict[str, Any]] | None = None,
    ) -> None:
        super().__init__(status_code=409, code=code, message=message, details=details)


class InsufficientStockError(ConflictError):
    def __init__(self, shortages: list[dict[str, Any]]) -> None:
        super().__init__(
            code="INSUFFICIENT_STOCK",
            message="One or more order lines exceed available stock.",
            details=shortages,
        )


class ValidationDomainError(DomainError):
    def __init__(
        self,
        message: str,
        code: str = "VALIDATION_ERROR",
        details: list[dict[str, Any]] | None = None,
    ) -> None:
        super().__init__(status_code=422, code=code, message=message, details=details)


class ServiceUnavailableError(DomainError):
    def __init__(
        self,
        message: str = "Database contention exceeded retry limit. Please try again.",
        code: str = "SERVICE_UNAVAILABLE",
    ) -> None:
        super().__init__(status_code=503, code=code, message=message, details=[])
