"""DentaCare HL7 v2.5.1 ORU_R01 profile for a patient's full medical history."""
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

    lines = [
        rf"MSH|^~\&|DentaCare|Clinic|EMR|Clinic|{now}||ORU^R01^ORU_R01|{uuid4().hex}|P|2.5.1",
        f"PID|1||{patient.patient_id}^^^DentaCare^MR||{name}||{birth}",
    ]
    if patient.allergies and patient.allergies.strip():
        lines.append(f"AL1|1|DA|{encode_text(patient.allergies.strip())}")

    lines.extend([
        "OBR|1|||HISTORY^Medical history^L",
        f"OBX|1|TX|CONDITIONS^Recorded conditions^L||{encode_text(patient.conditions or '')}||||||F",
        f"OBX|2|TX|MEDICATIONS^Current medications^L||{encode_text(patient.current_medications or '')}||||||F",
        f"OBX|3|TX|DENTAL_HISTORY^Dental history^L||{encode_text(patient.dental_history or '')}||||||F",
        "",
    ])
    return "\r".join(lines)


def receive_message(message: str) -> PatientExchangeSummary:
    lines = [line for line in message.replace("\r\n", "\r").replace("\n", "\r").rstrip("\r").split("\r") if line.strip()]
    segments = [line.split("|") for line in lines]
    if len(segments) < 4 or segments[0][0] != "MSH" or segments[1][0] != "PID":
        raise ValueError("Expected MSH, PID, optional AL1, OBR and OBX segments.")

    msh, pid = segments[0], segments[1]
    if (len(msh) < 12 or msh[1] != r"^~\&" or msh[8].strip() not in {"ORU^R01", "ORU^R01^ORU_R01"}
            or not msh[9].strip() or msh[11].strip() != "2.5.1"):
        raise ValueError("Expected ORU_R01 version 2.5.1 with a message control ID.")
    if (len(pid) < 8 or not re.fullmatch(r"[1-9][0-9]{0,9}\^\^\^DentaCare\^MR", pid[3])
            or pid[5].count("^") != 1):
        raise ValueError("Patient ID or name is missing or invalid.")

    idx = 2
    allergy_items: list[str] = []
    while idx < len(segments) and segments[idx][0] == "AL1":
        al1 = segments[idx]
        if len(al1) >= 4 and al1[3].strip():
            allergy_items.append(decode_text(al1[3].strip()))
        idx += 1

    if idx >= len(segments) or segments[idx][0] != "OBR":
        raise ValueError("Expected OBR segment for medical history.")
    obr = segments[idx]
    if len(obr) < 5 or obr[4] != "HISTORY^Medical history^L":
        raise ValueError("Expected HISTORY^Medical history^L in OBR-4.")
    idx += 1

    obx_segments = segments[idx:]
    if not obx_segments or any(seg[0] != "OBX" for seg in obx_segments):
        raise ValueError("Expected one or more OBX segments after OBR.")

    obx_values: dict[str, str | None] = {}
    for obx in obx_segments:
        if len(obx) < 12 or obx[2] != "TX" or obx[11] != "F":
            raise ValueError("Expected final TX observation in OBX.")
        code = obx[3]
        obx_values[code] = decode_text(obx[5]) or None

    if "CONDITIONS^Recorded conditions^L" not in obx_values:
        raise ValueError("Expected a final recorded-conditions observation.")

    last, first = map(decode_text, pid[5].split("^"))
    if not first.strip() or not last.strip():
        raise ValueError("Both patient names are required.")
    if pid[7] and not re.fullmatch(r"[0-9]{8}", pid[7]):
        raise ValueError("Expected birth date as YYYYMMDD.")

    return PatientExchangeSummary(
        patient_id=int(pid[3].split("^")[0]),
        first_name=first,
        last_name=last,
        date_of_birth=datetime.strptime(pid[7], "%Y%m%d").date() if pid[7] else None,
        conditions=obx_values.get("CONDITIONS^Recorded conditions^L"),
        allergies=", ".join(allergy_items) if allergy_items else None,
        current_medications=obx_values.get("MEDICATIONS^Current medications^L"),
        dental_history=obx_values.get("DENTAL_HISTORY^Dental history^L"),
    )
