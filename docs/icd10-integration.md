# ICD-10 integration (bonus)

ICD-10 diagnosis codes are used in billing and reporting, so diagnoses are standardized.

## Catalog
- Table `icd10_codes` (`code`, `description`). 44 dental/oral codes (K00-K14, S02.5, Z01.2x, Z29.3).
- Source list: `backend/app/services/icd10_catalog.py` (`DENTAL_ICD10_CODES`).
- Existing databases get the codes from the Alembic migration `e5b1a7c93d20` (run `alembic upgrade head`).
  Fresh databases get them from `seed.py`. Both only add missing codes, so they are safe to re-run.

## API (all under `/api/v1`)
| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/icd10?q=&limit=` | any logged-in user | Search by code prefix or description text |
| GET | `/icd10/{code}` | any logged-in user | One code (case-insensitive) |
| POST | `/icd10` | admin | Add a code `{code, description}`; 409 if it exists, 422 if the format is wrong |
| GET | `/reports/icd10?start=&end=` | admin | Billing and diagnoses per code (no `/api/v1` prefix, like the other reports) |

## Billing rules
- An invoice item may carry `icd10_code` (optional). It is trimmed and upper-cased (`" k02.9 "` -> `K02.9`).
- Blank means "no code". A malformed or unknown code returns 400 and the invoice is not created.
- Invoice item responses include `icd10_description`.

## Report (`GET /reports/icd10`)
Per code: invoice lines, distinct invoices, billed total, and clinical notes that used the code.
Cancelled invoices are excluded. `uncoded_lines` / `total_lines` show how many invoice lines have no code.
Invoices are filtered by issue date, clinical notes by creation date (clinic time, Africa/Cairo).

## Frontend
- `InvoiceNew.tsx`: optional "Diagnosis (ICD-10)" dropdown per invoice item.
- `InvoiceDetail.tsx`: ICD-10 column (hover shows the description).
- `Reports.tsx`: "Billing by ICD-10 diagnosis code" table; the CSV download includes the ICD-10 rows.

## Tests
`backend/tests/test_icd10_integration.py` (11 tests): catalog idempotency, search, normalization,
rejection of bad codes, admin-only add, report totals, report access and period validation.
Run from `backend/`: `python -m pytest tests/test_icd10_integration.py -q` (needs `JWT_SECRET_KEY` set, 32+ chars).

## Not done / ideas
- Clinical notes already store `icd10_code_id`, but there is no UI to pick a code when writing a note.
- The catalog is a dental subset, not the full ICD-10 list.
