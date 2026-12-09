"""Keep notebook annotations and retry history alongside existing attempts."""
from alembic import op
import sqlalchemy as sa

revision = "c34d02091001"
down_revision = "b12c6904da22"
branch_labels = depends_on = None

def upgrade():
    op.add_column("attempts", sa.Column("retry_of", sa.String(36)))
    op.create_index("ix_attempts_retry_of", "attempts", ["retry_of"])
    op.add_column("attempts", sa.Column("reason", sa.String(80)))
    op.add_column("attempts", sa.Column("review_due", sa.Date()))

def downgrade():
    op.drop_index("ix_attempts_retry_of", table_name="attempts")
    for name in ("retry_of", "reason", "review_due"):
        op.drop_column("attempts", name)
