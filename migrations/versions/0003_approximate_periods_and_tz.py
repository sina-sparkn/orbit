"""Add is_approximate to periods and is_approx_tz to users.

Revision ID: 0003_approximate_periods_and_tz
Revises: 0002_onboarding_state
Create Date: 2026-11-16 14:00:00.000000

"""

import sqlalchemy as sa
from alembic import op

revision: str = "0003_approximate_periods_and_tz"
down_revision: str | None = "0002_onboarding_state"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.add_column(
        "periods",
        sa.Column(
            "is_approximate",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "is_approx_tz",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "is_approx_tz")
    op.drop_column("periods", "is_approximate")
