# HL7 v2.5.1 Communication Service (Member 5)

The shared HL7 Communication Service validates incoming HL7 v2.5.1 messages, routes them by `MSH-9` (Message Type) to the Patient Exchange or Appointment Exchange workflow, and returns a standard HL7 `ACK` (`AA`, `AE`, or `AR`).

---

## 1. Connection Instructions (Transport & Endpoints)

- **Protocol:** Authenticated FastAPI REST JSON over HTTP
- **Send Message:** `POST /hl7/communication/send`
- **Sample Messages:** `GET /hl7/communication/examples`
- **Frontend Client Helper:** `sendHl7Message(message, expectedPatientId?)` in `frontend/src/services/hl7Communication.ts`
- **Authorization:** Requires Bearer JWT token:
  - `admin` and clinical staff (`dentist`, `radiologist`, `assistant`) can route both `ORU^R01` and `SIU^S12-S15`.
  - `receptionist` can send appointment messages (`SIU`). The patient-summary example is available only to users with clinical access. An attempted `ORU^R01` exchange without clinical access returns `AR`.
  - `patient` accounts receive HTTP `403`.

### Request Payload
```json
{
  "message": "MSH|^~\\&|DentaCare|Clinic|EMR|Clinic|20261208120000+0000||ORU^R01^ORU_R01|MSG-PAT-1001|P|2.5.1\rPID|1||1^^^DentaCare^MR||Mohamed^Ahmed||19990101\rOBR|1|||HISTORY^Medical history^L\rOBX|1|TX|CONDITIONS^Recorded conditions^L||Mild hypertension||||||F",
  "expected_patient_id": 1
}
```
The Patient Exchange and Appointment Exchange screens send the selected ID as `expected_patient_id`. The service checks it against PID-3 before accepting an ORU preview or applying an SIU change. API callers without a selected chart may omit the field. CR, LF, and CRLF segment endings are accepted. For patient summaries, both `ORU^R01` and `ORU^R01^ORU_R01` are accepted.

### Response Payload
```json
{
  "status": "accepted",
  "ack_code": "AA",
  "message_type": "ORU^R01",
  "control_id": "MSG-PAT-1001",
  "workflow": "patient_exchange",
  "summary": "Patient #1 clinical summary accepted.",
  "ack": "MSH|^~\\&|DentaCareComm|Clinic|DentaCare|Clinic|20261208120000+0000||ACK^R01^ACK|...|P|2.5.1\rMSA|AA|MSG-PAT-1001|Patient #1 clinical summary accepted.\r",
  "parsed_data": {
    "patient_id": 1,
    "first_name": "Ahmed",
    "last_name": "Mohamed",
    "date_of_birth": "1999-01-01",
    "conditions": "Mild hypertension"
  },
  "error": null
}
```

---

## 2. Routing & Acknowledgment Rules

| Condition | Workflow | `ack_code` | Meaning |
| --- | --- | --- | --- |
| Valid `ORU^R01` matching existing EMR patient | `patient_exchange` | `AA` | Application Accept |
| Valid `SIU^S12`–`SIU^S15` matching existing EMR patient & `SCH-11` | `appointment_exchange` | `AA` | Application Accept |
| Missing/invalid field, patient not found, or patient ID mismatch | `patient_exchange` / `appointment_exchange` | `AE` | Application Error (`MSA|AE` + `ERR`) |
| Missing `MSH`, wrong HL7 version (`!= 2.5.1`), unsupported `MSH-9`, or unauthorized `ORU^R01` | `validation` / `unrouted` | `AR` | Application Reject (`MSA|AR` + `ERR`) |

---

## 3. Message Examples

### Patient & Clinical Record (`ORU^R01`) — Member 3
```hl7
MSH|^~\&|DentaCare|Clinic|EMR|Clinic|20261208120000+0000||ORU^R01^ORU_R01|MSG-PAT-1001|P|2.5.1
PID|1||1^^^DentaCare^MR||Mohamed^Ahmed||19990101
OBR|1|||HISTORY^Medical history^L
OBX|1|TX|CONDITIONS^Recorded conditions^L||Mild hypertension, no drug allergies||||||F
```

### Appointment Exchange (`SIU^S12` / `SIU^S13` / `SIU^S14` / `SIU^S15`) — Member 4
```hl7
MSH|^~\&|BookingApp|Clinic|DentaCare|Clinic|20261208120000+0000||SIU^S12^SIU_S12|MSG-APT-2001|P|2.5.1
SCH|APT-101||||||Routine Scaling||||^^^202612151000^202612151030
PID|1||1^^^DentaCare^MR||Mohamed^Ahmed||19990101
AIS|1||D1110^Dental Prophylaxis / Scaling^L
AIP|1||1^Hassan^Dr. Tarek
```

### Standard HL7 ACK Responses
Accepted (`AA`):
```hl7
MSH|^~\&|DentaCareComm|Clinic|BookingApp|Clinic|20261208120001+0000||ACK^S12^ACK|a1b2c3d4e5f6|P|2.5.1
MSA|AA|MSG-APT-2001|Appointment APT-101 (SIU^S12) accepted for Patient #1.
```

Application Error (`AE`):
```hl7
MSH|^~\&|DentaCareComm|Clinic|DentaCare|Clinic|20261208120001+0000||ACK^R01^ACK|f6e5d4c3b2a1|P|2.5.1
MSA|AE|MSG-PAT-1001|Patient #999 was not found in DentaCare EMR.
ERR|||207&Patient #999 was not found in DentaCare EMR.&HL70357|E
```

---

## 4. Integration Instructions for Member 4 (Appointment Exchange)

1. Use HL7 **v2.5.1** with `MSH-9` set to `SIU^S12` (new), `SIU^S13` (reschedule), `SIU^S14` (modify), or `SIU^S15` (cancel), `PID-3` containing `{patient_id}^^^DentaCare^MR`, `SCH-1` containing the appointment ID, and `SCH-11` containing `^^^{YYYYMMDDHHMM}^{YYYYMMDDHHMM}`.
2. In your backend appointment exchange service, define a handler with signature:
   ```python
   def handle_appointment_hl7(header: HL7Header, raw_message: str, db: Session) -> dict[str, Any]:
       ...
   ```
   Raise `ValueError` or `LookupError` for invalid/missing fields or unknown records (automatically converted into `MSA|AE` + `ERR`).
3. Register it once at startup or module import:
   ```python
   from app.services.hl7_communication import register_appointment_handler
   register_appointment_handler(handle_appointment_hl7)
   ```
4. From the frontend, call `sendHl7Message(hl7Text, patientId)` in `frontend/src/services/hl7Communication.ts` and display the returned `ack`. The sample endpoint `GET /hl7/appointments/samples?patient_id=<id>` builds the SIU example for that chart. A booking example is available when the demo database has a dentist schedule, service, and open chair for an eligible time.

## Final demo

1. As an admin or clinical user, open **HL7 Patient Exchange**, choose a test patient, generate the summary, and select **Send via Communication Service**. Show `AA`, the returned summary, and the Patient ID.
2. Open **HL7 Appointment Exchange** and select the same test patient. Load **Book appointment (SIU^S12)**, send it, and show `AA` and the appointment in that patient's appointment list.
3. Load **Invalid: missing SCH segment** and send it. Show `AE` and the error reason, then verify that no extra appointment was created. In the Communication Hub, the invalid-version sample demonstrates `AR`.
