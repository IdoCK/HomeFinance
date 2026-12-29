"""Net worth scenarios using current account values and historical cash flow."""

from datetime import date
from math import fsum

from . import analytics, database as db, fx


def _balances(scope):
    today = date.today().isoformat()
    investments, other = [], []
    missing_rate = False
    for account in db.list_accounts(scope):
        raw = account["balance"]
        value = fx.to_base(raw, account.get("currency", "USD"), today)
        if raw is not None and value is None:
            missing_rate = True
        asset = account["is_asset"]
        if asset and account["kind"] == "investment" and (value is None or value >= 0):
            investments.append(value)
        else:
            # Cash, property, negative balances and debts have no assumed return.
            other.append(value if asset or value is None else -value)

    def total(values):
        return None if None in values else fsum(values)

    return total(investments), total(other), missing_rate


def _monthly_savings(person_id):
    rows = fx.base_txns(db.get_effective_transactions(person_id))
    if any(row["rate_stale"] and row.get("included", 1) for row in rows):
        return None
    savings = analytics.monthly_savings(rows)
    if savings.empty:
        return 0.0
    complete = savings[savings["complete"]]
    history = savings if complete.empty else complete
    return float(history["savings"].mean())


def projection(person_id=None, display="USD", annual_return=0.07, years=10):
    """Hold FX fixed and keep new savings in cash until allocated to investments."""
    invested, other, missing_rate = _balances("all" if person_id is None else person_id)
    current = None if invested is None or other is None else invested + other
    savings = _monthly_savings(person_id)
    factor = fx.display_factor(display)

    def money(value):
        return None if value is None or factor is None else round(value * factor, 2)

    # Convert before analytics rounds the monthly points to display cents.
    points = []
    if (current is not None and savings is not None and factor is not None
            and (current or invested or savings)):
        points = analytics.net_worth_projection(
            current * factor, savings * factor, annual_return, months=years * 12,
            invested_balance=invested * factor,
        )
    return {
        "annual_return": annual_return,
        "monthly_savings": money(savings),
        "current_net": money(current),
        "invested_balance": money(invested),
        "other_net": money(other),
        "points": points,
        "rate_stale": missing_rate or savings is None or factor is None,
    }
