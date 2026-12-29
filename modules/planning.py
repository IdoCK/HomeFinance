"""Read-only planning projections over the ledger, with additive user metadata.

All settings money is USD. Public amounts are explicitly converted to display.
No function here modifies a transaction or its historical inclusion flag.
"""
import calendar
import json
import math
from datetime import date, datetime, timedelta, timezone
from modules import database as db, analytics, fx, recurring as recurring_review

DEFAULTS = dict(protected_cash=0.0, emergency_target=0.0, monthly_income=0.0,
    scenario_income_1=0.0, scenario_income_2=0.0, review_frequency='weekly',
    notifications=False, calm_home=False, refresh_on_open=False)
CLASSIFICATIONS = {'auto', 'recurring', 'discretionary', 'planned', 'irregular_essential', 'transfer', 'card_payment'}


def ensure_schema():
    with db.get_conn() as c:
        c.executescript('''
        CREATE TABLE IF NOT EXISTS plan_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS plan_liquidity (account_id INTEGER PRIMARY KEY, accessible INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS plan_expenses (id INTEGER PRIMARY KEY, name TEXT NOT NULL,
            amount REAL NOT NULL, currency TEXT NOT NULL, due_date TEXT NOT NULL,
            budgeted INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE IF NOT EXISTS plan_classifications (transaction_id INTEGER PRIMARY KEY, classification TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS plan_actions (id TEXT PRIMARY KEY, mode TEXT NOT NULL, until_date TEXT);
        CREATE TABLE IF NOT EXISTS plan_weekly_categories (scope TEXT NOT NULL, category TEXT NOT NULL,
            selected INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(scope,category));
        CREATE TABLE IF NOT EXISTS plan_expense_metadata (expense_id INTEGER PRIMARY KEY,
            person_id INTEGER, status TEXT NOT NULL DEFAULT 'planned',
            linked_transaction_id INTEGER UNIQUE, updated_at TEXT NOT NULL);
        ''')


def get_settings():
    ensure_schema()
    with db.get_conn() as c:
        return {**DEFAULTS, **{r['key']:json.loads(r['value']) for r in c.execute('SELECT * FROM plan_settings')}}


def update_settings(values):
    clean = {}
    for k, v in values.items():
        if k not in DEFAULTS:
            raise ValueError('Unknown setting: ' + k)
        if isinstance(DEFAULTS[k], bool):
            if not isinstance(v, bool):
                raise ValueError(k + ' must be true or false')
        elif k == 'review_frequency':
            if v not in ('weekly', 'monthly'):
                raise ValueError('Choose weekly or monthly reviews')
        else:
            if isinstance(v, bool) or not isinstance(v, (int,float)) or not math.isfinite(v) or v < 0:
                raise ValueError(k + ' must be a finite non-negative number')
            v = float(v)
        clean[k] = v
    ensure_schema()
    with db.get_conn() as c:
        for k,v in clean.items():
            c.execute('INSERT INTO plan_settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', (k,json.dumps(v)))
    return get_settings()


def set_account_accessible(account_id, accessible):
    ensure_schema()
    if db.get_account(account_id) is None:
        raise ValueError('Account not found')
    with db.get_conn() as c:
        c.execute('INSERT INTO plan_liquidity VALUES (?,?) ON CONFLICT(account_id) DO UPDATE SET accessible=excluded.accessible', (account_id,int(accessible)))


def _validate_expense(name, amount, currency, due_date):
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 200 or isinstance(amount, bool) or not isinstance(amount, (int,float)) or not math.isfinite(amount) or amount <= 0:
        raise ValueError('Enter a name and a positive amount')
    if not isinstance(due_date,str):
        raise ValueError('Choose an expected date in YYYY-MM-DD format')
    normalized_date = date.fromisoformat(due_date).isoformat()
    if currency not in ('USD','ILS','EUR','GBP'):
        raise ValueError('Unsupported currency')
    return normalized_date


def _validate_person(person_id):
    if person_id is not None and person_id not in {p['id'] for p in db.list_people()}:
        raise ValueError('Person not found')


