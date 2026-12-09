from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class ICD10CodeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    code: str
    description: str


class ICD10CodeCreate(BaseModel):
    code: str = Field(..., min_length=3, max_length=20)
    description: str = Field(..., min_length=3, max_length=255)


class ICD10UsageRow(BaseModel):
    code: str
    description: Optional[str] = None
    invoice_lines: int = 0
    invoices: int = 0
    billed_total: str = "0.00"
    diagnoses: int = 0  # clinical notes that used this code


class ICD10Report(BaseModel):
    rows: list[ICD10UsageRow]
    uncoded_lines: int  # invoice lines in the period with no ICD-10 code
    total_lines: int
