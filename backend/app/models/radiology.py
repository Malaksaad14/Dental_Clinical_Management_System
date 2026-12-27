"""Radiology order and linked imaging-study result."""
from datetime import date, datetime
from sqlalchemy import Date, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column
from app.db.database import Base

class RadiologyOrder(Base):
    __tablename__ = 'radiology_orders'
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey('patients.id'), nullable=False, index=True)
    requested_by: Mapped[int] = mapped_column(ForeignKey('users.id'), nullable=False)
    appointment_id: Mapped[int | None] = mapped_column(ForeignKey('appointments.id'))
    exam: Mapped[str] = mapped_column(String(100), nullable=False)
    indication: Mapped[str] = mapped_column(Text, nullable=False)
    requested_for: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default='pending')
    study_id: Mapped[int | None] = mapped_column(ForeignKey('imaging_studies.id'), unique=True)
    completed_by: Mapped[int | None] = mapped_column(ForeignKey('users.id'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
