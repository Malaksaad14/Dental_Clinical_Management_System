# Phase 3–4 — Member 1: CDSS Analysis Approach, Input, Output, Limitations

**Project:** Dental Clinical Management System / DentaCare
**Owner:** Member 1 — CDSS Analysis
**Implementation inspected:** `backend/app/services/cdss_engine.py`, `backend/app/routers/imaging.py`, `backend/app/services/dicom_service.py`, `backend/app/models/imaging.py`, `frontend/src/pages/StudyViewer.tsx`.
**Status:** Technical prototype, **not clinically validated**. This document describes functionality present in the supplied project and the supplemental update; it is not a claim of model training or diagnostic accuracy.

## 1. Existing implementation and approach choice

The project already has an imaging upload API, DICOM-to-PNG preview conversion, persistent analyses/findings tables, an optional Ultralytics YOLO detector, and rule-based mapping of **detected labels** to candidate explanations and ICD-10 strings. Previously, when model weights were absent, `MockAnalyzer` returned three fixed candidate diagnoses for **every** image. Such synthetic examples must not be treated as inference from a radiology scan.

**Current design: combined YOLO candidate detection + preview-derived contrast metrics.** `CDSS_MODE=quality` (the default) computes a **non-diagnostic grayscale contrast heuristic** with zero dental-condition findings. When the locally supplied YOLO weights are explicitly selected (`CDSS_MODE=yolo`), a single **Run CDSS Analysis** call executes both the YOLO detector **and** the same independent preview contrast calculation. YOLO candidates and technical quality statistics are saved together in the existing analysis summary/findings (no DB migration). YOLO has **not** been clinically validated or benchmarked by the contents of this project. The old fixed-output `MockAnalyzer` is retained solely for explicit classroom demonstration (`CDSS_MODE=demo`) and always labels output as **synthetic**.

**Do not claim that the default quality mode detects caries, periapical lesions, missing/impacted teeth or bone loss.**

## 2. Processing pipeline

1. Authorized user uploads a DICOM or image (PNG/JPEG) via `/api/v1/imaging/studies`. A multi-slice series can be uploaded through the existing series endpoint.
2. `dicom_service.process_upload` converts a source image into an **8-bit grayscale preview PNG**; the upload, preview and imaging metadata are stored.
3. Authorized clinician triggers `POST /api/v1/cdss/studies/{study_id}/analyze`.
4. `run_cdss` selects the finding engine based on `CDSS_MODE`; the image-quality statistic is also calculated and included in each result:
   - **quality:** compute preview width, height, grayscale standard deviation `s`, and the explicitly **heuristic** contrast score `min(100, round(100*s/64))` (0–100). The denominator 64 is a presentation scaling constant, **not a validated medical threshold**. This is an appearance statistic, not a diagnostic finding, an image-adequacy certification, or a disease probability. Return zero findings.
   - **yolo:** run explicitly selected local `.pt` weights with Ultralytics, **and calculate technical contrast from the same PNG preview**. Class labels are mapped by `LABEL_MAP`; known labels are decorated with rule text / candidate ICD-10 from `RULES`. Bounding boxes refer to preview pixel coordinates. **Model architecture and code availability do not prove performance.**
   - **demo:** also includes the technical contrast statistic; returns three *synthetic, fixed* candidate examples to exercise UI and DB flow; **not derived from patient scans**. This mode is **never** to be used as clinical evidence.
5. The existing API stores `model_version`, `summary`, and per-finding objects in `cdss_analyses` / `cdss_findings`. A clinician can review candidates via existing endpoints. The small UI update displays the actual analysis summary, so demo/quality warnings are visible.

## 3. Inputs

| Field | Meaning | Notes |
|---|---|---|
| Study ID | Existing `imaging_studies.id` | Linked to `patient_id`, secured by existing access-control dependencies. |
| Upload | `.dcm`, `.dicom`, `.png`, `.jpg`, `.jpeg` | The existing upload endpoint checks file type and maximum size; processing can still fail for corrupt data. |
| Preview | 8-bit grayscale PNG | Actual analysis input; *not* full-precision DICOM image. |
| Region | panoramic, periapical, bitewing, cbct, ct, mri | Metadata used in existing workflow; neither quality scoring nor YOLO has documented modality-specific validation. |
| Model config | `CDSS_MODE` | Defaults to `quality`. `CDSS_WEIGHTS_PATH` required for custom YOLO weights. |

**Important:** A multi-slice 3D study is currently analyzed from its **2D preview**, not every reconstructed slice or the volumetric data. Metadata can contain sensitive information; use only permitted teaching/test scans.

## 4. Outputs and how to read them

