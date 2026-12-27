"""Combined CDSS output contract: image-derived quality stats + existing findings."""
import io

import pytest
from PIL import Image, ImageDraw

from app.services import cdss_engine as cdss


def make_png(width=200, height=120, contrasted=True):
    img = Image.new('L', (width, height), 90)
    if contrasted:
        draw = ImageDraw.Draw(img)
        draw.rectangle((0, height // 2, width - 1, height - 1), fill=230)
    buffer = io.BytesIO()
    img.save(buffer, format='PNG')
    return buffer.getvalue()


@pytest.fixture(autouse=True)
def clear_engine(monkeypatch):
    monkeypatch.delenv('CDSS_MODE', raising=False)
    original_get_analyzer = cdss.get_analyzer
    original_get_analyzer.cache_clear()
    yield
    original_get_analyzer.cache_clear()


def test_quality_only_keeps_previous_behavior():
    version, summary, findings = cdss.run_cdss(make_png())
    assert version == 'quality-only-1.0'
    assert 'QUALITY ONLY / NOT DIAGNOSTIC' in summary
    assert 'Preview 200x120 px' in summary
    assert 'visual contrast heuristic' in summary
    assert findings == []


def test_yolo_mode_returns_both_detection_and_image_quality_without_weights(monkeypatch):
    class FakeYolo:
        version = 'yolo-dental'

        def analyze(self, _png):
            return [cdss.Finding(label='caries', confidence=.85, bbox=[10, 20, 30, 40])]

    monkeypatch.setattr(cdss, 'get_analyzer', lambda: FakeYolo())
    version, summary, findings = cdss.run_cdss(make_png())
    assert version == 'yolo-dental'
    assert '1 candidate detection(s)' in summary
    assert 'IMAGE QUALITY METRICS (TECHNICAL ONLY):' in summary
    assert 'Preview 200x120 px' in summary
    assert 'visual contrast heuristic' in summary
    assert len(findings) == 1
    assert findings[0]['label'] == 'caries'
    assert findings[0]['icd10'] == 'K02.9'


def test_yolo_mode_can_return_zero_candidates_but_still_calculates_quality(monkeypatch):
    class EmptyDetector:
        version = 'yolo-dental'

        def analyze(self, _png):
            return []

    monkeypatch.setattr(cdss, 'get_analyzer', lambda: EmptyDetector())
    _, summary, findings = cdss.run_cdss(make_png(200, 120, contrasted=False))
    assert '0 candidate detection(s)' in summary
    assert '0/100' in summary
    assert findings == []


def test_demo_remains_explicitly_synthetic_and_includes_quality(monkeypatch):
    monkeypatch.setenv('CDSS_MODE', 'demo')
    version, summary, findings = cdss.run_cdss(make_png())
    assert version.startswith('DEMO-SYNTHETIC-')
    assert 'ALL FINDINGS ARE SYNTHETIC' in summary
    assert 'IMAGE QUALITY METRICS (TECHNICAL ONLY):' in summary
    assert len(findings) == 3


def test_invalid_png_is_rejected_in_combined_path(monkeypatch):
    class FakeYolo:
        version = 'yolo-dental'
        def analyze(self, _png):
            return []

    monkeypatch.setattr(cdss, 'get_analyzer', lambda: FakeYolo())
    with pytest.raises(Exception):
        cdss.run_cdss(b'not png')
