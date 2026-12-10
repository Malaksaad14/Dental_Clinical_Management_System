"""Self-contained integration tests for Member 5 HL7 Communication Service."""
from datetime import time
from decimal import Decimal
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.security import hash_password
from app.db.database import Base, get_db
from app.main import app
from app.models import Chair, DentistAvailability, MedicalHistory, Patient, Service, Staff, User
from app.services.hl7_communication import register_appointment_handler


@pytest.fixture()
def env():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db

    with TestingSessionLocal() as db:
        admin = User(email="admin@test.com", password_hash=hash_password("StrongPass123"), role="admin", is_active=True)
        dentist_user = User(email="dentist@test.com", password_hash=hash_password("StrongPass123"), role="clinical_staff", is_active=True)
        recep_user = User(email="recep@test.com", password_hash=hash_password("StrongPass123"), role="clinical_staff", is_active=True)
        patient_user = User(email="patient@test.com", password_hash=hash_password("StrongPass123"), role="patient", is_active=True)
        db.add_all([admin, dentist_user, recep_user, patient_user])
        db.flush()

        dentist = Staff(
            user_id=dentist_user.id,
            first_name="Dr. Tarek",
            last_name="Hassan",
            staff_type="dentist",
        )
        recep = Staff(
            user_id=recep_user.id,
            first_name="Noura",
            last_name="Ali",
            staff_type="receptionist",
        )
        patient = Patient(
            user_id=patient_user.id,
            first_name="Ahmed",
            last_name="Mohamed",
            phone="01100000000",
        )
        service = Service(
            code="D1110",
            name="Dental Prophylaxis / Scaling",
            category="Preventive",
            price=Decimal("300.00"),
            duration_minutes=30,
        )
        db.add_all([dentist, recep, patient, service, Chair(name="HL7 Chair", room="A")])
        db.flush()
        for day in range(7):
            db.add(DentistAvailability(
                dentist_id=dentist.id, day_of_week=day, start_time=time(8), end_time=time(17),
            ))

        db.add(MedicalHistory(
            patient_id=patient.id,
            conditions="Mild hypertension",
            allergies="Penicillin",
            current_medications="Amlodipine 5mg",
            dental_history="Previous root canal on #19",
        ))
        db.commit()
        ids = {"patient_id": patient.id, "dentist_id": dentist.id}

    client = TestClient(app)
    yield client, ids

    register_appointment_handler(None)
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)


def _auth(client: TestClient, email: str) -> dict[str, str]:
    res = client.post("/auth/login", data={"username": email, "password": "StrongPass123"})
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_patient_oru_r01_accepted_with_aa_ack(env):
    client, ids = env
    headers = _auth(client, "dentist@test.com")
    msg = "\r".join([
        r"MSH|^~\&|DentaCare|Clinic|EMR|Clinic|20261208120000+0000||ORU^R01^ORU_R01|CTRL-101|P|2.5.1",
        f"PID|1||{ids['patient_id']}^^^DentaCare^MR||Mohamed^Ahmed||19990101",
        "OBR|1|||HISTORY^Medical history^L",
        "OBX|1|TX|CONDITIONS^Recorded conditions^L||Mild hypertension||||||F",
    ])
    res = client.post("/hl7/communication/send", headers=headers, json={"message": msg, "expected_patient_id": ids["patient_id"]})
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "accepted"
    assert body["ack_code"] == "AA"
    assert body["workflow"] == "patient_exchange"
    assert "MSA|AA|CTRL-101|" in body["ack"]
    assert body["parsed_data"]["conditions"] == "Mild hypertension"


def test_patient_mismatch_or_missing_returns_ae_ack(env):
    client, ids = env
    headers = _auth(client, "dentist@test.com")
    msg = "\r".join([
        r"MSH|^~\&|DentaCare|Clinic|EMR|Clinic|20261208120000+0000||ORU^R01^ORU_R01|CTRL-102|P|2.5.1",
        f"PID|1||{ids['patient_id']}^^^DentaCare^MR||Mohamed^Ahmed||19990101",
        "OBR|1|||HISTORY^Medical history^L",
        "OBX|1|TX|CONDITIONS^Recorded conditions^L||Asthma||||||F",
    ])
    res = client.post("/hl7/communication/send", headers=headers, json={"message": msg, "expected_patient_id": 999})
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "error"
    assert body["ack_code"] == "AE"
    assert "MSA|AE|CTRL-102|" in body["ack"]
    assert "ERR|||" in body["ack"]


