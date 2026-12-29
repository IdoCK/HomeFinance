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
    history = txns = fx.base_txns(db.get_effective_transactions(person_id))
    txns = [t for t in txns if t['date'][:7] == datetime.date.today().strftime('%Y-%m')]
    f = require_money(txns, display)
    native_budgets = db.get_budgets(person_id)
    native_by_id = {b['id']: b['amount'] for b in native_budgets}
    budgets_usd = _budgets_to_usd(native_budgets)
    parents = db.category_parents()

    rows = analytics.budget_status(txns, budgets_usd, parents)
    if not rows:
        return rows
    # Use the same category hierarchy and signed amounts for every comparison.
    today = datetime.date.today()

    def by_category(records, on):
        return {r['category']: r['spent'] for r in analytics.budget_status(records, budgets_usd, parents, on)}

    members = []
    if person_id is None:
        for person in db.list_people():
            own = [t for t in txns if t['person_id'] == person['id']]
            members.append((person['name'], by_category(own, today)))
    months = []
    end = today.replace(day=1)
    for _ in range(6):
        last = end - datetime.timedelta(days=1)
        end = last.replace(day=1)
        records = [t for t in history if t['date'][:7] == end.isoformat()[:7]]
        if not records or any(t['amount'] is None for t in records):
            break
        months.append(by_category(records, last))
    # Keep the same fixed-cost definition as the monthly check-in. A daily
    # pace is not meaningful for a category containing a scheduled bill.
    fixed = {charge['vendor'] for charge in analytics.recurring_charges(
        [t for t in history if t['amount'] is not None]) if charge['kind'] == 'fixed'}
    fixed_categories = {'Housing', 'Rent', 'Mortgage'}
    fixed_categories.update(t.get('category') for t in history
                            if analytics.vendor_of(t.get('description') or '') in fixed)
    fixed_categories.update(parents.get(name) for name in list(fixed_categories))
    for row in rows:
        key = row['category']
        row['native_amount'] = native_by_id[row['id']]
        row['paced'] = key not in fixed_categories and row['budget'] > 0
        if not row['paced']:
            row.update(projected_eom=None, expected_to_date=None,
                       status='over' if row['spent'] > row['budget'] else 'on_track')
        row['members'] = [dict(name=name, spent=round(values[key] * f, 2)) for name, values in members]
        row['average'] = round(sum(month[key] for month in months) * f / 6, 2) if len(months) == 6 else None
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
