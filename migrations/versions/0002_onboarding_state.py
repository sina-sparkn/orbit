"""Add onboarding state and cycle preference fields to users table.

Revision ID: 0002_onboarding_state
Revises: 0001_initial
Create Date: 2026-11-14 15:30:00.000000

"""

import sqlalchemy as sa
from alembic import op

revision: str = "0002_onboarding_state"
down_revision: str | None = "0001_initial"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "onboarding_step",
            sa.String(length=32),
            nullable=False,
            server_default="welcome",
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "typical_cycle_length",
            sa.Integer(),
            nullable=True,
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "is_approximate_period",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "is_approximate_period")
    op.drop_column("users", "typical_cycle_length")
    op.drop_column("users", "onboarding_step")
