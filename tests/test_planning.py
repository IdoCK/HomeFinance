from datetime import date
import pytest
from modules import database as db


@pytest.fixture()
def store(tmp_path, monkeypatch):
    class FixedDate(date):
        @classmethod
        def today(cls):
            return cls(2026, 11, 2)
    monkeypatch.setattr(db, 'DB_PATH', tmp_path / 'planning.db')
    monkeypatch.setattr(db, 'date', FixedDate)
    db.init_db()
    return db.list_people()[0]['id']


def test_planning_empty_does_not_invent_accessible_cash(store):
    from modules import planning
    data = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert data['cash']['accessible'] is None
    assert data['comfortable_spending'] is None
    assert data['forecast'] == []
    assert data['month_plan']['actual_spend'] == 0


def test_weekly_clips_calendar_week_and_keeps_uneven_spending_neutral(store):
    from modules import planning
    db.set_budget(store, 'Groceries', 310, 'USD')
    planning.set_weekly_categories(['Groceries'], store)
    db.add_transactions(store, [dict(date='2026-05-01',description='Store',amount=-40,
        category='Groceries',source='card')])
    result = planning.build_plan(store, as_of=date(2026, 5, 2))
    week = result['weekly'][0]
    assert week['week_start'] == '2026-05-01'
    assert week['week_end'] == '2026-05-03'
    assert week['allowance'] == 30
    assert week['spent'] == 40
    assert week['remaining_month'] == 270
    assert 'overspent' not in str(result).lower()


def test_accessible_cash_excludes_hsa_and_protects_reserve(store):
    from modules import planning
    checking = db.add_account(store, 'Checking', 'checking', True, 5000)
    db.add_account(store, 'HSA', 'hsa', True, 10000)
    planning.set_account_accessible(checking, True)
    db.set_budget(store, 'Groceries', 400, 'USD')
    planning.update_settings({'protected_cash': 2000, 'monthly_income': 4000})
    db.add_transactions(store, [dict(date='2026-11-01', description='Groceries', amount=-50,
        category='Groceries', source='card')])
    data = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert data['cash']['accessible'] == 5000
    assert data['cash']['available'] == 3000
    assert data['forecast']
    assert any('income' in x.lower() for x in data['assumptions'])


def test_transfer_override_changes_derived_plan_without_rewriting_ledger(store):
    from modules import planning
    db.add_transactions(store, [dict(date='2026-11-01',description='Payment',amount=-100,
        category='Shopping',source='bank')])
    before = db.get_transactions(store)
    planning.set_classification(before[0]['id'], 'card_payment')
    data = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert data['month_plan']['actual_spend'] == 0
    assert db.get_transactions(store) == before


def test_planning_refund_and_planned_purchase_stay_in_actual(store):
    from modules import planning
    db.add_transactions(store, [dict(date='2026-11-01',description='Laptop',amount=-1000,
        category='Shopping',source='card'), dict(date='2026-11-02',description='Refund',amount=100,
        category='Shopping',source='card')])
    row = next(t for t in db.get_transactions(store) if t['amount'] < 0)
    planning.set_classification(row['id'], 'planned')
    data = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert data['month_plan']['actual_spend'] == 900
    assert data['month_plan']['one_time_spend'] == 1000


def test_action_dismissal_persists_and_invalid_settings_rejected(store):
    from modules import planning
    data = planning.build_plan(store, as_of=date(2026, 11, 2))
    action = data['worth_a_look']
    assert action is not None
    planning.record_action(action['id'], 'dismiss', as_of=date(2026, 11, 2))
    assert planning.build_plan(store, as_of=date(2026, 11, 2))['worth_a_look'] is None
    with pytest.raises(ValueError):
        planning.update_settings({'protected_cash': -10})


def test_unknown_fx_is_not_counted_as_dollars(store):
    from modules import planning
    account = db.add_account(store, 'EUR cash', 'checking', True, 500, 'EUR')
    planning.set_account_accessible(account, True)
    data = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert data['cash']['accessible'] is None
    assert data['comfortable_spending'] is None
    assert any('rate' in text.lower() for text in data['assumptions'])


