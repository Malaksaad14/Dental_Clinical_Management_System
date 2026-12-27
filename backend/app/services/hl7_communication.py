"""Shared HL7 v2.5.1 Communication Service: validation, routing, and ACK generation."""
from dataclasses import dataclass
from datetime import datetime, timezone
import re
from typing import Any, Callable, Literal
from uuid import uuid4

from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.models import Patient, Staff, Service
from app.services.hl7_patient_exchange import load_patient_summary
from app.services.hl7_patient_message import decode_text, receive_message

AckCode = Literal["AA", "AE", "AR"]
StatusLabel = Literal["accepted", "error", "rejected"]

SUPPORTED_VERSION = "2.5.1"
APPOINTMENT_TRIGGERS = {"SIU^S12", "SIU^S13", "SIU^S14", "SIU^S15"}
PATIENT_TRIGGERS = {"ORU^R01"}


@dataclass
class HL7Header:
    sending_app: str
    sending_facility: str
    receiving_app: str
    receiving_facility: str
    message_type_raw: str
    canonical_type: str
    trigger_event: str
    control_id: str
    version: str
    segments: list[list[str]]


class HL7CommunicationResult(BaseModel):
    status: StatusLabel
    ack_code: AckCode
    message_type: str
    control_id: str
    workflow: str
    summary: str
    ack: str
    parsed_data: dict[str, Any] | None = None
    error: str | None = None


AppointmentHandler = Callable[[HL7Header, str, Session], dict[str, Any]]
_appointment_handler: AppointmentHandler | None = None


def register_appointment_handler(handler: AppointmentHandler | None) -> None:
    """Allow the Appointment Exchange module (Member 4) to plug in its EMR handler."""
    global _appointment_handler
    _appointment_handler = handler


def _normalize_lines(raw_message: str) -> list[str]:
    cleaned = raw_message.replace("\r\n", "\r").replace("\n", "\r").strip("\r")
    return [line for line in cleaned.split("\r") if line.strip()]


def parse_and_validate_header(raw_message: str) -> HL7Header:
    """Validate basic HL7 v2.5.1 structure and extract MSH header metadata."""
    lines = _normalize_lines(raw_message)
    if not lines:
        raise ValueError("HL7 message is empty.")

    segments = [line.split("|") for line in lines]
    for seg in segments:
        if not re.fullmatch(r"[A-Z][A-Z0-9]{2}", seg[0]):
            raise ValueError(f"Invalid HL7 segment identifier '{seg[0]}'.")

    if segments[0][0] != "MSH":
        raise ValueError("Message must start with an MSH segment.")

    msh = segments[0]
    if len(msh) < 12 or msh[1] != r"^~\&":
        raise ValueError("Malformed MSH segment: expected standard encoding characters '^~\\&' and 12 fields.")

    sending_app = msh[2].strip() or "UNKNOWN_APP"
    sending_facility = msh[3].strip() or "UNKNOWN_FACILITY"
    receiving_app = msh[4].strip() or "DentaCare"
    receiving_facility = msh[5].strip() or "Clinic"
    msg_type_raw = msh[8].strip()
    control_id = msh[9].strip()
    version = msh[11].strip()

    if not msg_type_raw:
        raise ValueError("MSH-9 (Message Type) is required.")
    if not control_id:
        raise ValueError("MSH-10 (Message Control ID) is required.")
    if version != SUPPORTED_VERSION:
        raise ValueError(f"Unsupported HL7 version '{version}'. Expected '{SUPPORTED_VERSION}'.")

    type_parts = msg_type_raw.split("^")
    if len(type_parts) < 2 or not type_parts[0] or not type_parts[1]:
        raise ValueError(f"Invalid MSH-9 message type '{msg_type_raw}'. Expected format TYPE^TRIGGER.")

    canonical_type = f"{type_parts[0]}^{type_parts[1]}"
    return HL7Header(
        sending_app=sending_app,
        sending_facility=sending_facility,
        receiving_app=receiving_app,
        receiving_facility=receiving_facility,
        message_type_raw=msg_type_raw,
        canonical_type=canonical_type,
        trigger_event=type_parts[1],
        control_id=control_id,
        version=version,
        segments=segments,
    )