- **Combined-mode persistence:** with `CDSS_MODE=yolo`, both the YOLO summary and an `IMAGE QUALITY METRICS (TECHNICAL ONLY)` section are stored in the existing `cdss_analyses.summary`. They are read on reopening the study; re-run an older study to populate missing quality metrics. This is a display statistic only, not formal clinical image-quality assessment.
- `model_version`: identifies the analysis source (for example `quality-only-1.0`, `DEMO-SYNTHETIC-0.1` or a weight-name-based YOLO version).
- `summary`: the main explanation. In **all** modes, this includes preview dimensions, grayscale standard deviation `s/255`, and an explicitly non-clinical **contrast heuristic (0–100)**. Higher means greater global gray-level variation, **not better diagnosis**. In demo mode, summary says ALL FINDINGS ARE SYNTHETIC.
- `findings`: array of candidate objects from configured YOLO or demo. Each contains `label`, `confidence` (0–1), `bbox` (`[x1,y1,x2,y2]` preview pixel coords), possible `tooth_fdi`, `severity`, rule-based `recommendation`, possible `icd10`, and review state. **In quality mode this list is empty by design.**
- `confidence` is a detector score, **not** a calibrated probability, sensitivity, specificity or disease likelihood. The current project's `severity` field is assigned from confidence *thresholds* (0.5 and 0.8), not measured clinical severity; this naming is a limitation and must not guide treatment decisions.
- `recommendation` / `icd10` in the current prototype are hard-coded draft label mappings, **not verified guideline recommendations or final codes**; clinicians must independently confirm appropriateness.
- `status=completed` denotes **technical execution completed**, not clinician acceptance or diagnostic confirmation. Clinicians can mark candidate findings accepted/rejected using the existing API; that workflow is owned by Member 2.

**Example (illustrative quality-only mode):** `QUALITY ONLY / NOT DIAGNOSTIC: Preview 512x512 px, grayscale standard deviation 34.2/255, visual contrast heuristic 53/100. ...` and `findings: []`. This is a format example, **not an experimental measurement**.

## 5. Permissions, record links and display

The existing upload and analyze endpoints use `clinical_access`. Patients do **not** trigger CDSS analysis. The study row references its patient; the analysis references its study, and findings reference their analysis. The existing patient-facing response filters out findings not accepted by a clinician. The new read-only `GET /api/v1/cdss/approach` requires clinical access and shows the active mode, readiness, input/output and limitations. The existing `StudyViewer` now displays the saved `summary` under model/version, making safety caveats visible. **Integrating CDSS as a tab within the patient clinical record and showing analysis results in clinical history are Member 2's tasks; this update deliberately does not implement or claim those features.**

## 6. Limitations and risks

- The supplied ZIP **does not include a trained YOLO weights file** or an independently verified evaluation report. Do not present actual sensitivity, specificity, AUC, precision or recall; they are **unknown**.
- `quality` measures only preview brightness variability; it cannot assess positioning, diagnostic image quality, disease or lesion extent. Strong contrast may come from artifacts.
- `demo` makes fabricated results from image dimensions only; never use it for real patient data, treatment plans or clinical records. Existing demo results already stored should be flagged/reviewed separately; the update does not retroactively remove them.
- `yolo` requires compatible weights and appropriate classes; false positives/negatives, domain shift and poor generalization are expected risks without external testing. YOLO detection and the label-to-rule mapping are **not clinical validation**.
- The input is a converted 8-bit preview; modality-specific windowing, resolution, contrast and 3D detail may be lost.
- No calibration, prospective clinical study, clinical risk analysis, bias/fairness assessment or medical-device approval is provided.
- All displayed findings need clinician assessment against original scan plus patient history. Never rely on this prototype to confirm or exclude disease.

## 7. Setup / reproducible demo

PowerShell from `backend` folder, with the local venv and DB configured:

```powershell
$env:PSYCOPG_IMPL = "python"
$env:PATH = "C:\Program Files\PostgreSQL\18\bin;$env:PATH"
$env:CDSS_MODE = "quality"   # safe default; computes technical metric only
& "..\.venv\Scripts\python.exe" -m pytest -q tests/test_cdss_member1.py
& "..\.venv\Scripts\python.exe" -m uvicorn app.main:app --reload --host localhost --port 8000
```

Use `/docs` to inspect `GET /api/v1/cdss/approach`. Upload an **authorized, de-identified test scan** in the existing Dental Imaging interface, select the study and select **Run CDSS analysis**. The saved analysis should show `quality-only-1.0`, a descriptive preview contrast statistic, and zero pathology findings. To explicitly run **synthetic** examples in a classroom-only database, choose `CDSS_MODE=demo` in a new terminal before starting Uvicorn; visible `DEMO-SYNTHETIC` / `DEMO ONLY` marks identify non-clinical output. To use a separately obtained and tested model set `CDSS_MODE=yolo` and set `CDSS_WEIGHTS_PATH` to a valid weights file; if absent, the operation fails clearly rather than silently fabricating predictions.

**Do not add a real radiology dataset or weights to GitHub.** Version-control documentation and source only.

## 8. Member 1 completion evidence & handoff

- **Deliverables:** this approach document; `GET /api/v1/cdss/approach`; transparent engine modes; preview-derived contrast metric; automated unit tests; existing analysis API reused without DB migration; existing UI shows the summary.
- **Demo:** show Swagger approach metadata, a quality-only analysis from an image, stored summary and absence of fabricated dental findings; show permission check and a rejection case with corrupt image in unit tests.
- **Member 2 handoff:** reuse existing analysis / findings endpoint schemas; do not treat `model_version=DEMO-*` as patient evidence; show the saved analysis summary and loading/error/success state in the patient-record workflow.
- **Not claimed:** validated pathology classification, accuracy metrics, patient-history tab or end-to-end clinical efficacy.
