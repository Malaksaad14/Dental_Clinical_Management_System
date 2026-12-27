import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth_dependencies import clinical_access, current_user, own_patient_id
from app.core.clinic_permissions import patient_access, require_staff_type, staff_type
from app.models.radiology import RadiologyOrder
from app.db.database import get_db
from app.models import (CdssAnalysis, CdssFinding, ImagingStudy, Patient, Service, Staff,
                        TreatmentPlan, TreatmentPlanItem, User)
from app.models.imaging import ImagingAnnotation, ImagingSnapshot, ImagingVolume
from app.schemas.imaging import (AnalysisOut, AnnotationIn, AnnotationOut, FindingOut, FindingReview,
                                 PixelMetaOut, ServiceOption, SnapshotOut, StudyOut, ToPlanIn,
                                 VolumeMetaOut)
from app.services.cdss_engine import run_cdss, describe_cdss_approach
from app.services.dicom_service import PixelData, process_series, process_upload, read_pixels

router = APIRouter(tags=["Imaging & CDSS"])

STORAGE = Path(__file__).resolve().parents[2] / "storage" / "imaging"
ALLOWED = (".dcm", ".dicom", ".png", ".jpg", ".jpeg")
MAX_BYTES = 60 * 1024 * 1024
MAX_SERIES_BYTES = 400 * 1024 * 1024
MAX_SLICES = 600
MAX_SNAPSHOT_BYTES = 20 * 1024 * 1024
REGIONS = {"panoramic", "periapical", "bitewing", "cbct", "ct", "mri"}

CurrentUser = Annotated[User, Depends(current_user)]
Clinician = Annotated[User, Depends(clinical_access)]
DB = Annotated[Session, Depends(get_db)]

def imaging_uploader(user: CurrentUser, db: DB) -> User:
    require_staff_type(db, user, "dentist", "radiologist")
    return user

ImagingUploader = Annotated[User, Depends(imaging_uploader)]

def validate_upload_order(db: Session, user: User, patient_id: int, order_id: int | None) -> RadiologyOrder | None:
    kind = require_staff_type(db, user, "dentist", "radiologist")
    if kind == "radiologist" and order_id is None:
        raise HTTPException(422, "Radiologist must select a pending radiology order")
    if order_id is None:
        patient_access(db, user, patient_id, write=True)
        return None
    order = db.query(RadiologyOrder).filter(RadiologyOrder.id == order_id).with_for_update().first()
    if not order or order.patient_id != patient_id:
        raise HTTPException(404, "Order not found for selected patient")
    if order.status != "pending":
        raise HTTPException(409, "Order has already been completed or cancelled")
    if kind == "dentist" and user.role != "admin" and order.requested_by != user.id:
        raise HTTPException(404, "Order not found")
    return order

def complete_upload_order(db: Session, order: RadiologyOrder | None, user: User, study: ImagingStudy):
    if order:
        order.study_id = study.id
        order.status = "completed"
        order.completed_by = user.id
        order.completed_at = datetime.now(timezone.utc)



def _get_study(db: Session, user: User, study_id: int) -> ImagingStudy:
    study = db.get(ImagingStudy, study_id)
    if not study:
        raise HTTPException(404, "Study not found")
    patient_access(db, user, study.patient_id, imaging=True)
    return study


def _analysis_out(a: CdssAnalysis, user: User) -> AnalysisOut:
    out = AnalysisOut.model_validate(a)
    if user.role == "patient":   # patients only see findings the dentist accepted
        out.findings = [f for f in out.findings if f.review_status == "accepted"]
    return out


# ---------------- Imaging ----------------
@router.post("/imaging/studies", response_model=StudyOut, status_code=201)
async def upload_study(user: ImagingUploader, db: DB,
                       patient_id: Annotated[int, Form()],
                       region: Annotated[str, Form()] = "panoramic",
                       order_id: Annotated[int | None, Form()] = None,
                       file: UploadFile = File(...)):
    if not db.get(Patient, patient_id):
        raise HTTPException(404, "Patient not found")
    order = validate_upload_order(db, user, patient_id, order_id)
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
    db.flush()
    complete_upload_order(db, order, user, study)
    db.commit()
    db.refresh(study)
    return study


