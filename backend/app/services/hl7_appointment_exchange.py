"""HL7 v2.5.1 SIU appointment exchange (Member 4).

Maps SIU^S12 (book), S13 (reschedule), S14 (modify) and S15 (cancel) messages
to the EMR ``appointments`` table, and exports EMR appointments as SIU messages.

The handler plugs into the shared Communication Service:

    register_appointment_handler(handle_appointment_hl7)   # done in app/main.py

Contract summary (full version in docs/hl7-appointment-exchange.md):

    MSH-9   SIU^S12 | SIU^S13 | SIU^S14 | SIU^S15      MSH-12 = 2.5.1
    SCH-1   placer appointment reference (free text, optional, echoed in ACK)
    SCH-2   EMR appointment id (REQUIRED for S13/S14/S15, empty for S12)
    SCH-7   reason (optional)
    SCH-11  ^^^START^END   (YYYYMMDDHHMM[SS][+ZZZZ]; no offset = clinic time, Africa/Cairo)
    PID-3   {patients.id}^^^DentaCare^MR
    AIS-3   {services.code}^{name}^L      (REQUIRED for S12)
    AIP-3   {staff.id}^{last}^{first}     (REQUIRED for S12, dentist only)

Errors raise ValueError / LookupError; the Communication Service turns them
into ``MSA|AE`` + ``ERR`` acknowledgments.
"""
from datetime import datetime, timedelta, timezone
import re
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import Appointment, Patient, Service, Staff
from app.services.hl7_communication import HL7Header
from app.services.hl7_patient_message import decode_text, encode_text

CAIRO = ZoneInfo("Africa/Cairo")
UTC = timezone.utc
TRIGGERS = {"S12", "S13", "S14", "S15"}
TS_RE = re.compile(r"(\d{12})(\d{2})?([+-]\d{4})?")


# --------------------------------------------------------------------------- #
# Parsing helpers
# --------------------------------------------------------------------------- #
def _field(seg: list[str] | None, index: int) -> str:
    return seg[index].strip() if seg is not None and len(seg) > index else ""


def _segment(header: HL7Header, name: str) -> list[str] | None:
    return next((s for s in header.segments if s[0] == name), None)


def parse_hl7_timestamp(value: str, label: str) -> datetime:
    """Parse an HL7 TS. No offset means clinic local time (Africa/Cairo). Returns UTC."""
    match = TS_RE.fullmatch(value.strip())
    if not match:
        raise ValueError(f"{label} must be a timestamp like YYYYMMDDHHMM (got '{value}').")
    base, seconds, offset = match.groups()
    try:
        naive = datetime.strptime(base + (seconds or "00"), "%Y%m%d%H%M%S")
    except ValueError:
        raise ValueError(f"{label} '{value}' is not a real calendar date/time.") from None
    if offset:
        sign = 1 if offset[0] == "+" else -1
        tz = timezone(sign * timedelta(hours=int(offset[1:3]), minutes=int(offset[3:5])))
        return naive.replace(tzinfo=tz).astimezone(UTC)
    return naive.replace(tzinfo=CAIRO).astimezone(UTC)


def _patient_id(pid: list[str] | None) -> int:
    raw = _field(pid, 3)
    if not raw:
        raise ValueError("PID-3 (Patient Identifier) is required for appointment exchange.")
    parts = raw.split("^")
    if not re.fullmatch(r"[1-9][0-9]{0,9}", parts[0]):
        raise ValueError(f"Invalid patient identifier '{raw}' in PID-3.")
    if (len(parts) > 3 and parts[3] and parts[3] != "DentaCare") or (
        len(parts) > 4 and parts[4] and parts[4] != "MR"
    ):
        raise ValueError("PID-3 must use the DentaCare MR identifier: {id}^^^DentaCare^MR.")
    return int(parts[0])


def _timing(sch: list[str]) -> tuple[datetime | None, datetime | None]:
    """Return (start_utc, end_utc) from SCH-11; either may be None when absent."""
    parts = _field(sch, 11).split("^")
    start_raw = parts[3].strip() if len(parts) > 3 else ""
    end_raw = parts[4].strip() if len(parts) > 4 else ""
    start = parse_hl7_timestamp(start_raw, "SCH-11 start time") if start_raw else None
    end = parse_hl7_timestamp(end_raw, "SCH-11 end time") if end_raw else None
    if start and end and end <= start:
        raise ValueError("SCH-11 end time must be after the start time.")
    return start, end


