"""Monthly analytical read model. No account-completeness or historical-plan inference.

All actuals use the existing signed monthly engine over effective ledger rows.
FX reads are cached/offline only; missing values never become partial totals.
"""
import calendar
from collections import defaultdict
from datetime import date, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException

from modules import analytics, database as db, fx, planning, recurring as recurring_review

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
    # Rows already carry the ledger sign and the effective inclusion overlay.
    income, spend = analytics.signed_totals(rows)
    return dict(income=_money(income, factor), spend=_money(spend, factor),
                net=_money(income - spend, factor))


def _spend_row(row):
    # Preserve original signs and the same refund semantics as the engine.
    value = row.get('native_amount')
    return value is not None and analytics.is_spending(value, row['source'])


def _category_values(rows, factor):
    groups = {}
    for row in rows:
        if _spend_row(row):
            groups.setdefault(row.get('category') or 'Uncategorized', []).append(row)
    return {name: _actuals(items, factor, False)['spend'] for name, items in groups.items()}


def _included_rows(raw):
    return [{**t, 'native_amount': t['amount'], 'native_currency': t.get('currency') or 'USD'}
            for t in raw if t.get('included', 1) and t.get('date')]


def _coverage_hints(rows, month, today, owner=None):
    """Report observed dates only. Sparse activity cannot prove a statement is missing."""
    on = today.isoformat()
    current = month == on[:7]
    if month > on[:7] or (not current and owner is None):
        return []
    dates = [row['date'] for row in rows if row['date'] <= on]
    prefix = f'{owner}: ' if owner else ''
    if not dates:
        return [f'{prefix}No included transactions for {month}.']
    if current:
        first, last = min(dates), max(dates)
        if last < (today - timedelta(days=7)).isoformat():
            return [f'{prefix}Last recorded transaction was on {last}.']
        if first > month + '-07':
            return [f'{prefix}Recorded transactions start on {first}.']
    return []


@router.get('/category-history')
def category_history(person_id: Optional[int] = None, display: Literal['USD', 'ILS'] = 'USD'):
    """Monthly signed amounts, plus comparable partial periods for the current month."""
    today = date.today()
    factor, _ = fx.get_display_rate(display)
    by_month = defaultdict(list)
    for row in fx.base_txns(_included_rows(db.get_effective_transactions(person_id))):
        by_month[row['date'][:7]].append(row)

    def amounts(rows):
        if not rows or not factor or factor < 0 or any(t['amount'] is None for t in rows):
            return None
        return _category_values(rows, factor)

    # In the final days of a month, February or a 30-day month can limit
    # the common cutoff. Only those few distinct windows are needed.
    cutoffs = range(min(28, today.day), today.day + 1)
    return {month: {
        'full': amounts(rows),
        'through': {day: amounts([t for t in rows if int(t['date'][8:10]) <= day])
                    for day in cutoffs},
    } for month, rows in sorted(by_month.items())}


def _current_plan(raw, person_id, display, factor, today):
    if factor is None:
        return None, None, 'rate_missing'
    # Plan uses its dated rate, which may differ from the dashboard display rate.
    on = today.isoformat()
    plan_factor = 1.0 if display == 'USD' else fx.get_rate(on, 'USD', display)
    if plan_factor is None or plan_factor <= 0:
        return None, None, 'rate_missing'
    rows, missing = planning.plan_rows(raw)
    if missing:
        return None, None, 'rate_missing'
    recurring, _ = recurring_review.detect(rows, person_id, on[:7])
    planned, missing_rates, budgets = planning.monthly_budget(person_id, on, recurring, db.category_parents())
    if missing_rates:
        return None, None, 'rate_missing'
    if not budgets and not planned:
        return None, None, 'missing'
    current = [r for r in rows if r['date'][:7] == on[:7] and r['date'] <= on]
    _, spend = analytics.signed_totals(current)
    return _money(planned, plan_factor), _money(max(0, planned - spend), plan_factor), 'current'