@router.post("/imaging/series", response_model=StudyOut, status_code=201)
async def upload_series(user: ImagingUploader, db: DB,
                        patient_id: Annotated[int, Form()],
                        region: Annotated[str, Form()] = "ct",
                        order_id: Annotated[int | None, Form()] = None,
                        files: list[UploadFile] = File(...)):
    """Upload many DICOM slices of one scan; they are stacked into a 3D volume (MPR + volume rendering)."""
    if not db.get(Patient, patient_id):
        raise HTTPException(404, "Patient not found")
    order = validate_upload_order(db, user, patient_id, order_id)
    if region not in REGIONS:
        raise HTTPException(400, f"region must be one of {sorted(REGIONS)}")
    if len(files) < 3:
        raise HTTPException(400, "Select at least 3 DICOM slices of the same scan")
    if len(files) > MAX_SLICES:
        raise HTTPException(413, f"Too many files (max {MAX_SLICES})")

    blobs: list[tuple[bytes, str]] = []
    total = 0
    for f in files:
        data = await f.read()
        total += len(data)
        if total > MAX_SERIES_BYTES:
            raise HTTPException(413, "Series too large (max 400 MB)")
        blobs.append((data, f.filename or "slice.dcm"))
    try:
        result = await run_in_threadpool(process_series, blobs)
    except Exception as exc:
        raise HTTPException(400, f"Could not build a volume: {exc}") from exc

    STORAGE.mkdir(parents=True, exist_ok=True)
    key = uuid.uuid4().hex
    vol_file = STORAGE / f"{key}.u16"
    preview = STORAGE / f"{key}.png"
    result.volume.tofile(vol_file)
    preview.write_bytes(result.preview_png)

    depth, rows, cols = (int(v) for v in result.volume.shape)
    study = ImagingStudy(
        patient_id=patient_id, uploaded_by=user.id,
        modality=(result.metadata or {}).get("modality") or region.upper(), region=region,
        original_filename=f"Series of {len(blobs)} slices", original_path=vol_file.name,
        preview_path=preview.name, width=result.width, height=result.height,
        dicom_meta=result.metadata)
    db.add(study)
    db.flush()
    db.add(ImagingVolume(
        study_id=study.id, path=vol_file.name, depth=depth, rows=rows, cols=cols,
        spacing=[float(s) for s in result.spacing], value_offset=result.offset,
        value_min=result.vmin, value_max=result.vmax,
        window_center=float(result.window_center), window_width=float(result.window_width)))
    db.commit()
    db.refresh(study)
    return study


@router.get("/imaging/studies", response_model=list[StudyOut])
def list_studies(user: CurrentUser, db: DB, patient_id: int | None = None):
    if user.role == "patient":
        patient_id = own_patient_id(db, user)
    elif user.role == "clinical_staff":
        kind = require_staff_type(db, user, "dentist", "radiologist")
        if kind == "dentist":
            # Dentist can only view imaging of patients assigned by appointment.
            from app.models import Appointment, Staff
            staff_id = db.scalar(select(Staff.id).where(Staff.user_id == user.id))
            permitted = select(Appointment.patient_id).where(Appointment.dentist_id == staff_id)
        else:
            permitted = select(RadiologyOrder.patient_id)
    q = db.query(ImagingStudy)
    if user.role == 'clinical_staff':
        q = q.filter(ImagingStudy.patient_id.in_(permitted))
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


# ---------------- DICOM viewer: raw pixels (window/level in the browser) ----------------
def _pixel_source(db: Session, study: ImagingStudy) -> PixelData:
    is_series = db.query(ImagingVolume.id).filter(ImagingVolume.study_id == study.id).first() is not None
    path, name = STORAGE / study.original_path, study.original_path
    if is_series or not path.exists():
        path, name = STORAGE / study.preview_path, "preview.png"
    if not path.exists():
        raise HTTPException(404, "Image file missing")
    try:
        return read_pixels(path.read_bytes(), name)
    except Exception as exc:
        raise HTTPException(400, f"Could not read pixel data: {exc}") from exc


@router.get("/imaging/studies/{study_id}/pixels/meta", response_model=PixelMetaOut)
def pixel_meta(study_id: int, user: CurrentUser, db: DB):
    study = _get_study(db, user, study_id)
    px = _pixel_source(db, study)
    spacing = (study.dicom_meta or {}).get("pixel_spacing") or px.pixel_spacing
    return PixelMetaOut(
        width=int(px.array.shape[1]), height=int(px.array.shape[0]), offset=px.offset,
        vmin=px.vmin, vmax=px.vmax, window_center=px.window_center, window_width=px.window_width,
        pixel_spacing=spacing, modality=study.modality, is_series=study.is_series)


@router.get("/imaging/studies/{study_id}/pixels")
def pixel_data(study_id: int, user: CurrentUser, db: DB):
    """Little-endian uint16, row-major (height x width). Real value = stored value + offset."""
    study = _get_study(db, user, study_id)
    px = _pixel_source(db, study)
    return Response(content=px.array.astype("<u2").tobytes(), media_type="application/octet-stream")


# ---------------- DICOM viewer: volumes (MPR / 3D) ----------------
def _volume(db: Session, study_id: int) -> ImagingVolume:
    vol = db.query(ImagingVolume).filter(ImagingVolume.study_id == study_id).first()
    if not vol:
        raise HTTPException(404, "This study is a single image, not a multi-slice series")
    return vol


@router.get("/imaging/studies/{study_id}/volume/meta", response_model=VolumeMetaOut)
def volume_meta(study_id: int, user: CurrentUser, db: DB):
    study = _get_study(db, user, study_id)
    v = _volume(db, study.id)
    return VolumeMetaOut(depth=v.depth, rows=v.rows, cols=v.cols, spacing=list(v.spacing),
                         offset=v.value_offset, vmin=v.value_min, vmax=v.value_max,
                         window_center=v.window_center, window_width=v.window_width,
                         modality=study.modality)


