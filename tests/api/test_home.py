"""Monthly Home uses effective ledger rows without inventing coverage or plans."""
from datetime import date, timedelta

import pytest

from modules import database as db, fx, planning, intake


def add(pid, amount, on, category='Shopping', source='bank', currency='USD'):
    db.add_transactions(pid, [dict(date=on, amount=amount, description=f'{category} {amount}',
                                  category=category, source=source, currency=currency)])


def test_home_empty_and_explicit_empty_month_are_unavailable(client):
    data = client.get('/api/home', params={'month': '2020-02'}).json()
    assert data['month'] == '2020-02'
    assert data['summary'] == dict(income=None, spend=None, net=None, plan=None, remaining_plan=None, plan_variance=None)
    assert data['coverage']['status'] == 'empty'
    assert all(p['income'] is None and p['plan'] is None for p in data['series'])


def test_home_latest_month_fallback_and_no_historical_plan_fabrication(client, people):
    pid = people[0]['id']
    add(pid, 1000, '2020-02-01', 'Salary')
    add(pid, -120, '2020-02-29')
    db.set_budget(pid, 'Shopping', 500)
    data = client.get('/api/home', params={'person_id': pid}).json()
    assert data['month'] == '2020-02'
    assert data['summary']['income'] == 1000
    assert data['summary']['spend'] == 120
    assert data['summary']['plan'] is None
    assert data['coverage']['status'] == 'unverified'
    assert data['coverage']['complete'] is None  # month-edge rows prove no account completeness
    assert all(p['plan'] is None for p in data['series'])
    explicit = client.get('/api/home', params={'month': '2020-01', 'person_id': pid}).json()
    assert explicit['month'] == '2020-01'
    assert explicit['summary']['income'] is None


def test_home_signed_refunds_actual_household_attribution_and_exclusions(client, people):
    a, b = [p['id'] for p in people]
    add(a, 1000, '2020-02-10', 'Salary')
    add(a, -120, '2020-02-10', 'Food')
    add(a, 160, '2020-02-11', 'Shopping', 'credit_card')
    add(b, -30, '2020-02-10', 'Food')
    add(a, -500, '2020-02-12', 'Transfer')
    excluded = next(t for t in db.get_transactions() if t['category'] == 'Transfer')
    planning.set_classification(excluded['id'], 'card_payment')
    add(a, -90, '2020-02-13', 'Pending')
    pending = next(t for t in db.get_transactions() if t['category'] == 'Pending')
    intake.init_tables()
    with db.get_conn() as conn:
        conn.execute('INSERT INTO intake_transaction_metadata(transaction_id,filename,state) VALUES (?,?,?)',
                     (pending['id'], 'pending.csv', 'pending'))
    data = client.get('/api/home', params={'month': '2020-02'}).json()
    assert data['summary']['spend'] == -10
    assert data['summary']['income'] == 1000
    assert data['summary']['net'] == 1010
    assert {c['name']: c['spend'] for c in data['categories']} == {'Food': 150, 'Shopping': -160}
    assert data['composition'] == 'signed'
    assert {p['person_id']: p['spend'] for p in data['split']} == {a: -40, b: 30}
    assert data['coverage']['excluded_count'] == 2
    personal = client.get('/api/home', params={'person_id': a, 'month': '2020-02'}).json()
    assert personal['summary']['spend'] == -40
    assert personal['split'] is None


def test_home_missing_fx_is_month_local_and_keeps_native_drill_rows(client, people, monkeypatch):
    monkeypatch.setattr(fx, 'fetch_rate', lambda *args: None)
    pid = people[0]['id']
    add(pid, -10, '2020-01-10')
    add(pid, -100, '2020-02-10', currency='EUR')
    data = client.get('/api/home', params={'month': '2020-02'}).json()
    assert data['summary']['spend'] is None
    assert data['coverage']['missing_rates'] == 1
    assert data['categories'][0]['spend'] is None
    assert data['categories'][0]['rows'][0]['native_amount'] == -100
    january = next(p for p in data['series'] if p['month'] == '2020-01')
    assert january['spend'] == 10
    converted = client.get('/api/home', params={'month': '2020-01', 'display': 'ILS'}).json()
    assert converted['summary']['spend'] is None
    assert converted['display_rate_missing'] is True


def test_home_current_plan_is_scope_specific_and_foreign_budget_requires_rate(client, people):
    pid = people[0]['id']
    month = date.today().strftime('%Y-%m')
    add(pid, -10, month + '-01')
    db.set_budget(pid, 'Shopping', 100)
    data = client.get('/api/home', params={'person_id': pid}).json()
    assert data['month'] == month
    assert data['summary']['plan'] == 100
    assert data['summary']['remaining_plan'] == 90
    assert client.get('/api/home').json()['summary']['plan'] is None
    db.set_budget(pid, 'Food', 100, 'EUR')
    missing = client.get('/api/home', params={'person_id': pid}).json()
    assert missing['summary']['plan'] is None
    assert missing['plan_status'] == 'rate_missing'
    assert client.get('/api/home', params={'person_id': pid, 'month': '2099-01'}).json()['summary']['plan'] is None


