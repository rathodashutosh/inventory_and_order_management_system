import os
from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.config import Settings
from app.db import create_db_engine, create_session_factory, get_db
from app.main import create_app
from app.models import Base
from app.services.reconciliation_service import find_stock_mismatches


def get_test_database_url() -> str:
    return os.environ.get("TEST_DATABASE_URL", "sqlite+pysqlite:///:memory:")


@pytest.fixture(scope="session")
def db_engine() -> Generator[Engine, None, None]:
    url = get_test_database_url()
    engine = create_db_engine(url, pool_size=25, max_overflow=25)
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield engine
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


@pytest.fixture(autouse=True)
def clean_database(db_engine: Engine) -> Generator[None, None, None]:
    yield
    session_factory = create_session_factory(db_engine)
    with session_factory() as db:
        mismatches = find_stock_mismatches(db)
        assert mismatches == [], f"Stock reconciliation mismatch detected: {mismatches}"

    with db_engine.begin() as conn:
        for table in reversed(Base.metadata.sorted_tables):
            conn.execute(table.delete())


@pytest.fixture
def db_session(db_engine: Engine) -> Generator[Session, None, None]:
    session_factory = create_session_factory(db_engine)
    with session_factory() as db:
        yield db


@pytest.fixture
def client(db_engine: Engine) -> Generator[TestClient, None, None]:
    session_factory = create_session_factory(db_engine)
    settings = Settings(database_url=get_test_database_url())
    app = create_app(settings=settings)

    def _override_get_db() -> Generator[Session, None, None]:
        with session_factory() as db:
            yield db

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as test_client:
        yield test_client