@router.get("/imaging/studies/{study_id}/volume")
def volume_data(study_id: int, user: CurrentUser, db: DB):
    """Raw little-endian uint16 voxels ordered Z, Y, X. Real value = stored value + offset."""
    study = _get_study(db, user, study_id)
    v = _volume(db, study.id)
    path = STORAGE / v.path
    if not path.exists():
        raise HTTPException(404, "Volume file missing")
    return FileResponse(path, media_type="application/octet-stream")


# ---------------- DICOM viewer: annotations, notes, snapshots (clinicians only) ----------------
@router.get("/imaging/studies/{study_id}/annotations", response_model=list[AnnotationOut])
def list_annotations(study_id: int, user: Clinician, db: DB):
    study = _get_study(db, user, study_id)
    return (db.query(ImagingAnnotation).filter(ImagingAnnotation.study_id == study.id)
            .order_by(ImagingAnnotation.id).all())


@router.post("/imaging/studies/{study_id}/annotations", response_model=AnnotationOut, status_code=201)
def add_annotation(study_id: int, body: AnnotationIn, user: Clinician, db: DB):
    study = _get_study(db, user, study_id)
    if body.kind in ("text", "note") and not (body.text or "").strip():
        raise HTTPException(400, "Text is required")
    ann = ImagingAnnotation(study_id=study.id, created_by=user.id, kind=body.kind,
                            data=body.data, text=(body.text or "").strip() or None)
    db.add(ann)
    db.commit()
    db.refresh(ann)
    return ann


@router.delete("/imaging/annotations/{annotation_id}", status_code=204)
def delete_annotation(annotation_id: int, user: Clinician, db: DB):
    ann = db.get(ImagingAnnotation, annotation_id)
    if not ann:
        raise HTTPException(404, "Annotation not found")
    _get_study(db, user, ann.study_id)
    db.delete(ann)
    db.commit()
    return None


@router.post("/imaging/studies/{study_id}/snapshots", response_model=SnapshotOut, status_code=201)
async def save_snapshot(study_id: int, user: Clinician, db: DB,
                        note: Annotated[str | None, Form()] = None,
                        file: UploadFile = File(...)):
    """Save the annotated view (PNG exported by the viewer) into the patient's record."""
    study = _get_study(db, user, study_id)
    data = await file.read()
    if len(data) > MAX_SNAPSHOT_BYTES:
        raise HTTPException(413, "Snapshot too large (max 20 MB)")
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise HTTPException(400, "Snapshot must be a PNG image")
    STORAGE.mkdir(parents=True, exist_ok=True)
    target = STORAGE / f"snap_{uuid.uuid4().hex}.png"
    target.write_bytes(data)
    snap = ImagingSnapshot(study_id=study.id, created_by=user.id, file_path=target.name,
                           note=(note or "").strip()[:2000] or None)
    db.add(snap)
    db.commit()
    db.refresh(snap)
    return snap


@router.get("/imaging/patients/{patient_id}/snapshots", response_model=list[SnapshotOut])
def patient_snapshots(patient_id: int, user: Clinician, db: DB):
    patient_access(db, user, patient_id, imaging=True)
    return (db.query(ImagingSnapshot).join(ImagingStudy, ImagingStudy.id == ImagingSnapshot.study_id)
            .filter(ImagingStudy.patient_id == patient_id)
            .order_by(ImagingSnapshot.id.desc()).all())


@router.get("/imaging/snapshots/{snapshot_id}/image")
def snapshot_image(snapshot_id: int, user: Clinician, db: DB):
    snap = db.get(ImagingSnapshot, snapshot_id)
    if not snap:
        raise HTTPException(404, "Snapshot not found")
    _get_study(db, user, snap.study_id)
    path = STORAGE / snap.file_path
    if not path.exists():
        raise HTTPException(404, "Image file missing")
    return FileResponse(path, media_type="image/png")


# ---------------- CDSS ----------------
@router.get("/cdss/approach", summary="Member 1: CDSS approach and limitations")
def cdss_approach(user: Clinician):
    """Read-only description of the analysis configuration. Requires clinical access."""
    return describe_cdss_approach()


@router.post("/cdss/studies/{study_id}/analyze", response_model=AnalysisOut, status_code=201)
def analyze_study(study_id: int, user: Clinician, db: DB):
    study = _get_study(db, user, study_id)
    png = (STORAGE / study.preview_path).read_bytes()
    try:
        version, summary, findings = run_cdss(png)
    except Exception as exc:
        raise HTTPException(500, f"CDSS analysis failed: {type(exc).__name__}: {exc}") from exc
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
    _get_study(db, user, f.analysis.study_id)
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
    _get_study(db, user, f.analysis.study_id)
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