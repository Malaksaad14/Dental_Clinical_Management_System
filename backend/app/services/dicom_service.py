import io
from dataclasses import dataclass
from typing import List, Optional, Tuple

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


# ======================================================================
# Raw pixel access (for interactive window/level in the browser)
# ======================================================================
def _first(value) -> float:
    if isinstance(value, pydicom.multival.MultiValue):
        return float(value[0])
    return float(value)


def _rescale(ds, arr: np.ndarray) -> np.ndarray:
    slope = float(getattr(ds, "RescaleSlope", 1) or 1)
    intercept = float(getattr(ds, "RescaleIntercept", 0) or 0)
    return arr.astype(np.float32) * slope + intercept


def _to_gray(arr: np.ndarray) -> np.ndarray:
    if arr.ndim == 3 and arr.shape[-1] == 3:
        return 0.299 * arr[..., 0] + 0.587 * arr[..., 1] + 0.114 * arr[..., 2]
    return arr


def _default_window(ds, arr: np.ndarray, vmin: float, vmax: float, invert: bool) -> Tuple[float, float]:
    try:
        if "WindowCenter" in ds and "WindowWidth" in ds:
            wc, ww = _first(ds.WindowCenter), _first(ds.WindowWidth)
            if ww > 0:
                if invert:
                    wc = vmin + vmax - wc
                return wc, ww
    except Exception:
        pass
    lo, hi = np.percentile(arr, (0.5, 99.5))
    return float((lo + hi) / 2), float(max(hi - lo, 1.0))


@dataclass
class PixelData:
    array: np.ndarray            # uint16 (H, W); real value = array + offset
    offset: int
    vmin: int
    vmax: int
    window_center: float
    window_width: float
    pixel_spacing: Optional[List[float]]
    modality: Optional[str]


