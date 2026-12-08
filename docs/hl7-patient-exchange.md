# Patient and clinical summary exchange

Open **HL7 Patient Exchange** from the administrator or clinical dashboard, or follow **HL7 exchange** beside a patient in the directory. Receptionists and patient accounts do not have exchange access.

Choose a patient and generate a message. Download the .hl7 file and reopen it in the workspace, or paste an incoming message. Receive for review decodes the demographics and the recorded conditions and checks the patient identifier against the selected chart. It displays a preview without changing the chart.

## Interface for the communication service

Use the existing authenticated API client. GET /hl7/patients/{patient_id}/export returns a JSON object with a message string. POST /hl7/patients/{patient_id}/receive accepts that same object and returns patient_id, first_name, last_name, date_of_birth and conditions. The server returns 422 for malformed or unsupported messages, 409 for a different patient identifier and 404 for an unknown selected patient.

The local HL7 v2.5.1 ORU^R01 profile carries one patient and one final observation. PID-3 uses the DentaCare patient identifier, PID-5 the family and given names, and PID-7 the birth date. OBR-4 identifies medical history. OBX-3 identifies recorded conditions and OBX-5 carries the text from medical_histories.conditions. Missing optional values remain empty. Export uses carriage-return segment endings. The receiver also accepts pasted multiline text.

The shared transport owner can pass this message to the routing service and implement its acknowledgments under the team's agreed transport contract.
