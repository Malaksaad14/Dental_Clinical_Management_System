# Member 4 handoff — HL7 Appointment Exchange (for any Claude session)

Repo: Malaksaad14/Dental_Clinical_Management_System · branch `feature/hl7-appointment-exchange` (from `develop`).
Stack: FastAPI + SQLAlchemy (backend/), React + TS + Vite (frontend/). Owner: Amani (Member 4).

## Task (from the team plan)
Implement an HL7 message for appointment creation/update; map fields to the EMR; return a clear ACK; demonstrate one
successful exchange and one invalid appointment case. Use the SAME `patients.id` as Member 3 (Mai, ORU^R01) and agree
on the same demo patient. Member 5 (Malak) owns the shared Communication Service: `register_appointment_handler(...)`.

## Status
DONE (backend + tests + frontend + docs): see `docs/hl7-appointment-exchange.md`.
- `backend/app/services/hl7_appointment_exchange.py` — handler (S12 book, S13 reschedule, S14 modify, S15 cancel), exporter, samples
- `backend/app/routers/hl7_appointments.py` — export + samples endpoints
- `backend/app/main.py` — registers the handler
- `backend/app/services/hl7_communication.py` — 1 small change: ACK text may come from handler (`ack_text`)
- `backend/app/routers/hl7_communication.py` — `/examples` uses live appointment sample
- `backend/tests/test_hl7_appointment_exchange.py` (10 tests) ; `test_hl7_communication.py` — test 3 now calls `register_appointment_handler(None)` first
- `frontend/src/pages/AppointmentExchange.tsx`, `services/hl7Appointments.ts`, routes in `App.tsx`, nav in `Layout.tsx`
- Screenshots: `docs/screenshots/`

TODO for the team (not code): tell Mai/Malak the contract below; agree demo patient; set dentist working hours before
demo; update the project-wide user guide/system design with a link to the doc; present.

## Contract (what to tell the others)
Send through `POST /hl7/communication/send` (`sendHl7Message` in `frontend/src/services/hl7Communication.ts`).
`MSH-9` SIU^S12|S13|S14|S15, `MSH-12` 2.5.1; `PID-3` `{patients.id}^^^DentaCare^MR`; `SCH-2` = EMR appointment id (S13-S15);
`SCH-7` reason; `SCH-11` `^^^YYYYMMDDHHMM^YYYYMMDDHHMM` (clinic time, Cairo); `AIS-3` `{services.code}^name^L`;
`AIP-3` `{staff.id}^last^first` (dentist). ACK: AA ok / AE rule failed / AR structural.

## Run / test
```
cd backend && pip install -r requirements.txt pydicom numpy pillow python-multipart scipy   # requirements.txt is missing some
export JWT_SECRET_KEY=any-32+-char-secret
python -m pytest tests/test_hl7_appointment_exchange.py tests/test_hl7_communication.py   # 16 pass
```
Pre-existing, not ours: `tests/test_weekly_schedule.py` errors (`client` fixture / conftest.py is not committed);
`frontend` `tsc -b` errors in `History.tsx`.

## Git workflow
```
git checkout develop && git pull
git checkout -b feature/hl7-appointment-exchange
# ... work, commit ...
git fetch origin && git merge origin/develop     # resolve conflicts, rerun tests
git push -u origin feature/hl7-appointment-exchange
# open PR -> develop
```