def test_current_category_changes_use_previous_month_through_same_day(client, people):
    today = date.today()
    month = today.strftime('%Y-%m')
    prior_first = (today.replace(day=1) - __import__('datetime').timedelta(days=1)).replace(day=1)
    pid = people[0]['id']
    add(pid, -20, month + '-01', 'Food')
    add(pid, -10, prior_first.isoformat(), 'Food')
    add(pid, -5, prior_first.isoformat(), 'Travel')
    data = client.get('/api/home').json()
    assert data['comparison']['basis'] == 'same_elapsed_days'
    assert data['comparison']['through_day'] == today.day
    assert data['comparison']['spend'] == 15
    assert {c['name']: c['change'] for c in data['changes']} == {'Food': 10, 'Travel': -5}


def test_elapsed_comparison_uses_common_calendar_days_when_previous_month_is_shorter(client, people, monkeypatch):
    from backend.api import home
    class MarchEnd(date):
        @classmethod
        def today(cls):
            return cls(2026, 3, 31)
    monkeypatch.setattr(home, 'date', MarchEnd)
    pid = people[0]['id']
    for on, amount in [('2026-02-28', -10), ('2026-03-28', -20), ('2026-03-31', -100)]:
        add(pid, amount, on, 'Food')
    data = client.get('/api/home', params={'month': '2026-03'}).json()
    assert data['summary']['spend'] == 120  # full selected month's actuals are untouched
    assert data['comparison']['through_day'] == 28
    assert data['changes'] == [{'id': 'Food', 'name': 'Food', 'change': 10}]


def test_current_home_category_plan_does_not_double_count_parent_and_child_caps(client, people):
    pid = people[0]['id']
    db.upsert_category('Food', '', None)
    db.upsert_category('Groceries', '', 'Food')
    db.set_budget(pid, 'Food', 500)
    db.set_budget(pid, 'Groceries', 200)
    data = client.get('/api/home', params={'person_id': pid, 'month': date.today().strftime('%Y-%m')}).json()
    assert data['summary']['plan'] == 500


def test_current_home_reuses_plan_with_uncovered_recurring_and_separate_purchase_reservations(client, people, monkeypatch):
    def no_network(*args):
        raise AssertionError('Home planning reads must use cached exchange rates only')
    monkeypatch.setattr(fx, 'fetch_rate', no_network)
    pid = people[0]['id']
    today = date.today()
    db.upsert_category('Food', '', None)
    db.upsert_category('Groceries', '', 'Food')
    db.set_budget(pid, 'Food', 100)
    db.set_budget(pid, 'Groceries', 70)
    db.add_transactions(pid, [dict(date=(today-timedelta(days=30*i)).isoformat(),
        description='NETFLIX.COM', amount=-20, currency='USD', category='Subscriptions', source='card') for i in range(4)])
    planning.add_expense('Separate purchase', 50, 'USD', today.isoformat(), person_id=pid)
    planning.add_expense('Covered purchase', 40, 'USD', today.isoformat(), budgeted=True, person_id=pid)
    expected = client.get('/api/planning', params={'person_id':pid}).json()
    data = client.get('/api/home', params={'person_id':pid, 'month':today.strftime('%Y-%m')}).json()
    assert expected['month_plan']['planned_spend'] == 120  # parent cap100 + uncovered subscription20
    assert data['summary']['plan'] == expected['month_plan']['planned_spend']
    assert data['summary']['remaining_plan'] == expected['month_plan']['remaining_plan']
    assert len(expected['planned_expenses']) == 2
    assert 'separate purchase reservations' in data['plan_note'].lower()
    historical = client.get('/api/home', params={'person_id':pid, 'month':'2020-01'}).json()
    assert historical['summary']['plan'] is None


def test_home_reuses_clamped_plan_remainder_but_preserves_signed_variance(client, people):
    pid = people[0]['id']
    db.set_budget(pid, 'Shopping', 100)
    add(pid, -130, date.today().isoformat())
    expected = client.get('/api/planning', params={'person_id':pid}).json()['month_plan']
    data = client.get('/api/home', params={'person_id':pid}).json()['summary']
    assert data['remaining_plan'] == expected['remaining_plan'] == 0
    assert data['plan_variance'] == -30


@pytest.mark.parametrize('month', ['2020-13', 'hello', '2020-1'])
def test_home_validates_month(client, month):
    assert client.get('/api/home', params={'month': month}).status_code == 422


def test_category_history_keeps_scope_signs_cutoffs_and_missing_rates(client, people, monkeypatch):
    from backend.api import home

    class MarchEnd(date):
        @classmethod
        def today(cls):
            return cls(2026, 3, 31)

    monkeypatch.setattr(home, 'date', MarchEnd)
    monkeypatch.setattr(fx, 'fetch_rate', lambda *args: None)
    a, b = [p['id'] for p in people]
    add(a, -50, '2024-01-02', 'Food')
    add(a, 10, '2024-01-15', 'Food', 'credit_card')
    add(a, -30, '2024-01-30', 'Food')
    add(b, -25, '2024-01-02', 'Food')
    add(a, -25, '2024-02-02', 'Food')
    add(a, -10, '2024-02-03', 'Food', currency='EUR')
    add(a, 50, '2026-03-31', 'Salary')
    history = client.get('/api/home/category-history', params={'person_id': a}).json()
    assert history['2024-01']['full'] == {'Food': 70}
    assert history['2024-01']['through']['28'] == {'Food': 40}
    assert history['2024-02']['full'] is None
    assert history['2026-03']['through']['28'] is None
    assert history['2026-03']['full'] == {}
    assert client.get('/api/home/category-history').json()['2024-01']['full'] == {'Food': 95}