@router.get('')
def monthly_home(person_id: Optional[int] = None, month: Optional[str] = None,
                 display: Literal['USD', 'ILS'] = 'USD', compact: bool = False, include_plan: bool = True):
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
    start_month = _shift(month, -5)
    window = _included_rows(t for t in raw if t.get('date') and start_month <= t['date'][:7] <= month)
    by_month = defaultdict(list)
    for row in fx.base_txns(window):
        by_month[row['date'][:7]].append(row)
    selected = by_month[month]
    previous = by_month[_shift(month, -1)]
    comparison_rows = selected
    comparison_day = None
    if month == current_month:
        prior_year, prior_month = map(int, _shift(month, -1).split('-'))
        comparison_day = min(today.day, calendar.monthrange(prior_year, prior_month)[1])
        previous = [t for t in previous if int(t['date'][8:10]) <= comparison_day]
        comparison_rows = [t for t in selected if int(t['date'][8:10]) <= comparison_day]
    if month == current_month and include_plan:
        plan, remaining_plan, plan_status = _current_plan(raw, person_id, display, factor, today)
    else:
        plan, remaining_plan, plan_status = None, None, 'historical_unavailable' if include_plan else 'omitted'
    summary = {**_actuals(selected, factor), 'plan': plan, 'remaining_plan': remaining_plan}
    # Retain the signed comparison required by Home without relabeling Plan's
    # authoritative clamped remainder or changing its existing calculation.
    summary['plan_variance'] = None if plan is None or summary['spend'] is None else round(plan - summary['spend'], 2)
    series = []
    category_history = {}
    for offset in range(-5, 1):
        period = _shift(month, offset)
        period_rows = by_month[period]
        category_history[period] = _category_values(period_rows, factor)
        series.append(dict(month=period, **_actuals(period_rows, factor),
                           plan=plan if period == current_month else None,
                           status='empty' if not period_rows else 'in_progress' if period == current_month else 'unverified'))
    cats = category_history[month]
    comparison_cats = cats if comparison_rows is selected else _category_values(comparison_rows, factor)
    prev_cats = _category_values(previous, factor)
    categories = []
    selected_groups = defaultdict(list)
    for row in selected:
        if _spend_row(row):
            selected_groups[row.get('category') or 'Uncategorized'].append(row)
    for name, value in cats.items():
        cat_rows = selected_groups[name]
        merchants = {}
        for row in cat_rows:
            merchants.setdefault(analytics.vendor_of(row.get('description') or ''), []).append(row)
        prev = prev_cats.get(name, 0) if previous and not any(t['amount'] is None for t in previous) else None
        categories.append(dict(id=name, name=name, spend=value, previous=prev,
            change=None if comparison_cats.get(name) is None or prev is None else round(comparison_cats[name]-prev, 2),
            trend=[dict(month=p['month'], spend=category_history[p['month']].get(name, 0.0)
                        if p['spend'] is not None else None) for p in series],
            merchants=[dict(name=merchant, spend=_actuals(items, factor, False)['spend']) for merchant, items in merchants.items()],
            rows=[] if compact else [dict(id=t['id'], date=t['date'], description=t.get('description') or '', person=t.get('person'),
                       amount=_money(t['amount'], factor), native_amount=t['native_amount'], native_currency=t['native_currency'])
                  for t in sorted(cat_rows, key=lambda t: (t['date'], t['id']), reverse=True)]))
    categories.sort(key=lambda c: (c['spend'] is None, -(c['spend'] or 0), c['name']))
    split = None
    hints = []
    if person_id is None:
        by_owner = defaultdict(list)
        for row in selected:
            by_owner[row.get('person_id')].append(row)
        split = []
        for person in db.list_people():
            rows = by_owner[person['id']]
            split.append(dict(person_id=person['id'], name=person['name'], **_actuals(rows, factor)))
            hints.extend(_coverage_hints(rows, month, today, person['name']))
    else:
        hints = _coverage_hints(selected, month, today)

    # Seven days within the chosen period, centered near the current date.
    first = date.fromisoformat(month + '-01')
    last = first.replace(day=calendar.monthrange(first.year, first.month)[1])
    start = min(max(first, today - timedelta(days=4)), last - timedelta(days=6))
    week = [(start + timedelta(days=i)).isoformat() for i in range(7)]
    activity = [t for t in raw if (t.get('date') or '')[:7] == month and
                (t.get('included', 1) or t.get('state') == 'pending')]
    activity.sort(key=lambda t: (t['date'], t['id']), reverse=True)
    review = [t for t in activity if t.get('state') == 'pending' or
              (t.get('category') or 'Uncategorized') == 'Uncategorized']
    recent = [dict(id=t['id'], date=t['date'], person=t.get('person'), description=t['description'],
                   label='Pending' if t.get('state') == 'pending' else t.get('category') or 'Uncategorized',
                   amount=_money(t['amount'], factor))
              for t in fx.base_txns((review or activity)[:3])]
    missing = sum(t['amount'] is None for t in selected)
    unc = [t for t in selected if (t.get('category') or 'Uncategorized') == 'Uncategorized' and _spend_row(t)]
    prior = _actuals(previous, factor)
    current_spend = summary['spend'] if comparison_rows is selected else _actuals(comparison_rows, factor)['spend']
    comparison_valid = prior['spend'] is not None and current_spend is not None
    changes = sorted([dict(id=name, name=name, change=round((comparison_cats.get(name) or 0) - (prev_cats.get(name) or 0), 2))
                      for name in set(comparison_cats) | set(prev_cats)] if comparison_valid else [],
                     key=lambda c: (-abs(c['change']), c['name']))
    status = 'empty' if not selected else 'in_progress' if month == current_month else 'unverified'
    return dict(month=month, current_month=current_month, as_of=today.isoformat(), display_currency=display,
        person_id=person_id, months=sorted(set(available_months + [month, current_month])),
        summary=summary, plan_status=plan_status, series=series, categories=categories, changes=changes,
        comparison_month=_shift(month, -1),
        comparison=dict(**prior, current_spend=current_spend, basis='same_elapsed_days' if month == current_month else 'recorded_months',
                        through_day=comparison_day),
        composition='unavailable' if summary['spend'] is None else
            'signed' if any(c['spend'] is not None and c['spend'] < 0 for c in categories) else 'composition',
        # Retain the nullable legacy field without a second, unreviewed detection pass.
        split=split, fixed=None, week=week, recent=recent,
        review_count=len(review), uncategorized=dict(count=len(unc), amount=_actuals(unc, factor, False)['spend']),
        display_rate_missing=factor is None,
        coverage=dict(status=status, complete=None, hints=hints, transaction_count=len(selected), missing_rates=missing,
            excluded_count=sum(t['date'][:7] == month and not t.get('included', 1) for t in raw),
            first_transaction=min((t['date'] for t in selected), default=None),
            last_transaction=max((t['date'] for t in selected), default=None),
            note='Recorded transactions only. Account and statement coverage has not been verified.'),
        plan_note='The current plan needs a conversion rate. Review exchange rates before comparing it with spending.' if plan_status == 'rate_missing' else
            'Same current plan as Plan: category budgets plus uncovered estimated recurring commitments. Separate purchase reservations are shown in current cash and obligations, not added to this monthly plan. Shared household purchases remain explicitly labeled. No historical plan records are available.' if month == current_month
            else 'No saved plan for this month. Current budgets are not a historical plan.')