def set_weekly_categories(categories, person_id=None):
    _validate_person(person_id)
    if not isinstance(categories, list) or any(not isinstance(k,str) for k in categories):
        raise ValueError('Choose category budgets for weekly guidance')
    allowed = {b['category'] for b in db.get_budgets(person_id)}
    if set(categories) - allowed:
        raise ValueError('Weekly categories must have a monthly budget in this view')
    ensure_schema()
    scope = 'household' if person_id is None else str(person_id)
    with db.get_conn() as c:
        c.execute('UPDATE plan_weekly_categories SET selected=0 WHERE scope=?', (scope,))
        for category in set(categories):
            c.execute('INSERT INTO plan_weekly_categories VALUES (?,?,1) ON CONFLICT(scope,category) DO UPDATE SET selected=1', (scope,category))


def add_expense(name, amount, currency, due_date, budgeted=False, person_id=None):
    due_date = _validate_expense(name,amount,currency,due_date)
    _validate_person(person_id)
    if not isinstance(budgeted,bool):
        raise ValueError('Budgeted must be true or false')
    ensure_schema()
    with db.get_conn() as c:
        cur = c.execute('INSERT INTO plan_expenses(name,amount,currency,due_date,budgeted) VALUES (?,?,?,?,?)',
            (name.strip(),amount,currency,due_date,int(budgeted)))
        expense_id = cur.lastrowid
        c.execute('INSERT INTO plan_expense_metadata(expense_id,person_id,updated_at) VALUES (?,?,?)',
                  (expense_id,person_id,datetime.now(timezone.utc).isoformat()))
        return expense_id


def _expense(c, expense_id, person_id=None):
    row = c.execute("""SELECT e.*,m.person_id,COALESCE(m.status,CASE WHEN e.active=1 THEN 'planned' ELSE 'cancelled' END) AS status,
        m.linked_transaction_id,m.updated_at FROM plan_expenses e LEFT JOIN plan_expense_metadata m ON m.expense_id=e.id WHERE e.id=?""", (expense_id,)).fetchone()
    if row is None or (person_id is not None and row['person_id'] not in (None,person_id)):
        raise ValueError('Planned expense not found in this view')
    return dict(row)


def update_expense(expense_id, values, person_id=None):
    if not values or set(values) - {'name','amount','currency','due_date','budgeted'}:
        raise ValueError('Choose valid expense details to update')
    ensure_schema()
    with db.get_conn() as c:
        c.execute('BEGIN IMMEDIATE')
        row = _expense(c,expense_id,person_id)
        if row['status'] != 'planned':
            raise ValueError('Only planned expenses can be edited')
        updated = {**row,**values}
        updated['due_date'] = _validate_expense(updated['name'],updated['amount'],updated['currency'],updated['due_date'])
        if not isinstance(updated['budgeted'], (bool,int)) or updated['budgeted'] not in (0,1):
            raise ValueError('Budgeted must be true or false')
        c.execute('UPDATE plan_expenses SET name=?,amount=?,currency=?,due_date=?,budgeted=? WHERE id=?',
            (updated['name'].strip(),updated['amount'],updated['currency'],updated['due_date'],int(updated['budgeted']),expense_id))
        c.execute("INSERT INTO plan_expense_metadata(expense_id,person_id,updated_at) VALUES (?,?,?) ON CONFLICT(expense_id) DO UPDATE SET updated_at=excluded.updated_at",
                  (expense_id,row['person_id'],datetime.now(timezone.utc).isoformat()))


def _valid_match(expense, transaction, person_id=None):
    return (transaction is not None and transaction.get('included',True) and transaction.get('state') != 'pending'
        and transaction.get('classification') not in ('transfer','card_payment') and transaction['amount'] < 0
        and transaction['currency'] == expense['currency'] and math.isclose(-transaction['amount'],expense['amount'],abs_tol=.005)
        and (expense['person_id'] is None or transaction['person_id'] == expense['person_id'])
        and (person_id is None or transaction['person_id'] == person_id))


