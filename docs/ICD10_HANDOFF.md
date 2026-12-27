# ICD-10 bonus - handoff

Branch: `feature/icd10-integration` (from `develop`). Details: `docs/icd10-integration.md`.

## Status
- DONE: catalog + migration + seed, search/admin API, invoice validation, `/reports/icd10`,
  invoice form dropdown, invoice detail column, reports table + CSV, 11 tests, docs, screenshots.
- TODO (team): push the branch, open a PR into `develop`, run `alembic upgrade head` on the shared DB.
- Optional: ICD-10 picker for clinical notes (backend field `icd10_code_id` exists already).

## How to run
- Backend tests (from `backend/`): set `JWT_SECRET_KEY` (32+ chars), then `python -m pytest tests -q`.
  Expected: 39 pass, 3 errors in `test_weekly_schedule.py` (missing `client` fixture, already broken on develop).
- Frontend typecheck: only `History.tsx` errors (already there). `npx vite build` passes.

## Files
Backend: `services/icd10_catalog.py`, `routers/icd10.py`, `schemas/icd10.py`,
`alembic/versions/e5b1a7c93d20_seed_icd10_dental_catalog.py`; edited `main.py`, `models/billing.py`,
`schemas/billing.py`, `services/billing_service.py`, `routers/reports.py`, `seed.py`.
Frontend: edited `InvoiceNew.tsx`, `InvoiceDetail.tsx`, `Reports.tsx`, `types.ts`.
