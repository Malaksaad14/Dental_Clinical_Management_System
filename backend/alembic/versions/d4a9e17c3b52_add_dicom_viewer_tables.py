from alembic import op
import sqlalchemy as sa

revision = "d4a9e17c3b52"
down_revision = "b7e4c2d91a10"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("imaging_volumes",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("study_id", sa.Integer(), sa.ForeignKey("imaging_studies.id"), nullable=False, unique=True),
        sa.Column("path", sa.String(500), nullable=False),
        sa.Column("depth", sa.Integer(), nullable=False),
        sa.Column("rows", sa.Integer(), nullable=False),
        sa.Column("cols", sa.Integer(), nullable=False),
        sa.Column("spacing", sa.JSON(), nullable=False),
        sa.Column("value_offset", sa.Integer(), nullable=False),
        sa.Column("value_min", sa.Integer(), nullable=False),
        sa.Column("value_max", sa.Integer(), nullable=False),
        sa.Column("window_center", sa.Float(), nullable=False),
        sa.Column("window_width", sa.Float(), nullable=False))

    op.create_table("imaging_annotations",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("study_id", sa.Integer(), sa.ForeignKey("imaging_studies.id"), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("text", sa.Text()),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))
    op.create_index("ix_imaging_annotations_study_id", "imaging_annotations", ["study_id"])

    op.create_table("imaging_snapshots",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("study_id", sa.Integer(), sa.ForeignKey("imaging_studies.id"), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("file_path", sa.String(500), nullable=False),
        sa.Column("note", sa.Text()),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))
    op.create_index("ix_imaging_snapshots_study_id", "imaging_snapshots", ["study_id"])


def downgrade():
    op.drop_table("imaging_snapshots")
    op.drop_table("imaging_annotations")
    op.drop_table("imaging_volumes")
