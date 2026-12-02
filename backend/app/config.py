from functools import lru_cache
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Inventory & Order Management API"
    database_url: str = (
        "mysql+pymysql://inventory:inventory_pass@localhost:3306/inventory_db"
    )
    log_level: str = "INFO"
    db_pool_size: int = Field(default=10, ge=1, le=100)
    db_max_overflow: int = Field(default=20, ge=0, le=100)
    db_pool_recycle: int = Field(default=1800, ge=60)
    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=list)
    max_order_lines: int = Field(default=100, ge=1, le=500)
    confirm_max_retries: int = Field(default=3, ge=1, le=10)

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: object) -> list[str]:
        if value is None or value == "":
            return []
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        if isinstance(value, list):
            return [str(item).strip() for item in value if str(item).strip()]
        raise ValueError("Invalid CORS_ORIGINS configuration")


@lru_cache
def get_settings() -> Settings:
    return Settings()
