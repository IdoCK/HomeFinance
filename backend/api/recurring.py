from typing import Optional

from fastapi import APIRouter

from modules import database as db
from modules import analytics
from modules import fx
from backend.api.money_guard import require_money

router = APIRouter(prefix="/recurring", tags=["recurring"])


def _vendor_rules(person_id: Optional[int]):
    """db.get_vendors dicts -> the (name, [keywords]) tuples vendor_of expects.
    None for Joint (vendor rules are per-person)."""
    if person_id is None:
        return None
    return [
        (v["name"], [k.strip() for k in (v["keywords"] or "").split(",") if k.strip()])
        for v in db.get_vendors(person_id)
    ]


@router.get("")
def list_recurring(person_id: Optional[int] = None, display: str = "USD"):
    txns = fx.base_txns(db.get_effective_transactions(person_id))
    f = require_money(txns, display)
    recurring = analytics.recurring_charges(
        txns, _vendor_rules(person_id)
    )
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
        "committed": committed,
        "anomalies": anomalies,
        "bills_due": bills_due,
    }
