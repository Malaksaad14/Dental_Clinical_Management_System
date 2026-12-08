import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.core.auth_dependencies import clinical_access, current_user, own_patient_id
from app.db.database import get_db
from app.models import (CdssAnalysis, CdssFinding, ImagingStudy, Patient, Service, Staff,
                        TreatmentPlan, TreatmentPlanItem, User)
from app.schemas.imaging import (AnalysisOut, FindingOut, FindingReview, ServiceOption,
                                 StudyOut, ToPlanIn)
from app.services.cdss_engine import run_cdss
from app.services.dicom_service import process_upload

router = APIRouter(tags=["Imaging & CDSS"])

STORAGE = Path(__file__).resolve().parents[2] / "storage" / "imaging"
ALLOWED = (".dcm", ".dicom", ".png", ".jpg", ".jpeg")
MAX_BYTES = 60 * 1024 * 1024
REGIONS = {"panoramic", "periapical", "bitewing", "cbct"}

CurrentUser = Annotated[User, Depends(current_user)]
Clinician = Annotated[User, Depends(clinical_access)]
DB = Annotated[Session, Depends(get_db)]


def _get_study(db: Session, user: User, study_id: int) -> ImagingStudy:
    study = db.get(ImagingStudy, study_id)
    if not study:
        raise HTTPException(404, "Study not found")
    if user.role == "patient" and study.patient_id != own_patient_id(db, user):
        raise HTTPException(404, "Study not found")   # 404, not 403, so ids don't leak
    return study


def _analysis_out(a: CdssAnalysis, user: User) -> AnalysisOut:
    out = AnalysisOut.model_validate(a)
    if user.role == "patient":   # patients only see findings the dentist accepted
        out.findings = [f for f in out.findings if f.review_status == "accepted"]
    return out


# ---------------- Imaging ----------------
@router.post("/imaging/studies", response_model=StudyOut, status_code=201)
async def upload_study(user: Clinician, db: DB,
                       patient_id: Annotated[int, Form()],
                       region: Annotated[str, Form()] = "panoramic",
                       file: UploadFile = File(...)):
    if not db.get(Patient, patient_id):
        raise HTTPException(404, "Patient not found")
    if region not in REGIONS:
        raise HTTPException(400, f"region must be one of {sorted(REGIONS)}")
    name = file.filename or "upload"
    if not name.lower().endswith(ALLOWED):
        raise HTTPException(400, "Allowed files: DICOM (.dcm), PNG, JPG")
    data = await file.read()
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "File too large (max 60 MB)")
    try:
        processed = process_upload(data, name)
    except Exception as exc:
        raise HTTPException(400, f"Could not read image: {exc}") from exc

    STORAGE.mkdir(parents=True, exist_ok=True)
    key = uuid.uuid4().hex
    original = STORAGE / f"{key}{Path(name).suffix.lower()}"
    preview = STORAGE / f"{key}.png"
    original.write_bytes(data)
    preview.write_bytes(processed.png_bytes)

    study = ImagingStudy(
        patient_id=patient_id, uploaded_by=user.id,
        modality=(processed.metadata or {}).get("modality"), region=region,
        original_filename=name, original_path=original.name, preview_path=preview.name,
        width=processed.width, height=processed.height, dicom_meta=processed.metadata)
    db.add(study)
    db.commit()
    db.refresh(study)
    return study


@router.get("/imaging/studies", response_model=list[StudyOut])
def list_studies(user: CurrentUser, db: DB, patient_id: int | None = None):
    if user.role == "patient":
        patient_id = own_patient_id(db, user)
    elif user.role == "clinical_staff":
        clinical_access(user, db)          # blocks receptionists
    q = db.query(ImagingStudy)
    if patient_id is not None:
        q = q.filter(ImagingStudy.patient_id == patient_id)
    return q.order_by(ImagingStudy.created_at.desc()).all()


@router.get("/imaging/studies/{study_id}/image")
def study_image(study_id: int, user: CurrentUser, db: DB):
    study = _get_study(db, user, study_id)
    path = STORAGE / study.preview_path
    if not path.exists():
        raise HTTPException(404, "Image file missing")
    return FileResponse(path, media_type="image/png")


