from datetime import datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict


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