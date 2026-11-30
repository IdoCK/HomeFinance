"""Monthly analytical read model. No account-completeness or historical-plan inference.

All actuals use the existing signed monthly engine over effective ledger rows.
FX reads are cached/offline only; missing values never become partial totals.
"""
import calendar
from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException

from modules import analytics, database as db, fx, planning

router = APIRouter(prefix='/home', tags=['home'])


def _shift(month, offset):
    year, number = map(int, month.split('-'))
    index = year * 12 + number - 1 + offset
    return f'{index // 12:04d}-{index % 12 + 1:02d}'


def _money(value, factor):
    return None if value is None or factor is None else round(float(value) * factor, 2)


def _actuals(rows, factor, empty_null=True):
    if (not rows and empty_null) or any(t['amount'] is None for t in rows):
        return dict(income=None, spend=None, net=None)
    summary = analytics.monthly_savings(rows)
    return {key: _money(0 if summary.empty else summary[col].sum(), factor)
            for key, col in [('income', 'income'), ('spend', 'spend'), ('net', 'savings')]}


def _spend_row(row):
    # Preserve original signs and the same refund semantics as the engine.
    value = row.get('native_amount')
    return value is not None and (value < 0 or (value > 0 and row['source'] in ('credit_card', 'amazon')))


def _category_values(rows, factor):
    groups = {}
    for row in rows:
        if _spend_row(row):
            groups.setdefault(row.get('category') or 'Uncategorized', []).append(row)
    return {name: _actuals(items, factor, False)['spend'] for name, items in groups.items()}


def _current_plan(person_id, display, factor, today):
    """Use the existing current planning projection; never duplicate its money math.

    build_plan uses cached get_rate/_usd lookups only. Its category caps, parent
    coverage, uncovered recurring estimates and separate purchase reservations
    remain authoritative and are not reconstructed for historical months.
    """
    if factor is None:
        return None, None, 'rate_missing'
    try:
        snapshot = planning.build_plan(person_id, display, as_of=today)
    except ValueError:
        return None, None, 'rate_missing'
    coverage = snapshot['coverage']
    if coverage.get('missing_budget_rates') or coverage.get('missing_rates'):
        return None, None, 'rate_missing'
    current = snapshot['month_plan']
    if not db.get_budgets(person_id) and not current['planned_spend']:
        return None, None, 'missing'
    return current['planned_spend'], current['remaining_plan'], 'current'