def test_refund_only_category_reduces_actual_spending_and_weekly_parent(store):
    from modules import planning
    db.add_transactions(store,[dict(date='2026-11-02',description='Grocer',amount=-50,
        category='Groceries',source='credit_card'),dict(date='2026-11-02',description='Return',amount=100,
        category='Shopping',source='credit_card')])
    result=planning.build_plan(store,as_of=date(2026,11,2))
    assert result['month_plan']['actual_spend']==-50


def _covered_plan(store, snapshot='2026-11-02', transaction='2026-11-01'):
    from modules import planning
    account = db.add_account(store, 'Cash', 'checking', True, 5000)
    # Simulate a report uploaded today for an older financial date.
    with db.get_conn() as conn:
        conn.execute('UPDATE balance_snapshots SET date=? WHERE account_id=?', (snapshot, account))
    planning.set_account_accessible(account, True)
    planning.update_settings({'monthly_income': 3000, 'scenario_income_1': 2000})
    db.set_budget(store, 'Groceries', 300, 'USD')
    db.add_transactions(store, [dict(date=transaction, description='Store', amount=-50,
        category='Groceries', source='card')])
    return planning


@pytest.mark.parametrize('missing', ['expense', 'budget'])
def test_unknown_planned_fx_blocks_dependent_estimates_and_reassurance(store, missing):
    planning = _covered_plan(store)
    if missing == 'expense':
        planning.add_expense('Trip', 1000, 'EUR', '2026-12-01')
    else:
        db.set_budget(store, 'Travel', 1000, 'EUR')
    data = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert data['comfortable_spending'] is None
    assert data['forecast'] == []
    assert data['scenarios'] == []
    assert data['insight'] is None
    assert any('rate' in text.lower() and missing in text.lower() for text in data['assumptions'])


@pytest.mark.parametrize('classification', ['discretionary', 'planned', 'irregular_essential'])
def test_explicit_nonrecurring_override_prevents_inferred_reservations(store, classification):
    from modules import planning
    rows = [dict(date=f'2026-{month:02d}-10', description='SUBSCRIPTION', amount=-100,
        category='Subscriptions', source='card') for month in range(6, 11)]
    db.add_transactions(store, rows)
    for row in db.get_transactions(store):
        planning.set_classification(row['id'], classification)
    data = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert data['month_plan']['planned_spend'] == 0
    assert data['obligations'] == []


@pytest.mark.parametrize('snapshot,transaction,reason', [
    ('2026-11-02', '2026-10-31', 'current month'),
    ('2026-11-01', '2026-11-01', 'old')])
def test_stale_or_missing_month_coverage_does_not_offer_confident_comfort(store, snapshot, transaction, reason):
    planning = _covered_plan(store, snapshot=snapshot, transaction=transaction)
    as_of = date(2026, 11, 10) if reason == 'old' else date(2026, 11, 2)
    data = planning.build_plan(store, as_of=as_of)
    assert data['comfortable_spending'] is None
    assert data['forecast'] == []
    assert data['insight'] is None
    assert any(reason in text.lower() for text in data['assumptions'])


def test_balance_financial_date_controls_freshness_not_upload_time(store):
    planning = _covered_plan(store, snapshot='2026-10-01')
    data = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert data['cash']['accounts_updated_at'] == '2026-10-01'
    assert data['comfortable_spending'] is None
    assert data['forecast'] == []
    assert any('balance' in text.lower() and 'old' in text.lower() for text in data['assumptions'])
    assert data['worth_a_look']['kind'] == 'refresh'
    assert data['worth_a_look']['href'] == '/sources'


def test_unknown_transaction_fx_suppresses_within_plan_insight(store):
    planning = _covered_plan(store)
    db.add_transactions(store, [dict(date='2026-11-01', description='Unknown', amount=-500,
        currency='EUR', category='Travel', source='card')])
    data = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert data['insight'] is None


def test_person_view_explains_household_settings_and_planned_expenses(store):
    planning = _covered_plan(store)
    planning.add_expense('Shared trip', 50, 'USD', '2026-11-03')
    data = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert any('household' in text.lower() and 'shared' in text.lower() for text in data['assumptions'])


