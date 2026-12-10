"""Integration tests for Member 4 HL7 appointment exchange (SIU^S12-S15)."""
from datetime import datetime, time, timedelta
from decimal import Decimal
from datetime import timezone
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.security import hash_password
from app.db.database import Base, get_db
from app.main import app
from app.models import Appointment, Chair, DentistAvailability, Patient, Service, Staff, User
from app.services.hl7_appointment_exchange import handle_appointment_hl7
from app.services.hl7_communication import register_appointment_handler

CAIRO = ZoneInfo("Africa/Cairo")
UTC = timezone.utc
PW = "StrongPass123"


def slot(days: int, hour: int = 10, minutes: int = 30) -> tuple[str, str]:
    """HL7 start/end timestamps (clinic time) `days` ahead; test dentists work 08-20h every day."""
    start = (datetime.now(CAIRO) + timedelta(days=days)).replace(hour=hour, minute=0, second=0, microsecond=0)
    end = start + timedelta(minutes=minutes)
    return start.strftime("%Y%m%d%H%M"), end.strftime("%Y%m%d%H%M")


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
    register_appointment_handler(handle_appointment_hl7)

    with Session() as db:
        users = {
            name: User(email=f"{name}@test.com", password_hash=hash_password(PW), role=role, is_active=True)
            for name, role in [("admin", "admin"), ("dentist", "clinical_staff"), ("dentist2", "clinical_staff"),
                               ("recep", "clinical_staff"), ("p1", "patient"), ("p2", "patient")]
        }
        db.add_all(users.values())
        db.flush()
        d1 = Staff(user_id=users["dentist"].id, first_name="Tarek", last_name="Hassan", staff_type="dentist")
        d2 = Staff(user_id=users["dentist2"].id, first_name="Salma", last_name="Nabil", staff_type="dentist")
        recep = Staff(user_id=users["recep"].id, first_name="Noura", last_name="Ali", staff_type="receptionist")
        p1 = Patient(user_id=users["p1"].id, first_name="Ahmed", last_name="Mohamed")
        p2 = Patient(user_id=users["p2"].id, first_name="Sara", last_name="Adel")
        scaling = Service(code="D1110", name="Dental Prophylaxis / Scaling", category="Preventive",
                          price=Decimal("300"), duration_minutes=30)
        db.add_all([d1, d2, recep, p1, p2, scaling, Chair(name="Chair 1", room="A")])
        db.flush()
        for dentist in (d1, d2):
            for day in range(7):
                db.add(DentistAvailability(dentist_id=dentist.id, day_of_week=day,
                                           start_time=time(8, 0), end_time=time(20, 0)))
        db.commit()
        ids = {"p1": p1.id, "p2": p2.id, "d1": d1.id, "d2": d2.id, "recep_staff": recep.id}

    client = TestClient(app)
    yield client, ids, Session
    register_appointment_handler(handle_appointment_hl7)
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)


def login(client, who="dentist") -> dict[str, str]:
    res = client.post("/auth/login", data={"username": f"{who}@test.com", "password": PW})
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def siu(trigger, ctrl, *, patient=1, appt_id="", start=None, end=None, dentist=1, service="D1110",
        reason="Checkup", placer="APT-1", sch=True, pid=None):
    lines = [rf"MSH|^~\&|BookingApp|Clinic|DentaCare|Clinic|20261208120000+0000||SIU^{trigger}^SIU_{trigger}|{ctrl}|P|2.5.1"]
    if sch:
        timing = f"^^^{start}^{end}" if start else ""
        lines.append(f"SCH|{placer}|{appt_id}|||||{reason}||||{timing}")
    lines.append(pid or f"PID|1||{patient}^^^DentaCare^MR||X^Y")
    if service:
        lines.append(f"AIS|1||{service}^Service^L")
    if dentist:
        lines.append(f"AIP|1||{dentist}^Last^First")
    return "\n".join(lines)


def send(client, headers, message):
    res = client.post("/hl7/communication/send", headers=headers, json={"message": message})
    assert res.status_code == 200, res.text
    return res.json()


def book(client, h, ids, days=3, patient="p1", dentist="d1", ctrl="C-BOOK"):
    s, e = slot(days)
    return send(client, h, siu("S12", ctrl, patient=ids[patient], start=s, end=e, dentist=ids[dentist]))


def test_s12_books_appointment_in_emr_and_returns_aa(env):
    client, ids, Session = env
    h = login(client)
    s, e = slot(3)
    body = send(client, h, siu("S12", "C-1", patient=ids["p1"], start=s, end=e, dentist=ids["d1"]))
    assert body["ack_code"] == "AA" and body["workflow"] == "appointment_exchange"
    assert body["parsed_data"]["action"] == "created"
    assert body["parsed_data"]["placer_ref"] == "APT-1"
    assert "MSA|AA|C-1|" in body["ack"] and "10:00" in body["ack"]
    with Session() as db:
        ap = db.scalars(select(Appointment)).one()
        assert (ap.patient_id, ap.dentist_id, ap.status) == (ids["p1"], ids["d1"], "scheduled")
        assert ap.reason == "Checkup"
    # Visible through the normal REST API as well.
    listed = client.get("/appointments", headers=h).json()
    assert len(listed) == 1 and listed[0]["patient_id"] == ids["p1"]


