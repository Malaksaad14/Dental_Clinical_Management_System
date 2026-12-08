from datetime import datetime
from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.db.database import Base


class ImagingStudy(Base):
    __tablename__ = "imaging_studies"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), nullable=False, index=True)
    uploaded_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    modality: Mapped[str | None] = mapped_column(String(20))
    region: Mapped[str] = mapped_column(String(30), nullable=False, default="panoramic")  # panoramic|periapical|bitewing|cbct
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    original_path: Mapped[str] = mapped_column(String(500), nullable=False)
    preview_path: Mapped[str] = mapped_column(String(500), nullable=False)
    width: Mapped[int] = mapped_column(Integer, nullable=False)
    height: Mapped[int] = mapped_column(Integer, nullable=False)
    dicom_meta: Mapped[dict | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    analyses = relationship("CdssAnalysis", back_populates="study", cascade="all, delete-orphan",
                            order_by="CdssAnalysis.id.desc()")


class CdssAnalysis(Base):
    __tablename__ = "cdss_analyses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    study_id: Mapped[int] = mapped_column(ForeignKey("imaging_studies.id"), nullable=False, index=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    model_version: Mapped[str] = mapped_column(String(80), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="completed")
    summary: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    study = relationship("ImagingStudy", back_populates="analyses")
    findings = relationship("CdssFinding", back_populates="analysis", cascade="all, delete-orphan",
                            order_by="CdssFinding.id")


class CdssFinding(Base):
    __tablename__ = "cdss_findings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    analysis_id: Mapped[int] = mapped_column(ForeignKey("cdss_analyses.id"), nullable=False, index=True)
    label: Mapped[str] = mapped_column(String(50), nullable=False)
    tooth_fdi: Mapped[int | None] = mapped_column(Integer)
    confidence: Mapped[float] = mapped_column(Float, nullable=False)
    bbox: Mapped[list] = mapped_column(JSON, nullable=False)          # [x1,y1,x2,y2] in preview pixels
    severity: Mapped[str] = mapped_column(String(20), nullable=False, default="moderate")
    recommendation: Mapped[str | None] = mapped_column(Text)
    icd10: Mapped[str | None] = mapped_column(String(10))
    review_status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")  # pending|accepted|rejected
    review_note: Mapped[str | None] = mapped_column(Text)
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    treatment_plan_item_id: Mapped[int | None] = mapped_column(ForeignKey("treatment_plan_items.id"))

    analysis = relationship("CdssAnalysis", back_populates="findings")