def test_weekly_categories_are_explicit_scoped_and_do_not_change_monthly_actuals(store):
    from modules import planning
    db.set_budget(store, 'Groceries', 300, 'USD')
    db.set_budget(store, 'Rent', 1500, 'USD')
    assert planning.build_plan(store, as_of=date(2026, 11, 2))['weekly'] == []
    planning.set_weekly_categories(['Groceries'], store)
    result = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert [r['category'] for r in result['weekly']] == ['Groceries']
    assert result['month_plan']['planned_spend'] == 1800
    assert planning.build_plan(as_of=date(2026, 11, 2))['weekly'] == []
    with pytest.raises(ValueError):
        planning.set_weekly_categories(['Missing budget'], store)


def test_expense_lifecycle_releases_reservations_without_rewriting_ledger(store):
    planning = _covered_plan(store)
    expense = planning.add_expense('Repair', 100, 'USD', '2026-11-03', person_id=store)
    before = db.get_transactions(store)
    initial = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert initial['comfortable_spending'] == 150
    planning.update_expense(expense, {'amount': 80}, person_id=store)
    assert planning.build_plan(store, as_of=date(2026, 11, 2))['comfortable_spending'] == 170
    planning.transition_expense(expense, 'completed', person_id=store)
    result = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert result['comfortable_spending'] == 250
    assert result['planned_expenses'] == []
    assert result['expense_history'][0]['status'] == 'completed'
    assert db.get_transactions(store) == before
    with pytest.raises(ValueError):
        planning.update_expense(expense, {'amount': 40}, person_id=store)
    second = planning.add_expense('Trip', 30, 'USD', '2026-11-03')
    planning.archive_expense(second)
    assert planning.build_plan(store, as_of=date(2026, 11, 2))['expense_history'][-1]['status'] == 'cancelled'


def test_purchase_match_validates_record_scope_currency_and_duplicate_spend(store):
    from modules import planning
    other = db.list_people()[1]['id']
    db.add_transactions(store, [dict(date='2026-11-01', description='Appliance', amount=-100, category='Shopping', source='card')])
    db.add_transactions(other, [dict(date='2026-11-01', description='Other appliance', amount=-100, category='Shopping', source='card')])
    row = db.get_transactions(store)[0]
    other_row = db.get_transactions(other)[0]
    expense = planning.add_expense('Appliance', 100, 'USD', '2026-11-03', person_id=store)
    before = db.get_transactions()
    for bad in [99999, other_row['id']]:
        with pytest.raises(ValueError):
            planning.transition_expense(expense, 'completed', transaction_id=bad, person_id=store)
    planning.update_expense(expense, {'currency': 'ILS'}, person_id=store)
    with pytest.raises(ValueError):
        planning.transition_expense(expense, 'completed', transaction_id=row['id'], person_id=store)
    planning.update_expense(expense, {'currency': 'USD'}, person_id=store)
    planning.transition_expense(expense, 'completed', transaction_id=row['id'], person_id=store)
    second = planning.add_expense('Same purchase', 100, 'USD', '2026-11-03', person_id=store)
    with pytest.raises(ValueError):
        planning.transition_expense(second, 'completed', transaction_id=row['id'], person_id=store)
    result = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert result['month_plan']['actual_spend'] == 100
    assert result['expense_history'][0]['linked_transaction_id'] == row['id']
    assert planning.build_plan(other, as_of=date(2026, 11, 2))['planned_expenses'] == []
    assert db.get_transactions() == before


@pytest.mark.parametrize('excluded', ['transfer', 'pending', 'refund'])
def test_match_rejects_non_spending_rows(store, excluded):
    from modules import planning
    db.add_transactions(store, [dict(date='2026-11-01', description='Record', amount=100 if excluded == 'refund' else -100, category='Shopping', source='card')])
    row = db.get_transactions(store)[0]
    if excluded == 'transfer':
        planning.set_classification(row['id'], 'transfer')
    elif excluded == 'pending':
        from modules import intake
        intake.init_tables()
        with db.get_conn() as conn:
            conn.execute("INSERT INTO intake_transaction_metadata(transaction_id,state,filename) VALUES (?,?,?)", (row['id'], 'pending', 'test.csv'))
    expense = planning.add_expense('Purchase', 100, 'USD', '2026-11-03')
    with pytest.raises(ValueError):
        planning.transition_expense(expense, 'completed', transaction_id=row['id'])


