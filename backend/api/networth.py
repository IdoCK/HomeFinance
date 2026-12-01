from datetime import date as _date
from typing import Optional

from fastapi import APIRouter, HTTPException

from modules import recurring as recurring_review
from modules import database as db
from modules import analytics
from modules import fx
from backend.schemas import (
    AccountCreate, AccountBalanceUpdate, AccountSnapshotCreate, PopulateFromStatements,
)

router = APIRouter(prefix="/networth", tags=["networth"])


def _scope(person_id: Optional[int]):
    """Persona -> engine scope: a real person id, or 'all' for Joint."""
    return person_id if person_id is not None else "all"


def _accounts_to_base(accounts):
    """Copies with balance converted to USD via each account's own currency
    (current balances -> today's rate). Adds original_balance + currency."""
    today = _date.today().isoformat()
    out = []
    for a in accounts:
        ccy = a.get("currency", "USD")
        base = fx.to_base(a["balance"], ccy, today)
        out.append({**a, "balance": base, "original_balance": a["balance"],
                    "original_currency": ccy, "currency": ccy, "rate_stale": base is None})
    return out


def _money(value, factor):
    return None if value is None or factor is None else round(value * factor, 2)


def _summary(accounts):
    assets = [a["balance"] for a in accounts if a["is_asset"]]
    debts = [a["balance"] for a in accounts if not a["is_asset"]]
    assets = None if None in assets else sum(assets)
    debts = None if None in debts else sum(debts)
    return {"assets": assets, "liabilities": debts,
            "net": None if assets is None or debts is None else assets - debts}


def _trend(scope):
    snapshots = [{**s, "balance": (None if s.get("currency") != s.get("account_currency") else
                                  fx.to_base(s["balance"], s.get("currency", "USD"), s["date"]))}
                 for s in db.get_snapshots(scope)]
    # Carry forward each account's latest dated value, including missing rates.
    # Dropping an unresolved snapshot would falsely retain an older balance.
    latest = {}
    result = []
    for day in sorted({s["date"] for s in snapshots}):
        for snapshot in snapshots:
            if snapshot["date"] == day:
                latest[snapshot["account_id"]] = snapshot
        result.append({"date": day, **_summary(list(latest.values()))})
    return result


@router.get("")
def get_networth(person_id: Optional[int] = None, display: str = "USD"):
    scope = _scope(person_id)
    accounts = _accounts_to_base(db.list_accounts(scope))   # USD base
    f = fx.display_factor(display)
    summary = {k: _money(v, f) for k, v in _summary(accounts).items()}
    trend = [{**p, **{k: _money(p[k], f) for k in ("assets", "liabilities", "net")}}
             for p in _trend(scope)]
    delta = (round(summary["net"] - trend[-2]["net"], 2)
             if len(trend) >= 2 and summary["net"] is not None and trend[-2]["net"] is not None else None)

    # Joint view: break net worth down by owner (shared accounts → "Shared").
    split = None
    if person_id is None:
        names = {p["id"]: p["name"] for p in db.list_people()}
        groups: dict = {}
        for a in accounts:
            groups.setdefault(a.get("person_id"), []).append(a)
        split = []
        for pid, accs in groups.items():
            s = _summary(accs)
            split.append({
                "person_id": pid,
                "name": names.get(pid, "Shared") if pid is not None else "Shared",
                "net": _money(s["net"], f), "assets": _money(s["assets"], f),
                "liabilities": _money(s["liabilities"], f),
            })
        split.sort(key=lambda r: (r["net"] is not None, r["net"] or 0), reverse=True)

    # accounts shown in display currency, originals preserved
    disp_accounts = [{**a, "balance": _money(a["balance"], f), "display_currency": display,
                      "rate_stale": a["rate_stale"] or f is None} for a in accounts]

    warnings = (["Some historical snapshots have a currency different from their account; verify those balances."]
                if any(s.get("currency") != s.get("account_currency") for s in db.get_snapshots(scope)) else [])
    return {"summary": summary, "delta": delta, "accounts": disp_accounts,
            "trend": trend, "split": split, "display_currency": display,
            "warnings": warnings,
            "rate_stale": f is None or any(a["rate_stale"] for a in accounts) or any(p["net"] is None for p in trend)}


