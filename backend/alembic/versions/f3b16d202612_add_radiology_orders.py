"""Link radiology worklist orders to patient, appointment, and resulting study.

Revision ID: f3b16d202612
Revises: e5b1a7c93d20
"""
from alembic import op
import sqlalchemy as sa
revision = 'f3b16d202612'
down_revision = 'e5b1a7c93d20'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('radiology_orders',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('patient_id', sa.Integer(), sa.ForeignKey('patients.id'), nullable=False),
        sa.Column('requested_by', sa.Integer(), sa.ForeignKey('users.id'), nullable=False),
        sa.Column('appointment_id', sa.Integer(), sa.ForeignKey('appointments.id'), nullable=True),
        sa.Column('exam', sa.String(100), nullable=False),
        sa.Column('indication', sa.Text(), nullable=False),
        sa.Column('requested_for', sa.Date(), nullable=True),
        sa.Column('status', sa.String(20), nullable=False, server_default='pending'),
        sa.Column('study_id', sa.Integer(), sa.ForeignKey('imaging_studies.id'), unique=True, nullable=True),
        sa.Column('completed_by', sa.Integer(), sa.ForeignKey('users.id'), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('completed_at', sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index('ix_radiology_orders_patient_id', 'radiology_orders', ['patient_id'])


def downgrade():
    op.drop_index('ix_radiology_orders_patient_id', table_name='radiology_orders')
    op.drop_table('radiology_orders')
