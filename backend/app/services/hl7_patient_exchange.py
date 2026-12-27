"""Patient data shared by the HL7 encoder and receiver.

Identifiers refer to existing DentaCare patients. A received summary is for
review; saving clinical changes requires a separate clinician action.
"""
from datetime import date

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import MedicalHistory, Patient


class PatientExchangeSummary(BaseModel):
    patient_id: int = Field(gt=0)
    first_name: str = Field(min_length=1)
    last_name: str = Field(min_length=1)
    date_of_birth: date | None = None
    conditions: str | None = None
    allergies: str | None = None
    current_medications: str | None = None
    dental_history: str | None = None


def load_patient_summary(db: Session, patient_id: int) -> PatientExchangeSummary | None:
    """Read demographics and all four medical-history fields in one query."""
    row = db.execute(
        select(Patient, MedicalHistory)
        .outerjoin(MedicalHistory, MedicalHistory.patient_id == Patient.id)
        .where(Patient.id == patient_id)
    ).one_or_none()
    if row is None:
        return None
    patient, history = row
    return PatientExchangeSummary(
        patient_id=patient.id,
        first_name=patient.first_name,
        last_name=patient.last_name,
        date_of_birth=patient.date_of_birth,
        conditions=history.conditions if history else None,
        allergies=history.allergies if history else None,
        current_medications=history.current_medications if history else None,
        dental_history=history.dental_history if history else None,
    )
