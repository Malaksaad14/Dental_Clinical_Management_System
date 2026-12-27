import logging
import os
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.db.database import engine
from app.services.hl7_appointment_exchange import handle_appointment_hl7
from app.services.hl7_communication import register_appointment_handler
from app.routers import (
    hl7_appointments,
    hl7_communication,
    hl7_patients,
    appointments,
    auth,
    billing,
    reports,
    catalog,
    history,
    patients,
    staff,
    dental_records,
    treatment_plans,
    prescriptions,
    imaging,
    cdss_records,
    icd10,
    radiology_orders,)


load_dotenv(Path(__file__).resolve().parents[1] / ".env")
app = FastAPI(
    title="Dental Clinical Management System",
    description="Backend API for Dental Clinical Management System - Authentication, Appointments, Dental Records & Treatment Planning",
    version="2.0.0"
)
app.include_router(imaging.router, prefix="/api/v1")
app.include_router(cdss_records.router, prefix="/api/v1")
app.include_router(radiology_orders.router, prefix="/api/v1")

# HL7 appointment exchange (Member 4) plugs into the shared Communication Service.
register_appointment_handler(handle_appointment_hl7)
# CORS configuration
app.add_middleware(
    CORSMiddleware,
             allow_origins=[
    "http://localhost:5173",
    "http://127.0.0.1:5173",
],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Authentication & Base System Routers (Manar)
app.include_router(auth.router)
app.include_router(reports.router)
app.include_router(hl7_communication.router)
app.include_router(hl7_appointments.router)
app.include_router(hl7_patients.router)
app.include_router(patients.router)
app.include_router(staff.router)
app.include_router(catalog.router)
app.include_router(appointments.router)
app.include_router(history.router)

# Dental Records & Treatment Plans Routers (Malak)
app.include_router(dental_records.router, prefix="/api/v1")
app.include_router(treatment_plans.router, prefix="/api/v1")
app.include_router(prescriptions.router, prefix="/api/v1")
app.include_router(billing.router, prefix="/api/v1")
app.include_router(icd10.router, prefix="/api/v1")

@app.get("/")
def root():
    return {"message": "Welcome to Dental Clinical Management System API", "docs": "/docs"}

@app.get("/health")
def health():
    try:
        with engine.connect() as con:
            con.execute(text("SELECT 1"))
        return {"status": "ok"}
    except Exception as e:
        return {"status": "ok", "db": "offline", "note": str(e)}

@app.get("/api/health")
def api_health():
    return health()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app.main:app", host="0.0.0.0", port=8000, reload=True)
