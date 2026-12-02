from collections.abc import Generator
from typing import Any

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings, get_settings, normalize_database_url

# PostgreSQL SQLSTATE codes for transient concurrency/locking contention:
# 40001 = serialization_failure, 40P01 = deadlock_detected, 55P03 = lock_not_available
POSTGRES_RETRYABLE_SQLSTATES = frozenset({"40001", "40P01", "55P03"})


def create_db_engine(
    database_url: str,
    pool_size: int = 5,
    max_overflow: int = 10,
    pool_recycle: int = 1800,
) -> Engine:
    """Create a SQLAlchemy engine tuned for PostgreSQL (psycopg3) or SQLite test runs."""
    normalized_url = normalize_database_url(database_url)
    is_sqlite = normalized_url.startswith("sqlite")
    kwargs: dict[str, Any] = {"future": True}

    if is_sqlite:
        kwargs["connect_args"] = {"check_same_thread": False}
        if ":memory:" in normalized_url:
            kwargs["poolclass"] = StaticPool
    else:
        kwargs.update(
            {
                "pool_pre_ping": True,
                "pool_size": pool_size,
                "max_overflow": max_overflow,
                "pool_recycle": pool_recycle,
                "isolation_level": "READ COMMITTED",
            }
        )

    engine = create_engine(normalized_url, **kwargs)

    if is_sqlite:
        @event.listens_for(engine, "connect")
        def _set_sqlite_pragma(dbapi_connection: Any, _connection_record: Any) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    return engine


def create_session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(
        bind=engine,
        autocommit=False,
        autoflush=False,
        expire_on_commit=False,
    )


def build_engine_from_settings(settings: Settings | None = None) -> Engine:
    cfg = settings or get_settings()
    return create_db_engine(
        cfg.database_url,
        pool_size=cfg.db_pool_size,
        max_overflow=cfg.db_max_overflow,
        pool_recycle=cfg.db_pool_recycle,
    )


_default_engine = build_engine_from_settings()
SessionLocal = create_session_factory(_default_engine)


def get_db() -> Generator[Session, None, None]:
    """Yield a request-scoped SQLAlchemy session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def is_retryable_db_error(exc: Exception) -> bool:
    """Return True for PostgreSQL deadlock, serialization, or lock-not-available errors."""
    if not isinstance(exc, OperationalError):
        return False
    orig = getattr(exc, "orig", None)
    if orig is None:
        return False
    sqlstate = getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
    return isinstance(sqlstate, str) and sqlstate in POSTGRES_RETRYABLE_SQLSTATES