def build_ack(
    ack_code: AckCode,
    control_id: str,
    text_message: str,
    *,
    sending_app: str = "DentaCare",
    sending_facility: str = "Clinic",
    trigger_event: str = "",
) -> str:
    """Build a standard HL7 v2.5.1 ACK message (MSA + optional ERR segment)."""
    now = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%z")
    ack_msg_type = f"ACK^{trigger_event}^ACK" if trigger_event else "ACK"
    safe_text = text_message.replace("|", " ").replace("\r", " ").replace("\n", " ").strip()
    lines = [
        rf"MSH|^~\&|DentaCareComm|Clinic|{sending_app}|{sending_facility}|{now}||{ack_msg_type}|{uuid4().hex[:16]}|P|{SUPPORTED_VERSION}",
        f"MSA|{ack_code}|{control_id or 'UNKNOWN'}|{safe_text}",
    ]
    if ack_code in ("AE", "AR"):
        err_code = "207" if ack_code == "AE" else "200"
        lines.append(f"ERR|||^{err_code}&{safe_text}&HL70357|{ack_code[1]}")
    lines.append("")
    return "\r".join(lines)


def _handle_patient_workflow(
    header: HL7Header,
    raw_message: str,
    db: Session,
    expected_patient_id: int | None = None,
) -> dict[str, Any]:
    summary = receive_message(raw_message)
    if expected_patient_id is not None and summary.patient_id != expected_patient_id:
        raise ValueError(
            f"Message belongs to Patient #{summary.patient_id}, expected Patient #{expected_patient_id}."
        )
    if load_patient_summary(db, summary.patient_id) is None:
        raise LookupError(f"Patient #{summary.patient_id} was not found in DentaCare EMR.")
    payload = summary.model_dump(mode="json")
    payload["changed_fields"] = []
    return payload


def appointment_patient_id(header: HL7Header) -> int:
    pid = next((segment for segment in header.segments if segment[0] == "PID"), [])
    raw = pid[3].strip() if len(pid) > 3 else ""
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


def _default_appointment_handler(header: HL7Header, _raw_message: str, db: Session) -> dict[str, Any]:
    """Validate HL7 v2.5.1 SIU appointment segments and map to EMR fields for Member 4."""
    sch = next((seg for seg in header.segments if seg[0] == "SCH"), None)
    pid = next((seg for seg in header.segments if seg[0] == "PID"), None)
    aip = next((seg for seg in header.segments if seg[0] == "AIP"), None)

    if sch is None or pid is None:
        raise ValueError("Appointment message requires both SCH and PID segments.")

    patient_id = appointment_patient_id(header)

    patient = db.get(Patient, patient_id)
    if patient is None:
        raise LookupError(f"Patient #{patient_id} was not found in DentaCare EMR.")

    appointment_ref = (sch[1].split("^")[0].strip() if len(sch) > 1 and sch[1] else "") or (
        sch[2].split("^")[0].strip() if len(sch) > 2 and sch[2] else ""
    )
    if not appointment_ref:
        raise ValueError("SCH-1 or SCH-2 (Appointment ID) is required.")

    # SCH-7 = appointment reason, SCH-11 = timing quantity (e.g., ^^^202612151000^202612151030)
    reason = decode_text(sch[7].split("^")[0]) if len(sch) > 7 and sch[7].strip() else None
    timing_raw = sch[11].strip() if len(sch) > 11 else ""
    timing_parts = timing_raw.split("^")
    start_str = timing_parts[3] if len(timing_parts) > 3 and timing_parts[3] else (
        timing_parts[0] if timing_parts and re.fullmatch(r"\d{12,14}", timing_parts[0]) else ""
    )
    if not start_str or not re.fullmatch(r"\d{12,14}", start_str):
        raise ValueError("SCH-11 must include a valid start timestamp (YYYYMMDDHHMM).")

    start_iso = datetime.strptime(start_str[:12], "%Y%m%d%H%M").isoformat()

    dentist_id: int | None = None
    dentist_name: str | None = None
    if aip and len(aip) > 3 and aip[3].strip():
        raw_doc = aip[3].split("^")[0].strip()
        if raw_doc.isdigit():
            staff = db.get(Staff, int(raw_doc))
            if staff and staff.staff_type == "dentist":
                dentist_id = staff.id
                dentist_name = f"{staff.first_name} {staff.last_name}"

    service_code: str | None = None
    service_name: str | None = None
    ais = next((seg for seg in header.segments if seg[0] == "AIS"), None)
    if ais and len(ais) > 3 and ais[3].strip():
        service_code = ais[3].split("^")[0].strip()
        service = db.query(Service).filter(Service.code == service_code).first()
        if service:
            service_name = service.name

    return {
        "handler_mode": "validated_contract",
        "trigger_event": header.trigger_event,
        "appointment_ref": appointment_ref,
        "patient_id": patient.id,
        "patient_name": f"{patient.first_name} {patient.last_name}",
        "dentist_id": dentist_id,
        "dentist_name": dentist_name,
        "service_code": service_code,
        "service_name": service_name,
        "start_time": start_iso,
        "reason": reason,
    }