def test_clinic_time_without_offset_is_cairo_local(env):
    client, ids, Session = env
    body = book(client, login(client), ids)
    local = datetime.fromisoformat(body["parsed_data"]["start_time"]).astimezone(CAIRO)
    assert (local.hour, local.minute) == (10, 0)


def test_s12_conflicts_and_bad_input_return_ae(env):
    client, ids, Session = env
    h = login(client)
    assert book(client, h, ids)["ack_code"] == "AA"
    s, e = slot(3)
    cases = {
        "dentist busy": siu("S12", "E1", patient=ids["p2"], start=s, end=e, dentist=ids["d1"]),
        "patient busy": siu("S12", "E2", patient=ids["p1"], start=s, end=e, dentist=ids["d2"]),
        "unknown patient": siu("S12", "E3", patient=9999, start=s, end=e, dentist=ids["d1"]),
        "unknown dentist": siu("S12", "E4", patient=ids["p2"], start=s, end=e, dentist=9999),
        "unknown service": siu("S12", "E5", patient=ids["p2"], start=s, end=e, dentist=ids["d1"], service="NOPE"),
        "missing service": siu("S12", "E6", patient=ids["p2"], start=s, end=e, dentist=ids["d1"], service=None),
        "missing dentist": siu("S12", "E7", patient=ids["p2"], start=s, end=e, dentist=None),
        "missing SCH": siu("S12", "E8", patient=ids["p2"], sch=False),
        "missing time": siu("S12", "E9", patient=ids["p2"], dentist=ids["d1"]),
        "wrong duration": siu("S12", "E10", patient=ids["p2"], start=s, end=slot(3, 10, 45)[1], dentist=ids["d1"]),
        "past": siu("S12", "E11", patient=ids["p2"], start="202001011000", end="202001011030", dentist=ids["d1"]),
        "bad timestamp": siu("S12", "E12", patient=ids["p2"], start="20261340", end="20261341", dentist=ids["d1"]),
        "bad pid authority": siu("S12", "E13", start=s, end=e, dentist=ids["d1"], pid="PID|1||2^^^OtherHosp^MR||X^Y"),
    }
    for name, msg in cases.items():
        body = send(client, h, msg)
        assert body["ack_code"] == "AE", f"{name}: {body}"
        assert "MSA|AE|" in body["ack"] and "ERR|||" in body["ack"], name
    with Session() as db:
        assert len(db.scalars(select(Appointment)).all()) == 1  # nothing extra written


def test_s13_reschedule_and_ownership(env):
    client, ids, Session = env
    h = login(client)
    book(client, h, ids)
    with Session() as db:
        appt = db.scalars(select(Appointment)).one().id
    s, e = slot(5, 14)
    body = send(client, h, siu("S13", "R1", patient=ids["p1"], appt_id=appt, start=s, end=e, dentist=ids["d2"]))
    assert body["ack_code"] == "AA" and body["parsed_data"]["action"] == "rescheduled"
    with Session() as db:
        ap = db.get(Appointment, appt)
        assert ap.dentist_id == ids["d2"]
        stored = ap.start_time if ap.start_time.tzinfo else ap.start_time.replace(tzinfo=UTC)
        assert stored.astimezone(CAIRO).hour == 14
    wrong_patient = send(client, h, siu("S13", "R2", patient=ids["p2"], appt_id=appt, start=s, end=e))
    assert wrong_patient["ack_code"] == "AE" and "does not belong" in wrong_patient["error"]
    missing = send(client, h, siu("S13", "R3", patient=ids["p1"], appt_id=9999, start=s, end=e))
    assert missing["ack_code"] == "AE" and "not found" in missing["error"]
    no_id = send(client, h, siu("S13", "R4", patient=ids["p1"], start=s, end=e))
    assert no_id["ack_code"] == "AE" and "SCH-2" in no_id["error"]


def test_s14_modify_reason_only_and_empty_change_rejected(env):
    client, ids, Session = env
    h = login(client)
    book(client, h, ids)
    with Session() as db:
        appt = db.scalars(select(Appointment)).one().id
    body = send(client, h, siu("S14", "M1", patient=ids["p1"], appt_id=appt, reason="Sensitivity", dentist=None))
    assert body["ack_code"] == "AA" and body["parsed_data"]["action"] == "modified"
    with Session() as db:
        assert db.get(Appointment, appt).reason == "Sensitivity"
    nothing = siu("S14", "M2", patient=ids["p1"], appt_id=appt, reason="", dentist=None, service=None)
    assert send(client, h, nothing)["ack_code"] == "AE"