def _dentist_from_aip(db: Session, aip: list[str] | None) -> Staff | None:
    raw = _field(aip, 3).split("^")[0].strip()
    if not raw:
        return None
    if not raw.isdigit():
        raise ValueError(f"Invalid dentist identifier '{raw}' in AIP-3.")
    staff = db.get(Staff, int(raw))
    if staff is None or staff.staff_type != "dentist":
        raise LookupError(f"Dentist #{raw} was not found in DentaCare EMR.")
    return staff


def _service_from_ais(db: Session, ais: list[str] | None) -> Service | None:
    code = _field(ais, 3).split("^")[0].strip()
    if not code:
        return None
    service = db.query(Service).filter(Service.code == code).first()
    if service is None:
        raise LookupError(f"Service code '{code}' was not found in DentaCare EMR.")
    return service


def _emr_appointment(db: Session, sch: list[str], patient_id: int) -> Appointment:
    raw = _field(sch, 2).split("^")[0].strip() or _field(sch, 1).split("^")[0].strip()
    if not raw.isdigit():
        raise ValueError("SCH-2 must contain the EMR appointment id for SIU^S13, S14 and S15.")
    appointment = db.get(Appointment, int(raw))
    if appointment is None:
        raise LookupError(f"Appointment #{raw} was not found in DentaCare EMR.")
    if appointment.patient_id != patient_id:
        raise ValueError(f"Appointment #{raw} does not belong to Patient #{patient_id}.")
    return appointment


def _aware_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _check_slot(db: Session, patient_id: int, dentist_id: int, service_id: int,
                start: datetime, exclude_id: int | None = None):
    """Reuse the REST booking rules (availability, overlaps, chair, 180-day window)."""
    from app.routers.appointments import validate_slot  # local import avoids a cycle

    try:
        return validate_slot(db, patient_id, dentist_id, service_id, start, exclude_id=exclude_id)
    except HTTPException as exc:
        raise ValueError(str(exc.detail)) from None


def _check_declared_end(end: datetime | None, start: datetime, service: Service) -> None:
    if end is not None and end != start + timedelta(minutes=service.duration_minutes):
        raise ValueError(
            f"SCH-11 end time does not match service {service.code} duration "
            f"({service.duration_minutes} minutes)."
        )


def _local(value: datetime) -> str:
    return _aware_utc(value).astimezone(CAIRO).strftime("%Y-%m-%d %H:%M")


# --------------------------------------------------------------------------- #
# Inbound: handler registered with the Communication Service
# --------------------------------------------------------------------------- #
def handle_appointment_hl7(header: HL7Header, raw_message: str, db: Session) -> dict[str, Any]:
    trigger = header.trigger_event
    if trigger not in TRIGGERS:
        raise ValueError(f"Unsupported appointment trigger event '{trigger}'.")

    sch = _segment(header, "SCH")
    pid = _segment(header, "PID")
    if sch is None or pid is None:
        raise ValueError("Appointment message requires both SCH and PID segments.")

    patient_id = _patient_id(pid)
    patient = db.get(Patient, patient_id)
    if patient is None:
        raise LookupError(f"Patient #{patient_id} was not found in DentaCare EMR.")

    placer_ref = _field(sch, 1).split("^")[0].strip() or None
    reason_raw = _field(sch, 7).split("^")[0]
    reason = decode_text(reason_raw) if reason_raw else None
    start, end = _timing(sch)
    dentist = _dentist_from_aip(db, _segment(header, "AIP"))
    service = _service_from_ais(db, _segment(header, "AIS"))

    try:
        if trigger == "S12":
            result = _book(db, patient, start, end, dentist, service, reason)
        elif trigger == "S15":
            result = _cancel(db, patient, sch)
        else:
            result = _change(db, patient, sch, trigger, start, end, dentist, service, reason)
    except Exception:
        db.rollback()
        raise

    result.update({
        "handler_mode": "emr_write",
        "trigger_event": f"SIU^{trigger}",
        "patient_id": patient.id,
        "patient_name": f"{patient.first_name} {patient.last_name}",
        "placer_ref": placer_ref,
    })
    result["ack_text"] = (
        f"Appointment #{result['appointment_id']} {result['action']} for Patient #{patient.id}"
        + (f" (placer ref {placer_ref})" if placer_ref else "")
        + f": {result['start_time_local']} with {result['dentist_name']}."
    )
    return result


def _describe(db: Session, appointment: Appointment, action: str) -> dict[str, Any]:
    dentist = db.get(Staff, appointment.dentist_id)
    service = db.get(Service, appointment.service_id)
    return {
        "action": action,
        "appointment_id": appointment.id,
        "appointment_ref": str(appointment.id),
        "status": appointment.status,
        "dentist_id": appointment.dentist_id,
        "dentist_name": f"{dentist.first_name} {dentist.last_name}",
        "service_code": service.code,
        "service_name": service.name,
        "start_time": _aware_utc(appointment.start_time).isoformat(),
        "end_time": _aware_utc(appointment.end_time).isoformat(),
        "start_time_local": _local(appointment.start_time),
        "chair_id": appointment.chair_id,
        "reason": appointment.reason,
    }


