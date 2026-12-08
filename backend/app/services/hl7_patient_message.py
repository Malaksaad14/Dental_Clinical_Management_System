"""DentaCare HL7 v2.5.1 ORU_R01 profile for a single patient's conditions."""
import re
from datetime import datetime, timezone
from uuid import uuid4

from app.services.hl7_patient_exchange import PatientExchangeSummary

ESCAPES = {"|": "F", "^": "S", "~": "R", chr(92): "E", "&": "T",
           "\r": "X0D", "\n": "X0A"}
DECODE = {code: char for char, code in ESCAPES.items()}


def encode_text(value: str) -> str:
    return "".join(chr(92) + ESCAPES[c] + chr(92) if c in ESCAPES else c for c in value)


def decode_text(value: str) -> str:
    parts = value.split(chr(92))
    if len(parts) % 2 == 0 or any(code not in DECODE for code in parts[1::2]):
        raise ValueError("Invalid HL7 escape sequence.")
    return "".join(DECODE[token] if i % 2 else token for i, token in enumerate(parts))


def export_message(patient: PatientExchangeSummary) -> str:
    now = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%z")
    birth = patient.date_of_birth.strftime("%Y%m%d") if patient.date_of_birth else ""
    name = encode_text(patient.last_name) + "^" + encode_text(patient.first_name)
    value = encode_text(patient.conditions or "")
    return "\r".join([
        rf"MSH|^~\&|DentaCare|Clinic|EMR|Clinic|{now}||ORU^R01^ORU_R01|{uuid4().hex}|P|2.5.1",
        f"PID|1||{patient.patient_id}^^^DentaCare^MR||{name}||{birth}",
        "OBR|1|||HISTORY^Medical history^L",
        f"OBX|1|TX|CONDITIONS^Recorded conditions^L||{value}||||||F",
        "",
    ])


def receive_message(message: str) -> PatientExchangeSummary:
    lines = message.replace("\r\n", "\r").replace("\n", "\r").rstrip("\r").split("\r")
    segments = [line.split("|") for line in lines]
    if [s[0] for s in segments] != ["MSH", "PID", "OBR", "OBX"]:
        raise ValueError("Expected one MSH, PID, OBR and OBX segment in that order.")
    msh, pid, obr, obx = segments
    if (len(msh) < 12 or msh[1] != r"^~\&" or msh[8] != "ORU^R01^ORU_R01"
            or not msh[9] or msh[11] != "2.5.1"):
        raise ValueError("Expected ORU_R01 version 2.5.1 with a message control ID.")
    if (len(pid) < 8 or not re.fullmatch(r"[1-9][0-9]{0,9}\^\^\^DentaCare\^MR", pid[3])
            or pid[5].count("^") != 1):
        raise ValueError("Patient ID or name is missing or invalid.")
    if (len(obr) < 5 or obr[4] != "HISTORY^Medical history^L" or len(obx) < 12
            or obx[2:4] != ["TX", "CONDITIONS^Recorded conditions^L"] or obx[11] != "F"):
        raise ValueError("Expected a final recorded-conditions observation.")
    last, first = map(decode_text, pid[5].split("^"))
    if not first.strip() or not last.strip():
        raise ValueError("Both patient names are required.")
    if pid[7] and not re.fullmatch(r"[0-9]{8}", pid[7]):
        raise ValueError("Expected birth date as YYYYMMDD.")
    return PatientExchangeSummary(patient_id=int(pid[3].split("^")[0]), first_name=first,
        last_name=last, date_of_birth=datetime.strptime(pid[7], "%Y%m%d").date() if pid[7] else None,
        conditions=decode_text(obx[5]) or None)
