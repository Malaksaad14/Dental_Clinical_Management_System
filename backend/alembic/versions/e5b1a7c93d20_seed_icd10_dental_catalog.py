"""seed dental ICD-10 catalog

Revision ID: e5b1a7c93d20
Revises: d4a9e17c3b52
Create Date: 2026-12-09 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

from app.services.icd10_catalog import DENTAL_ICD10_CODES

revision: str = "e5b1a7c93d20"
down_revision: Union[str, Sequence[str], None] = "d4a9e17c3b52"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

icd10_codes = sa.table("icd10_codes", sa.column("code", sa.String), sa.column("description", sa.String))


def upgrade() -> None:
    """Insert catalog codes that are not there yet (existing rows are left untouched)."""
    bind = op.get_bind()
    existing = {row[0] for row in bind.execute(sa.select(icd10_codes.c.code))}
    missing = [{"code": c, "description": d} for c, d in DENTAL_ICD10_CODES if c not in existing]
    if missing:
        op.bulk_insert(icd10_codes, missing)


def downgrade() -> None:
    """Remove only the codes this migration could have added and that nothing references."""
    bind = op.get_bind()
    codes = [c for c, _ in DENTAL_ICD10_CODES]
    used_in_invoices = {r[0] for r in bind.execute(sa.text("SELECT DISTINCT icd10_code FROM invoice_items WHERE icd10_code IS NOT NULL"))}
    used_in_notes = {r[0] for r in bind.execute(sa.text(
        "SELECT DISTINCT c.code FROM icd10_codes c JOIN clinical_notes n ON n.icd10_code_id = c.id"))}
    removable = [c for c in codes if c not in used_in_invoices and c not in used_in_notes]
    if removable:
        bind.execute(sa.delete(icd10_codes).where(icd10_codes.c.code.in_(removable)))
