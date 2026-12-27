"""Tests for core role scoping and billing on completed appointments.

Run from backend: python -m pytest tests/test_clinic_workflow.py -q
"""
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.clinic_permissions import patient_access
from app.db.database import Base
from app.models import Appointment, Chair, Invoice, Patient, Service, Staff, User
from app.services.automatic_billing import invoice_for_completed_visit


@pytest.fixture
def context():
    engine = create_engine('sqlite://', poolclass=StaticPool, connect_args={'check_same_thread': False})
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine, expire_on_commit=False)()
    doctor = User(email='doctor@example.test', role='clinical_staff', password_hash='test')
    other = User(email='other@example.test', role='clinical_staff', password_hash='test')
    account = User(email='patient@example.test', role='patient', password_hash='test')
    db.add_all([doctor, other, account]); db.flush()
    s1 = Staff(user_id=doctor.id, staff_type='dentist', first_name='Doctor', last_name='One')
    s2 = Staff(user_id=other.id, staff_type='dentist', first_name='Doctor', last_name='Two')
    patient = Patient(user_id=account.id, first_name='Sample', last_name='Patient')
    service = Service(code='EXAM', name='Clinical examination', price=Decimal('275.00'), duration_minutes=30)
    chair = Chair(name='1')
    db.add_all([s1,s2,patient,service,chair]); db.flush()
    now = datetime.now(timezone.utc)
    appointment = Appointment(patient_id=patient.id, dentist_id=s1.id, chair_id=chair.id,
                              service_id=service.id, start_time=now-timedelta(hours=2),
                              end_time=now-timedelta(hours=1, minutes=30), status='completed')
    db.add(appointment); db.flush()
    yield db, doctor, other, account, patient, appointment
    db.close()
    engine.dispose()


def test_completed_appointment_invoice_is_idempotent(context):
    db, doctor, _, _, patient, appointment = context
    first = invoice_for_completed_visit(db, appointment, doctor.id)
    second = invoice_for_completed_visit(db, appointment, doctor.id)
    assert first.id == second.id
    assert first.patient_id == patient.id
    assert first.total == Decimal('275.00')
    assert first.status == 'unpaid'
    assert first.balance_due == Decimal('275.00')
    assert db.query(Invoice).count() == 1


def test_dentist_is_scoped_to_own_patients(context):
    db, doctor, other, account, patient, _ = context
    patient_access(db, doctor, patient.id)
    patient_access(db, account, patient.id)
    with pytest.raises(HTTPException) as e:
        patient_access(db, other, patient.id)
    assert e.value.status_code == 404
    with pytest.raises(HTTPException):
        patient_access(db, account, patient.id, write=True)


def test_appointment_response_includes_patient_name(context):
    from app.routers.appointments import appointment_out
    db, _, _, _, patient, appointment = context
    response = appointment_out(db, appointment)
    assert response.patient_id == patient.id
    assert response.patient_name == 'Sample Patient'
