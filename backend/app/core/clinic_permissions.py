"""Centralized RBAC and patient record scoping.

Checks happen server-side. Navigation visibility is not an authorization control.
"""
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.models import Appointment, Patient, Staff, User


def staff_type(db: Session, user: User) -> str | None:
    if user.role != 'clinical_staff':
        return None
    return db.scalar(select(Staff.staff_type).where(Staff.user_id == user.id))


def require_staff_type(db: Session, user: User, *allowed: str) -> str:
    if user.role == 'admin':
        return 'admin'
    kind = staff_type(db, user)
    if kind not in allowed:
        raise HTTPException(status_code=403, detail='Not permitted for this staff role')
    return kind


def doctor_staff_id(db: Session, user: User) -> int:
    staff = db.scalar(select(Staff).where(Staff.user_id == user.id, Staff.staff_type == 'dentist'))
    if not staff:
        raise HTTPException(status_code=403, detail='Dentist account required')
    return staff.id


def assigned_dentist(db: Session, user: User, patient_id: int) -> bool:
    staff_id = doctor_staff_id(db, user)
    return bool(db.scalar(select(Appointment.id).where(
        Appointment.dentist_id == staff_id, Appointment.patient_id == patient_id).limit(1)))


def patient_access(db: Session, user: User, patient_id: int, *, write: bool = False, imaging: bool = False) -> None:
    """404 for disallowed patient relationships, without revealing whether a patient exists.

    Admin may access all. Dentist only patients who have had an appointment with them.
    Radiologist may view imaging ONLY for a patient on the radiology order worklist.
    Patients can read their own clinical records, never edit them.
    """
    if user.role == 'admin':
        return
    if user.role == 'patient':
        if not write and db.scalar(select(Patient.id).where(Patient.user_id == user.id, Patient.id == patient_id)):
            return
        raise HTTPException(status_code=404, detail='Patient record not found')
    kind = staff_type(db, user)
    if kind == 'dentist' and assigned_dentist(db, user, patient_id):
        return
    if not write and imaging and kind == 'radiologist':
        from app.models.radiology import RadiologyOrder
        if db.scalar(select(RadiologyOrder.id).where(RadiologyOrder.patient_id == patient_id).limit(1)):
            return
    raise HTTPException(status_code=404, detail='Patient record not found')
