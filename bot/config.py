"""Configuration management for OrbitCycleBot."""

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment or .env file."""

    bot_token: str = Field(default="", alias="BOT_TOKEN")
    db_url: str = Field(default="sqlite+aiosqlite:///orbit.db", alias="DB_URL")
    encryption_key: str = Field(default="", alias="ENCRYPTION_KEY")
    log_level: str = Field(default="INFO", alias="LOG_LEVEL")
    consent_version: str = Field(default="1.0", alias="CONSENT_VERSION")
    default_luteal_days: int = Field(default=13, alias="DEFAULT_LUTEAL_DAYS")

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @field_validator("default_luteal_days")
    @classmethod
    def validate_luteal_days(cls, v: int) -> int:
        if not (10 <= v <= 16):
            raise ValueError("default_luteal_days must be between 10 and 16")
        return v


settings = Settings()
