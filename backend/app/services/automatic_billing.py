"""Idempotent, transaction-scoped creation of invoices for completed visits.

Appointment callers must hold a row lock and must commit together with the invoice.
No invoice is generated for a new HL7 booking until the visit is marked completed.
"""
from datetime import date
from decimal import Decimal
from sqlalchemy.orm import Session

from app.models import Appointment, Invoice, InvoiceItem, Service
from app.services import billing_service


def invoice_for_completed_visit(db: Session, appointment: Appointment, user_id: int | None) -> Invoice | None:
    if appointment.status != 'completed':
        return None
    # Existing manual invoice for this visit has precedence. Do not double-charge.
    existing = db.query(Invoice).filter(
        Invoice.appointment_id == appointment.id, Invoice.status != 'cancelled'
    ).order_by(Invoice.id).first()
    if existing:
        return existing
    service = db.get(Service, appointment.service_id)
    if service is None:
        raise ValueError('The completed appointment service is missing from the catalog')
    price = billing_service.money(service.price)
    invoice = Invoice(
        invoice_number=billing_service.temp_invoice_number(),
        patient_id=appointment.patient_id,
        appointment_id=appointment.id,
        issue_date=date.today(),
        due_date=date.today(),
        notes=f'Automatically generated for completed appointment #{appointment.id}',
        created_by=user_id,
        status='unpaid',
    )
    invoice.items.append(InvoiceItem(
        service_id=service.id, description=service.name, quantity=1,
        unit_price=price, line_total=price,
    ))
    billing_service.apply_totals(invoice, Decimal('0'), Decimal('0'))
    db.add(invoice)
    db.flush()
    invoice.invoice_number = billing_service.final_invoice_number(invoice)
    return invoice
