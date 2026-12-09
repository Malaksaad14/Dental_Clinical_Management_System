"""Member 1's standalone CDSS behavior tests: no database, real images, or model weights required."""
import io

import pytest
from PIL import Image

from app.services import cdss_engine as cdss


def png_bytes(value=100, size=(300, 260)):
    image = Image.new("L", size, value)
    stream = io.BytesIO()
    image.save(stream, format="PNG")
    return stream.getvalue()


@pytest.fixture(autouse=True)
def clear_engine_cache(monkeypatch):
    monkeypatch.delenv("CDSS_MODE", raising=False)
    monkeypatch.delenv("CDSS_WEIGHTS_PATH", raising=False)
    cdss.get_analyzer.cache_clear()
    yield
    cdss.get_analyzer.cache_clear()


def test_default_quality_mode_uses_actual_image_and_no_dental_findings():
    version, summary, findings = cdss.run_cdss(png_bytes(80, (300, 260)))
    assert version == "quality-only-1.0"
    assert "300x260" in summary
    assert "0/100" in summary
    assert "NOT DIAGNOSTIC" in summary
    assert findings == []


def test_quality_mode_contrast_statistic_depends_on_pixel_values():
    flat = png_bytes(100)
    image = Image.new("L", (300, 260), 40)
    for y in range(130, 260):
        for x in range(300):
            image.putpixel((x, y), 220)
    buf = io.BytesIO(); image.save(buf, format="PNG")
    _, flat_summary, _ = cdss.run_cdss(flat)
    _, contrasted_summary, findings = cdss.run_cdss(buf.getvalue())
    assert flat_summary != contrasted_summary
    assert "100/100" in contrasted_summary
    assert findings == []


def test_bad_png_rejected_in_default_quality_mode():
    with pytest.raises(Exception):
        cdss.run_cdss(b"this is not an image")


def test_demo_mode_is_explicit_and_marked_synthetic(monkeypatch):
    monkeypatch.setenv("CDSS_MODE", "demo")
    cdss.get_analyzer.cache_clear()
    version, summary, findings = cdss.run_cdss(png_bytes())
    assert version.startswith("DEMO-SYNTHETIC-")
    assert "ALL FINDINGS ARE SYNTHETIC" in summary
    assert len(findings) == 3


def test_missing_weights_fail_closed(monkeypatch, tmp_path):
    monkeypatch.setenv("CDSS_MODE", "yolo")
    monkeypatch.setenv("CDSS_WEIGHTS_PATH", str(tmp_path / "missing.pt"))
    cdss.get_analyzer.cache_clear()
    with pytest.raises(FileNotFoundError, match="requires a local trained weights"):
        cdss.run_cdss(png_bytes())


def test_invalid_mode_is_rejected(monkeypatch):
    monkeypatch.setenv("CDSS_MODE", "unsupported")
    cdss.get_analyzer.cache_clear()
    with pytest.raises(ValueError, match="CDSS_MODE"):
        cdss.get_analyzer()


def test_approach_metadata_describes_limits():
    info = cdss.describe_cdss_approach()
    assert info["mode"] == "quality"
    assert info["clinical_detection_enabled"] is False
    assert any("not" in item.lower() for item in info["limitations"])
    assert info["documentation"].endswith("CDSS_MEMBER1_APPROACH.md")
