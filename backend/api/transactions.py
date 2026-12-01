from functools import cache
from typing import Optional

from fastapi import APIRouter, HTTPException

from modules import database as db
from modules import analytics
from modules import fx
from backend.schemas import TransactionUpdate

router = APIRouter(prefix="/transactions", tags=["transactions"])


def _with_metadata(rows, person_id=None):
    metadata = {t['id']: t for t in db.get_effective_transactions(person_id, rows=rows)}
    return [{**row, 'state': metadata[row['id']]['state'],
             'classification': metadata[row['id']]['classification']} for row in rows]


def _display_row(row, display, filename=None, rate_for=fx.display_factor):
    base = row.get("amount_base")
    if base is None and row.get("currency", "USD") == "USD":
        base = row.get("amount")
    rate = rate_for(display, row.get("date")) if base is not None else None
    amount = base * rate if rate else None
    return {**row, "original_amount": row.get("amount"),
            "original_currency": row.get("currency", "USD"), "amount_base": base,
            "display_currency": display, "rate_stale": amount is None,
            "amount": amount, "filename": filename}


@router.get("")
def list_transactions(person_id: Optional[int] = None, display: str = "USD"):
    """person_id omitted -> all people (Joint). `display` re-expresses each row at
    its own transaction-date rate; the original amount+currency are preserved."""
    rows = _with_metadata(db.get_transactions(person_id), person_id)
    # Map each row's file_hash to the imported file's display name, so the UI can
    # filter by source file. Legacy rows (no file_hash) get filename=None.
    names = {(im["person_id"], im["file_hash"]): im["filename"]
             for im in db.list_imports(person_id)}
    rate_for = cache(fx.display_factor)
    return [_display_row(t, display, names.get((t.get("person_id"), t.get("file_hash"))), rate_for) for t in rows]


@router.get("/transfers")
def transfer_pairs(person_id: Optional[int] = None):
    """Detected internal-transfer pairs (an outflow matched to an equal inflow).
    Joint (person_id omitted) catches cross-person moves; a person scope catches
    their own-account transfers. The UI can exclude both sides of a pair.

    Matching is currency-aware via `amount_base` (USD pivot) on each transaction
    row — a ₪370 outflow will not pair with a $370 inflow. Each pair dict carries
    `out_currency`, `in_currency`, `out_amount`, and `in_amount` for the UI."""
    return analytics.find_transfer_pairs(db.get_transactions(person_id))


@router.patch("/{txn_id}")
def update_transaction(txn_id: int, body: TransactionUpdate, display: Optional[str] = None):
    rows = db.get_transactions()
    if not any(t["id"] == txn_id for t in rows):
        raise HTTPException(status_code=404, detail="transaction not found")
    if body.category is not None:
        db.set_transaction_category(txn_id, body.category)
    if body.included is not None:
        db.set_transaction_included(txn_id, body.included)
    row = _with_metadata([next(t for t in db.get_transactions() if t["id"] == txn_id)])[0]
    if display is None:
        return row
    names = {(im["person_id"], im["file_hash"]): im["filename"] for im in db.list_imports()}
    return _display_row(row, display, names.get((row.get("person_id"), row.get("file_hash"))))