def _book(db, patient, start, end, dentist, service, reason) -> dict[str, Any]:
    if start is None:
        raise ValueError("SCH-11 must include a valid start timestamp (YYYYMMDDHHMM).")
    if dentist is None:
        raise ValueError("AIP-3 (dentist identifier) is required to book an appointment.")
    if service is None:
        raise ValueError("AIS-3 (service code) is required to book an appointment.")
    _check_declared_end(end, start, service)
    dentist, service, start_utc, end_utc, chair = _check_slot(
        db, patient.id, dentist.id, service.id, start)
    appointment = Appointment(
        patient_id=patient.id, dentist_id=dentist.id, chair_id=chair.id,
        service_id=service.id, start_time=start_utc, end_time=end_utc,
        status="scheduled", reason=reason,
    )
    db.add(appointment)
    db.commit()
    return _describe(db, appointment, "created")


def _cancel(db, patient, sch) -> dict[str, Any]:
    appointment = _emr_appointment(db, sch, patient.id)
    if appointment.status != "scheduled" or _aware_utc(appointment.start_time) <= datetime.now(UTC):
        raise ValueError("Only future scheduled appointments may be cancelled.")
    appointment.status = "cancelled"
    db.commit()
    return _describe(db, appointment, "cancelled")


def _change(db, patient, sch, trigger, start, end, dentist, service, reason) -> dict[str, Any]:
    appointment = _emr_appointment(db, sch, patient.id)
    if appointment.status != "scheduled" or _aware_utc(appointment.start_time) <= datetime.now(UTC):
        raise ValueError("Only future scheduled appointments may be rescheduled or modified.")
    if trigger == "S13" and start is None:
        raise ValueError("SCH-11 must include the new start timestamp for SIU^S13.")
    if service is not None and service.id != appointment.service_id:
        raise ValueError("The service cannot be changed by HL7; cancel (S15) and book (S12) instead.")
    if trigger == "S14" and start is None and dentist is None and reason is None:
        raise ValueError("SIU^S14 must change at least one of: time, dentist or reason.")

    current_service = db.get(Service, appointment.service_id)
    new_start = start or _aware_utc(appointment.start_time)
    new_dentist_id = dentist.id if dentist else appointment.dentist_id
    if start is not None:
        _check_declared_end(end, start, current_service)
    if start is not None or dentist is not None:
        _, _, start_utc, end_utc, chair = _check_slot(
            db, patient.id, new_dentist_id, appointment.service_id, new_start,
            exclude_id=appointment.id)
        appointment.dentist_id = new_dentist_id
        appointment.chair_id = chair.id
        appointment.start_time = start_utc
        appointment.end_time = end_utc
    if reason is not None:
        appointment.reason = reason
    db.commit()
    return _describe(db, appointment, "rescheduled" if trigger == "S13" else "modified")


# --------------------------------------------------------------------------- #
# Outbound: EMR appointment -> SIU message
# --------------------------------------------------------------------------- #
def export_appointment_message(db: Session, appointment_id: int, trigger: str | None = None) -> tuple[str, str, str]:
    """Return (message, control_id, trigger_event) for an existing EMR appointment."""
    appointment = db.get(Appointment, appointment_id)
    if appointment is None:
        raise LookupError(f"Appointment #{appointment_id} was not found.")
    trigger = (trigger or ("S15" if appointment.status == "cancelled" else "S12")).upper()
    if trigger not in TRIGGERS:
        raise ValueError("Trigger must be one of S12, S13, S14, S15.")

    patient = db.get(Patient, appointment.patient_id)
    dentist = db.get(Staff, appointment.dentist_id)
    service = db.get(Service, appointment.service_id)

    def ts(value: datetime) -> str:
        return _aware_utc(value).astimezone(CAIRO).strftime("%Y%m%d%H%M%z")

    control_id = uuid4().hex
    now = datetime.now(UTC).strftime("%Y%m%d%H%M%S%z")
    name = f"{encode_text(patient.last_name)}^{encode_text(patient.first_name)}"
    birth = patient.date_of_birth.strftime("%Y%m%d") if patient.date_of_birth else ""
    sch = ["SCH", "", str(appointment.id), "", "", "", "", encode_text(appointment.reason or ""),
           "", "", "", f"^^^{ts(appointment.start_time)}^{ts(appointment.end_time)}"]
    message = "\r".join([
        rf"MSH|^~\&|DentaCare|Clinic|BookingApp|Clinic|{now}||SIU^{trigger}^SIU_{trigger}|{control_id}|P|2.5.1",
        "|".join(sch),
        f"PID|1||{patient.id}^^^DentaCare^MR||{name}||{birth}",
        f"AIS|1||{encode_text(service.code)}^{encode_text(service.name)}^L",
        f"AIP|1||{dentist.id}^{encode_text(dentist.last_name)}^{encode_text(dentist.first_name)}",
        "",
    ])
    return message, control_id, f"SIU^{trigger}"


