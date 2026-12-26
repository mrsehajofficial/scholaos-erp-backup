from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed application configuration loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    environment: Literal["development", "test", "staging", "production"] = "development"
    app_name: str = "School OS"
    app_version: str = "0.1.0"
    api_v1_prefix: str = "/api/v1"
    log_level: str = "INFO"

    # Security
    secret_key: str = "dev-only-insecure-secret-key-change-me-32bytes-min"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 30
    max_failed_login_attempts: int = 5
    account_lockout_minutes: int = 15
    login_rate_limit_requests: int = 20
    login_rate_limit_window_seconds: int = 60
    trusted_proxy_ips: list[str] = ["127.0.0.1", "::1"]
    default_timezone: str = "Asia/Kolkata"

    # CORS
    cors_origins: list[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]

    # Database & Redis
    database_url: str = "postgresql+asyncpg://erp_app:erp_app_dev_pass@127.0.0.1:5432/erp_dev"
    database_migration_url: str = (
        "postgresql+asyncpg://erp_owner:erp_owner_dev_pass@127.0.0.1:5432/erp_dev"
    )
    redis_url: str = "redis://127.0.0.1:6379/0"
    celery_broker_url: str = "redis://127.0.0.1:6379/2"
    celery_result_backend: str = "redis://127.0.0.1:6379/3"

    @field_validator("cors_origins", "trusted_proxy_ips", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        return value

    @model_validator(mode="after")
    def validate_production_secrets(self) -> Settings:
        if self.environment == "production" and (
            len(self.secret_key) < 32 or "dev-only" in self.secret_key
        ):
            raise ValueError(
                "Production SECRET_KEY must be at least 32 chars and not a dev placeholder."
            )
        return self


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached Settings instance."""
    return Settings()