# ---------------- CDSS ----------------
@router.post("/cdss/studies/{study_id}/analyze", response_model=AnalysisOut, status_code=201)
def analyze_study(study_id: int, user: Clinician, db: DB):
    study = _get_study(db, user, study_id)
    png = (STORAGE / study.preview_path).read_bytes()
    version, summary, findings = run_cdss(png)
    analysis = CdssAnalysis(study_id=study.id, created_by=user.id, model_version=version,
                            status="completed", summary=summary)
    for f in findings:
        analysis.findings.append(CdssFinding(
            label=f["label"], tooth_fdi=f["tooth_fdi"], confidence=f["confidence"], bbox=f["bbox"],
            severity=f["severity"], recommendation=f["recommendation"], icd10=f["icd10"]))
    db.add(analysis)
    db.commit()
    db.refresh(analysis)
    return _analysis_out(analysis, user)


@router.get("/cdss/studies/{study_id}/analysis", response_model=AnalysisOut | None)
def latest_analysis(study_id: int, user: CurrentUser, db: DB):
    study = _get_study(db, user, study_id)
    return _analysis_out(study.analyses[0], user) if study.analyses else None


@router.get("/cdss/analyses/{analysis_id}", response_model=AnalysisOut)
def get_analysis(analysis_id: int, user: CurrentUser, db: DB):
    a = db.get(CdssAnalysis, analysis_id)
    if not a:
        raise HTTPException(404, "Analysis not found")
    _get_study(db, user, a.study_id)
    return _analysis_out(a, user)


@router.patch("/cdss/findings/{finding_id}", response_model=FindingOut)
def review_finding(finding_id: int, body: FindingReview, user: Clinician, db: DB):
    f = db.get(CdssFinding, finding_id)
    if not f:
        raise HTTPException(404, "Finding not found")
    f.review_status = body.review_status
    f.review_note = body.review_note
    f.reviewed_by = user.id if body.review_status != "pending" else None
    f.reviewed_at = datetime.now(timezone.utc) if body.review_status != "pending" else None
    db.commit()
    db.refresh(f)
    return f


@router.get("/cdss/services", response_model=list[ServiceOption])
def service_options(user: Clinician, db: DB):
    return [ServiceOption(id=s.id, name=str(getattr(s, "name", None) or getattr(s, "title", None) or f"Service {s.id}"))
            for s in db.query(Service).all()]


@router.post("/cdss/findings/{finding_id}/to-treatment-plan", response_model=FindingOut)
def finding_to_plan(finding_id: int, body: ToPlanIn, user: Clinician, db: DB):
    f = db.get(CdssFinding, finding_id)
    if not f:
        raise HTTPException(404, "Finding not found")
    if f.treatment_plan_item_id:
        raise HTTPException(409, "Finding already added to a treatment plan")
    if not db.get(Service, body.service_id):
        raise HTTPException(400, "Service does not exist")
    study = db.get(ImagingStudy, f.analysis.study_id)

    staff = db.query(Staff).filter(Staff.user_id == user.id).first() or db.query(Staff).first()
    if not staff:
        raise HTTPException(400, "No staff record available to own the plan")

    plan = (db.query(TreatmentPlan)
            .filter(TreatmentPlan.patient_id == study.patient_id,
                    TreatmentPlan.status == "proposed",
                    TreatmentPlan.title == "Imaging findings (CDSS)").first())
    if not plan:
        plan = TreatmentPlan(patient_id=study.patient_id, dentist_id=staff.id,
                             title="Imaging findings (CDSS)", status="proposed")
        db.add(plan)
        db.flush()

    item = TreatmentPlanItem(
        plan_id=plan.id, service_id=body.service_id, tooth_number=f.tooth_fdi,
        notes=f"{f.label.replace('_', ' ')} (ICD-10 {f.icd10}). {f.recommendation or ''} "
              f"Confirmed by clinician from study #{study.id}.")
    db.add(item)
    db.flush()
    f.treatment_plan_item_id = item.id
    f.review_status = "accepted"
    f.reviewed_by = user.id
    f.reviewed_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(f)
    return f