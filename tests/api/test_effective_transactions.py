import json
from datetime import date

import pytest

from modules import database as db, planning, intake


def row(amount, description='Store', on=None):
    return dict(date=on or date.today().isoformat(), description=description, amount=amount,
                currency='USD', category='Shopping' if amount < 0 else 'Income', source='bank')


def test_effective_read_defaults_without_sidecar_tables_and_preserves_raw(client, people):
    db.add_transactions(people[0]['id'], [row(-20)])
    raw = db.get_transactions()
    effective = db.get_effective_transactions()
    assert effective[0]['state'] == 'posted'
    assert effective[0]['classification'] == 'auto'
    assert effective[0]['included'] == raw[0]['included']
    assert db.get_transactions() == raw


@pytest.mark.parametrize('classification', ['card_payment', 'transfer'])
def test_metadata_exclusions_are_consistent_across_home_and_legacy_analytics(client, people, classification):
    pid = people[0]['id']
    db.add_transactions(pid, [row(-100, 'Payment'), row(1000, 'Salary')])
    payment = next(t for t in db.get_transactions() if t['amount'] < 0)
    planning.set_classification(payment['id'], classification)
    raw = db.get_transactions()
    db.set_budget(pid, 'Shopping', 500)
    today = date.today()
    params = {'person_id': pid}
    assert client.get('/api/planning', params=params).json()['month_plan']['actual_spend'] == 0
    assert client.get('/api/overview', params=params).json()['spend'] == 0
    assert client.get('/api/budgets', params=params).json()[0]['spent'] == 0
    assert client.get('/api/budgets/summary', params=params).json()['total_spent'] == 0
    assert client.get('/api/analysis/category-trend', params=params).json()['series'] == []
    assert client.get('/api/analysis/drill', params=params).json()['items'] == []
    assert client.get('/api/analysis/drill', params={**params, 'level': 'rows', 'cat': 'Shopping', 'vendor': 'payment'}).json()['rows'] == []
    growth = client.get('/api/networth/growth', params=params).json()
    assert growth['monthly_expenses'] == 0
    projection = client.get('/api/networth/projection', params=params).json()
    assert projection['monthly_savings'] == 1000
    insights = json.loads(client.get('/api/insights/preview', params=params).json()['payload'])
    assert insights[0]['spending_by_category'] == {}
    client.post('/api/goals', json={'person_id': pid, 'name': 'Reserve', 'target_amount': 1000})
    goal = client.get('/api/goals', params=params).json()[0]
    next_month = today.month + 1
    assert goal['projected_completion'] == date(today.year + (next_month > 12), (next_month-1) % 12 + 1, 1).isoformat()
    assert db.get_transactions() == raw
    visible = client.get('/api/transactions', params=params).json()[0]
    assert visible['classification'] in (classification, 'auto')
    visible_payment = next(t for t in client.get('/api/transactions', params=params).json() if t['id'] == payment['id'])
    assert visible_payment['included'] == raw[0]['included'] == 1
    assert visible_payment['classification'] == classification


def test_pending_rows_stay_out_of_analytics_after_user_inclusion_toggle(client, people):
    pid = people[0]['id']
    db.add_transactions(pid, [row(-100, 'Pending'), row(-20, 'Posted')])
    pending = next(t for t in db.get_transactions() if t['description'] == 'Pending')
    intake.init_tables()
    with db.get_conn() as conn:
        conn.execute("INSERT INTO intake_transaction_metadata(transaction_id,filename,state) VALUES (?,?,?)",
                     (pending['id'], 'pending.csv', 'pending'))
    response = client.patch(f"/api/transactions/{pending['id']}?display=USD", json={'included': True})
    assert response.status_code == 200
    assert response.json()['included'] == 1
    assert response.json()['state'] == 'pending'
    assert client.get('/api/overview').json()['spend'] == 20
    assert client.get('/api/planning').json()['month_plan']['actual_spend'] == 20
    assert db.get_transactions()[0]['included'] == 1
    assert next(t for t in db.get_effective_transactions() if t['id'] == pending['id'])['included'] == 0


@pytest.mark.parametrize('classification', ['planned', 'discretionary', 'irregular_essential'])
def test_explicit_nonrecurring_classification_disables_legacy_inference(client, people, classification):
    pid = people[0]['id']
    db.add_transactions(pid, [row(-100, 'SUBSCRIPTION', f'2026-{month:02d}-10') for month in range(1, 7)])
    for transaction in db.get_transactions():
        planning.set_classification(transaction['id'], classification)
    assert client.get('/api/recurring').json()['charges'] == []
    assert client.get('/api/networth/growth').json()['monthly_committed'] == 0