def transition_expense(expense_id, status, transaction_id=None, person_id=None):
    if status not in ('completed','cancelled') or (status == 'cancelled' and transaction_id is not None):
        raise ValueError('Choose complete or cancel; only completion can match a transaction')
    ensure_schema()
    with db.get_conn() as c:
        c.execute('BEGIN IMMEDIATE')
        row = _expense(c,expense_id,person_id)
        if row['status'] != 'planned':
            raise ValueError('This expense is already completed or cancelled')
        if transaction_id is not None:
            transaction = next((t for t in db.get_effective_transactions(person_id) if t['id'] == transaction_id), None)
            if not _valid_match(row,transaction,person_id):
                raise ValueError('Choose an included posted expense in this view with the same amount and currency')
            if c.execute('SELECT 1 FROM plan_expense_metadata WHERE linked_transaction_id=?', (transaction_id,)).fetchone():
                raise ValueError('That transaction is already matched to a planned expense')
        c.execute('UPDATE plan_expenses SET active=0 WHERE id=?', (expense_id,))
        c.execute('''INSERT INTO plan_expense_metadata(expense_id,person_id,status,linked_transaction_id,updated_at) VALUES (?,?,?,?,?)
            ON CONFLICT(expense_id) DO UPDATE SET status=excluded.status,linked_transaction_id=excluded.linked_transaction_id,updated_at=excluded.updated_at''',
            (expense_id,row['person_id'],status,transaction_id,datetime.now(timezone.utc).isoformat()))


def archive_expense(expense_id):
    transition_expense(expense_id,'cancelled')


def list_classifications(person_id=None):
    ensure_schema()
    with db.get_conn() as c:
        q = 'SELECT p.transaction_id,p.classification FROM plan_classifications p JOIN transactions t ON t.id=p.transaction_id'
        return [dict(r) for r in c.execute(q + (' WHERE t.person_id=?' if person_id is not None else ''), (() if person_id is None else (person_id,)))]


def set_classification(transaction_id, classification):
    if classification not in CLASSIFICATIONS:
        raise ValueError('Unknown classification')
    ensure_schema()
    with db.get_conn() as c:
        if c.execute('SELECT 1 FROM transactions WHERE id=?',(transaction_id,)).fetchone() is None:
            raise ValueError('Transaction not found')
        c.execute('INSERT INTO plan_classifications VALUES (?,?) ON CONFLICT(transaction_id) DO UPDATE SET classification=excluded.classification', (transaction_id,classification))


def record_action(action_id, mode, as_of=None):
    if mode not in ('dismiss','snooze'):
        raise ValueError('Choose dismiss or snooze')
    if len(action_id) > 200:
        raise ValueError('Invalid action')
    today = as_of or date.today()
    until = None if mode == 'dismiss' else (today + timedelta(days=7)).isoformat()
    ensure_schema()
    with db.get_conn() as c:
        c.execute('INSERT INTO plan_actions VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET mode=excluded.mode,until_date=excluded.until_date', (action_id,mode,until))


def _usd(amount, currency, on):
    if currency == 'USD':
        return float(amount)
    rate = fx.get_rate(on, 'USD', currency)
    return float(amount) / rate if rate and rate > 0 else None


def _spend(rows):
    return analytics.signed_totals(rows)[1]


def _weekly(rows, budgets, today, factor, parents, missing_rows=()):
    first = today.replace(day=1)
    last = today.replace(day=calendar.monthrange(today.year,today.month)[1])
    start = max(first,today-timedelta(days=today.weekday()))
    end = min(last,today+timedelta(days=6-today.weekday()))
    result = []
    for b in budgets:
        cap = _usd(b['amount'],b.get('currency','USD'),today.isoformat())
        if cap is None:
            continue
        category = b['category']
        relevant = [r for r in rows if r.get('category') == category or parents.get(r.get('category')) == category]
        missing = [r for r in missing_rows if r.get('category') == category or parents.get(r.get('category')) == category]
        week_incomplete = any(start.isoformat() <= r['date'] <= min(today,end).isoformat() for r in missing)
        spent = _spend([r for r in relevant if start.isoformat() <= r['date'] <= min(today,end).isoformat()])
        allowance = cap*(end-start).days/last.day + cap/last.day
        remaining_month = max(0,cap-_spend(relevant))
        days_left = max(1,(last-today).days+1)
        result.append(dict(category=category,monthly_budget=round(cap*factor,2),week_start=start.isoformat(),week_end=end.isoformat(),
            allowance=round(allowance*factor,2),spent=None if week_incomplete else round(spent*factor,2),
            remaining=None if week_incomplete else round((allowance-spent)*factor,2),
            remaining_month=None if missing else round(remaining_month*factor,2),days_in_week=(end-start).days+1,days_in_month=last.day,
            remaining_day_guidance=None if missing else round(remaining_month/days_left*factor,2),missing_rates=len(missing)))
    return result


