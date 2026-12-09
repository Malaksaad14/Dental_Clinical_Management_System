# HL7 v2.5.1 Appointment Exchange (Member 4)

Appointments are exchanged as **SIU** (Scheduling Information Unsolicited) messages. Sending/receiving uses the shared
Communication Service (Member 5); this module is the EMR handler registered with it
(`register_appointment_handler(handle_appointment_hl7)` in `backend/app/main.py`).

| Trigger | Meaning | EMR effect |
| --- | --- | --- |
| `SIU^S12` | Book | Creates an `appointments` row (status `scheduled`) |
| `SIU^S13` | Reschedule | Moves time and/or dentist of an existing appointment |
| `SIU^S14` | Modify | Changes reason, and/or time/dentist if supplied |
| `SIU^S15` | Cancel | Sets status `cancelled` |

## Field mapping

| HL7 field | EMR field | Notes |
| --- | --- | --- |
| `MSH-9` / `MSH-10` / `MSH-12` | trigger / control id / version | `2.5.1` required (validated by Communication Service) |
| `PID-3` | `appointments.patient_id` | `{patients.id}^^^DentaCare^MR` — **same id as Patient Exchange (ORU^R01)** |
| `SCH-1` | — | Sender's own reference (placer id). Echoed in the ACK text, not stored |
| `SCH-2` | `appointments.id` | Filler id. Empty for S12; **required for S13/S14/S15** |
| `SCH-7` | `appointments.reason` | Optional, HL7-escaped text |
| `SCH-11` | `start_time` / `end_time` | `^^^START^END`, `YYYYMMDDHHMM[SS][+ZZZZ]`. No offset = clinic time (Africa/Cairo) |
| `AIS-3` | `appointments.service_id` | `{services.code}^{name}^L`. **Required for S12.** Cannot be changed by S13/S14 |
| `AIP-3` | `appointments.dentist_id` | `{staff.id}^{last}^{first}`, must be a dentist. **Required for S12** |

The chair is assigned automatically (first free active chair), exactly like the web booking form.

## Business rules (same as the REST booking API)

The handler reuses `validate_slot()` from `routers/appointments.py`, so HL7 cannot bypass any rule: future time only,
max 180 days ahead, within the dentist's working hours, no dentist double-booking, no patient double-booking, a chair
must be free, and the dentist account must be active. Extra HL7 rules: `SCH-11` end must equal start + service duration;
the appointment must belong to the patient in `PID-3`; only future `scheduled` appointments can be rescheduled,
modified or cancelled. A failed message writes nothing.

## Acknowledgments

| ACK | When |
| --- | --- |
| `AA` | Message applied. `MSA-3` text says what happened, e.g. `Appointment #12 created for Patient #1 (placer ref APT-101): 2026-12-15 10:00 with Dr. Tarek Hassan.` The EMR id is in `parsed_data.appointment_id` |
| `AE` + `ERR` | Valid HL7 but a rule failed: unknown patient/dentist/service, slot taken, outside working hours, past time, wrong duration, appointment of another patient, etc. |
| `AR` + `ERR` | Structural problem: no `MSH`, version ≠ 2.5.1, unsupported `MSH-9` |

## Endpoints

| Endpoint | Purpose |
| --- | --- |
| `POST /hl7/communication/send` | **Receive** SIU (Member 5). Roles: admin and all clinical staff incl. receptionist. Patients get 403 |
| `GET /hl7/appointments/{id}/export?trigger=S12\|S13\|S14\|S15` | **Export** an EMR appointment as SIU (default S12, or S15 if cancelled) |
| `GET /hl7/appointments/samples` | Valid/invalid samples built from real EMR data and a free slot |
| `GET /hl7/communication/examples` | Shared samples (its `appointment_siu_s12` now uses the same live data) |

Frontend: page **HL7 appointment exchange** (`/staff/hl7-appointments`, `/admin/hl7-appointments`) —
patient picker, patient summary (Member 3, ORU^R01) next to that patient's appointments, export/download,
paste/upload/sample message, **Send via Communication Service** and ACK viewer.

## Examples

Book (valid):
```hl7
MSH|^~\&|BookingApp|Clinic|DentaCare|Clinic|20261209120000+0000||SIU^S12^SIU_S12|MSG-APT-2001|P|2.5.1
SCH|APT-101||||||Routine visit||||^^^202612151000^202612151030
PID|1||1^^^DentaCare^MR||Mohamed^Ahmed
AIS|1||D1110^Dental Prophylaxis / Scaling^L
AIP|1||1^Hassan^Tarek
```
Reschedule `S13` — same, but `SCH|APT-101|12|||||Moved||||^^^202612161400^202612161430` (12 = EMR appointment id).
Cancel `S15` — `SCH|APT-101|12|||||Patient cancelled||||` + `PID`.

Invalid (returns `AE`): unknown patient `PID|1||999999^^^DentaCare^MR||X^Y`; missing `SCH` segment; time in the past.

## Setup / demo notes

1. The seed script creates **no dentist working hours**. Set them first (Admin → Clinic settings, or
   `PUT /catalog/availability/weekly`), otherwise every S12 returns `AE: Dentist is unavailable at the selected time`.
2. Use the same test patient for the demo as Member 3 (patient #1): the page shows the ORU^R01 summary and the
   appointment list side by side.
3. Tests: `cd backend && JWT_SECRET_KEY=<32+ chars> python -m pytest tests/test_hl7_appointment_exchange.py tests/test_hl7_communication.py`

## Known limits

- The sender's `SCH-1` reference is echoed but not stored (no schema change). Senders must keep the EMR id from the ACK
  to reschedule/cancel later.
- Re-sending the same S12 is rejected as a double booking rather than de-duplicated by control id.
- Service cannot be changed through HL7 (cancel + rebook), because duration and billing depend on it.