def read_pixels(file_bytes: bytes, filename: str) -> PixelData:
    name = filename.lower()
    if name.endswith((".png", ".jpg", ".jpeg")):
        img = Image.open(io.BytesIO(file_bytes)).convert("L")
        arr = np.asarray(img, dtype=np.uint16)
        return PixelData(arr, 0, 0, 255, 127.5, 255.0, None, "IMAGE")

    ds = pydicom.dcmread(io.BytesIO(file_bytes), force=True)
    arr = ds.pixel_array
    if arr.ndim == 3 and arr.shape[-1] != 3:      # multi-frame: middle frame
        arr = arr[arr.shape[0] // 2]
    arr = _to_gray(_rescale(ds, arr))
    vmin = float(np.floor(arr.min()))
    vmax = float(np.ceil(arr.max()))
    if vmax - vmin > 65535:
        vmax = vmin + 65535
    invert = _safe(ds, "PhotometricInterpretation") == "MONOCHROME1"
    if invert:
        arr = vmin + vmax - arr
    wc, ww = _default_window(ds, arr, vmin, vmax, invert)
    shifted = np.clip(arr - vmin, 0, 65535).astype(np.uint16)
    spacing = None
    for tag in ("PixelSpacing", "ImagerPixelSpacing"):
        if tag in ds:
            try:
                spacing = [float(x) for x in getattr(ds, tag)]
                break
            except Exception:
                pass
    return PixelData(shifted, int(vmin), int(vmin), int(vmax), wc, ww, spacing, _safe(ds, "Modality"))


# ======================================================================
# Series -> 3D volume (for MPR and volume rendering)
# ======================================================================
@dataclass
class SeriesResult:
    volume: np.ndarray           # uint16 (Z, Y, X); real value = volume + offset
    offset: int
    vmin: int
    vmax: int
    spacing: List[float]         # [z, y, x] in mm
    window_center: float
    window_width: float
    preview_png: bytes
    width: int
    height: int
    metadata: dict


MAX_PLANE = 256   # in-plane size limit of the stored volume
MAX_DEPTH = 256   # slice-count limit of the stored volume


def process_series(files: List[Tuple[bytes, str]]) -> SeriesResult:
    items = []
    for order, (data, _name) in enumerate(files):
        try:
            ds = pydicom.dcmread(io.BytesIO(data), force=True)
        except Exception:
            continue
        if "PixelData" not in ds:
            continue
        frames = int(getattr(ds, "NumberOfFrames", 1) or 1)
        z = None
        pos = getattr(ds, "ImagePositionPatient", None)
        if pos is not None and len(pos) == 3:
            try:
                z = float(pos[2])
            except Exception:
                z = None
        inst = getattr(ds, "InstanceNumber", None)
        try:
            inst = float(inst) if inst is not None else None
        except Exception:
            inst = None
        if frames > 1:
            for f in range(frames):
                items.append({"order": order * 100000 + f, "z": None, "inst": None, "ds": ds, "frame": f})
        else:
            items.append({"order": order, "z": z, "inst": inst, "ds": ds, "frame": None})

    n = len(items)
    if n < 3:
        raise ValueError("Need at least 3 DICOM image slices to build a volume")

    if all(it["z"] is not None for it in items):
        key = "z"
    elif all(it["inst"] is not None for it in items):
        key = "inst"
    else:
        key = "order"
    items.sort(key=lambda it: (it[key], it["order"]))

    first = items[0]["ds"]
    invert = _safe(first, "PhotometricInterpretation") == "MONOCHROME1"

    # slice spacing
    sz = None
    if key == "z":
        zs = np.array([it["z"] for it in items], dtype=np.float64)
        diffs = np.abs(np.diff(zs))
        diffs = diffs[diffs > 1e-6]
        if diffs.size:
            sz = float(np.median(diffs))
    if sz is None:
        for tag in ("SpacingBetweenSlices", "SliceThickness"):
            if getattr(first, tag, None) not in (None, ""):
                try:
                    sz = float(getattr(first, tag))
                    break
                except Exception:
                    pass
    sz = sz or 1.0

    sy = sx = 1.0
    for tag in ("PixelSpacing", "ImagerPixelSpacing"):
        if tag in first:
            try:
                sy, sx = float(getattr(first, tag)[0]), float(getattr(first, tag)[1])
                break
            except Exception:
                pass

    mid = n // 2
    small: List[np.ndarray] = []
    full_mid = None
    shape0 = None
    step = 1
    cache = {}
    for idx, it in enumerate(items):
        ds = it["ds"]
        if it["frame"] is not None:
            k = id(ds)
            if k not in cache:
                cache = {k: ds.pixel_array}
            arr = cache[k][it["frame"]]
        else:
            arr = ds.pixel_array
        arr = _to_gray(_rescale(ds, arr))
        if arr.ndim != 2:
            raise ValueError("Unsupported pixel layout in series")
        if shape0 is None:
            shape0 = arr.shape
            step = max(1, int(np.ceil(max(shape0) / MAX_PLANE)))
        elif arr.shape != shape0:
            raise ValueError("Slices have different sizes - select one series only")
        if idx == mid:
            full_mid = arr.copy()
        small.append(np.ascontiguousarray(arr[::step, ::step], dtype=np.float32))

    vol = np.stack(small)                      # (Z, Y, X)
    sy, sx = sy * step, sx * step
    fz = max(1, int(np.ceil(vol.shape[0] / MAX_DEPTH)))
    if fz > 1:
        vol = vol[::fz]
        sz *= fz

    vmin = float(np.floor(vol.min()))
    vmax = float(np.ceil(vol.max()))
    if vmax - vmin > 65535:
        vmax = vmin + 65535
    if invert:
        vol = vmin + vmax - vol
        full_mid = vmin + vmax - full_mid
    wc, ww = _default_window(first, vol[::2, ::2, ::2], vmin, vmax, invert)

    vol16 = np.ascontiguousarray(np.clip(vol - vmin, 0, 65535).astype("<u2"))
    arr8 = _normalize(full_mid, wc, ww)
    img = Image.fromarray(arr8)
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    meta = read_dicom_metadata(first)
    meta.update({
        "series": True,
        "slices_in_file_set": n,
        "volume_shape": [int(v) for v in vol16.shape],
        "spacing_mm": [round(sz, 4), round(sy, 4), round(sx, 4)],
    })
    return SeriesResult(vol16, int(vmin), int(vmin), int(vmax), [sz, sy, sx], wc, ww,
                        buf.getvalue(), img.width, img.height, meta)