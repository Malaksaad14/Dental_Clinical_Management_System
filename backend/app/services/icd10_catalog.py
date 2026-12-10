"""ICD-10 diagnosis catalog (dental/oral health subset) and helpers.

The same list feeds the seed script and the Alembic data migration, so a fresh
database and an upgraded one end up with identical codes.
"""
import re

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ICD10Code

# ICD-10 shape: letter, 2 digits, optional ".", then up to 4 alphanumerics (e.g. K02.9).
CODE_PATTERN = re.compile(r"^[A-Z][0-9]{2}(\.[A-Z0-9]{1,4})?$")

DENTAL_ICD10_CODES: list[tuple[str, str]] = [
    ("K00.0", "Anodontia"),
    ("K00.1", "Supernumerary teeth"),
    ("K00.6", "Disturbances in tooth eruption"),
    ("K00.7", "Teething syndrome"),
    ("K00.8", "Other disorders of tooth development"),
    ("K01.0", "Embedded teeth"),
    ("K01.1", "Impacted teeth"),
    ("K02.0", "Dental caries limited to enamel"),
    ("K02.1", "Dental caries of dentine"),
    ("K02.2", "Dental caries of cementum"),
    ("K02.3", "Arrested dental caries"),
    ("K02.5", "Dental caries with pulp exposure"),
    ("K02.9", "Dental caries, unspecified"),
    ("K03.0", "Excessive attrition of teeth"),
    ("K03.1", "Abrasion of teeth"),
    ("K03.2", "Erosion of teeth"),
    ("K03.6", "Deposits [accretions] on teeth"),
    ("K03.81", "Cracked tooth"),
    ("K04.0", "Pulpitis"),
    ("K04.1", "Necrosis of pulp"),
    ("K04.4", "Acute apical periodontitis of pulpal origin"),
    ("K04.5", "Chronic apical periodontitis"),
    ("K04.6", "Periapical abscess with sinus"),
    ("K04.7", "Periapical abscess without sinus"),
    ("K05.0", "Acute gingivitis"),
    ("K05.1", "Chronic gingivitis"),
    ("K05.2", "Acute periodontitis"),
    ("K05.3", "Chronic periodontitis"),
    ("K06.0", "Gingival recession"),
    ("K06.1", "Gingival enlargement"),
    ("K07.3", "Anomalies of tooth position"),
    ("K07.6", "Temporomandibular joint disorders"),
    ("K08.1", "Loss of teeth due to accident, extraction or local periodontal disease"),
    ("K08.3", "Retained dental root"),
    ("K08.89", "Other specified disorders of teeth and supporting structures"),
    ("K09.0", "Developmental odontogenic cysts"),
    ("K10.2", "Inflammatory conditions of jaws"),
    ("K12.0", "Recurrent oral aphthae"),
    ("K13.7", "Other and unspecified lesions of oral mucosa"),
    ("K14.0", "Glossitis"),
    ("S02.5", "Fracture of tooth"),
    ("Z01.20", "Encounter for dental examination and cleaning without abnormal findings"),
    ("Z01.21", "Encounter for dental examination and cleaning with abnormal findings"),
    ("Z29.3", "Encounter for prophylactic fluoride administration"),
]


def normalize_code(code: str) -> str:
    return code.strip().upper()


def ensure_catalog(db: Session) -> int:
    """Insert any catalog codes that are missing. Safe to run repeatedly. Returns number added."""
    existing = set(db.scalars(select(ICD10Code.code)).all())
    added = 0
    for code, description in DENTAL_ICD10_CODES:
        if code not in existing:
            db.add(ICD10Code(code=code, description=description))
            added += 1
    db.commit()
    return added


def require_known_code(db: Session, code: str) -> str:
    """Return the normalized code, or raise 400 if it is malformed or not in the catalog."""
    normalized = normalize_code(code)
    if not CODE_PATTERN.match(normalized):
        raise HTTPException(status_code=400, detail=f"'{code}' is not a valid ICD-10 code format (example: K02.9)")
    if db.scalar(select(ICD10Code.id).where(ICD10Code.code == normalized)) is None:
        raise HTTPException(status_code=400, detail=f"ICD-10 code {normalized} is not in the clinic catalog")
    return normalized