@router.get('')
def monthly_home(person_id: Optional[int] = None, month: Optional[str] = None,
                 display: Literal['USD', 'ILS'] = 'USD'):
    today = date.today()
    current_month = today.strftime('%Y-%m')
    if month is not None:
        try:
            if date.fromisoformat(month + '-01').strftime('%Y-%m') != month:
                raise ValueError()
        except ValueError as error:
            raise HTTPException(422, 'Choose a month in YYYY-MM format') from error
    raw = db.get_effective_transactions(person_id)
    available_months = sorted({t['date'][:7] for t in raw if t.get('date')})
    month = month or (current_month if current_month in available_months else
                      available_months[-1] if available_months else current_month)
    factor, _ = fx.get_display_rate(display)
    if factor is not None and factor <= 0:
        factor = None
    rows = [{**t, 'native_currency': t.get('currency') or 'USD',
             'source': 'credit_card' if t.get('source') == 'card' else t.get('source', 'bank')}
            for t in fx.base_txns([{**t, 'native_amount': t['amount']} for t in raw]) if t.get('included', 1)]
    selected = [t for t in rows if t['date'][:7] == month]
    previous = [t for t in rows if t['date'][:7] == _shift(month, -1)]
    comparison_rows = selected
    comparison_day = None
    if month == current_month:
        prior_year, prior_month = map(int, _shift(month, -1).split('-'))
        comparison_day = min(today.day, calendar.monthrange(prior_year, prior_month)[1])
        previous = [t for t in previous if int(t['date'][8:10]) <= comparison_day]
        comparison_rows = [t for t in selected if int(t['date'][8:10]) <= comparison_day]
    plan, remaining_plan, plan_status = _current_plan(person_id, display, factor, today) if month == current_month else (None, None, 'historical_unavailable')
    summary = {**_actuals(selected, factor), 'plan': plan, 'remaining_plan': remaining_plan}
    # Retain the signed comparison required by Home without relabeling Plan's
    # authoritative clamped remainder or changing its existing calculation.
    summary['plan_variance'] = None if plan is None or summary['spend'] is None else round(plan - summary['spend'], 2)
    series = []
    category_history = {}
    for offset in range(-5, 1):
        period = _shift(month, offset)
        period_rows = [t for t in rows if t['date'][:7] == period]
        category_history[period] = _category_values(period_rows, factor)
        series.append(dict(month=period, **_actuals(period_rows, factor),
                           plan=plan if period == current_month else None,
                           status='empty' if not period_rows else 'in_progress' if period == current_month else 'unverified'))
    cats = _category_values(selected, factor)
    comparison_cats = _category_values(comparison_rows, factor)
    prev_cats = _category_values(previous, factor)
    categories = []
    for name, value in cats.items():
        cat_rows = [t for t in selected if (t.get('category') or 'Uncategorized') == name and _spend_row(t)]
        merchants = {}
        for row in cat_rows:
            merchants.setdefault(analytics.vendor_of(row.get('description') or ''), []).append(row)
        prev = prev_cats.get(name, 0) if previous and not any(t['amount'] is None for t in previous) else None
        categories.append(dict(id=name, name=name, spend=value, previous=prev,
            change=None if comparison_cats.get(name) is None or prev is None else round(comparison_cats[name]-prev, 2),
            trend=[dict(month=p['month'], spend=category_history[p['month']].get(name, 0.0)
                        if p['spend'] is not None else None) for p in series],
            merchants=[dict(name=merchant, spend=_actuals(items, factor, False)['spend']) for merchant, items in merchants.items()],
            rows=[dict(id=t['id'], date=t['date'], description=t.get('description') or '', person=t.get('person'),
                       amount=_money(t['amount'], factor), native_amount=t['native_amount'], native_currency=t['native_currency'])
                  for t in sorted(cat_rows, key=lambda t: (t['date'], t['id']), reverse=True)]))
    categories.sort(key=lambda c: (c['spend'] is None, -(c['spend'] or 0), c['name']))
    split = None
    if person_id is None:
        split = [dict(person_id=p['id'], name=p['name'], **_actuals([t for t in selected if t.get('person_id') == p['id']], factor))
                 for p in db.list_people()]
    missing = sum(t['amount'] is None for t in selected)
    unc = [t for t in selected if (t.get('category') or 'Uncategorized') == 'Uncategorized' and _spend_row(t)]
    comparison_valid = bool(previous) and bool(comparison_rows) and not any(t['amount'] is None for t in previous + comparison_rows) and factor is not None
    changes = sorted([dict(id=name, name=name, change=round((comparison_cats.get(name) or 0) - (prev_cats.get(name) or 0), 2))
                      for name in set(comparison_cats) | set(prev_cats)] if comparison_valid else [],
                     key=lambda c: (-abs(c['change']), c['name']))
    status = 'empty' if not selected else 'in_progress' if month == current_month else 'unverified'
    return dict(month=month, current_month=current_month, as_of=today.isoformat(), display_currency=display,
        person_id=person_id, months=sorted(set(available_months + [month, current_month])),
        summary=summary, plan_status=plan_status, series=series, categories=categories, changes=changes,
        comparison_month=_shift(month, -1),
        comparison=dict(**_actuals(previous, factor), basis='same_elapsed_days' if month == current_month else 'recorded_months',
                        through_day=comparison_day),
        composition='unavailable' if summary['spend'] is None else
            'signed' if any(c['spend'] is not None and c['spend'] < 0 for c in categories) else 'composition',
        split=split, uncategorized=dict(count=len(unc), amount=_actuals(unc, factor, False)['spend']),
        display_rate_missing=factor is None,
        coverage=dict(status=status, complete=None, transaction_count=len(selected), missing_rates=missing,
            excluded_count=sum(t['date'][:7] == month and not t.get('included', 1) for t in raw),
            first_transaction=min((t['date'] for t in selected), default=None),
            last_transaction=max((t['date'] for t in selected), default=None),
            note='Recorded transactions only. Account and statement coverage has not been verified.'),
        plan_note='The current plan needs a conversion rate. Review exchange rates before comparing it with spending.' if plan_status == 'rate_missing' else
            'Same current plan as Plan: category budgets plus uncovered estimated recurring commitments. Separate purchase reservations are shown in current cash and obligations, not added to this monthly plan. Shared household purchases remain explicitly labeled. No historical plan records are available.' if month == current_month
            else 'No saved plan for this month. Current budgets are not a historical plan.')
