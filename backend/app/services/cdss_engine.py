import io
from dataclasses import dataclass, asdict
from functools import lru_cache
from pathlib import Path
from typing import List, Optional

from PIL import Image


@dataclass
class Finding:
    label: str                      # caries | periapical_lesion | impacted_tooth | missing_tooth | bone_loss
    confidence: float               # 0..1
    bbox: List[float]               # [x1, y1, x2, y2] in pixels
    tooth_fdi: Optional[int] = None
    severity: str = "moderate"
    recommendation: str = ""
    icd10: Optional[str] = None


# ---- Maps model class names (e.g. from DENTEX) to the rule keys below ----
LABEL_MAP = {
    "deep caries": "caries",
    "impacted": "impacted_tooth",
    "periapical lesion": "periapical_lesion",
    "bone loss": "bone_loss",
    "missing tooth": "missing_tooth",
}


# ---- Rule engine: finding -> guideline-style recommendation + ICD-10 ----
RULES = {
    "caries": {
        "icd10": "K02.9",
        "text": "Clinical correlation advised. Early lesion: fluoride/remineralization and monitor. "
                "Cavitated lesion: restoration (filling). Deep lesion near pulp: assess pulp vitality.",
    },
    "periapical_lesion": {
        "icd10": "K04.5",
        "text": "Assess pulp vitality and percussion. Consider root canal treatment or retreatment; "
                "follow-up radiograph after treatment.",
    },
    "impacted_tooth": {
        "icd10": "K01.1",
        "text": "Evaluate position and proximity to adjacent roots/nerve. Consider CBCT and surgical referral.",
    },
    "missing_tooth": {
        "icd10": "K08.1",
        "text": "Discuss replacement options (implant, bridge, partial denture) based on bone and space.",
    },
    "bone_loss": {
        "icd10": "K05.3",
        "text": "Periodontal charting and probing needed. Consider scaling and root planing and periodontal review.",
    },
}


def apply_rules(f: Finding) -> Finding:
    rule = RULES.get(f.label)
    if rule:
        f.icd10 = rule["icd10"]
        f.recommendation = rule["text"]
    if f.confidence >= 0.8:
        f.severity = "high"
    elif f.confidence >= 0.5:
        f.severity = "moderate"
    else:
        f.severity = "low"
    return f


class Analyzer:
    version = "base"

    def analyze(self, png_bytes: bytes) -> List[Finding]:
        raise NotImplementedError


class MockAnalyzer(Analyzer):
    """Placeholder so the full pipeline can be tested before a model is trained."""
    version = "mock-0.1"

    def analyze(self, png_bytes: bytes) -> List[Finding]:
        w, h = Image.open(io.BytesIO(png_bytes)).size
        return [
            Finding("caries", 0.86, [w * 0.30, h * 0.45, w * 0.36, h * 0.55], tooth_fdi=36),
            Finding("periapical_lesion", 0.62, [w * 0.55, h * 0.60, w * 0.61, h * 0.72], tooth_fdi=46),
            Finding("impacted_tooth", 0.45, [w * 0.80, h * 0.55, w * 0.90, h * 0.70], tooth_fdi=48),
        ]


class YoloAnalyzer(Analyzer):
    """Uses a trained ultralytics YOLO model. Class names are mapped to RULES keys via LABEL_MAP."""

    def __init__(self, weights_path: str):
        from ultralytics import YOLO  # lazy import so the app runs without ultralytics installed
        self.model = YOLO(weights_path)
        self.version = f"yolo-{Path(weights_path).stem}"

    def analyze(self, png_bytes: bytes) -> List[Finding]:
        img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
        result = self.model.predict(img, conf=0.4, iou=0.5, imgsz=1024, verbose=False)[0]
        findings = []
        for box in result.boxes:
            raw = result.names[int(box.cls)].lower()
            label = LABEL_MAP.get(raw, raw.replace(" ", "_"))
            findings.append(Finding(label, float(box.conf), [float(x) for x in box.xyxy[0]]))
        return findings


@lru_cache(maxsize=1)
def get_analyzer() -> Analyzer:
    """Loaded once and reused. Uses YOLO if weights exist, otherwise the mock."""
    weights = Path(__file__).resolve().parents[2] / "ml_models" / "dental.pt"
    return YoloAnalyzer(str(weights)) if weights.exists() else MockAnalyzer()


def run_cdss(png_bytes: bytes):
    analyzer = get_analyzer()
    findings = [apply_rules(f) for f in analyzer.analyze(png_bytes)]
    summary = (f"{len(findings)} finding(s) detected. AI output is decision support only "
               f"and must be confirmed by a dentist.")
    return analyzer.version, summary, [asdict(f) for f in findings]