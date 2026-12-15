# DentaCare — Role Workspaces, Radiology Orders and Auto Billing

## What changed
- Restored **voice dictation** in Medical Background, Dental Chart, Treatment Plans, Prescriptions and the DICOM Viewer, from the exact `voice record` Git commit. Speech remains a draft and must be manually reviewed before saving. Never trust spoken prescriptions without verification.
- Admin: entire clinic configuration, staff, records, billing, imaging, interoperability.
- Dentist: appointments assigned to their `staff.id`, their patients' clinical records, image history ordered by study creation date, DICOM viewer/CDSS, radiology requests. All patient IDs are checked by the server against previous/current appointment links.
- Assistant/Receptionist: manage clinic appointments and patient registration, invoice and confirmed payment handling, HL7 SIU scheduling. No clinical records/DICOM medical diagnosis access.
- Radiologist: exam order queue, patient identifiers/exam dates and indication, upload image or 3+ DICOM slices to ordered patient's imaging record. The linked order is completed atomically with the study upload.
- Patient: sees only own clinical records and invoices; outstanding balance shown on their profile; cannot record a payment directly.
- HL7: SIU S12 booking does not bill. The treating dentist/admin marks the visit **Completed** via Appointments; this creates an unpaid invoice at the catalog price, with a link to that appointment. The cashier records payments; balance remains until paid.

## Clinical/business limitations
- Only appointment-backed completed services auto-invoice; standalone completed treatment plan procedures don't auto-invoice because the current schema doesn't link them to visits, and this could double-charge patients. An independent fulfillment ledger would be needed for those procedures.
- The doctor-to-patient relationship is currently defined by an appointment at any time. Assignments/referrals and finer encounter-based access are not yet modeled.
- A radiologist's read access is based on the presence of a radiology order for a patient; this is an exam-worklist scope, not a granular PACS access policy.
- HL7 is message exchange within the clinic; no external hospital integration or payment gateway is configured.
- Voice recognition may send audio to browser-provider services, so do not use patient data without checking consent/data governance.
- CDSS detection is decision support for professional review, **not a verified diagnosis**.
- Keep local study uploads and YOLO weights out of Git. Never commit the `.env` file or real patient data.

## Test cases
1. Dentist A has appointment for Patient X: appears in A's list; not in dentist B's list. B direct API lookup of clinical chart => 404.
2. A marks appointment completed: `Invoice` generated once, amount copied from catalog service, `unpaid` status. Repeated attempts cannot create a duplicate invoice.
3. Patient X sees this invoice and balance in Profile; Patient Y cannot retrieve it. Office cashier records partial/full payment.
4. Create radiology order from doctor A. Radiologist sees worklist, uploads result; order becomes completed, linked image appears in the doctor's patient image timeline.
5. HL7 SIU S12 newly booked appointment -> NO invoice. Completion of that appointment via Appointments -> invoice.
6. All roles access only menu items and APIs of their permitted workflows.
7. Voice dictation: choose AR/EN, speak test text, review/edit manually, save; validate medicine names/doses before saving.

## Deployment
Backup the existing DB before running Alembic. With the correct `backend/.env` configured, run from `backend`: `python -m alembic upgrade head`, then start uvicorn. Install frontend dependencies and build. Smoke-test each role with **test patients**, not live records.