def test_s15_cancel_then_cancel_again_fails(env):
    client, ids, Session = env
    h = login(client)
    book(client, h, ids)
    with Session() as db:
        appt = db.scalars(select(Appointment)).one().id
    cancel = siu("S15", "X1", patient=ids["p1"], appt_id=appt, dentist=None, service=None)
    assert send(client, h, cancel)["ack_code"] == "AA"
    with Session() as db:
        assert db.get(Appointment, appt).status == "cancelled"
    again = send(client, h, siu("S15", "X2", patient=ids["p1"], appt_id=appt, dentist=None, service=None))
    assert again["ack_code"] == "AE"
    # The freed slot can be booked again.
    assert book(client, h, ids, ctrl="C-REBOOK")["ack_code"] == "AA"


def test_receptionist_can_exchange_appointments(env):
    client, ids, _ = env
    assert book(client, login(client, "recep"), ids)["ack_code"] == "AA"


def test_patient_account_is_blocked(env):
    client, ids, _ = env
    res = client.post("/hl7/communication/send", headers=login(client, "p1"), json={"message": "MSH|x"})
    assert res.status_code == 403
    assert client.get("/hl7/appointments/samples", headers=login(client, "p1")).status_code == 403


def test_export_round_trips_through_the_communication_service(env):
    client, ids, Session = env
    h = login(client)
    book(client, h, ids)
    with Session() as db:
        appt = db.scalars(select(Appointment)).one().id

    exported = client.get(f"/hl7/appointments/{appt}/export", params={"trigger": "S13"}, headers=h)
    assert exported.status_code == 200
    msg = exported.json()["message"]
    assert exported.json()["message_type"] == "SIU^S13"
    assert f"PID|1||{ids['p1']}^^^DentaCare^MR||Mohamed^Ahmed" in msg
    assert f"SCH||{appt}|" in msg and "AIS|1||D1110^" in msg
    # Re-importing an unchanged export is a valid reschedule to the same slot.
    assert send(client, h, msg)["ack_code"] == "AA"

    cancel_msg = client.get(f"/hl7/appointments/{appt}/export", params={"trigger": "S15"}, headers=h).json()["message"]
    assert send(client, h, cancel_msg)["ack_code"] == "AA"
    default_trigger = client.get(f"/hl7/appointments/{appt}/export", headers=h).json()
    assert default_trigger["message_type"] == "SIU^S15"  # cancelled appointments default to S15

    assert client.get("/hl7/appointments/9999/export", headers=h).status_code == 404


def test_samples_endpoint_provides_working_examples(env):
    client, ids, _ = env
    h = login(client)
    data = client.get("/hl7/appointments/samples", headers=h).json()
    assert data["ready"] is True and data["patient_id"] == ids["p1"]
    assert send(client, h, data["examples"]["siu_s12_book"])["ack_code"] == "AA"
    for key in ("invalid_unknown_patient", "invalid_missing_sch", "invalid_past_time"):
        assert send(client, h, data["examples"][key])["ack_code"] == "AE", key
    # The shared /examples endpoint now serves the same live appointment sample.
    shared = client.get("/hl7/communication/examples", headers=h).json()["examples"]["appointment_siu_s12"]
    assert "SIU^S12" in shared


def test_patient_summary_and_appointment_share_the_selected_chart(env):
    client, ids, session = env
    headers = login(client)
    patient_id = ids["p2"]
    send_path = "/hl7/communication/send"

    patient = client.get(f"/hl7/patients/{patient_id}/export", headers=headers).json()
    oru = client.post(send_path, headers=headers, json={**patient, "expected_patient_id": patient_id}).json()
    assert oru["ack_code"] == "AA"
    assert oru["parsed_data"]["patient_id"] == patient_id

    samples = client.get("/hl7/appointments/samples", headers=headers, params={"patient_id": patient_id}).json()
    assert samples["ready"] and samples["patient_id"] == patient_id
    message = samples["examples"]["siu_s12_book"]
    wrong_chart = client.post(send_path, headers=headers, json={
        "message": message, "expected_patient_id": ids["p1"],
    }).json()
    assert wrong_chart["ack_code"] == "AE"
    assert f"expected Patient #{ids['p1']}" in wrong_chart["error"]
    with session() as db:
        assert db.scalars(select(Appointment)).first() is None

    booking = client.post(send_path, headers=headers, json={
        "message": message, "expected_patient_id": patient_id,
    }).json()
    assert booking["ack_code"] == "AA"
    with session() as db:
        appointment = db.scalars(select(Appointment)).one()
        assert appointment.patient_id == patient_id
        assert appointment.id == booking["parsed_data"]["appointment_id"]
