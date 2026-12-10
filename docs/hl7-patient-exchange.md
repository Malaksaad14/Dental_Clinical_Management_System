# Patient and clinical summary exchange

Open **HL7 Patient Exchange** from the administrator or clinical dashboard, or follow **HL7 exchange** beside a patient in the directory. Receptionists and patient accounts do not have exchange access.

Choose a patient and generate a message. Download the .hl7 file and reopen it in the workspace, or paste an incoming message. **Receive for review** checks the selected patient and displays the demographics, conditions, allergies, current medications, and dental history. **Send via Communication Service** sends the message through the shared router and displays the returned ACK and summary. Both actions preview the received clinical data without writing to the chart.

## Interface for the communication service

Use the existing authenticated API client. `GET /hl7/patients/{patient_id}/export` returns a JSON object with a message string. `POST /hl7/patients/{patient_id}/receive` accepts that object and returns the patient ID, demographics, and clinical summary. The direct receiver returns 422 for malformed messages, 409 for a different patient identifier, and 404 for an unknown selected patient.

The DentaCare HL7 v2.5.1 profile accepts both `ORU^R01` and `ORU^R01^ORU_R01`. Export uses the full form. PID-3 contains the DentaCare patient ID, PID-5 the family and given names, and PID-7 the birth date. OBR-4 identifies medical history. Optional AL1 segments carry allergies. Final TX observations carry conditions, medications, and dental history in OBX-5. Export uses carriage-return segment endings. The receiver also accepts pasted multiline text.

For the shared transport, call `POST /hl7/communication/send` with `message` and `expected_patient_id`. The service returns the HL7 ACK and a parsed preview for valid messages. See the [communication guide](hl7-communication-service.md) for the end-to-end demo.
