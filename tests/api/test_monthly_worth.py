from datetime import date, timedelta

from modules import database as db


def test_month_snapshots_carry_forward_only_and_mark_unknown(client, people):
    person = people[0]["id"]
    cash = db.add_account(person, "Checking", "checking", True, None)
    loan = db.add_account(person, "Loan", "loan", False, None)
    db.add_account(people[1]["id"], "Other", "savings", True, 90)
    today = date.today()
    previous = today.replace(day=1) - timedelta(days=1)
    first = previous.replace(day=1) - timedelta(days=1)
    db.write_snapshot(cash, first.isoformat(), 100)
    db.write_snapshot(cash, previous.replace(day=2).isoformat(), 120)
    db.write_snapshot(cash, previous.isoformat(), 140)
    db.write_snapshot(loan, previous.isoformat(), 30)
    db.write_snapshot(loan, today.isoformat(), 25)
    view = client.get("/api/networth", params={"person_id": person}).json()
    early, middle, now = view["monthly"]
    assert early["net"] == 100  # adding a later account preserves earlier tracked history
    assert early["accounts"][1]["status"] == "missing"
    assert middle["net"] == 110 and now["net"] == 115
    assert now["date"] == today.isoformat()
    assert now["accounts"][0]["status"] == "outdated"
    assert now["accounts"][0]["date"] == previous.isoformat()
    assert now["accounts"][1]["status"] == "current"
    assert len(db.account_snapshots(cash)) == 3


def test_atomic_values_and_zero(client, people):
    aid = db.add_account(people[0]["id"], "Fund", "investment", True, None)
    bid = db.add_account(None, "Shared", "savings", True, 900)
    assert client.get("/api/networth").json()["summary"]["net"] is None
    today = date.today().isoformat()
    def save(entries, day=today):
        return client.post("/api/networth/balances", json={
            "date": day, "balances": [{"account_id": i, "balance": n} for i, n in entries]})
    assert save([(aid, 500), (999999, 900)]).status_code == 404
    assert not db.account_snapshots(aid)
    assert save([(aid, 100), (aid, 500)]).status_code == 422
    assert save([(aid, 100)], "invalid").status_code == 422
    assert save([(aid, 100)], (date.today() + timedelta(days=1)).isoformat()).status_code == 422
    assert save([(aid, 700), (bid, 0)]).status_code == 200
    assert save([(aid, 800)]).status_code == 200
    assert save([(aid, 600), (bid, 40)], "2021-02-28").status_code == 200
    assert db.get_account(aid)["balance"] == 800
    assert db.get_account(bid)["balance"] == 0
    assert len(db.account_snapshots(aid)) == 2
    view = client.get("/api/networth").json()
    assert view["summary"]["net"] == 800
    assert view["monthly"][0]["net"] == 640
    assert view["monthly"][-1]["net"] == 800
    assert client.get("/api/networth/projection").json()["invested_balance"] == 800


def test_manual_and_legacy_entries_survive_statement_replay(client, people):
    aid = db.add_account(people[0]["id"], "Checking", "checking", True, 900)
    db.write_snapshot(aid, "2023-01-20", 0)
    with db.get_conn() as conn:
        assert not db.record_statement_balance(conn, aid, "2023-01-20", 101)
        assert db.record_statement_balance(conn, aid, "2023-03-01", 102)
        assert not db.record_statement_balance(conn, aid, "2023-03-01", 102)
        assert not db.record_statement_balance(conn, aid, date.today().isoformat(), 103)
        # Model a pre-fix backfill which changed only the cached current balance.
        conn.execute("UPDATE accounts SET balance=102 WHERE id=?", (aid,))
    assert client.get("/api/networth").json()["summary"]["net"] == 900
    assert client.get("/api/networth/projection").json()["current_net"] == 900
    assert [r["balance"] for r in db.account_snapshots(aid)] == [0, 102, 900]
