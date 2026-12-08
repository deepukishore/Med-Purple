"""Persist source-grounded decks, schedules, and multiplayer quiz rounds."""
from alembic import op
import sqlalchemy as sa

revision = "a12d00478ec1"
down_revision = "8d6f24b1c903"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "recall_decks",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("title", sa.String(150), nullable=False),
        sa.Column("source", sa.JSON(), nullable=False),
        sa.Column("cards", sa.JSON(), nullable=False),
        sa.Column("podcast", sa.JSON(), nullable=False),
        sa.Column("progress", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "recall_rounds",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("deck_id", sa.String(36), sa.ForeignKey("recall_decks.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("challenge", sa.String(36), index=True),
        sa.Column("mode", sa.String(16), nullable=False),
        sa.Column("items", sa.JSON(), nullable=False),
        sa.Column("answers", sa.JSON(), nullable=False),
        sa.Column("deadline", sa.DateTime(timezone=True)),
        sa.Column("xp", sa.Integer(), nullable=False),
        sa.UniqueConstraint("challenge", "user_id"),
    )


def downgrade():
    op.drop_table("recall_rounds")
    op.drop_table("recall_decks")
