from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.core.auth_dependencies import clinical_access, current_user, own_patient_id
from app.core.clinic_permissions import patient_access
from app.db.database import get_db
from app.models import CdssAnalysis, ImagingStudy, Patient, User
from app.schemas.imaging import FindingOut

router = APIRouter(prefix="/cdss", tags=["CDSS Patient Workflow"])

Clinician = Annotated[User, Depends(clinical_access)]
CurrentUser = Annotated[User, Depends(current_user)]
DB = Annotated[Session, Depends(get_db)]


class PatientAnalysisOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    study_id: int
    model_version: str
    status: str
    summary: str | None
    created_at: datetime
    findings: list[FindingOut]
    # scan reference (so the clinical record shows which scan was analysed)
    study_filename: str
    study_region: str
    study_modality: str | None
    study_created_at: datetime
    is_demo: bool          # True => synthetic output, never clinical evidence


def _analyses_for(db: Session, patient_id: int, for_patient: bool) -> list[PatientAnalysisOut]:
    rows = (db.query(CdssAnalysis, ImagingStudy)
            .join(ImagingStudy, ImagingStudy.id == CdssAnalysis.study_id)
            .filter(ImagingStudy.patient_id == patient_id)
            .order_by(CdssAnalysis.id.desc()).all())
    out: list[PatientAnalysisOut] = []
    for a, s in rows:
        is_demo = a.model_version.upper().startswith("DEMO")
        if for_patient and is_demo:
            continue                      # synthetic output is never shown to patients
        findings = [FindingOut.model_validate(f) for f in a.findings]
        if for_patient:                   # patients see only findings the dentist accepted
            findings = [f for f in findings if f.review_status == "accepted"]
        out.append(PatientAnalysisOut(
            id=a.id, study_id=a.study_id, model_version=a.model_version, status=a.status,
            summary=a.summary, created_at=a.created_at, findings=findings,
            study_filename=s.original_filename, study_region=s.region,
            study_modality=s.modality, study_created_at=s.created_at, is_demo=is_demo))
    return out


@router.get("/patients/{patient_id}/analyses", response_model=list[PatientAnalysisOut],
            summary="CDSS analyses saved in a patient's clinical record (clinicians)")
def patient_analyses(patient_id: int, user: Clinician, db: DB):
    if not db.get(Patient, patient_id):
        raise HTTPException(404, "Patient not found")
    patient_access(db, user, patient_id)
    return _analyses_for(db, patient_id, for_patient=False)


@router.get("/me/analyses", response_model=list[PatientAnalysisOut],
            summary="The signed-in patient's own reviewed CDSS results")
def my_analyses(user: CurrentUser, db: DB):
    if user.role != "patient":
        raise HTTPException(403, "This endpoint is for patients. Clinicians use /cdss/patients/{id}/analyses")
    return _analyses_for(db, own_patient_id(db, user), for_patient=True)