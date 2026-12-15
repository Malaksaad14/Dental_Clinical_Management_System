from typing import List, Dict
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.auth_dependencies import clinical_access, require_patient_or_clinical
from app.models.dental import ToothRecord, ClinicalNote
from app.models.base_entities import Patient, Staff
from app.schemas.dental import (
    ToothRecordCreate,
    ToothRecordOut,
    DentalChartOverview,
    ClinicalNoteCreate,
    ClinicalNoteOut
)

from app.core.deps import current_user
from app.core.clinic_permissions import patient_access, doctor_staff_id
from app.models import User

router = APIRouter(prefix="/dental", tags=["Dental Records & Charting"])

@router.post("/tooth-records", response_model=ToothRecordOut, status_code=status.HTTP_201_CREATED, dependencies=[Depends(clinical_access)])
def record_tooth_condition(record_in: ToothRecordCreate, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Record a clinical finding or condition for a specific tooth."""
    patient_access(db, user, record_in.patient_id, write=True)
    patient = db.query(Patient).filter(Patient.id == record_in.patient_id).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    # Do not trust the client-provided author for clinician submissions.
    if user.role == 'admin':
        staff = db.query(Staff).filter(Staff.id == record_in.recorded_by).first() if record_in.recorded_by else None
        if not staff or staff.staff_type != 'dentist':
            raise HTTPException(422, 'Select a dentist to author a record')
        final_recorded_by = staff.id
    else:
        final_recorded_by = doctor_staff_id(db, user)

    record = ToothRecord(
        patient_id=record_in.patient_id,
        recorded_by=final_recorded_by,
        tooth_number=record_in.tooth_number,
        surface=record_in.surface,
        condition=record_in.condition.lower(),
        notes=record_in.notes
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


@router.get("/patients/{patient_id}/chart", response_model=DentalChartOverview, dependencies=[Depends(require_patient_or_clinical)])
def get_patient_dental_chart(patient_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """
    Get full dental chart for a patient, grouped by tooth number.
    Ideal for direct consumption by the frontend Dental Chart UI.
    """
    patient_access(db, user, patient_id)
    patient = db.query(Patient).filter(Patient.id == patient_id).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    records = db.query(ToothRecord).filter(ToothRecord.patient_id == patient_id).order_by(ToothRecord.recorded_at.desc()).all()
    
    teeth_map: Dict[int, List[ToothRecordOut]] = {}
    for r in records:
        if r.tooth_number not in teeth_map:
            teeth_map[r.tooth_number] = []
        teeth_map[r.tooth_number].append(ToothRecordOut.model_validate(r))

    return DentalChartOverview(patient_id=patient_id, teeth=teeth_map)


@router.get("/patients/{patient_id}/tooth-records", response_model=List[ToothRecordOut], dependencies=[Depends(require_patient_or_clinical)])
def get_tooth_records_history(patient_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Get complete chronological history of dental records for a patient."""
    patient_access(db, user, patient_id)
    return db.query(ToothRecord).filter(ToothRecord.patient_id == patient_id).order_by(ToothRecord.recorded_at.desc()).all()


@router.delete("/tooth-records/{record_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(clinical_access)])
def delete_tooth_record(record_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Delete a mistaken tooth record entry."""
    record = db.query(ToothRecord).filter(ToothRecord.id == record_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Record not found")
    patient_access(db, user, record.patient_id, write=True)
    db.delete(record)
    db.commit()
    return None


# --- Clinical Notes ---
@router.post("/clinical-notes", response_model=ClinicalNoteOut, status_code=status.HTTP_201_CREATED, dependencies=[Depends(clinical_access)])
def create_clinical_note(note_in: ClinicalNoteCreate, db: Session = Depends(get_db), user: User = Depends(current_user)):
    patient_access(db, user, note_in.patient_id, write=True)
    if user.role != 'admin':
        note = ClinicalNote(**{**note_in.model_dump(), 'staff_id': doctor_staff_id(db, user)})
    else:
        author = db.get(Staff, note_in.staff_id)
        if not author or author.staff_type != 'dentist':
            raise HTTPException(422, 'Clinical notes require a dentist author')
        note = ClinicalNote(**note_in.model_dump())
    db.add(note)
    db.commit()
    db.refresh(note)
    return note


@router.get("/patients/{patient_id}/clinical-notes", response_model=List[ClinicalNoteOut], dependencies=[Depends(require_patient_or_clinical)])
def get_patient_clinical_notes(patient_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    patient_access(db, user, patient_id)
    return db.query(ClinicalNote).filter(ClinicalNote.patient_id == patient_id).order_by(ClinicalNote.created_at.desc()).all()