@router.get("/projection")
def projection(person_id: Optional[int] = None, display: str = "USD",
               annual_return: float = 0.07, years: int = 10):
    """Project net worth forward at an assumed annual return. `linear` ignores
    returns (principal + average monthly savings); `compounding` grows at the
    assumed rate. Average monthly savings is taken over complete months. Returns
    no points when there's nothing to project (no net worth and no savings)."""
    scope = _scope(person_id)
    accounts = _accounts_to_base(db.list_accounts(scope))   # USD base
    current_net = _summary(accounts)["net"]

    txns = fx.base_txns(db.get_effective_transactions(person_id))
    missing_rates = any(t.get("rate_stale") and t.get("included", 1) for t in txns)
    sav = analytics.monthly_savings(txns)
    if sav.empty:
        avg = 0.0
    else:
        complete = sav[sav["complete"]]
        base = complete if not complete.empty else sav
        avg = float(base["savings"].mean())
    if missing_rates:
        avg = None

    f = fx.display_factor(display)
    if current_net is None or avg is None or f is None or (current_net == 0 and avg <= 0):
        points = []
    else:
        points = [
            {"month": p["month"], "linear": round(p["linear"] * f, 2),
             "compounding": round(p["compounding"] * f, 2)}
            for p in analytics.net_worth_projection(current_net, avg, annual_return, months=years * 12)
        ]
    return {
        "annual_return": annual_return,
        "monthly_savings": _money(avg, f),
        "current_net": _money(current_net, f),
        "points": points,
        "rate_stale": missing_rates or current_net is None or f is None,
    }


@router.get("/growth")
def growth(person_id: Optional[int] = None, display: str = "USD"):
    """Wealth-building stats: trailing-12-month change, CAGR over the snapshot
    span, the FIRE number (25× annual expenses) with progress toward it, and a
    runway (net worth ÷ committed monthly bills). Money fields are scaled to the
    display currency; ratios (percentages, CAGR, pct-to-FIRE) are currency-
    invariant and pass through unscaled."""
    scope = _scope(person_id)
    accounts = _accounts_to_base(db.list_accounts(scope))           # USD base
    current_net = _summary(accounts)["net"]                       # USD

    trend = _trend(scope)
    g = analytics.net_worth_growth(trend) if all(p["net"] is not None for p in trend) else None

    # Annual expenses = average monthly spend over complete months × 12.
    txns = fx.base_txns(db.get_effective_transactions(person_id))
    sav = analytics.monthly_savings(txns)
    if sav.empty:
        avg_spend = 0.0
    else:
        complete = sav[sav["complete"]]
        base = complete if not complete.empty else sav
        avg_spend = float(base["spend"].mean())
    annual_expenses = avg_spend * 12

    charges, _ = recurring_review.detect(txns, person_id)
    committed = analytics.committed_monthly(charges)["total"]
    missing_rates = any(t.get("rate_stale") and t.get("included", 1) for t in txns)
    if missing_rates:
        avg_spend = annual_expenses = committed = None
    fire = analytics.fire_metrics(current_net or 0, annual_expenses, committed)
    if current_net is None:
        fire = {**fire, "pct_to_fire": None, "runway_months": None}

    f = fx.display_factor(display)

    def _money(v):
        return None if v is None or f is None else round(v * f, 2)

    return {
        "rate_stale": missing_rates or current_net is None or f is None or any(p["net"] is None for p in trend),
        "current_net": _money(current_net),
        "trailing_abs": _money(g["trailing_abs"]) if g else None,
        "trailing_pct": g["trailing_pct"] if g else None,
        "cagr": g["cagr"] if g else None,
        "span_years": g["span_years"] if g else None,
        "fire_number": _money(fire["fire_number"]),
        "pct_to_fire": fire["pct_to_fire"],
        "runway_months": fire["runway_months"],
        "monthly_expenses": _money(avg_spend),
        "monthly_committed": _money(committed),
    }


