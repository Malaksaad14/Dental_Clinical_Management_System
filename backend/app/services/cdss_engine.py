import io
import os
from dataclasses import dataclass, asdict
from functools import lru_cache
from pathlib import Path
from typing import List, Optional

from PIL import Image, ImageStat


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


class QualityOnlyAnalyzer(Analyzer):
    """Preview-derived technical contrast measurement; never labels dental conditions."""
    version = "quality-only-1.0"

    def analyze(self, png_bytes: bytes) -> List[Finding]:
        # No trained model is present: do NOT fabricate dental findings.
        with Image.open(io.BytesIO(png_bytes)) as image:
            image.verify()
        return []

    def describe(self, png_bytes: bytes) -> str:
        return (
            f"QUALITY ONLY / NOT DIAGNOSTIC: {describe_image_quality(png_bytes)} "
            "This mode does not detect caries, lesions, or any other disease. "
            "Clinical review is required."
        )


def describe_image_quality(png_bytes: bytes) -> str:
    """Calculate a preview-derived display statistic, independent of the detector.

    NOT a calibrated image adequacy metric, model accuracy score, or diagnosis.
    Kept as text in CdssAnalysis.summary to preserve the existing DB/API schema.
    """
    with Image.open(io.BytesIO(png_bytes)) as image:
        gray = image.convert("L")
        deviation = ImageStat.Stat(gray).stddev[0]
        width, height = gray.size
    # Display-only scaling; 64 is NOT a validated clinical cutoff.
    contrast_score = round(min(100.0, deviation / 64.0 * 100.0))
    return (
        f"Preview {width}x{height} px, "
        f"grayscale standard deviation {deviation:.1f}/255, "
        f"visual contrast heuristic {contrast_score}/100."
    )


class MockAnalyzer(Analyzer):
    """Synthetic findings for an explicitly opted-in classroom demo ONLY."""
    version = "DEMO-SYNTHETIC-0.1"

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


def get_cdss_mode() -> str:
    """Selected engine: quality (default), demo (synthetic), or yolo (real weights)."""
    mode = os.getenv("CDSS_MODE", "quality").strip().lower()
    if mode not in {"quality", "demo", "yolo"}:
        raise ValueError("CDSS_MODE must be quality, demo, or yolo")
    return mode


def _weights_path() -> Path:
    configured = os.getenv("CDSS_WEIGHTS_PATH", "").strip()
    return Path(configured).expanduser() if configured else (Path(__file__).resolve().parents[2] / "ml_models" / "dental.pt")


def describe_cdss_approach() -> dict:
    """Public documentation metadata for the current CDSS configuration."""
    mode = get_cdss_mode()
    return {
        "mode": mode,
        "clinical_detection_enabled": mode == "yolo" and _weights_path().is_file(),
        "weights_available": _weights_path().is_file(),
        "input": "Stored study preview as an 8-bit PNG; original uploads may be DICOM, PNG or JPEG.",
        "output": "Stored analysis summary always includes preview quality statistics; YOLO mode also returns candidate findings. Review required.",
        "interpretation": (
            "quality = technical contrast only, no pathology detection; "
            "demo = fabricated training examples, NEVER patient evidence (plus quality stats); "
            "yolo = candidate detections plus independent technical contrast stats; "
            "neither output is clinically validated by this project."
        ),
        "limitations": [
            "Not approved or validated for clinical use.",
            "Image preview and conversion may remove original DICOM precision.",
            "Confidence is not a calibrated probability or disease severity.",
            "Potential false positives and false negatives; clinician review is mandatory.",
        ],
        "documentation": "docs/CDSS_MEMBER1_APPROACH.md",
    }


@lru_cache(maxsize=1)
def get_analyzer() -> Analyzer:
    """Fail closed: no diagnostic inference unless a specific model is selected."""
    mode = get_cdss_mode()
    if mode == "quality":
        return QualityOnlyAnalyzer()
    if mode == "demo":
        return MockAnalyzer()
    weights = _weights_path()
    if not weights.is_file():
        raise FileNotFoundError(
            "CDSS_MODE=yolo requires a local trained weights file; "
            "configure CDSS_WEIGHTS_PATH before running analysis"
        )
    return YoloAnalyzer(str(weights))


def run_cdss(png_bytes: bytes):
    """Run configured findings analysis PLUS independent preview quality statistics.

    Returns the existing (model_version, summary, findings) tuple; analysis and
    metrics are persisted together in CdssAnalysis.summary, so no DB/API change.
    """
    analyzer = get_analyzer()
    if isinstance(analyzer, QualityOnlyAnalyzer):
        analyzer.analyze(png_bytes)
        return analyzer.version, analyzer.describe(png_bytes), []

    # The same stored preview is used for the detector and technical contrast.
    # Quality measurements are NOT a clinical diagnosis or model performance.
    quality_summary = describe_image_quality(png_bytes)
    findings = [apply_rules(f) for f in analyzer.analyze(png_bytes)]
    if isinstance(analyzer, MockAnalyzer):
        summary = (
            "DEMO ONLY — ALL FINDINGS ARE SYNTHETIC AND ARE NOT DERIVED FROM THE SCAN. "
            "Never use these examples in a patient decision, diagnosis or treatment."
        )
    else:
        summary = (
            f"{len(findings)} candidate detection(s) from configured YOLO weights. "
            "Unvalidated decision-support prototype; results require independent clinician review. "
            "Confidence scores are not calibrated probabilities or clinical severity."
        )
    summary += (
        "\nIMAGE QUALITY METRICS (TECHNICAL ONLY): "
        + quality_summary
        + " Contrast is not disease probability or a clinical quality rating."
    )
    return analyzer.version, summary, [asdict(f) for f in findings]
