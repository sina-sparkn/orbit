"""SQLAlchemy 2.x models with application-layer encryption for health data."""

from __future__ import annotations

import hashlib
import hmac
from datetime import UTC, date, datetime, time

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    Time,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from bot.config import settings
from bot.db.base import Base
from bot.services.crypto import (
    decrypt_date,
    decrypt_json,
    decrypt_str,
    encrypt_date,
    encrypt_json,
    encrypt_str,
)


def _compute_blind_token(val: str) -> str:
    """Compute HMAC token for blind unique indexing of encrypted dates."""
    key = settings.encryption_key.encode("utf-8") if settings.encryption_key else b"orbit_dev_key"
    return hmac.new(key, val.encode("utf-8"), hashlib.sha256).hexdigest()


class User(Base):
    """User account and preferences."""

    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    telegram_id: Mapped[int] = mapped_column(BigInteger, unique=True, nullable=False, index=True)
    tz: Mapped[str] = mapped_column(String(64), nullable=False, default="UTC")
    lang: Mapped[str] = mapped_column(String(16), nullable=False, default="en")
    consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    consent_version: Mapped[str | None] = mapped_column(String(32), nullable=True)
    reminders_on: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    remind_time: Mapped[time] = mapped_column(Time, nullable=False, default=time(9, 0))
    remind_days_before: Mapped[int] = mapped_column(Integer, nullable=False, default=2)
    fertile_msgs_on: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_teen: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_pregnant: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    predictions_paused: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_approx_tz: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    onboarding_step: Mapped[str] = mapped_column(String(32), nullable=False, default="welcome")
    typical_cycle_length: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_approximate_period: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
    )

    periods: Mapped[list[Period]] = relationship(
        "Period",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    daily_logs: Mapped[list[DailyLog]] = relationship(
        "DailyLog",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    @property
    def has_consented(self) -> bool:
        return self.consent_at is not None


class Period(Base):
    """Period logging table with encrypted start and end dates."""

    __tablename__ = "periods"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # Encrypted fields 🔒
    _start_date_enc: Mapped[str] = mapped_column("start_date_enc", Text, nullable=False)
    _end_date_enc: Mapped[str | None] = mapped_column("end_date_enc", Text, nullable=True)
    # Blind token for uniqueness without exposing raw date
    start_date_token: Mapped[str] = mapped_column(String(64), nullable=False)
    is_approximate: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (UniqueConstraint("user_id", "start_date_token", name="uq_user_period_start"),)

    user: Mapped[User] = relationship("User", back_populates="periods")

    @property
    def start_date(self) -> date:
        d = decrypt_date(self._start_date_enc)
        if d is None:
            raise ValueError("Corrupted start_date ciphertext")
        return d

    @start_date.setter
    def start_date(self, value: date) -> None:
        self._start_date_enc = encrypt_date(value) or ""
        self.start_date_token = _compute_blind_token(value.isoformat())

    @property
    def end_date(self) -> date | None:
        return decrypt_date(self._end_date_enc)

    @end_date.setter
    def end_date(self, value: date | None) -> None:
        self._end_date_enc = encrypt_date(value) if value else None


class DailyLog(Base):
    """Daily symptom, mood, and flow tracking table with encrypted fields."""

    __tablename__ = "daily_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # Encrypted fields 🔒
    _log_date_enc: Mapped[str] = mapped_column("log_date_enc", Text, nullable=False)
    _flow_enc: Mapped[str | None] = mapped_column("flow_enc", Text, nullable=True)
    _symptoms_enc: Mapped[str | None] = mapped_column("symptoms_enc", Text, nullable=True)
    _mood_enc: Mapped[str | None] = mapped_column("mood_enc", Text, nullable=True)
    _note_enc: Mapped[str | None] = mapped_column("note_enc", Text, nullable=True)
    log_date_token: Mapped[str] = mapped_column(String(64), nullable=False)

    __table_args__ = (UniqueConstraint("user_id", "log_date_token", name="uq_user_daily_log_date"),)

    user: Mapped[User] = relationship("User", back_populates="daily_logs")

    @property
    def log_date(self) -> date:
        d = decrypt_date(self._log_date_enc)
        if d is None:
            raise ValueError("Corrupted log_date ciphertext")
        return d

    @log_date.setter
    def log_date(self, value: date) -> None:
        self._log_date_enc = encrypt_date(value) or ""
        self.log_date_token = _compute_blind_token(value.isoformat())

    @property
    def flow(self) -> str | None:
        return decrypt_str(self._flow_enc)

    @flow.setter
    def flow(self, value: str | None) -> None:
        self._flow_enc = encrypt_str(value) if value else None

    @property
    def symptoms(self) -> list[str]:
        return decrypt_json(self._symptoms_enc) or []

    @symptoms.setter
    def symptoms(self, value: list[str] | None) -> None:
        self._symptoms_enc = encrypt_json(value) if value else None

    @property
    def mood(self) -> str | None:
        return decrypt_str(self._mood_enc)

    @mood.setter
    def mood(self, value: str | None) -> None:
        self._mood_enc = encrypt_str(value) if value else None

    @property
    def note(self) -> str | None:
        return decrypt_str(self._note_enc)

    @note.setter
    def note(self, value: str | None) -> None:
        self._note_enc = encrypt_str(value) if value else None
