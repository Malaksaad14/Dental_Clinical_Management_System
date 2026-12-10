"""HL7 appointment exchange endpoints (Member 4).

Receiving SIU messages goes through the shared Communication Service
(POST /hl7/communication/send). These endpoints add export + demo samples.
"""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.deps import allow_roles
from app.db.database import get_db
from app.services.hl7_appointment_exchange import build_appointment_samples, export_appointment_message

router = APIRouter(
    prefix="/hl7/appointments",
    tags=["HL7 appointment exchange"],
    dependencies=[Depends(allow_roles("clinical_staff"))],
)


class AppointmentExport(BaseModel):
    message: str
    control_id: str
    message_type: str


@router.get("/samples")
def samples(
    db: Annotated[Session, Depends(get_db)],
    patient_id: Annotated[int | None, Query(gt=0)] = None,
):
    """Valid and invalid SIU samples built from real EMR data (patient, dentist, service, free slot)."""
    try:
        return build_appointment_samples(db, patient_id)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None


@router.get("/{appointment_id}/export", response_model=AppointmentExport)
def export(
    appointment_id: int,
    db: Annotated[Session, Depends(get_db)],
    trigger: Annotated[Literal["S12", "S13", "S14", "S15"] | None, Query()] = None,
):
    """Export an EMR appointment as an HL7 v2.5.1 SIU message (default: S12, or S15 if cancelled)."""
    try:
        message, control_id, message_type = export_appointment_message(db, appointment_id, trigger)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None
    return AppointmentExport(message=message, control_id=control_id, message_type=message_type)
