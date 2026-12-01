from datetime import date

import pytest

from modules import database as db, fx


def offline(monkeypatch):
    monkeypatch.setattr(fx, "_http_get_json", lambda url: (_ for _ in ()).throw(OSError("offline")))


def test_ils_goal_is_normalized_and_preserves_edit_values(client, people):
    fx.upsert_rate("2000-01-01", "USD", "ILS", 4)
    client.post("/api/goals", json={"name": "Reserve", "target_amount": 4000,
                                   "saved_amount": 1000, "currency": "ILS"})
    usd = client.get("/api/goals").json()[0]
    assert usd["target_amount"] == 1000
    assert usd["saved_amount"] == 250
    assert usd["original_target_amount"] == 4000
    assert usd["original_saved_amount"] == 1000
    assert usd["original_currency"] == "ILS"
    ils = client.get("/api/goals?display=ILS").json()[0]
    assert ils["target_amount"] == 4000
    assert ils["percent"] == usd["percent"] == 25


def test_goal_patch_explicit_currency_converts_to_storage(client):
    fx.upsert_rate("2000-01-01", "USD", "ILS", 4)
    client.post("/api/goals", json={"name": "Reserve", "target_amount": 4000, "currency": "ILS"})
    gid = db.get_goals()[0]["id"]
    assert client.patch(f"/api/goals/{gid}", json={"saved_amount": 300, "currency": "USD"}).status_code == 200
    assert db.get_goals()[0]["saved_amount"] == 1200
    client.patch(f"/api/goals/{gid}", json={"saved_amount": 400})
    assert db.get_goals()[0]["saved_amount"] == 400  # legacy raw input


def test_missing_goal_fx_stays_missing_and_patch_cannot_write_wrong_currency(client, monkeypatch):
    offline(monkeypatch)
    client.post("/api/goals", json={"name": "Reserve", "target_amount": 4000, "currency": "ILS"})
    goal = client.get("/api/goals").json()[0]
    assert goal["target_amount"] is None
    assert goal["rate_stale"] is True
    assert goal["original_target_amount"] == 4000
    assert client.patch(f"/api/goals/{goal['id']}", json={"saved_amount": 100, "currency": "USD"}).status_code == 422
    assert db.get_goals()[0]["saved_amount"] == 0


def test_snapshot_history_uses_snapshot_date_currency(client, people):
    fx.upsert_rate("2025-01-01", "USD", "ILS", 4)
    fx.upsert_rate("2025-02-01", "USD", "ILS", 2)
    aid = db.add_account(people[0]["id"], "ILS cash", "checking", True, 400, "ILS")
    db.write_snapshot(aid, "2025-01-15", 400)
    db.write_snapshot(aid, "2025-02-15", 400)
    assert db.account_snapshots(aid)[0]["currency"] == "ILS"
    result = client.get("/api/networth").json()
    assert result["summary"]["net"] == 200
    assert [p["net"] for p in result["trend"][:2]] == [100, 200]
    history = client.get(f"/api/networth/accounts/{aid}/history?display=USD").json()["snapshots"]
    assert history[0]["balance"] == 100
    assert history[0]["original_balance"] == 400
    assert history[0]["original_currency"] == "ILS"
    ils = client.get(f"/api/networth/accounts/{aid}/history?display=ILS").json()["snapshots"]
    assert ils[0]["balance"] == 400  # same dated rate in both directions


def test_missing_account_fx_never_becomes_usd_total(client, people, monkeypatch):
    offline(monkeypatch)
    aid = db.add_account(people[0]["id"], "ILS cash", "checking", True, 400, "ILS")
    result = client.get("/api/networth").json()
    assert result["summary"]["net"] is None
    assert result["accounts"][0]["balance"] is None
    assert result["accounts"][0]["rate_stale"] is True
    assert result["trend"][0]["net"] is None
    history = client.get(f"/api/networth/accounts/{aid}/history?display=USD").json()
    assert history["snapshots"][0]["balance"] is None


def test_legacy_snapshot_currency_mismatch_is_marked_unavailable(client, people):
    fx.upsert_rate("2000-01-01", "USD", "ILS", 4)
    aid = db.add_account(people[0]["id"], "ILS cash", "checking", True, 400, "ILS")
    with db.get_conn() as conn:
        conn.execute("INSERT INTO balance_snapshots(account_id,date,balance) VALUES (?,?,?)",
                     (aid, "2025-01-01", 400))  # old writer omitted currency, defaulted USD
    result = client.get("/api/networth").json()
    assert result["trend"][0]["net"] is None
    assert result["warnings"]
    snapshot = client.get(f"/api/networth/accounts/{aid}/history").json()["snapshots"][0]
    assert snapshot["balance"] is None
    assert snapshot["currency_warning"]


def test_growth_and_projection_do_not_treat_unconverted_spend_as_zero(client, people, monkeypatch):
    offline(monkeypatch)
    db.add_account(people[0]["id"], "Cash", "checking", True, 1000)
    db.add_transactions(people[0]["id"], [{"date": "2026-01-01", "description": "Store", "amount": -400,
        "currency": "ILS", "category": "Shopping", "source": "credit_card"}])
    growth = client.get("/api/networth/growth").json()
    assert growth["monthly_expenses"] is None
    assert growth["monthly_committed"] is None
    projection = client.get("/api/networth/projection").json()
    assert projection["monthly_savings"] is None
    assert projection["points"] == []


