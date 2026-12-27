"""Clinic reporting for the administrator workspace."""

from collections import Counter
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.deps import allow_roles
from app.db.database import get_db
from app.models import Appointment, ClinicalNote, ICD10Code, Invoice, InvoiceItem, Patient, Payment, User
from app.schemas.icd10 import ICD10Report, ICD10UsageRow

router = APIRouter(prefix="/reports", tags=["Reports"], dependencies=[Depends(allow_roles("admin"))])
CAIRO = ZoneInfo("Africa/Cairo")


class Summary(BaseModel):
    new_patients: int
    received: Decimal
    appointments: dict[str, int]
    completed_by_day: dict[date, int]


@router.get("/summary", response_model=Summary)
def report_summary(start: date, end: date, db: Session = Depends(get_db)) -> Summary:
    """Count registrations, appointment outcomes and receipts across inclusive clinic dates."""
    if end < start or start == date.min or end == date.max:
        raise HTTPException(422, "Choose a valid reporting period.")
    lower = datetime.combine(start, time.min, CAIRO).astimezone(timezone.utc)
    upper = datetime.combine(end + timedelta(days=1), time.min, CAIRO).astimezone(timezone.utc)

    patients = db.scalar(select(func.count(Patient.id)).join(User, User.id == Patient.user_id)
                         .where(User.created_at >= lower, User.created_at < upper, User.role == "patient"))
    # Billing stores paid_at as a timezone-naive UTC timestamp.
    received = db.scalar(select(func.sum(Payment.amount)).where(
        Payment.paid_at >= lower.replace(tzinfo=None), Payment.paid_at < upper.replace(tzinfo=None),
        Payment.status == "completed",
    ))
    counts = dict.fromkeys(("scheduled", "completed", "cancelled", "no_show"), 0)
    daily = Counter()
    rows = db.execute(select(Appointment.start_time, Appointment.status).where(
        Appointment.start_time >= lower, Appointment.start_time < upper
    ).order_by(Appointment.start_time))
    for timestamp, status in rows:
        if timestamp.tzinfo is None:
            timestamp = timestamp.replace(tzinfo=timezone.utc)
        day = timestamp.astimezone(CAIRO).date()
        daily[day] += int(status == "completed")
        counts[status] = counts.get(status, 0) + 1
    return Summary(new_patients=patients, received=received or Decimal("0.00"),
                   appointments=counts, completed_by_day=dict(daily))


@router.get("/icd10", response_model=ICD10Report)
def report_icd10(start: date, end: date, db: Session = Depends(get_db)) -> ICD10Report:
    """Billing and diagnoses by ICD-10 code for invoices issued / notes written in the period."""
    if end < start or start == date.min or end == date.max:
        raise HTTPException(422, "Choose a valid reporting period.")
    lower = datetime.combine(start, time.min, CAIRO).astimezone(timezone.utc).replace(tzinfo=None)
    upper = datetime.combine(end + timedelta(days=1), time.min, CAIRO).astimezone(timezone.utc).replace(tzinfo=None)

    in_period = (Invoice.issue_date >= start, Invoice.issue_date <= end, Invoice.status != "cancelled")
    billed = db.execute(
        select(InvoiceItem.icd10_code, func.count(InvoiceItem.id),
               func.count(func.distinct(InvoiceItem.invoice_id)), func.sum(InvoiceItem.line_total))
        .join(Invoice, Invoice.id == InvoiceItem.invoice_id)
        .where(*in_period, InvoiceItem.icd10_code.is_not(None))
        .group_by(InvoiceItem.icd10_code)
    ).all()
    uncoded = db.scalar(select(func.count(InvoiceItem.id)).join(Invoice, Invoice.id == InvoiceItem.invoice_id)
                        .where(*in_period, InvoiceItem.icd10_code.is_(None))) or 0
    diagnosed = dict(db.execute(
        select(ICD10Code.code, func.count(ClinicalNote.id))
        .join(ClinicalNote, ClinicalNote.icd10_code_id == ICD10Code.id)
        .where(ClinicalNote.created_at >= lower, ClinicalNote.created_at < upper)
        .group_by(ICD10Code.code)
    ).all())

    rows: dict[str, ICD10UsageRow] = {}
    for code, lines, invoices, total in billed:
        rows[code] = ICD10UsageRow(code=code, invoice_lines=lines, invoices=invoices,
                                   billed_total=str(Decimal(total or 0).quantize(Decimal("0.01"))))
    for code, count in diagnosed.items():
        rows.setdefault(code, ICD10UsageRow(code=code)).diagnoses = count
    descriptions = dict(db.execute(select(ICD10Code.code, ICD10Code.description)
                                   .where(ICD10Code.code.in_(list(rows)))).all()) if rows else {}
    for code, row in rows.items():
        row.description = descriptions.get(code)
    ordered = sorted(rows.values(), key=lambda r: (-Decimal(r.billed_total), -r.diagnoses, r.code))
    return ICD10Report(rows=ordered, uncoded_lines=uncoded,
                       total_lines=uncoded + sum(r.invoice_lines for r in ordered))
