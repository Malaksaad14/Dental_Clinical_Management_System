"""Dental radiology request -> worklist -> uploaded study -> patient history."""
from datetime import date, datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import current_user
from app.core.clinic_permissions import require_staff_type, patient_access
from app.db.database import get_db
from app.models import Appointment, Patient, User
from app.models.radiology import RadiologyOrder

router = APIRouter(prefix='/radiology/orders', tags=['Radiology worklist'])

class OrderCreate(BaseModel):
    patient_id: int = Field(gt=0)
    appointment_id: int | None = Field(default=None, gt=0)
    exam: str = Field(min_length=3, max_length=100)
    indication: str = Field(min_length=3, max_length=2000)
    requested_for: date | None = None

class OrderOut(BaseModel):
    id: int
    patient_id: int
    patient_name: str
    requested_by: int
    appointment_id: int | None
    exam: str
    indication: str
    requested_for: date | None
    status: str
    study_id: int | None
    created_at: datetime
    completed_at: datetime | None

class OrderUpdate(BaseModel):
    status: Literal['cancelled']


def as_out(db: Session, o: RadiologyOrder) -> OrderOut:
    p = db.get(Patient, o.patient_id)
    return OrderOut(id=o.id, patient_id=o.patient_id,
                    patient_name=f'{p.first_name} {p.last_name}' if p else 'Unknown patient',
                    requested_by=o.requested_by, appointment_id=o.appointment_id,
                    exam=o.exam, indication=o.indication, requested_for=o.requested_for,
                    status=o.status, study_id=o.study_id, created_at=o.created_at,
                    completed_at=o.completed_at)


@router.post('', response_model=OrderOut, status_code=201)
def create_order(body: OrderCreate, user: Annotated[User, Depends(current_user)], db: Annotated[Session, Depends(get_db)]):
    require_staff_type(db, user, 'dentist')
    patient_access(db, user, body.patient_id, write=True)
    if not db.get(Patient, body.patient_id):
        raise HTTPException(404, 'Patient not found')
    if body.appointment_id:
        ap = db.get(Appointment, body.appointment_id)
        if not ap or ap.patient_id != body.patient_id:
            raise HTTPException(422, 'Appointment does not belong to the selected patient')
    order = RadiologyOrder(patient_id=body.patient_id, appointment_id=body.appointment_id,
                           requested_by=user.id, exam=body.exam.strip(), indication=body.indication.strip(),
                           requested_for=body.requested_for, status='pending')
    db.add(order)
    db.commit()
    db.refresh(order)
    return as_out(db, order)


@router.get('', response_model=list[OrderOut])
def list_orders(user: Annotated[User, Depends(current_user)], db: Annotated[Session, Depends(get_db)],
                patient_id: int | None = None, status: str | None = None):
    kind = require_staff_type(db, user, 'dentist', 'radiologist')
    q = select(RadiologyOrder)
    if kind == 'dentist':
        q = q.where(RadiologyOrder.requested_by == user.id)
    if patient_id is not None:
        if kind == 'dentist':
            patient_access(db, user, patient_id)
        q = q.where(RadiologyOrder.patient_id == patient_id)
    if status:
        if status not in ('pending', 'completed', 'cancelled'):
            raise HTTPException(422, 'Invalid status')
        q = q.where(RadiologyOrder.status == status)
    return [as_out(db, o) for o in db.scalars(q.order_by(RadiologyOrder.created_at.desc()).limit(300)).all()]


@router.patch('/{order_id}', response_model=OrderOut)
def cancel_order(order_id: int, body: OrderUpdate, user: Annotated[User, Depends(current_user)], db: Annotated[Session, Depends(get_db)]):
    require_staff_type(db, user, 'dentist')
    order = db.query(RadiologyOrder).filter(RadiologyOrder.id == order_id).with_for_update().first()
    if not order:
        raise HTTPException(404, 'Order not found')
    if user.role != 'admin' and order.requested_by != user.id:
        raise HTTPException(404, 'Order not found')
    if order.status != 'pending':
        raise HTTPException(409, 'Only pending orders may be cancelled')
    order.status = 'cancelled'
    db.commit()
    return as_out(db, order)
