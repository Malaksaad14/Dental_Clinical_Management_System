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

from app.core.clinic_permissions import require_staff_type, patient_access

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
    return bool(user.role == "clinical_staff" and staff and staff.staff_type == "dentist")

@router.post("/send", response_model=HL7CommunicationResult)
def send_hl7_message(
    body: HL7SendRequest,
    user: Annotated[User, Depends(allow_roles("clinical_staff"))],
    db: Annotated[Session, Depends(get_db)],
):
    """Validate messages and route them only for authorized staff workflows."""
    # Patient exchange is clinical; SIU scheduling belongs to office staff.
    # Normal validation still takes place inside process_hl7_message.
    raw = body.message.replace('\n', '\r')
    header_segment = next((part for part in raw.split('\r') if part.startswith('MSH|')), '')
    message_type = header_segment.split('|')[8] if len(header_segment.split('|')) > 8 else ''
    if message_type.startswith('SIU^'):
        require_staff_type(db, user, 'assistant', 'receptionist')
    else:
        require_staff_type(db, user, 'dentist')
        if user.role != 'admin':
            from app.services.hl7_communication import parse_and_validate_header, appointment_patient_id
            try:
                header = parse_and_validate_header(body.message)
                if header.canonical_type == 'ORU^R01':
                    pid = appointment_patient_id(header)
                    patient_access(db, user, pid)
            except (ValueError, LookupError):
                # Validation errors continue to the service, which returns a proper AR/AE ACK.
                pass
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
    kind = require_staff_type(db, user, 'dentist', 'assistant', 'receptionist')
    if kind == 'dentist':
        from app.core.clinic_permissions import doctor_staff_id
        from app.models import Appointment
        patient_id = db.scalar(select(Appointment.patient_id)
                               .where(Appointment.dentist_id == doctor_staff_id(db, user))
                               .order_by(Appointment.id).limit(1))
    else:
        patient_id = db.scalar(select(Patient.id).order_by(Patient.id).limit(1)) or 1
    dentist_id = db.scalar(
        select(Staff.id).where(Staff.staff_type == "dentist").order_by(Staff.id).limit(1)
    ) or 1
    data = get_message_examples(patient_id=patient_id, dentist_id=dentist_id)
    # Build patient_oru_r01 sample dynamically from the database using the Patient Exchange exporter.
    patient_summary = load_patient_summary(db, patient_id) if patient_id and _has_clinical_exchange_access(user, db) else None
    if patient_summary is not None:
        data["examples"]["patient_oru_r01"] = export_message(patient_summary).replace("\r", "\n").rstrip("\n")
    else:
        data["examples"].pop("patient_oru_r01")
    # Replace the static appointment sample with one built from real EMR data and a free slot.
    samples = build_appointment_samples(db) if kind in ("assistant", "receptionist", "admin") else {"ready": False}
    if samples["ready"]:
        data["examples"]["appointment_siu_s12"] = samples["examples"]["siu_s12_book"]
    else:
        data["examples"].pop("appointment_siu_s12")
        data["appointment_sample_unavailable"] = samples.get("reason") or samples.get("note")
    return data