def test_emergency_target_is_dated_and_scenarios_skip_unentered_income(store):
    planning = _covered_plan(store)
    planning.update_settings({'emergency_target': 8000})
    result = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert result['emergency']['target'] == 8000
    assert result['emergency']['gap'] == 3000
    assert result['emergency']['progress_percent'] == 62.5
    assert result['emergency']['balance_as_of'] == '2026-11-02'
    assert len(result['scenarios']) == 1
    assert result['scenarios'][0]['monthly_income'] == 2000


def test_past_due_purchase_remains_reserved_and_budgeted_cost_is_not_reserved_twice(store):
    planning = _covered_plan(store)
    expense = planning.add_expense('Repair', 100, 'USD', '2026-11-01', budgeted=True)
    result = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert result['comfortable_spending'] == 250
    assert result['obligations'][0]['past_due'] is True
    planning.update_expense(expense, {'budgeted':False})
    assert planning.build_plan(store, as_of=date(2026, 11, 2))['comfortable_spending'] == 150


def test_match_rejects_different_amount_and_does_not_release_reservation(store):
    planning = _covered_plan(store)
    row = db.get_transactions(store)[0]
    expense = planning.add_expense('Repair', 100, 'USD', '2026-11-03')
    with pytest.raises(ValueError):
        planning.transition_expense(expense, 'completed', transaction_id=row['id'])
    result = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert result['comfortable_spending'] == 150
    assert result['planned_expenses'][0]['match_candidates'] == []


def test_forecast_carries_uncompleted_overdue_and_current_month_purchases_once(store):
    planning = _covered_plan(store)
    planning.add_expense('Overdue repair', 100, 'USD', '2026-11-01')
    planning.add_expense('Near term trip', 200, 'USD', '2026-11-15')
    result = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert result['forecast'][0]['balance'] == 7400
    assert result['forecast'][1]['balance'] == 10100


@pytest.mark.parametrize('unknown_date,expected_week_spend,expected_week_remaining', [
    ('2026-11-02', None, None),
    ('2026-11-01', 50, 20),
])
def test_weekly_missing_fx_suppresses_only_dependent_category_periods(store, unknown_date, expected_week_spend, expected_week_remaining):
    from modules import planning
    db.set_budget(store, 'Groceries', 300, 'USD')
    db.set_budget(store, 'Travel', 150, 'USD')
    planning.set_weekly_categories(['Groceries', 'Travel'], store)
    db.add_transactions(store, [
        dict(date='2026-11-02', description='Grocer', amount=-50, currency='USD', category='Groceries', source='card'),
        dict(date=unknown_date, description='Unknown rate', amount=-500, currency='EUR', category='Groceries', source='card'),
        dict(date='2026-11-02', description='Bus', amount=-20, currency='USD', category='Travel', source='card'),
    ])
    result = planning.build_plan(store, as_of=date(2026, 11, 2))
    weekly = {r['category']:r for r in result['weekly']}
    affected = weekly['Groceries']
    assert result['coverage']['missing_rates'] == 1
    assert affected['allowance'] == 70  # The configured budget is known.
    assert affected['spent'] == expected_week_spend
    assert affected['remaining'] == expected_week_remaining
    assert affected['remaining_month'] is None
    assert affected['remaining_day_guidance'] is None
    assert weekly['Travel']['remaining'] == 15
    assert weekly['Travel']['remaining_month'] == 130


@pytest.mark.parametrize('operation', ['create', 'patch'])
def test_compact_expense_dates_normalize_before_reserving_and_forecasting(store, operation):
    planning = _covered_plan(store)
    if operation == 'create':
        expense = planning.add_expense('Repair', 100, 'USD', '20261103')
    else:
        expense = planning.add_expense('Repair', 100, 'USD', '2026-12-15')
        planning.update_expense(expense, {'due_date':'20261103'})
    result = planning.build_plan(store, as_of=date(2026, 11, 2))
    assert result['planned_expenses'][0]['due_date'] == '2026-11-03'
    assert result['obligations'][0]['due_date'] == '2026-11-03'
    assert result['comfortable_spending'] == 150
    assert result['forecast'][0]['balance'] == 7600
    with db.get_conn() as c:
        assert c.execute('SELECT due_date FROM plan_expenses WHERE id=?', (expense,)).fetchone()[0] == '2026-11-03'