def process_hl7_message(
    raw_message: str,
    db: Session,
    *,
    expected_patient_id: int | None = None,
    can_access_clinical: bool = True,
) -> HL7CommunicationResult:
    """Validate, route, and acknowledge an incoming HL7 v2.5.1 message."""
    try:
        header = parse_and_validate_header(raw_message)
    except ValueError as exc:
        err = str(exc)
        return HL7CommunicationResult(
            status="rejected",
            ack_code="AR",
            message_type="UNKNOWN",
            control_id="UNKNOWN",
            workflow="validation",
            summary="Message rejected due to invalid HL7 v2.5.1 header or structure.",
            ack=build_ack("AR", "UNKNOWN", err),
            error=err,
        )

    if header.canonical_type in PATIENT_TRIGGERS:
        workflow = "patient_exchange"
        if not can_access_clinical:
            err = "Insufficient permissions for clinical patient exchange (ORU^R01)."
            return HL7CommunicationResult(
                status="rejected",
                ack_code="AR",
                message_type=header.canonical_type,
                control_id=header.control_id,
                workflow=workflow,
                summary="Sender does not have clinical exchange permission.",
                ack=build_ack(
                    "AR",
                    header.control_id,
                    err,
                    sending_app=header.sending_app,
                    sending_facility=header.sending_facility,
                    trigger_event=header.trigger_event,
                ),
                error=err,
            )
        try:
            parsed = _handle_patient_workflow(header, raw_message, db, expected_patient_id)
            msg = f"Patient #{parsed['patient_id']} clinical summary accepted."
            return HL7CommunicationResult(
                status="accepted",
                ack_code="AA",
                message_type=header.canonical_type,
                control_id=header.control_id,
                workflow=workflow,
                summary=msg,
                ack=build_ack(
                    "AA",
                    header.control_id,
                    msg,
                    sending_app=header.sending_app,
                    sending_facility=header.sending_facility,
                    trigger_event=header.trigger_event,
                ),
                parsed_data=parsed,
            )
        except (ValueError, LookupError) as exc:
            err = str(exc)
            return HL7CommunicationResult(
                status="error",
                ack_code="AE",
                message_type=header.canonical_type,
                control_id=header.control_id,
                workflow=workflow,
                summary="Patient exchange failed validation or EMR lookup.",
                ack=build_ack(
                    "AE",
                    header.control_id,
                    err,
                    sending_app=header.sending_app,
                    sending_facility=header.sending_facility,
                    trigger_event=header.trigger_event,
                ),
                error=err,
            )

    if header.canonical_type in APPOINTMENT_TRIGGERS:
        workflow = "appointment_exchange"
        handler = _appointment_handler or _default_appointment_handler
        try:
            if expected_patient_id is not None:
                patient_id = appointment_patient_id(header)
                if patient_id != expected_patient_id:
                    raise ValueError(
                        f"Message belongs to Patient #{patient_id}, expected Patient #{expected_patient_id}."
                    )
            parsed = handler(header, raw_message, db)
            msg = parsed.get("ack_text") or (
                f"Appointment {parsed.get('appointment_ref', '')} ({header.canonical_type}) accepted for Patient #{parsed.get('patient_id')}."
            )
            return HL7CommunicationResult(
                status="accepted",
                ack_code="AA",
                message_type=header.canonical_type,
                control_id=header.control_id,
                workflow=workflow,
                summary=msg.strip(),
                ack=build_ack(
                    "AA",
                    header.control_id,
                    msg,
                    sending_app=header.sending_app,
                    sending_facility=header.sending_facility,
                    trigger_event=header.trigger_event,
                ),
                parsed_data=parsed,
            )
        except (ValueError, LookupError) as exc:
            err = str(exc)
            return HL7CommunicationResult(
                status="error",
                ack_code="AE",
                message_type=header.canonical_type,
                control_id=header.control_id,
                workflow=workflow,
                summary="Appointment message failed validation or EMR lookup.",
                ack=build_ack(
                    "AE",
                    header.control_id,
                    err,
                    sending_app=header.sending_app,
                    sending_facility=header.sending_facility,
                    trigger_event=header.trigger_event,
                ),
                error=err,
            )

    err = f"Unsupported HL7 message type '{header.canonical_type}'. Supported types: ORU^R01, SIU^S12-S15."
    return HL7CommunicationResult(
        status="rejected",
        ack_code="AR",
        message_type=header.canonical_type,
        control_id=header.control_id,
        workflow="unrouted",
        summary=f"No workflow registered for message type {header.canonical_type}.",
        ack=build_ack(
            "AR",
            header.control_id,
            err,
            sending_app=header.sending_app,
            sending_facility=header.sending_facility,
            trigger_event=header.trigger_event,
        ),
        error=err,
    )