@router.get("/reconcile")
def reconcile(person_id: Optional[int] = None):
    """Tie each bank statement out against its own running-balance column.

    Groups transactions by (person_id, file_hash) so that statements in
    different accounts or currencies are reconciled independently. Each result
    carries the statement's own currency (raw, not converted to any display
    currency). Returns { statements: [{ filename, currency, begin, end,
    computed_end, discrepancy, n, chain_breaks, ok }] }.
    """
    # Collect all import records for the scope so we can look up filenames.
    imports = db.list_imports(person_id)
    filename_by_hash: dict = {im["file_hash"]: im["filename"] for im in imports}

    # Group transactions by (person_id, file_hash) so each statement is
    # reconciled independently.
    scope_txns = db.get_transactions(person_id)
    by_statement: dict = {}
    for txn in scope_txns:
        key = (txn.get("person_id"), txn.get("file_hash"))
        by_statement.setdefault(key, []).append(txn)

    statements = []
    for (pid, fh), rows in by_statement.items():
        if fh is None:
            continue  # skip transactions with no associated import file
        # Derive the statement currency from the first row that has one.
        # If no row carries a currency the statement cannot be labeled — skip it
        # rather than silently mislabeling it as USD.
        currency = next(
            (r.get("currency") for r in rows if r.get("currency")), None
        )
        if currency is None:
            continue
        result = analytics.reconcile(rows, currency=currency)
        if result is None:
            continue  # no running-balance data — not reconcilable
        filename = filename_by_hash.get(fh, fh)
        statements.append({"filename": filename, **result})

    return {"statements": statements}


@router.get("/accounts/{account_id}/history")
def account_history(account_id: int, display: str = "USD"):
    """Balance snapshots for one account, oldest first — the per-account history
    sparkline on the Net Worth page (the old per-account balance line charts)."""
    snapshots = []
    for snapshot in db.account_snapshots(account_id):
        currency = snapshot.get("currency", "USD")
        warning = ("Snapshot currency differs from account currency; verify the original balance."
                   if currency != snapshot.get("account_currency") else None)
        base = None if warning else fx.to_base(snapshot["balance"], currency, snapshot["date"])
        amount = fx.convert(base, display, snapshot["date"])
        snapshots.append({**snapshot, "balance": amount, "original_balance": snapshot["balance"],
                          "original_currency": currency, "display_currency": display,
                          "rate_stale": amount is None, "currency_warning": warning})
    return {"snapshots": snapshots}


@router.get("/accounts/{account_id}/imports")
def account_imports(account_id: int):
    """Imported statement files for this account's owner — the pick-list for
    populating month-end balances. Each carries filename + live row count."""
    acct = db.get_account(account_id)
    if acct is None:
        raise HTTPException(404, "Account not found")
    imports = db.list_imports(acct["person_id"])
    return {"imports": [{"file_hash": im["file_hash"], "filename": im["filename"],
                         "count": im.get("live_count", im.get("count", 0))}
                        for im in imports]}


@router.post("/accounts/{account_id}/snapshot")
def record_snapshot(account_id: int, body: AccountSnapshotCreate):
    """Record a manual balance as of a date (investments, 401k, HSA…) and make it
    the current balance — the old 'Record a balance as of a date' action."""
    if db.get_account(account_id) is None:
        raise HTTPException(404, "Account not found")
    db.update_account_balance(account_id, body.balance, snapshot_date=body.date)
    return {"ok": True}


@router.post("/accounts/{account_id}/populate-from-statements")
def populate_from_statements(account_id: int, body: PopulateFromStatements):
    """Derive month-end balances from the chosen bank statements' running-balance
    column and record them as snapshots (the old 'Populate month-end balances from
    statements'). Current balance is set to the most recent month-end. Returns the
    number of month-end points recorded; 0 means none of the files carried a
    running balance (e.g. a credit-card feed)."""
    acct = db.get_account(account_id)
    if acct is None:
        raise HTTPException(404, "Account not found")
    rows = []
    for fh in body.file_hashes:
        rows += db.transactions_for_file(acct["person_id"], fh)
    if any(r.get("balance") is not None and r.get("currency", "USD") != acct.get("currency", "USD")
           for r in rows):
        raise HTTPException(422, "Statement balances must use the account's original currency")
    points = analytics.month_end_balances(rows)
    for pt in points:
        db.write_snapshot(account_id, pt["date"], pt["balance"])
    if points:
        last = points[-1]
        db.update_account_balance(account_id, last["balance"], snapshot_date=last["date"])
    return {"ok": True, "recorded": len(points)}


@router.post("/accounts")
def create_account(body: AccountCreate):
    aid = db.add_account(body.person_id, body.name, body.kind, body.is_asset, body.balance, body.currency)
    return {"ok": True, "id": aid}


@router.patch("/accounts/{account_id}")
def update_account(account_id: int, body: AccountBalanceUpdate):
    db.update_account_balance(account_id, body.balance)
    return {"ok": True}


@router.delete("/accounts/{account_id}")
def remove_account(account_id: int):
    db.delete_account(account_id)
    return {"ok": True}
