"""Unavailable FX must never silently become a mixed-currency or partial total."""
from datetime import date

import pytest

from modules import database as db, fx, planning


@pytest.mark.parametrize('endpoint', ['/analysis/category-trend', '/analysis/drill', '/analysis/compare', '/analysis/overlap', '/recurring', '/budgets', '/budgets/summary'])
def test_missing_display_rate_returns_explicit_unavailable(client, monkeypatch, endpoint):
    monkeypatch.setattr(fx, 'fetch_rate', lambda *args: None)
    response = client.get('/api' + endpoint, params={'display': 'ILS'})
    assert response.status_code == 422
    assert 'exchange rate' in response.json()['detail'].lower()


@pytest.mark.parametrize('endpoint', ['/analysis/category-trend', '/analysis/drill', '/analysis/compare', '/analysis/overlap', '/recurring', '/budgets', '/budgets/summary'])
def test_counted_unconverted_row_blocks_partial_totals(client, people, monkeypatch, endpoint):
    monkeypatch.setattr(fx, 'fetch_rate', lambda *args: None)
    db.add_transactions(people[0]['id'], [dict(date=date.today().isoformat(), description='Foreign purchase', amount=-100, currency='EUR', category='Food', source='bank')])
    response = client.get('/api' + endpoint)
    assert response.status_code == 422
    assert 'exchange rate' in response.json()['detail'].lower()


def test_event_net_total_uses_effective_rows_keeps_tag_count_and_scopes_people(client, people):
    a, b = [p['id'] for p in people]
    for pid, description, amount in [(a, 'Purchase', -100), (a, 'Payment', -200), (a, 'Income', 60), (b, 'Other owner', -20)]:
        db.add_transactions(pid, [dict(date='2020-02-01', description=description, amount=amount, currency='USD', category='Food', source='bank')])
    rows = db.get_transactions()
    payment = next(t for t in rows if t['description'] == 'Payment')
    planning.set_classification(payment['id'], 'card_payment')
    eid = db.create_event(None, 'Household trip', 'tagged')
    db.set_event_tags(eid, [t['id'] for t in rows])
    result = client.get('/api/events', params={'person_id': a}).json()[0]
    assert result['total'] == -40
    assert result['txn_count'] == 4
    assert result['counted_txn_count'] == 2
    assert db.event_transaction_ids(eid) == [t['id'] for t in rows]


def test_event_missing_fx_keeps_tags_but_nulls_affected_total(client, people, monkeypatch):
    monkeypatch.setattr(fx, 'fetch_rate', lambda *args: None)
    db.add_transactions(people[0]['id'], [dict(date='2020-02-01', description='Foreign', amount=-100, currency='EUR', category='Travel', source='bank')])
    eid = db.create_event(None, 'Trip', 'tagged')
    db.set_event_tags(eid, [db.get_transactions()[0]['id']])
    result = client.get('/api/events').json()[0]
    assert result['total'] is None
    assert result['rate_stale'] is True
    assert result['txn_count'] == result['counted_txn_count'] == 1


def test_analysis_filter_guards_only_the_selected_ledger_scope(client, people, monkeypatch):
    monkeypatch.setattr(fx, 'fetch_rate', lambda *args: None)
    for on, currency in [('2020-01-01', 'EUR'), ('2020-02-01', 'USD')]:
        db.add_transactions(people[0]['id'], [dict(date=on, description=on, amount=-100, currency=currency, category='Travel', source='bank')])
    for endpoint in ['/analysis/category-trend', '/analysis/drill', '/analysis/compare', '/analysis/overlap']:
        assert client.get('/api' + endpoint, params={'months': '2020-02'}).status_code == 200
        assert client.get('/api' + endpoint, params={'months': '2020-01'}).status_code == 422
