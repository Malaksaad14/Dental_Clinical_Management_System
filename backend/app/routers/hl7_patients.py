from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.deps import clinical_access
from app.core.clinic_permissions import patient_access
from app.core.deps import current_user
from app.models import User
from app.db.database import get_db
from app.services.hl7_patient_exchange import PatientExchangeSummary, load_patient_summary
from app.services.hl7_patient_message import export_message, receive_message

router = APIRouter(prefix="/hl7/patients", tags=["Patient exchange"],
                   dependencies=[Depends(clinical_access)])


class Envelope(BaseModel):
    message: str = Field(min_length=1, max_length=500000)


@router.get("/{patient_id}/export", response_model=Envelope)
def export(patient_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(current_user)]):
    patient_access(db, user, patient_id)
    patient = load_patient_summary(db, patient_id)
    if patient is None:
        raise HTTPException(404, "Patient not found.")
    return Envelope(message=export_message(patient))


@router.post("/{patient_id}/receive", response_model=PatientExchangeSummary)
def receive(patient_id: int, body: Envelope, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(current_user)]):
    patient_access(db, user, patient_id)
    try:
        data = receive_message(body.message)
    except ValueError as exc:
        raise HTTPException(422, "Invalid patient message. Check the ORU_R01 format and fields.") from exc
    if data.patient_id != patient_id:
        raise HTTPException(409, "Message belongs to a different patient.")
    if load_patient_summary(db, patient_id) is None:
        raise HTTPException(404, "Patient not found.")
    return data
