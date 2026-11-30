from typing import Optional
from datetime import date

from fastapi import APIRouter, HTTPException

from modules import database as db
from modules import analytics
from modules import fx
from backend.schemas import GoalCreate, GoalSavedUpdate, GoalNotesUpdate

router = APIRouter(prefix="/goals", tags=["goals"])


@router.get("")
def list_goals(person_id: Optional[int] = None, display: str = "USD"):
    """person_id omitted -> Joint -> all goals (everyone's + shared)."""
    goals = db.get_goals(person_id if person_id is not None else "all")

    # Derive the household's average monthly savings in USD (base currency) so
    # goal_progress can compute pace status and projected completion.
    # fx.base_txns converts each transaction's amount to the USD pivot so
    # analytics.monthly_savings sums one currency across all accounts.
    txns = fx.base_txns(db.get_effective_transactions(person_id if person_id is not None else None))
    savings_df = analytics.monthly_savings(txns)
    avg_monthly_savings: Optional[float] = None
    if not savings_df.empty and "savings" in savings_df.columns:
        complete = savings_df[savings_df.get("complete", False)] if "complete" in savings_df.columns else savings_df
        if not complete.empty:
            avg_monthly_savings = float(complete["savings"].mean())
        else:
            avg_monthly_savings = float(savings_df["savings"].mean())

    if any(t.get("rate_stale") and t.get("included", 1) for t in txns):
        avg_monthly_savings = None
    today = date.today().isoformat()
    f = fx.display_factor(display)
    out = []
    for goal in goals:
        currency = goal.get("currency", "USD")
        target = fx.to_base(goal["target_amount"], currency, today)
        saved = fx.to_base(goal["saved_amount"], currency, today)
        original = {"original_target_amount": goal["target_amount"],
                    "original_saved_amount": goal["saved_amount"],
                    "original_currency": currency, "display_currency": display}
        if target is None or saved is None:
            out.append({**goal, **original, "target_amount": None, "saved_amount": None,
                        "percent": None, "monthly_needed": None, "status": None,
                        "projected_completion": None, "rate_stale": True})
            continue
        progress = analytics.goal_progress([{**goal, "target_amount": target, "saved_amount": saved}],
                                          actual_monthly_savings=avg_monthly_savings)[0]
        keys = ("target_amount", "saved_amount", "monthly_needed")
        out.append({**progress, **original, "rate_stale": f is None,
                    **{k: None if f is None or progress.get(k) is None else round(progress[k] * f, 2)
                       for k in keys}})
    return out


@router.post("")
def create_goal(body: GoalCreate):
    db.add_goal(body.person_id, body.name, body.target_amount, body.saved_amount,
                body.target_date, body.horizon, body.notes, body.currency)
    return {"ok": True}


@router.patch("/{goal_id}")
def update_goal(goal_id: int, body: GoalSavedUpdate):
    goal = next((g for g in db.get_goals() if g["id"] == goal_id), None)
    if goal is None:
        raise HTTPException(404, "Goal not found")
    saved = body.saved_amount
    currency = goal.get("currency", "USD")
    if body.currency is not None and body.currency != currency:
        today = date.today().isoformat()
        base = fx.to_base(saved, body.currency, today)
        saved = fx.convert(base, currency, today)
        if saved is None:
            raise HTTPException(422, "Exchange rate unavailable; enter the amount in the goal's original currency")
    db.update_goal_saved(goal_id, saved)
    return {"ok": True}


@router.patch("/{goal_id}/notes")
def update_goal_notes(goal_id: int, body: GoalNotesUpdate):
    db.update_goal_notes(goal_id, body.notes)
    return {"ok": True}


@router.delete("/{goal_id}")
def remove_goal(goal_id: int):
    db.delete_goal(goal_id)
    return {"ok": True}