def test_excluded_recurring_charge_does_not_inflate_safe_to_spend(client, people):
    pid = people[0]["id"]
    rows = [{"date": f"2026-{m:02d}-10", "description": "NETFLIX.COM", "amount": -100,
             "category": "Subscriptions", "source": "credit_card"} for m in range(1, 7)]
    rows += [{"date": "2026-06-11", "description": "NETFLIX.COM", "amount": -50,
              "category": "Subscriptions", "source": "credit_card", "included": False},
             {"date": "2026-06-15", "description": "Store", "amount": -200,
              "category": "Shopping", "source": "credit_card"},
             {"date": "2026-06-30", "description": "Payroll", "amount": 1000,
              "category": "Income", "source": "bank"}]
    db.add_transactions(pid, rows)
    result = client.get("/api/overview?month=2026-06").json()
    assert result["committed_spent"] == 100
    assert result["discretionary_spent"] == 200
    assert result["safe_to_spend"] == pytest.approx(1000 - result["committed"] - 200)


def test_recurring_refund_does_not_reduce_discretionary_spending(client, people):
    pid = people[0]["id"]
    rows = [{"date": f"2026-{m:02d}-10", "description": "NETFLIX.COM", "amount": -100,
             "category": "Subscriptions", "source": "credit_card"} for m in range(1, 7)]
    rows += [{"date": "2026-06-11", "description": "NETFLIX.COM", "amount": 20,
              "category": "Subscriptions", "source": "credit_card"},
             {"date": "2026-06-15", "description": "Store", "amount": -200,
              "category": "Shopping", "source": "credit_card"}]
    db.add_transactions(pid, rows)
    result = client.get("/api/overview?month=2026-06").json()
    assert result["committed_spent"] == 80
    assert result["discretionary_spent"] == 200


def test_populating_account_rejects_different_statement_currency_without_writes(client, people):
    pid = people[0]["id"]
    aid = db.add_account(pid, "USD account", "checking", True, 100, "USD")
    db.add_transactions(pid, [{"date": "2025-01-01", "description": "ILS statement", "amount": 10,
        "balance": 400, "currency": "ILS", "category": "Income", "source": "bank"}], file_hash="ils")
    before = db.account_snapshots(aid)
    result = client.post(f"/api/networth/accounts/{aid}/populate-from-statements", json={"file_hashes": ["ils"]})
    assert result.status_code == 422
    assert db.account_snapshots(aid) == before
    assert db.get_account(aid)["balance"] == 100


def test_transaction_patch_matches_display_get(client, people):
    fx.upsert_rate("2000-01-01", "USD", "ILS", 4)
    db.add_transactions(people[0]["id"], [{"date": "2026-01-01", "description": "Store", "amount": -400,
        "amount_base": -100, "currency": "ILS", "category": "Shopping", "source": "credit_card"}])
    row = client.get("/api/transactions?display=USD").json()[0]
    updated = client.patch(f"/api/transactions/{row['id']}?display=USD", json={"category": "Other"}).json()
    assert updated["amount"] == row["amount"] == -100
    assert updated["original_amount"] == -400
    assert updated["original_currency"] == "ILS"
    assert updated["display_currency"] == "USD"


def test_missing_transaction_fx_does_not_relabel_native_amount(client, people, monkeypatch):
    offline(monkeypatch)
    db.add_transactions(people[0]["id"], [{"date": "2026-01-01", "description": "Store", "amount": -400,
        "currency": "ILS", "category": "Shopping", "source": "credit_card"}])
    row = client.get("/api/transactions?display=USD").json()[0]
    assert row["amount"] is None
    assert row["original_amount"] == -400
    assert row["rate_stale"] is True
    assert fx.base_txns(db.get_transactions())[0]["amount"] is None


@pytest.mark.parametrize("currency,display", [("USD", "ILS"), ("ILS", "USD")])
def test_overview_marks_missing_fx_instead_of_presenting_partial_totals(client, people, monkeypatch, currency, display):
    offline(monkeypatch)
    db.add_transactions(people[0]["id"], [{"date": "2026-01-01", "description": "Store", "amount": -400,
        "currency": currency, "category": "Shopping", "source": "credit_card"}])
    result = client.get(f"/api/overview?display={display}").json()
    assert result["spend"] is None
    assert result["safe_to_spend"] is None
    assert result["rate_stale"] is True


@pytest.mark.parametrize("rate", [0, -1, float("inf"), float("nan")])
def test_fx_helpers_reject_invalid_rates(client, rate):
    with pytest.raises(ValueError):
        fx.upsert_rate(date.today().isoformat(), "USD", "ILS", rate)


@pytest.mark.parametrize("payload", [{"rate": 0}, {"rate": -1}])
def test_fx_api_rejects_invalid_rates(client, payload):
    assert client.put("/api/fx/display-rate", json=payload).status_code == 422
