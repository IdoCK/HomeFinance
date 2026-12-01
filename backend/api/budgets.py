import datetime
from typing import Optional

from fastapi import APIRouter, HTTPException

from modules import database as db
from modules import analytics
from modules import fx
from backend.schemas import BudgetUpsert
from backend.api.money_guard import require_money

router = APIRouter(prefix="/budgets", tags=["budgets"])


def _budgets_to_usd(budgets):
    """Convert native monthly caps to USD; never compare an unconverted cap."""
    today = datetime.date.today().isoformat()
    out = []
    for b in budgets:
        currency = b.get("currency") or "USD"
        amount = b.get("amount")
        if amount is None:
            out.append({**b})
            continue
        amount_usd = fx.to_base(amount, currency, today)
        if amount_usd is None:
            raise HTTPException(422, 'Budget totals are unavailable: a stored budget needs an exchange rate. Review exchange rates in Settings.')
        else:
            out.append({**b, "amount": amount_usd})
    return out


@router.get("")
def list_budgets(person_id: Optional[int] = None, display: str = "USD"):
    """person_id omitted -> household budgets (person_id IS NULL) vs everyone's spend."""
    txns = fx.base_txns(db.get_effective_transactions(person_id))
    txns = [t for t in txns if t['date'][:7] == datetime.date.today().strftime('%Y-%m')]
    f = require_money(txns, display)
    budgets_usd = _budgets_to_usd(db.get_budgets(person_id))
    parents = db.category_parents()

    rows = analytics.budget_status(txns, budgets_usd, parents)
    if f == 1.0:
        return rows
    money = ("spent", "budget", "amount", "expected_to_date", "projected_eom")
    return [{**r, **{k: round(r[k] * f, 2) for k in money if k in r and r[k] is not None}} for r in rows]


@router.get("/summary")
def budget_summary(person_id: Optional[int] = None, display: str = "USD"):
    """Household roll-up hero: total budgeted, total spent on budgeted categories,
    and unbudgeted spend this month. Base-computed, scaled to display."""
    txns = fx.base_txns(db.get_effective_transactions(person_id))
    txns = [t for t in txns if t['date'][:7] == datetime.date.today().strftime('%Y-%m')]
    f = require_money(txns, display)
    budgets_usd = _budgets_to_usd(db.get_budgets(person_id))
    parents = db.category_parents()
    s = analytics.budget_summary(txns, budgets_usd, parents)
    return {k: round(v * f, 2) for k, v in s.items()}


@router.put("")
def upsert_budget(body: BudgetUpsert):
    db.set_budget(body.person_id, body.category, body.amount, body.currency)
    return {"ok": True}


@router.delete("/{budget_id}")
def remove_budget(budget_id: int):
    db.delete_budget(budget_id)
    return {"ok": True}
