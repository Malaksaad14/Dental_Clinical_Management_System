"""ICD-10 code catalog: search for pickers, and admin maintenance."""
from typing import Annotated, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.auth_dependencies import allow_roles, current_user
from app.db.database import get_db
from app.models import ICD10Code, User
from app.schemas.icd10 import ICD10CodeCreate, ICD10CodeOut
from app.services.icd10_catalog import CODE_PATTERN, normalize_code

router = APIRouter(prefix="/icd10", tags=["ICD-10"])


@router.get("", response_model=list[ICD10CodeOut])
def search_codes(
    user: Annotated[User, Depends(current_user)],
    db: Annotated[Session, Depends(get_db)],
    q: Optional[str] = Query(None, description="Matches code prefix or any part of the description"),
    limit: int = Query(100, ge=1, le=500),
):
    stmt = select(ICD10Code)
    if q and q.strip():
        term = q.strip()
        stmt = stmt.where(or_(
            ICD10Code.code.ilike(f"{term}%"),
            ICD10Code.description.ilike(f"%{term}%"),
        ))
    return db.scalars(stmt.order_by(ICD10Code.code).limit(limit)).all()


@router.get("/{code}", response_model=ICD10CodeOut)
def get_code(code: str, user: Annotated[User, Depends(current_user)], db: Annotated[Session, Depends(get_db)]):
    record = db.scalar(select(ICD10Code).where(ICD10Code.code == normalize_code(code)))
    if not record:
        raise HTTPException(status_code=404, detail="ICD-10 code not found")
    return record


@router.post("", response_model=ICD10CodeOut, status_code=status.HTTP_201_CREATED)
def add_code(
    body: ICD10CodeCreate,
    admin: Annotated[User, Depends(allow_roles("admin"))],
    db: Annotated[Session, Depends(get_db)],
):
    code = normalize_code(body.code)
    if not CODE_PATTERN.match(code):
        raise HTTPException(status_code=422, detail="Invalid ICD-10 code format (example: K02.9)")
    record = ICD10Code(code=code, description=body.description.strip())
    try:
        db.add(record)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="ICD-10 code already exists") from None
    return record