# --------------------------------------------------------------------------- #
# Demo / test samples built from real EMR data
# --------------------------------------------------------------------------- #
def build_appointment_samples(db: Session) -> dict[str, Any]:
    """Valid and invalid SIU samples using a real patient, dentist, service and free slot."""
    from sqlalchemy import select
    from app.routers.appointments import available_slots

    patient = db.scalar(select(Patient).order_by(Patient.id).limit(1))
    dentist = db.scalar(select(Staff).where(Staff.staff_type == "dentist").order_by(Staff.id).limit(1))
    service = db.scalar(select(Service).order_by(Service.id).limit(1))
    if not (patient and dentist and service):
        return {"ready": False, "reason": "Seed at least one patient, dentist and service first.", "examples": {}}

    slot = None
    today = datetime.now(CAIRO).date()
    for offset in range(1, 21):
        day = today + timedelta(days=offset)
        slots = available_slots(dentist.id, service.id, day, None, db).slots  # type: ignore[arg-type]
        if slots:
            slot = slots[0]
            break
    if slot is None:
        slot_start = (datetime.now(CAIRO) + timedelta(days=1)).replace(hour=10, minute=0, second=0, microsecond=0)
        slot_end = slot_start + timedelta(minutes=service.duration_minutes)
        note = "No free slot found; dentist availability must be configured for S12 to be accepted."
    else:
        slot_start = _aware_utc(slot.start_time).astimezone(CAIRO)
        slot_end = _aware_utc(slot.end_time).astimezone(CAIRO)
        note = f"Free slot for {dentist.first_name} {dentist.last_name}: {slot_start:%Y-%m-%d %H:%M} Cairo."

    now = datetime.now(UTC).strftime("%Y%m%d%H%M%S+0000")
    pid = f"PID|1||{patient.id}^^^DentaCare^MR||{encode_text(patient.last_name)}^{encode_text(patient.first_name)}"
    ais = f"AIS|1||{service.code}^{encode_text(service.name)}^L"
    aip = f"AIP|1||{dentist.id}^{encode_text(dentist.last_name)}^{encode_text(dentist.first_name)}"
    timing = f"^^^{slot_start:%Y%m%d%H%M}^{slot_end:%Y%m%d%H%M}"
    past_end = datetime(2020, 1, 1, 10, 0) + timedelta(minutes=service.duration_minutes)

    def msh(trigger: str, ctrl: str) -> str:
        return rf"MSH|^~\&|BookingApp|Clinic|DentaCare|Clinic|{now}||SIU^{trigger}^SIU_{trigger}|{ctrl}|P|2.5.1"

    examples = {
        "siu_s12_book": "\n".join([msh("S12", "MSG-APT-2001"),
                                    f"SCH|APT-101||||||Routine visit||||{timing}", pid, ais, aip]),
        "siu_s13_reschedule_template": "\n".join([msh("S13", "MSG-APT-2002"),
                                    f"SCH|APT-101|<EMR_APPOINTMENT_ID>|||||Moved to a later time||||^^^<NEW_START>^<NEW_END>", pid, ais, aip]),
        "siu_s15_cancel_template": "\n".join([msh("S15", "MSG-APT-2003"),
                                    "SCH|APT-101|<EMR_APPOINTMENT_ID>|||||Patient cancelled||||" + timing, pid]),
        "invalid_unknown_patient": "\n".join([msh("S12", "MSG-APT-ERR-1"),
                                    f"SCH|APT-X||||||Routine visit||||{timing}",
                                    "PID|1||999999^^^DentaCare^MR||Nobody^Test", ais, aip]),
        "invalid_missing_sch": "\n".join([msh("S12", "MSG-APT-ERR-2"), pid, ais, aip]),
        "invalid_past_time": "\n".join([msh("S12", "MSG-APT-ERR-3"),
                                    f"SCH|APT-X||||||Routine visit||||^^^202001011000^{past_end:%Y%m%d%H%M}", pid, ais, aip]),
    }
    return {
        "ready": slot is not None,
        "note": note,
        "patient_id": patient.id,
        "dentist_id": dentist.id,
        "service_code": service.code,
        "examples": examples,
    }
