"""Unified, owner-bound multi-file statement intake."""
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from backend.schemas import ImportRow
from modules import intake

router = APIRouter(prefix="/intake", tags=["intake"])


class ReviewRow(ImportRow):
    row_id: str
    state: str = "posted"


class ReviewedFile(BaseModel):
    preview_id: str
    person_id: int
    account_key: Optional[str] = None
    account_id: Optional[int] = Field(default=None, gt=0, strict=True)
    checklist_id: Optional[str] = Field(default=None, pattern=r"^(?:[at][0-9]+|skip)$")
    skip_balance: bool = False
    rows: list[ReviewRow] = Field(max_length=intake.MAX_ROWS)


class BatchCommit(BaseModel):
    files: list[ReviewedFile] = Field(min_length=1, max_length=intake.MAX_FILES)


class StagedParse(BaseModel):
    paths: Optional[list[str]] = Field(default=None, max_length=intake.MAX_FILES)
    person_id: Optional[int] = None
    currency: str = "auto"
    source: str = "auto"
    account_key: Optional[str] = None


def _error(exc):
    raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/parse")
def parse(files: list[UploadFile] = File(...), person_id: int = Form(...),
          currency: str = Form("auto"), source: str = Form("auto"),
          account_key: Optional[str] = Form(None)):
    if not files or len(files) > intake.MAX_FILES:
        raise HTTPException(413, "Too many files in this batch.")
    payload, total = [], 0
    for file in files:
        raw = file.file.read(intake.MAX_FILE_BYTES + 1)
        total += len(raw)
        if len(raw) > intake.MAX_FILE_BYTES or total > intake.MAX_BATCH_BYTES:
            raise HTTPException(413, "Use files up to 10 MB and batches up to 50 MB.")
        payload.append((file.filename or "statement.csv", raw))
    try:
        return intake.parse_batch(payload, person_id, currency, source, account_key)
    except intake.IntakeError as exc:
        _error(exc)


@router.post("/commit")
def commit(body: BatchCommit):
    try:
        return intake.commit_files([file.model_dump() for file in body.files])
    except intake.IntakeError as exc:
        _error(exc)


@router.post("/staged")
def staged(body: StagedParse):
    try:
        return intake.parse_staged(**body.model_dump())
    except intake.IntakeError as exc:
        _error(exc)