def get_message_examples(patient_id: int = 1, dentist_id: int = 1) -> dict[str, Any]:
    """Provide ready-to-test HL7 v2.5.1 examples for Members 3 & 4 and demo use."""
    now = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S+0000")
    return {
        "endpoint": "/hl7/communication/send",
        "method": "POST",
        "version": SUPPORTED_VERSION,
        "supported_types": sorted(PATIENT_TRIGGERS | APPOINTMENT_TRIGGERS),
        "examples": {
            "patient_oru_r01": "\n".join([
                rf"MSH|^~\&|DentaCare|Clinic|EMR|Clinic|{now}||ORU^R01^ORU_R01|MSG-PAT-1001|P|2.5.1",
                f"PID|1||{patient_id}^^^DentaCare^MR||Mohamed^Ahmed||19990101",
                "OBR|1|||HISTORY^Medical history^L",
                "OBX|1|TX|CONDITIONS^Recorded conditions^L||Mild hypertension, no drug allergies||||||F",
            ]),
            "appointment_siu_s12": "\n".join([
                rf"MSH|^~\&|BookingApp|Clinic|DentaCare|Clinic|{now}||SIU^S12^SIU_S12|MSG-APT-2001|P|2.5.1",
                "SCH|APT-101||||||Routine Scaling||||^^^202612151000^202612151030",
                f"PID|1||{patient_id}^^^DentaCare^MR||Mohamed^Ahmed||19990101",
                f"AIS|1||D1110^Dental Prophylaxis / Scaling^L",
                f"AIP|1||{dentist_id}^Hassan^Dr. Tarek",
            ]),
            "invalid_structure": "\n".join([
                rf"MSH|^~\&|ExternalApp|Clinic|DentaCare|Clinic|{now}||ORU^R01|MSG-ERR-3001|P|2.3",
                f"PID|1||{patient_id}^^^DentaCare^MR||Mohamed^Ahmed",
            ]),
            "unsupported_type": "\n".join([
                rf"MSH|^~\&|LabSys|Clinic|DentaCare|Clinic|{now}||ADT^A01|MSG-REJ-4001|P|2.5.1",
                f"PID|1||{patient_id}^^^DentaCare^MR||Mohamed^Ahmed",
            ]),
        },
    }
