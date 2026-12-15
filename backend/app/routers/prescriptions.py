from typing import List, Optional
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, joinedload
from app.core.database import get_db
from app.core.auth_dependencies import clinical_access, require_patient_or_clinical
from app.models.prescription import Prescription, PrescriptionItem
from app.models.base_entities import Patient, Staff
from app.schemas.prescription import PrescriptionCreate, PrescriptionOut

class PrescriptionUpdate(BaseModel):
    notes: Optional[str] = None

from app.core.deps import current_user
from app.core.clinic_permissions import patient_access, doctor_staff_id
from app.models import User

router = APIRouter(prefix="/prescriptions", tags=["Prescriptions"])

@router.post("", response_model=PrescriptionOut, status_code=status.HTTP_201_CREATED, dependencies=[Depends(clinical_access)])
def create_prescription(rx_in: PrescriptionCreate, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Issue a new prescription with medications."""
    patient_access(db, user, rx_in.patient_id, write=True)
    patient = db.query(Patient).filter(Patient.id == rx_in.patient_id).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    if user.role == 'admin':
        staff = db.query(Staff).filter(Staff.id == rx_in.dentist_id, Staff.staff_type == 'dentist').first()
        if not staff:
            raise HTTPException(422, 'Select a valid dentist')
        final_dentist_id = staff.id
    else:
        final_dentist_id = doctor_staff_id(db, user)

    rx = Prescription(
        patient_id=rx_in.patient_id,
        dentist_id=final_dentist_id,
        appointment_id=rx_in.appointment_id,
        notes=rx_in.notes
    )
    db.add(rx)
    db.flush()

    for item_data in rx_in.items:
        rx_item = PrescriptionItem(
            prescription_id=rx.id,
            drug_name=item_data.drug_name,
            dosage=item_data.dosage,
            frequency=item_data.frequency,
            duration=item_data.duration
        )
        db.add(rx_item)

    db.commit()
    db.refresh(rx)
    return rx


@router.get("/patients/{patient_id}", response_model=List[PrescriptionOut], dependencies=[Depends(require_patient_or_clinical)])
def get_patient_prescriptions(patient_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Get all prescriptions issued for a patient."""
    patient_access(db, user, patient_id)
    return db.query(Prescription).options(
        joinedload(Prescription.items)
    ).filter(Prescription.patient_id == patient_id).order_by(Prescription.issued_at.desc()).all()


@router.get("/{prescription_id}", response_model=PrescriptionOut, dependencies=[Depends(clinical_access)])
def get_prescription(prescription_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    rx = db.query(Prescription).options(
        joinedload(Prescription.items)
    ).filter(Prescription.id == prescription_id).first()
    if not rx:
        raise HTTPException(status_code=404, detail="Prescription not found")
    patient_access(db, user, rx.patient_id)
    return rx


@router.patch("/{prescription_id}", response_model=PrescriptionOut, dependencies=[Depends(clinical_access)])
def update_prescription(prescription_id: int, rx_update: PrescriptionUpdate, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Update prescription notes."""
    rx = db.query(Prescription).options(joinedload(Prescription.items)).filter(Prescription.id == prescription_id).first()
    if not rx:
        raise HTTPException(status_code=404, detail="Prescription not found")
    patient_access(db, user, rx.patient_id, write=True)
    if rx_update.notes is not None:
        rx.notes = rx_update.notes
    db.commit()
    db.refresh(rx)
    return rx


@router.delete("/{prescription_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(clinical_access)])
def delete_prescription(prescription_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Delete a prescription and its medication items."""
    rx = db.query(Prescription).filter(Prescription.id == prescription_id).first()
    if not rx:
        raise HTTPException(status_code=404, detail="Prescription not found")
    patient_access(db, user, rx.patient_id, write=True)
    db.delete(rx)
    db.commit()
    return None
