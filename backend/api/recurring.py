from typing import Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from modules import recurring as review

from modules import database as db
from modules import analytics
from modules import fx
from backend.api.money_guard import require_money

router = APIRouter(prefix="/recurring", tags=["recurring"])


class Review(BaseModel):
    vendor: str = Field(min_length=1)
    status: Literal['not_recurring', 'ended', 'active']
    person_id: Optional[int] = None


@router.put('/review')
def review_charge(body: Review):
    if not body.vendor.strip():
        raise HTTPException(422, 'Choose a merchant')
    try:
        review.save_review(body.vendor.strip(), body.status, body.person_id)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return {'saved': True}


@router.get("")
def list_recurring(person_id: Optional[int] = None, display: str = "USD"):
    txns = fx.base_txns(db.get_effective_transactions(person_id))
    f = require_money(txns, display)
    saved = review.reviews(person_id)
    recurring, _ = review.detect(txns, person_id, saved_reviews=saved, include_owners=True)
    committed = analytics.committed_monthly(recurring)
    anomalies = analytics.recurring_anomalies(recurring)
    bills_due = analytics.bills_due_this_month(recurring)
    charges = recurring
    if f != 1.0:
        ck = ("typical_amount", "prior_typical", "last_amount", "monthly_cost", "annual_cost")
        charges = [{**c, **{k: round(c[k] * f, 2) for k in ck if c.get(k) is not None}}
                   for c in recurring]
        committed = {k: round(v * f, 2) for k, v in committed.items()}
        bills_due = {"count": bills_due["count"], "amount": round(bills_due["amount"] * f, 2)}
    return {
        "charges": charges,
        "reviews": saved,
        "committed": committed,
        "anomalies": anomalies,
        "bills_due": bills_due,
    }
