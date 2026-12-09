"""Private diagrams, station roles and durable study submissions."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.mysql import MEDIUMBLOB
revision = "d3100902"
down_revision = "c34d02091001"
branch_labels = depends_on = None

def identifier():
    return sa.Column("id", sa.String(36), primary_key=True)

def owner(name="user_id", **kw):
    return sa.Column(name, sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), **kw)

def upgrade():
    op.create_table("study_diagrams", identifier(), owner(index=True, nullable=False),
        sa.Column("title", sa.String(100), nullable=False), sa.Column("mime", sa.String(24), nullable=False),
        sa.Column("image",sa.LargeBinary().with_variant(MEDIUMBLOB(),"mysql"),nullable=False),
        sa.Column("masks",sa.JSON,nullable=False), sa.Column("version",sa.Integer,nullable=False))
    op.create_table("study_submissions", identifier(),owner(primary_key=True),sa.Column("payload",sa.JSON,nullable=False),sa.Column("result",sa.JSON,nullable=False))
    op.create_table("clinical_stations", identifier(),owner("candidate",index=True,nullable=False),owner("patient",index=True),
        sa.Column("deadline",sa.DateTime(timezone=True)),sa.Column("finished",sa.Boolean,nullable=False),sa.Column("feedback",sa.JSON))
    op.create_table("offline_packs",identifier(),owner(index=True,nullable=False),sa.Column("items",sa.JSON,nullable=False),sa.Column("answers",sa.JSON))
    op.add_column("saved_items",sa.Column("visual",sa.JSON))
    op.add_column("feature_states",sa.Column("syllabus",sa.JSON))

def downgrade():
    op.drop_column("feature_states","syllabus")
    op.drop_column("saved_items","visual")
    for table in ("offline_packs","clinical_stations","study_submissions","study_diagrams"):
        op.drop_table(table)
