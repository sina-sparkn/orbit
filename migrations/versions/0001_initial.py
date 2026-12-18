"""Initial migration creating users, periods, and daily_logs tables.

Revision ID: 0001_initial
Revises:
Create Date: 2026-11-13 19:30:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0001_initial"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("telegram_id", sa.BigInteger(), nullable=False),
        sa.Column("tz", sa.String(length=64), nullable=False, server_default="UTC"),
        sa.Column("lang", sa.String(length=16), nullable=False, server_default="en"),
        sa.Column("consent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("consent_version", sa.String(length=32), nullable=True),
        sa.Column("reminders_on", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("remind_time", sa.Time(), nullable=False, server_default="09:00:00"),
        sa.Column("remind_days_before", sa.Integer(), nullable=False, server_default="2"),
        sa.Column("fertile_msgs_on", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_teen", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_pregnant", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("predictions_paused", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("telegram_id", name="uq_users_telegram_id"),
    )
    op.create_index("ix_users_telegram_id", "users", ["telegram_id"], unique=True)

    op.create_table(
        "periods",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("start_date_enc", sa.Text(), nullable=False),
        sa.Column("end_date_enc", sa.Text(), nullable=True),
        sa.Column("start_date_token", sa.String(length=64), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "start_date_token", name="uq_user_period_start"),
    )
    op.create_index("ix_periods_user_id", "periods", ["user_id"])

    op.create_table(
        "daily_logs",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("log_date_enc", sa.Text(), nullable=False),
        sa.Column("flow_enc", sa.Text(), nullable=True),
        sa.Column("symptoms_enc", sa.Text(), nullable=True),
        sa.Column("mood_enc", sa.Text(), nullable=True),
        sa.Column("note_enc", sa.Text(), nullable=True),
        sa.Column("log_date_token", sa.String(length=64), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "log_date_token", name="uq_user_daily_log_date"),
    )
    op.create_index("ix_daily_logs_user_id", "daily_logs", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_daily_logs_user_id", table_name="daily_logs")
    op.drop_table("daily_logs")
    op.drop_index("ix_periods_user_id", table_name="periods")
    op.drop_table("periods")
    op.drop_index("ix_users_telegram_id", table_name="users")
    op.drop_table("users")
