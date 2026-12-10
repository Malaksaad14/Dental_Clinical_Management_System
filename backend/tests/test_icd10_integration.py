"""Tests for the ICD-10 bonus: catalog, invoice validation and the ICD-10 report."""
from datetime import date
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.security import hash_password
from app.db.database import Base, get_db
from app.main import app
from app.models import ClinicalNote, ICD10Code, Invoice, Patient, Service, Staff, User
from app.services.icd10_catalog import DENTAL_ICD10_CODES, ensure_catalog

PW = "StrongPass123"


@pytest.fixture()
def env():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with Session() as db:
        users = {n: User(email=f"{n}@test.com", password_hash=hash_password(PW), role=r, is_active=True)
                 for n, r in [("admin", "admin"), ("staff", "clinical_staff"), ("pat", "patient")]}
        db.add_all(users.values())
        db.flush()
        staff = Staff(user_id=users["staff"].id, first_name="Tarek", last_name="Hassan", staff_type="dentist")
        patient = Patient(user_id=users["pat"].id, first_name="Ahmed", last_name="Mohamed")
        service = Service(code="D1110", name="Scaling", category="Preventive", price=Decimal("300"), duration_minutes=30)
        db.add_all([staff, patient, service])
        db.commit()
        ensure_catalog(db)
        ids = {"patient": patient.id, "service": service.id, "staff": staff.id}
    yield TestClient(app), ids, Session
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)


def login(client, who):
    res = client.post("/auth/login", data={"username": f"{who}@test.com", "password": PW})
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def invoice_body(ids, **item):
    return {"patient_id": ids["patient"], "items": [{"service_id": ids["service"], "quantity": 1, **item}]}


def test_catalog_is_idempotent_and_has_valid_unique_codes(env):
    _, _, Session = env
    codes = [c for c, _ in DENTAL_ICD10_CODES]
    assert len(codes) == len(set(codes))
    with Session() as db:
        assert ensure_catalog(db) == 0
        assert db.query(ICD10Code).count() == len(codes)


def test_search_requires_login_and_matches_code_or_description(env):
    client, _, _ = env
    assert client.get("/api/v1/icd10").status_code == 401
    h = login(client, "pat")
    by_code = client.get("/api/v1/icd10", params={"q": "k02"}, headers=h).json()
    assert by_code and all(r["code"].startswith("K02") for r in by_code)
    by_text = client.get("/api/v1/icd10", params={"q": "pulpitis"}, headers=h).json()
    assert [r["code"] for r in by_text] == ["K04.0"]
    assert client.get("/api/v1/icd10/k02.9", headers=h).json()["description"] == "Dental caries, unspecified"
    assert client.get("/api/v1/icd10/Z99.99", headers=h).status_code == 404


def test_invoice_item_accepts_known_code_normalized_with_description(env):
    client, ids, _ = env
    h = login(client, "staff")
    res = client.post("/api/v1/invoices", headers=h, json=invoice_body(ids, icd10_code=" k02.9 "))
    assert res.status_code == 201, res.text
    item = res.json()["items"][0]
    assert item["icd10_code"] == "K02.9"
    assert item["icd10_description"] == "Dental caries, unspecified"
    # patient sees the same coded line on their own bill
    mine = client.get("/api/v1/invoices/me", headers=login(client, "pat")).json()
    assert mine[0]["items"][0]["icd10_code"] == "K02.9"


@pytest.mark.parametrize("bad", ["K99.99", "banana", "K0", "K02.99999"])
def test_invoice_rejects_unknown_or_malformed_code_and_creates_nothing(env, bad):
    client, ids, Session = env
    res = client.post("/api/v1/invoices", headers=login(client, "staff"), json=invoice_body(ids, icd10_code=bad))
    assert res.status_code == 400, res.text
    with Session() as db:
        assert db.query(Invoice).count() == 0


def test_blank_or_missing_code_is_allowed(env):
    client, ids, _ = env
    h = login(client, "staff")
    for extra in ({}, {"icd10_code": ""}, {"icd10_code": "   "}):
        res = client.post("/api/v1/invoices", headers=h, json=invoice_body(ids, **extra))
        assert res.status_code == 201, res.text
        assert res.json()["items"][0]["icd10_code"] is None


def test_only_admin_can_add_codes(env):
    client, _, _ = env
    body = {"code": "k08.2", "description": "Atrophy of edentulous alveolar ridge"}
    assert client.post("/api/v1/icd10", headers=login(client, "staff"), json=body).status_code == 403
    admin = login(client, "admin")
    created = client.post("/api/v1/icd10", headers=admin, json=body)
    assert created.status_code == 201 and created.json()["code"] == "K08.2"
    assert client.post("/api/v1/icd10", headers=admin, json=body).status_code == 409
    assert client.post("/api/v1/icd10", headers=admin, json={"code": "nope", "description": "bad one"}).status_code == 422


def test_icd10_report_counts_billing_uncoded_lines_and_diagnoses(env):
    client, ids, Session = env
    h = login(client, "staff")
    client.post("/api/v1/invoices", headers=h, json=invoice_body(ids, icd10_code="K02.9", quantity=2))
    client.post("/api/v1/invoices", headers=h, json=invoice_body(ids, icd10_code="K02.9"))
    client.post("/api/v1/invoices", headers=h, json=invoice_body(ids, icd10_code="K04.0"))
    client.post("/api/v1/invoices", headers=h, json=invoice_body(ids))
    cancelled = client.post("/api/v1/invoices", headers=h, json=invoice_body(ids, icd10_code="K05.1")).json()
    assert client.post(f"/api/v1/invoices/{cancelled['id']}/cancel", headers=h).status_code == 200
    with Session() as db:
        code_id = db.scalar(select(ICD10Code.id).where(ICD10Code.code == "K05.3"))
        db.add(ClinicalNote(patient_id=ids["patient"], staff_id=ids["staff"], icd10_code_id=code_id, note="Perio"))
        db.commit()

    today = date.today().isoformat()
    res = client.get("/reports/icd10", params={"start": today, "end": today}, headers=login(client, "admin"))
    assert res.status_code == 200, res.text
    data = res.json()
    rows = {r["code"]: r for r in data["rows"]}
    assert rows["K02.9"]["invoice_lines"] == 2 and rows["K02.9"]["invoices"] == 2
    assert rows["K02.9"]["billed_total"] == "900.00"  # 2 x 300 + 1 x 300
    assert rows["K02.9"]["description"] == "Dental caries, unspecified"
    assert rows["K04.0"]["billed_total"] == "300.00"
    assert "K05.1" not in rows  # cancelled invoice is excluded
    assert rows["K05.3"]["diagnoses"] == 1 and rows["K05.3"]["invoice_lines"] == 0
    assert data["uncoded_lines"] == 1
    assert data["total_lines"] == 4
    assert data["rows"][0]["code"] == "K02.9"  # highest billed first


def test_icd10_report_is_admin_only_and_validates_period(env):
    client, _, _ = env
    q = {"start": "2026-12-01", "end": "2026-12-31"}
    assert client.get("/reports/icd10", params=q, headers=login(client, "staff")).status_code == 403
    bad = client.get("/reports/icd10", params={"start": "2026-12-31", "end": "2026-12-01"}, headers=login(client, "admin"))
    assert bad.status_code == 422
