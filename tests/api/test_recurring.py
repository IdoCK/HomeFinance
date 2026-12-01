from datetime import date, timedelta


def _monthly(desc, n=4, amount=-15.99, category="Subscriptions"):
    today = date.today()
    return [
        {"date": (today - timedelta(days=30 * (n - 1 - i))).isoformat(),
         "description": desc, "amount": amount, "category": category, "source": "card"}
        for i in range(n)
    ]


def test_recurring_detects_monthly_subscription(client, people):
    from modules import database as db
    you = people[0]["id"]
    db.add_transactions(you, _monthly("NETFLIX.COM"))

    r = client.get("/api/recurring", params={"person_id": you})
    assert r.status_code == 200
    data = r.json()
    nflx = next(c for c in data["charges"] if "netflix" in c["vendor"].lower())
    assert nflx["cadence"] == "monthly"
    assert nflx["kind"] == "fixed"
    assert data["committed"]["total"] > 0


def test_recurring_collapses_via_vendor_rule(client, people):
    from modules import database as db
    you = people[0]["id"]
    db.upsert_vendor("Amazon", "amazon,amzn")
    today = date.today()
    variants = ["AMAZON.COM", "AMZN MKTP US", "AMAZON.COM", "AMZN MKTP US"]
    rows = [
        {"date": (today - timedelta(days=30 * (3 - i))).isoformat(),
         "description": d, "amount": -12.99, "category": "Shopping", "source": "card"}
        for i, d in enumerate(variants)
    ]
    db.add_transactions(you, rows)

    data = client.get("/api/recurring", params={"person_id": you}).json()
    amazon = [c for c in data["charges"] if c["vendor"] == "Amazon"]
    assert len(amazon) == 1
    assert amazon[0]["count"] == 4


def test_review_updates_estimates_by_owner_and_restores_without_editing_ledger(client, people):
    from modules import database as db
    first, second = [p["id"] for p in people]
    for owner in (first, second):
        db.add_transactions(owner, _monthly("NETFLIX.COM", amount=-20))
    rows = db.get_transactions()
    vendor = client.get('/api/recurring').json()['charges'][0]['vendor']

    def mark(status, owner=None):
        response = client.put('/api/recurring/review', json=dict(vendor=vendor, status=status, person_id=owner))
        assert response.status_code == 200

    mark('not_recurring', first)
    assert not client.get('/api/recurring', params={'person_id': first}).json()['charges']
    assert client.get('/api/recurring').json()['committed']['total'] == 20
    assert client.get('/api/overview', params={'person_id': first}).json()['committed'] == 0
    assert client.get('/api/planning', params={'person_id': first}).json()['month_plan']['planned_spend'] == 0
    mark('ended')
    assert client.get('/api/recurring').json()['committed']['total'] == 0
    assert {r['status'] for r in client.get('/api/recurring').json()['reviews']} == {'ended'}
    mark('active', first)
    assert client.get('/api/recurring').json()['committed']['total'] == 20
    assert db.get_transactions() == rows