def plan_rows(raw):
    """Convert included effective rows once and preserve unresolved FX coverage."""
    rows, missing = [], []
    for row in raw:
        if not row.get('included', True):
            continue
        base = row.get('amount_base')
        if base is None:
            base = _usd(row['amount'], row.get('currency', 'USD'), row['date'])
        if base is None:
            missing.append(row)
        else:
            rows.append({**row, 'amount': base})
    return rows, missing


def monthly_budget(person_id, on, recurring, parents):
    budgets = db.get_budgets(person_id)
    # Do not count a child budget again when its parent is already budgeted.
    budget_names = {b['category'] for b in budgets}
    budgets = [b for b in budgets if parents.get(b['category']) not in budget_names]
    cap_values = [_usd(b['amount'],b.get('currency','USD'),on) for b in budgets]
    planned = sum(v for v in cap_values if v is not None)
    missing_budgets = sum(v is None for v in cap_values)
    # Reserve recurring estimates only when not already represented by a budget.
    for r in recurring:
        cat = r.get('category','')
        if cat not in budget_names and parents.get(cat) not in budget_names:
            planned += float(r.get('monthly_cost', r.get('amount',0)) or 0)
    return planned, missing_budgets, budgets


def _recurring_dates(charge, today, through):
    """Project a reviewed charge from its next estimate, including both endpoints."""
    first = charge.get('next_expected') or charge.get('next_date')
    if not first:
        return
    anchor = date.fromisoformat(str(first)[:10])
    cadence = charge.get('cadence')
    if cadence == 'weekly':
        due = max(anchor, today + timedelta(days=(anchor - today).days % 7))
        while due <= through:
            yield due.isoformat()
            due += timedelta(days=7)
        return

    step = {'monthly': 1, 'quarterly': 3, 'yearly': 12}.get(cadence)
    if not step:
        if today <= anchor <= through:
            yield anchor.isoformat()
        return
    # Keep the original billing day after a short month, e.g. Jan 31 -> Feb 28 -> Mar 31.
    elapsed = (today.year - anchor.year) * 12 + today.month - anchor.month
    offset = max(0, elapsed // step) * step
    while True:
        years, month = divmod(anchor.month - 1 + offset, 12)
        year, month = anchor.year + years, month + 1
        due = date(year, month, min(anchor.day, calendar.monthrange(year, month)[1]))
        if due > through:
            return
        if due >= today:
            yield due.isoformat()
        offset += step


def build_plan(person_id=None, display='USD', as_of=None):
    today = as_of or date.today()
    on = today.isoformat()
    month = on[:7]
    factor = 1.0 if display == 'USD' else fx.get_rate(on,'USD',display)
    if factor is None or factor <= 0:
        raise ValueError('Set a valid display exchange rate before using this currency')
    settings = get_settings()
    assumptions = ['Balances are manually recorded or provider-reported snapshots, not transaction totals.',
        'Weekly allowances use calendar days within this month; an uneven week is not a monthly verdict.',
        'Forecasts are estimates. Investment and HSA balances are excluded from accessible cash unless you explicitly select them.']
    if person_id is not None:
        assumptions.append('Income assumptions, protected reserves and planned expenses are shared household settings; transactions, accounts and category budgets use this person view.')
    raw = db.get_effective_transactions(person_id)
    rows, missing = plan_rows(raw)
    missing_rates = len(missing)
    missing_rows = [r for r in missing if r['date'][:7] == month and r['date'] <= on]
    if missing_rates:
        assumptions.append(f'{missing_rates} transactions lack an exchange rate; spending totals are incomplete.')
    current = [r for r in rows if r['date'][:7] == month and r['date'] <= on]
    latest_transaction = max((r['date'] for r in current), default=None)
    transactions_fresh = latest_transaction is not None and (today-date.fromisoformat(latest_transaction)).days <= 7
    if latest_transaction is None:
        assumptions.append('No transactions are recorded for the current month. Forecasts need current transaction data.')
    elif not transactions_fresh:
        assumptions.append('The newest transaction is more than 7 days old. Update transactions before relying on forecasts.')
    income, actual = analytics.signed_totals(current)
    try:
        recurring, matched = recurring_review.detect(rows, person_id, month)
    except (ValueError, TypeError):
        recurring, matched = [], []
    matched_ids = {r['id'] for r in matched}
    recurring_rows = [r for r in current if r['id'] in matched_ids or r.get('classification') == 'recurring']
    one_time_rows = [r for r in current if r.get('classification') in ('planned','irregular_essential')]
    parents = db.category_parents()
    planned, missing_budgets, budgets = monthly_budget(person_id, on, recurring, parents)
    if missing_budgets:
        assumptions.append('Some budget amounts lack exchange rates; the monthly plan is incomplete.')
    obligations = []
    through = today + timedelta(days=31)
    for r in recurring:
        for due in _recurring_dates(r, today, through):
            obligations.append(dict(id=f"recurring-{r['vendor']}-{due}", name=r['vendor'],
                amount=round(float(r.get('typical_amount') or 0)*factor, 2), due_date=due, estimated=True))
    ensure_schema()
    with db.get_conn() as c:
        flags = {r['account_id']:bool(r['accessible']) for r in c.execute('SELECT * FROM plan_liquidity')}
        all_expenses = [_expense(c,r['id'],person_id) for r in c.execute('SELECT e.id FROM plan_expenses e LEFT JOIN plan_expense_metadata m ON m.expense_id=e.id WHERE (? IS NULL OR m.person_id IS NULL OR m.person_id=?) ORDER BY e.due_date,e.id',(person_id,person_id))]
        expense_rows = [e for e in all_expenses if e['status'] == 'planned']
        weekly_selected = {r['category'] for r in c.execute('SELECT category FROM plan_weekly_categories WHERE scope=? AND selected=1',('household' if person_id is None else str(person_id),))}
        actions = {r['id']:dict(r) for r in c.execute('SELECT * FROM plan_actions')}
    accounts = db.list_accounts(person_id if person_id is not None else 'all')
    latest_snapshots = {}
    for snapshot in db.get_snapshots(person_id if person_id is not None else 'all'):
        if snapshot['date'] <= on:
            latest_snapshots[snapshot['account_id']] = snapshot
    public_accounts = [{**a,'accessible':flags.get(a['id'],False),
        'recorded_at':a['updated_at'], 'balance_as_of':latest_snapshots.get(a['id'],{}).get('date'),
        'updated_at':latest_snapshots.get(a['id'],{}).get('date')} for a in accounts]
    selected = [a for a in accounts if flags.get(a['id'],False) and a['is_asset']]
    values = []
    for account in selected:
        snapshot = latest_snapshots.get(account['id'])
        values.append(_usd(snapshot['balance'], snapshot['currency'], on)
                      if snapshot and snapshot['currency'] == account.get('currency','USD') else None)
    balance_dates = [latest_snapshots.get(a['id'],{}).get('date') for a in selected]
    balance_as_of = min(balance_dates) if balance_dates and all(balance_dates) else None
    balances_fresh = balance_as_of is not None and (today-date.fromisoformat(balance_as_of)).days <= 7
    accessible = sum(values) if selected and all(v is not None for v in values) else None
    if selected and accessible is None:
        assumptions.append('An accessible account lacks an exchange rate; cash availability is unavailable.')
    if selected:
        assumptions.append('Accessible cash includes only the accounts you selected; it is not the sum of all savings or investments.')
        if not balances_fresh:
            assumptions.append('An accessible balance is undated or more than 7 days old. Update the balance and its statement date before relying on forecasts.')
    expenses, expense_history, reserved_purchases, missing_expenses = [], [], 0.0, 0
    linked_ids = {e['linked_transaction_id'] for e in all_expenses if e['linked_transaction_id'] is not None}
    for e in all_expenses:
        base = _usd(e['amount'],e['currency'],e['due_date'])
        if base is None and e['status'] == 'planned':
            missing_expenses += 1
        public = {**e,'original_amount':e['amount'],'amount':None if base is None else round(base*factor,2),'display_currency':display,
                  'match_candidates':[dict(id=t['id'],date=t['date'],description=t['description'],amount=t['amount'],currency=t['currency'],person_id=t['person_id']) for t in raw if t['id'] not in linked_ids and _valid_match(e,t,person_id)] if e['status'] == 'planned' else []}
        (expenses if e['status'] == 'planned' else expense_history).append(public)
        if e['status'] == 'planned' and e['due_date'] <= through.isoformat():
            obligations.append(dict(id='expense-'+str(e['id']),name=e['name'],amount=None if base is None else round(base*factor,2),due_date=e['due_date'],estimated=False,past_due=e['due_date'] < on))
            if not e['budgeted'] and base is not None:
                reserved_purchases += base
    obligations.sort(key=lambda r:r['due_date'])
    if missing_expenses:
        assumptions.append(f'{missing_expenses} future planned expenses lack an exchange rate; available estimates cannot reserve their cost.')
    assumptions.append('Purchases due within 31 days and overdue purchases reserve near-term cash until completed or cancelled. Later purchases stay visible and enter their forecast month. Matching links one existing posted expense without changing the ledger; completing without a match does not create spending.')
    assumptions.append('Current category budgets and planning metadata describe this plan only; they are not historical budget records.')
    money_complete = not (missing_rates or missing_budgets or missing_expenses)
    estimates_ready = money_complete and transactions_fresh and balances_fresh and accessible is not None
    available = None if accessible is None else max(0,accessible-settings['protected_cash'])
    remaining = max(0,planned-actual)
    upcoming = sum(o['amount'] for o in obligations if o['amount'] is not None)/factor
    cash_limit = None if available is None else max(0,available-upcoming)
    comfortable = None if cash_limit is None or not budgets or not estimates_ready else max(0,min(remaining-reserved_purchases,cash_limit))
    forecast = []
    if estimates_ready and settings['monthly_income'] > 0 and budgets:
        balance = accessible
        # Three full future months, no implied investment growth or liquidation.
        for offset in range(1,4):
            idx = today.year*12+today.month-1+offset
            year,mon = divmod(idx,12); mon+=1
            end = date(year,mon,calendar.monthrange(year,mon)[1]).isoformat()
            purchases = sum(_usd(e['amount'],e['currency'],e['due_date']) or 0 for e in expense_rows
                if not e['budgeted'] and (e['due_date'][:7] == end[:7] or (offset == 1 and e['due_date'][:7] < end[:7])))
            balance += settings['monthly_income']-planned-purchases
            forecast.append(dict(date=end,balance=round(balance*factor,2)))
        assumptions.append(f'Forecast assumes monthly income of {settings["monthly_income"]:.2f} USD and monthly planned spending of {planned:.2f} USD; no investment returns. The first point also deducts outstanding purchases due before that month. Forecast points are full future months, not a prediction of this month end.')
    else:
        assumptions.append('Set accessible accounts, a monthly plan and expected monthly income to see a cash-flow forecast.')
    candidate = None
    scope = 'household' if person_id is None else str(person_id)
    if not money_complete:
        candidate = dict(id=f'rates-{scope}-{month}',kind='data',title='Complete the currency picture',body='Some transactions, budgets or planned expenses need an exchange rate before the picture is complete.',action_label='Review exchange rates',href='/settings',evidence=[f'{missing_rates} transactions, {missing_budgets} budgets and {missing_expenses} future expenses lack exchange rates'])
    elif not selected:
        candidate = dict(id=f'cash-{scope}',kind='setup',title='Choose your accessible accounts',body='Tell us which balances can cover everyday spending. Investments and HSA accounts stay separate by default.',action_label='Choose accounts',href='/security',evidence=['No accounts selected as accessible cash'])
    elif not balances_fresh:
        candidate = dict(id=f'balance-{scope}-{balance_as_of or "missing"}',kind='refresh',title='Bring your cash picture up to date',body='An accessible balance is more than a week old or is missing a financial date. Pull its latest value or record a current balance before relying on estimates.',action_label='Update your balances',href='/sources',evidence=[f'Oldest accessible balance date: {balance_as_of or "not recorded"}'])
    elif not transactions_fresh:
        candidate = dict(id=f'coverage-{scope}-{month}-{latest_transaction or "missing"}',kind='refresh',title='Bring this month into view',body='Recent statements will make the spending estimate more useful. Import new files or check your connected sources.',action_label='Review your sources',href='/sources',evidence=[f'Latest recorded transaction this month: {latest_transaction or "none"}'])
    elif not budgets:
        candidate = dict(id=f'plan-{scope}-{month}',kind='plan',title='Give this month a little structure',body='A monthly category plan makes the weekly allowance useful. Start with the categories you want to plan.',action_label='Set a monthly plan',href='/plan',evidence=['No category budgets set for this view'])
    elif obligations:
        next_bill=obligations[0]
        # Keep existing dismissal keys: recurring IDs already include the date.
        bill_key = next_bill['id'] if next_bill['estimated'] else f"{next_bill['id']}-{next_bill['due_date']}"
        candidate=dict(id=f'obligation-{scope}-{bill_key}',kind='prepare',title='A little room for what is coming',body=f'{next_bill["name"]} is {"estimated" if next_bill["estimated"] else "planned"} for {next_bill["due_date"]}. Review it alongside your other commitments.',action_label='Review upcoming spending',href='/plan',evidence=[next_bill['due_date'], 'Inferred from recorded charges' if next_bill['estimated'] else 'Entered by you'])
    if candidate:
        previous = actions.get(candidate['id'])
        if previous and (previous['mode']=='dismiss' or previous['until_date'] >= on):
            candidate = None
    insight = None
    if current and estimates_ready:
        if one_time_rows:
            insight = dict(text='This month includes planned or irregular purchases. They remain in actual spending; recurring spending is shown separately.',evidence=[f'{len(one_time_rows)} transactions classified as planned or irregular essential'])
        elif budgets and actual <= planned:
            insight = dict(text='Recorded spending is within the monthly plan so far. Weekly spending can naturally vary.',evidence=[f'Actual {actual*factor:.2f} {display}; monthly plan {planned*factor:.2f} {display}'])
    return dict(as_of=on,month=month,currency=display,
        cash=dict(accessible=None if accessible is None else round(accessible*factor,2),protected=round(settings['protected_cash']*factor,2),available=None if available is None else round(available*factor,2),accounts_updated_at=balance_as_of,configured_accounts=len(selected)),
        month_plan=dict(income=round(income*factor,2),actual_spend=round(actual*factor,2),planned_spend=round(planned*factor,2),remaining_plan=round(remaining*factor,2),recurring_spend=round(_spend(recurring_rows)*factor,2),one_time_spend=round(_spend(one_time_rows)*factor,2)),
        weekly=_weekly(current,[b for b in budgets if b['category'] in weekly_selected],today,factor,parents,missing_rows),
        weekly_categories=[dict(category=b['category'],selected=b['category'] in weekly_selected) for b in budgets],
        obligations=obligations,worth_a_look=candidate,insight=insight,forecast=forecast,assumptions=assumptions,settings=settings,
        planned_expenses=expenses,expense_history=expense_history,accounts=public_accounts,comfortable_spending=None if comfortable is None else round(comfortable*factor,2),
        emergency=dict(target=round(settings['emergency_target']*factor,2) if settings['emergency_target'] > 0 else None,
            gap=None if accessible is None or settings['emergency_target'] <= 0 else round(max(0,settings['emergency_target']-accessible)*factor,2),
            progress_percent=None if accessible is None or settings['emergency_target'] <= 0 else round(min(100,max(0,accessible/settings['emergency_target']*100)),1),balance_as_of=balance_as_of),
        coverage=dict(transaction_count=len(current),latest_transaction=latest_transaction,missing_rates=missing_rates,
            missing_budget_rates=missing_budgets,missing_expense_rates=missing_expenses,
            transactions_fresh=transactions_fresh,balances_fresh=balances_fresh),
        scenarios=[dict(name=name,monthly_income=round(value*factor,2),monthly_change=round((value-planned)*factor,2)) for name,value in [('Scenario one',settings['scenario_income_1']),('Scenario two',settings['scenario_income_2'])] if value > 0] if estimates_ready and (settings['scenario_income_1'] or settings['scenario_income_2']) else [])
