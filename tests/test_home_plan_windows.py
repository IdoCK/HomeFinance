"""Home and Plan regressions against a temporary, synthetic ledger."""
from datetime import date

import pytest

from backend.api import home
from modules import database as db, planning, recurring


@pytest.fixture
def owners(tmp_path, monkeypatch):
    class MarchEnd(date):
        @classmethod
        def today(cls):
            return cls(2026, 3, 31)

    monkeypatch.setattr(home, 'date', MarchEnd)
    monkeypatch.setattr(db, 'DB_PATH', tmp_path / 'windows.db')
    db.init_db()
    return db.list_people()


def record(owner, *dates, amount=-100, included=1):
    db.add_transactions(owner['id'], [
        dict(date=day, description='Weekly studio', category='Fitness',
             amount=amount, source='bank', included=included) for day in dates])


def test_matched_spend_preserves_full_month_and_matches_category_changes(owners):
    record(owners[0], '2026-02-28', amount=-40)
    record(owners[0], '2026-03-28', '2026-03-31')
    data = home.monthly_home(month='2026-03', compact=True)
    comparison = data['comparison']
    assert data['summary']['spend'] == 200
    assert comparison['through_day'] == 28
    assert comparison['current_spend'] == 100
    assert comparison['current_spend'] - comparison['spend'] == sum(c['change'] for c in data['changes']) == 60
    assert home.monthly_home(month='2026-02')['comparison']['current_spend'] == 40


def test_no_matched_activity_is_not_zero_spending(owners):
    record(owners[0], '2026-02-28', '2026-03-31')
    data = home.monthly_home(month='2026-03')
    assert data['comparison']['current_spend'] is None
    assert data['changes'] == []


def test_coverage_uses_included_rows_per_owner_and_keeps_personal_scope(owners):
    a, b = owners
    record(a, '2026-03-01', '2026-03-24')
    record(b, '2026-03-31', included=0)
    coverage = home.monthly_home(month='2026-03')['coverage']
    assert coverage['complete'] is None
    assert len(coverage['hints']) == 1
    assert b['name'] in coverage['hints'][0] and 'no' in coverage['hints'][0].lower()
    assert home.monthly_home(a['id'], '2026-03')['coverage']['hints'] == []
    record(b, '2026-03-01', '2026-03-23')
    stale = home.monthly_home(month='2026-03')['coverage']['hints']
    assert len(stale) == 1
    assert b['name'] in stale[0] and '2026-03-23' in stale[0]
    record(b, '2026-03-31')
    assert home.monthly_home(month='2026-03')['coverage']['hints'] == []


def test_late_start_is_a_current_month_hint_only(owners):
    record(owners[0], '2026-02-26', '2026-03-27')
    current = home.monthly_home(owners[0]['id'], '2026-03')['coverage']
    assert len(current['hints']) == 1 and '2026-03-27' in current['hints'][0]
    assert home.monthly_home(owners[0]['id'], '2026-02')['coverage']['hints'] == []


def test_home_only_detects_recurring_once_and_respects_reviews(owners, monkeypatch):
    owner = owners[0]
    record(owner, '2026-03-03', '2026-03-10', '2026-03-17', '2026-03-24')
    charge = planning.build_plan(owner['id'], as_of=date(2026, 3, 31))['obligations'][0]
    recurring.save_review(charge['name'], 'not_recurring', owner['id'])
    detect = home.analytics.recurring_charges
    calls = []

    def count_calls(*args):
        calls.append(1)
        return detect(*args)

    monkeypatch.setattr(home.analytics, 'recurring_charges', count_calls)
    data = home.monthly_home(owner['id'], '2026-03')
    assert data['fixed'] is None
    assert data['summary']['plan'] is None
    assert data['summary']['spend'] == 400
    home.monthly_home(owner['id'], '2026-02')
    assert len(calls) == 1
    assert planning.build_plan(owner['id'], as_of=date(2026, 3, 31))['obligations'] == []


def test_weekly_reservations_reduce_cash_for_every_due_date(owners):
    owner = owners[0]
    record(owner, '2026-03-03', '2026-03-10', '2026-03-17', '2026-03-24')
    account = db.add_account(owner['id'], 'Checking', 'checking', True, 550)
    db.write_snapshot(account, '2026-03-31', 550)
    planning.set_account_accessible(account, True)
    db.set_budget(owner['id'], 'Fitness', 1200)
    plan = planning.build_plan(owner['id'], as_of=date(2026, 3, 31))
    bills = plan['obligations']
    assert [item['due_date'] for item in bills] == [
        '2026-03-31', '2026-04-07', '2026-04-14', '2026-04-21', '2026-04-28']
    assert len({item['id'] for item in bills}) == 5
    assert plan['comfortable_spending'] == 50
    assert plan['month_plan']['planned_spend'] == 1200


@pytest.mark.parametrize('cadence,first,expected', [
    ('weekly', '2026-01-28', ['2026-02-04', '2026-02-11', '2026-02-18', '2026-02-25', '2026-03-04']),
    ('monthly', '2025-12-31', ['2026-02-28']),
    ('monthly', '2026-02-01', ['2026-02-01', '2026-03-01']),
    ('quarterly', '2025-12-04', ['2026-03-04']),
    ('yearly', '2024-02-29', ['2026-02-28']),
    ('weekly', '2026-03-05', []),
])
def test_upcoming_occurrences_use_inclusive_window_and_calendar_dates(owners, monkeypatch, cadence, first, expected):
    charge = dict(vendor='Studio', typical_amount=100, cadence=cadence, next_expected=first)
    monkeypatch.setattr(recurring, 'detect', lambda *args: ([charge], []))
    plan = planning.build_plan(as_of=date(2026, 2, 1))
    assert [bill['due_date'] for bill in plan['obligations']] == expected
    assert 'comfortable spending' not in ' '.join(plan['assumptions']).lower()
