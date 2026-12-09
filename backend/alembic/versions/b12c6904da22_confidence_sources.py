"""Keep confidence on practice attempts and private originals for source citations."""
import sqlalchemy as sa
from sqlalchemy.dialects.mysql import MEDIUMBLOB
from alembic import op

revision = "b12c6904da22"
down_revision = "a12d00478ec1"
branch_labels = depends_on = None


def upgrade():
    op.add_column("attempts", sa.Column("confidence", sa.String(8)))
    op.add_column("mcq_exam_sessions", sa.Column("confidences", sa.JSON()))
    op.create_table("recall_pdfs",
                    sa.Column("deck_id", sa.String(36), sa.ForeignKey("recall_decks.id", ondelete="CASCADE"), primary_key=True),
                    sa.Column("content", sa.LargeBinary().with_variant(MEDIUMBLOB(), "mysql"), nullable=False))


def downgrade():
    op.drop_table("recall_pdfs")
    op.drop_column("mcq_exam_sessions", "confidences")
    op.drop_column("attempts", "confidence")
