from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import allow_roles
from app.db.database import get_db
from app.models import Patient, Staff, User
from app.services.hl7_appointment_exchange import build_appointment_samples
from app.services.hl7_patient_exchange import load_patient_summary
from app.services.hl7_patient_message import export_message
from app.services.hl7_communication import (
    HL7CommunicationResult,
    get_message_examples,
    process_hl7_message,
)

router = APIRouter(
    prefix="/hl7/communication",
    tags=["HL7 communication"],
    dependencies=[Depends(allow_roles("clinical_staff"))],
)


class HL7SendRequest(BaseModel):
    message: str = Field(min_length=1, max_length=500000)
    expected_patient_id: int | None = Field(default=None, gt=0)


def _has_clinical_exchange_access(user: User, db: Session) -> bool:
    if user.role == "admin":
        return True
    staff = db.query(Staff).filter(Staff.user_id == user.id).first()
    return bool(user.role == "clinical_staff" and staff and staff.staff_type != "receptionist")

@router.post("/send", response_model=HL7CommunicationResult)
def send_hl7_message(
    body: HL7SendRequest,
    user: Annotated[User, Depends(allow_roles("clinical_staff"))],
    db: Annotated[Session, Depends(get_db)],
):
    """Validate an incoming HL7 v2.5.1 message, route it to its workflow, and return an HL7 ACK."""
    return process_hl7_message(
        body.message,
        db,
        expected_patient_id=body.expected_patient_id,
        can_access_clinical=_has_clinical_exchange_access(user, db),
    )


@router.get("/examples")
def hl7_examples(
    user: Annotated[User, Depends(allow_roles("clinical_staff"))],
    db: Annotated[Session, Depends(get_db)],
):
    """Return sample HL7 v2.5.1 messages and connection info for Members 3 & 4."""
    patient_id = db.scalar(select(Patient.id).order_by(Patient.id).limit(1)) or 1
    dentist_id = db.scalar(
        select(Staff.id).where(Staff.staff_type == "dentist").order_by(Staff.id).limit(1)
    ) or 1
    data = get_message_examples(patient_id=patient_id, dentist_id=dentist_id)
    # Build patient_oru_r01 sample dynamically from the database using the Patient Exchange exporter.
    patient_summary = load_patient_summary(db, patient_id) if _has_clinical_exchange_access(user, db) else None
    if patient_summary is not None:
        data["examples"]["patient_oru_r01"] = export_message(patient_summary).replace("\r", "\n").rstrip("\n")
    else:
        data["examples"].pop("patient_oru_r01")
    # Replace the static appointment sample with one built from real EMR data and a free slot.
    samples = build_appointment_samples(db)
    if samples["ready"]:
        data["examples"]["appointment_siu_s12"] = samples["examples"]["siu_s12_book"]
    else:
        data["examples"].pop("appointment_siu_s12")
        data["appointment_sample_unavailable"] = samples.get("reason") or samples.get("note")
    return data
