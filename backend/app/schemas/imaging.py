from datetime import datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field


class StudyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    patient_id: int
    modality: str | None
    region: str
    original_filename: str
    width: int
    height: int
    dicom_meta: dict | None
    created_at: datetime
    is_series: bool = False


class FindingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    label: str
    tooth_fdi: int | None
    confidence: float
    bbox: list[float]
    severity: str
    recommendation: str | None
    icd10: str | None
    review_status: str
    review_note: str | None
    treatment_plan_item_id: int | None


class AnalysisOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    study_id: int
    model_version: str
    status: str
    summary: str | None
    created_at: datetime
    findings: list[FindingOut]


class FindingReview(BaseModel):
    review_status: Literal["accepted", "rejected", "pending"]
    review_note: str | None = None


class ToPlanIn(BaseModel):
    service_id: int
    planned_date: str | None = None  # not used yet; plan starts today


class ServiceOption(BaseModel):
    id: int
    name: str


# ----------------------- DICOM viewer -----------------------
class PixelMetaOut(BaseModel):
    width: int
    height: int
    offset: int
    vmin: int
    vmax: int
    window_center: float
    window_width: float
    pixel_spacing: list[float] | None
    modality: str | None
    is_series: bool


class VolumeMetaOut(BaseModel):
    depth: int
    rows: int
    cols: int
    spacing: list[float]          # [z, y, x] mm
    offset: int
    vmin: int
    vmax: int
    window_center: float
    window_width: float
    modality: str | None


AnnotationKind = Literal["length", "rect", "ellipse", "arrow", "text", "note"]


class AnnotationIn(BaseModel):
    kind: AnnotationKind
    data: dict[str, float] = Field(default_factory=dict)
    text: str | None = Field(default=None, max_length=2000)


class AnnotationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    study_id: int
    kind: str
    data: dict
    text: str | None
    created_by: int
    created_at: datetime


class SnapshotOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    study_id: int
    note: str | None
    created_by: int
    created_at: datetime