import io
from dataclasses import dataclass
from typing import Optional

import numpy as np
import pydicom
from PIL import Image


@dataclass
class ProcessedImage:
    png_bytes: bytes
    width: int
    height: int
    metadata: dict


def _safe(ds, name: str):
    v = getattr(ds, name, None)
    return str(v) if v not in (None, "") else None


def read_dicom_metadata(ds) -> dict:
    return {
        "modality": _safe(ds, "Modality"),
        "study_date": _safe(ds, "StudyDate"),
        "body_part": _safe(ds, "BodyPartExamined"),
        "rows": _safe(ds, "Rows"),
        "columns": _safe(ds, "Columns"),
        "pixel_spacing": [float(x) for x in ds.PixelSpacing] if "PixelSpacing" in ds else None,
        "manufacturer": _safe(ds, "Manufacturer"),
    }


def _normalize(arr: np.ndarray, center=None, width=None) -> np.ndarray:
    arr = arr.astype(np.float32)
    if center is not None and width is not None:
        lo, hi = center - width / 2, center + width / 2
    else:
        lo, hi = np.percentile(arr, 0.5), np.percentile(arr, 99.5)
    if hi <= lo:
        hi = lo + 1
    arr = np.clip((arr - lo) / (hi - lo), 0, 1)
    return (arr * 255).astype(np.uint8)


def process_upload(file_bytes: bytes, filename: str) -> ProcessedImage:
    """Accepts DICOM or regular image (png/jpg) and returns an 8-bit PNG."""
    name = filename.lower()
    if name.endswith((".png", ".jpg", ".jpeg")):
        img = Image.open(io.BytesIO(file_bytes)).convert("L")
        meta = {"modality": "IMAGE", "rows": img.height, "columns": img.width}
    else:
        ds = pydicom.dcmread(io.BytesIO(file_bytes), force=True)
        arr = ds.pixel_array
        if arr.ndim == 3 and arr.shape[-1] != 3:   # multi-frame (e.g. CBCT): take middle slice
            arr = arr[arr.shape[0] // 2]
        slope = float(getattr(ds, "RescaleSlope", 1))
        intercept = float(getattr(ds, "RescaleIntercept", 0))
        arr = arr * slope + intercept
        center = width = None
        if "WindowCenter" in ds and "WindowWidth" in ds:
            wc, ww = ds.WindowCenter, ds.WindowWidth
            center = float(wc[0] if isinstance(wc, pydicom.multival.MultiValue) else wc)
            width = float(ww[0] if isinstance(ww, pydicom.multival.MultiValue) else ww)
        arr8 = _normalize(arr, center, width)
        if _safe(ds, "PhotometricInterpretation") == "MONOCHROME1":
            arr8 = 255 - arr8
        img = Image.fromarray(arr8) if arr8.ndim == 2 else Image.fromarray(arr8).convert("L")
        meta = read_dicom_metadata(ds)

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return ProcessedImage(buf.getvalue(), img.width, img.height, meta)