def test_appointment_siu_s12_validated_and_custom_hook_supported(env):
    client, ids = env
    # app.main registers Member 4's EMR-writing handler; this test covers the built-in
    # validate-only fallback plus the hook, so start from "no handler registered".
    register_appointment_handler(None)
    headers = _auth(client, "admin@test.com")
    examples = client.get("/hl7/communication/examples", headers=headers)
    assert examples.status_code == 200
    siu_msg = examples.json()["examples"]["appointment_siu_s12"]

    res = client.post("/hl7/communication/send", headers=headers, json={"message": siu_msg})
    assert res.status_code == 200
    body = res.json()
    assert body["ack_code"] == "AA"
    assert body["workflow"] == "appointment_exchange"
    assert body["parsed_data"]["patient_id"] == ids["patient_id"]
    assert body["parsed_data"]["dentist_id"] == ids["dentist_id"]

    # Verify Member 4 custom handler registration hook
    register_appointment_handler(lambda header, raw, db: {"appointment_ref": "EMR-55", "patient_id": ids["patient_id"], "custom": True})
    res2 = client.post("/hl7/communication/send", headers=headers, json={"message": siu_msg})
    assert res2.status_code == 200
    assert res2.json()["parsed_data"]["custom"] is True


def test_invalid_appointment_missing_sch_returns_ae_ack(env):
    client, ids = env
    headers = _auth(client, "recep@test.com")
    bad_siu = "\r".join([
        r"MSH|^~\&|BookingApp|Clinic|DentaCare|Clinic|20261208120000+0000||SIU^S12|CTRL-202|P|2.5.1",
        f"PID|1||{ids['patient_id']}^^^DentaCare^MR||Mohamed^Ahmed",
    ])
    res = client.post("/hl7/communication/send", headers=headers, json={"message": bad_siu})
    assert res.status_code == 200
    assert res.json()["ack_code"] == "AE"
    assert "SCH" in res.json()["error"]


def test_invalid_structure_and_unsupported_type_return_ar_ack(env):
    client, _ = env
    headers = _auth(client, "admin@test.com")

    bad_version = r"MSH|^~\&|App|Clinic|DentaCare|Clinic|20261208120000||ORU^R01|CTRL-301|P|2.3"
    res1 = client.post("/hl7/communication/send", headers=headers, json={"message": bad_version})
    assert res1.status_code == 200
    assert res1.json()["ack_code"] == "AR"
    assert "MSA|AR|" in res1.json()["ack"]

    unsupported = r"MSH|^~\&|App|Clinic|DentaCare|Clinic|20261208120000||ADT^A01|CTRL-302|P|2.5.1"
    res2 = client.post("/hl7/communication/send", headers=headers, json={"message": unsupported})
    assert res2.status_code == 200
    assert res2.json()["ack_code"] == "AR"
    assert res2.json()["workflow"] == "unrouted"


def test_role_permissions_for_patient_and_receptionist(env):
    client, ids = env
    patient_headers = _auth(client, "patient@test.com")
    assert client.get("/hl7/communication/examples", headers=patient_headers).status_code == 403
    assert client.post("/hl7/communication/send", headers=patient_headers, json={"message": "MSH|..."}).status_code == 403

    recep_headers = _auth(client, "recep@test.com")
    examples = client.get("/hl7/communication/examples", headers=recep_headers)
    assert examples.status_code == 200
    assert "patient_oru_r01" not in examples.json()["examples"]
    oru_msg = "\r".join([
        r"MSH|^~\&|DentaCare|Clinic|EMR|Clinic|20261208120000+0000||ORU^R01|CTRL-401|P|2.5.1",
        f"PID|1||{ids['patient_id']}^^^DentaCare^MR||Mohamed^Ahmed||19990101",
    ])
    res = client.post("/hl7/communication/send", headers=recep_headers, json={"message": oru_msg})
    assert res.status_code == 200
    assert res.json()["ack_code"] == "AR"
    assert "permission" in res.json()["error"].lower()


def test_patient_oru_r01_example_uses_real_db_and_all_four_fields(env):
    client, ids = env
    headers = _auth(client, "dentist@test.com")
    examples = client.get("/hl7/communication/examples", headers=headers)
    assert examples.status_code == 200
    oru_sample = examples.json()["examples"]["patient_oru_r01"]
    assert "AL1|1|DA|Penicillin" in oru_sample
    assert "Mild hypertension" in oru_sample
    assert "Amlodipine 5mg" in oru_sample
    assert "Previous root canal on #19" in oru_sample

    routed = client.post("/hl7/communication/send", headers=headers, json={"message": oru_sample})
    assert routed.status_code == 200
    body = routed.json()
    assert body["ack_code"] == "AA"
    parsed = body["parsed_data"]
    assert parsed["patient_id"] == ids["patient_id"]
    assert parsed["conditions"] == "Mild hypertension"
    assert parsed["allergies"] == "Penicillin"
    assert parsed["current_medications"] == "Amlodipine 5mg"
    assert parsed["dental_history"] == "Previous root canal on #19"
    assert parsed["changed_fields"] == []

    short_message = oru_sample.replace("ORU^R01^ORU_R01", "ORU^R01", 1)
    direct = client.post(f"/hl7/patients/{parsed['patient_id']}/receive",
                         headers=headers, json={"message": short_message})
    shared = client.post("/hl7/communication/send", headers=headers, json={"message": short_message})
    assert direct.status_code == 200
    assert shared.json()["ack_code"] == "AA"
    assert direct.json()["allergies"] == shared.json()["parsed_data"]["allergies"]
