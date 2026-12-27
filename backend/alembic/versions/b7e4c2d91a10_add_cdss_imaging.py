from alembic import op
import sqlalchemy as sa

revision = "b7e4c2d91a10"
down_revision = "c82f910b21aa"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("imaging_studies",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("patient_id", sa.Integer(), sa.ForeignKey("patients.id"), nullable=False),
        sa.Column("uploaded_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("modality", sa.String(20)),
        sa.Column("region", sa.String(30), nullable=False),
        sa.Column("original_filename", sa.String(255), nullable=False),
        sa.Column("original_path", sa.String(500), nullable=False),
        sa.Column("preview_path", sa.String(500), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("dicom_meta", sa.JSON()),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))
    op.create_index("ix_imaging_studies_patient_id", "imaging_studies", ["patient_id"])

    op.create_table("cdss_analyses",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("study_id", sa.Integer(), sa.ForeignKey("imaging_studies.id"), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("model_version", sa.String(80), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("summary", sa.Text()),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))
    op.create_index("ix_cdss_analyses_study_id", "cdss_analyses", ["study_id"])

    op.create_table("cdss_findings",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("analysis_id", sa.Integer(), sa.ForeignKey("cdss_analyses.id"), nullable=False),
        sa.Column("label", sa.String(50), nullable=False),
        sa.Column("tooth_fdi", sa.Integer()),
        sa.Column("confidence", sa.Float(), nullable=False),
        sa.Column("bbox", sa.JSON(), nullable=False),
        sa.Column("severity", sa.String(20), nullable=False),
        sa.Column("recommendation", sa.Text()),
        sa.Column("icd10", sa.String(10)),
        sa.Column("review_status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("review_note", sa.Text()),
        sa.Column("reviewed_by", sa.Integer(), sa.ForeignKey("users.id")),
        sa.Column("reviewed_at", sa.DateTime(timezone=True)),
        sa.Column("treatment_plan_item_id", sa.Integer(), sa.ForeignKey("treatment_plan_items.id")))
    op.create_index("ix_cdss_findings_analysis_id", "cdss_findings", ["analysis_id"])


def downgrade():
    op.drop_table("cdss_findings")
    op.drop_table("cdss_analyses")
    op.drop_table("imaging_studies")