from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from backend.api import checklist, intake
from modules import database as db


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "monthly.db")
    db.init_db()
    app = FastAPI()
    app.include_router(checklist.router)
    app.include_router(intake.router)
    return TestClient(app)


MONTH = "/checklist/1/2024-12"
NEXT = "/checklist/1/2025-01"
OTHER = "/checklist/2/2024-12"


def test_recurring_items_and_private_months(client):
    assert client.get("/checklist/1/2024-13").status_code == 422
    assert client.get("/checklist/0/2024-12").status_code == 404
    task, = client.post(MONTH, json={"action": "add", "name": " Review pension "}).json()
    assert task["name"] == "Review pension"
    action = {"action": "check", "item": task["id"], "done": True}
    assert client.post(OTHER, json=action).status_code == 404
    assert client.post(MONTH, json=action).json()[0]["done"]
    db.init_db()
    assert client.get(OTHER).json() == []
    assert client.get(NEXT).json() == [task]
    assert client.get(MONTH).json()[0]["done"]
    assert client.post(MONTH, json={**action, "done": False}).json() == [task]
    assert client.post(MONTH, json={"action": "remove", "item": task["id"]}).json() == []
    assert client.get(NEXT).json() == []


def test_linked_account_and_backfills(client):
    aid = db.add_account(1, "Broker", "investment", True, None)
    db.add_account(2, "Savings", "savings", True, None)
    db.add_account(None, "Shared", "checking", True, None)
    task, = client.get(MONTH).json()
    assert not task["done"]
    db.update_account_balance(aid, 0, "2024-12-03")
    assert client.get(MONTH).json()[0]["done"]
    uncheck = {"action": "check", "item": task["id"], "done": False}
    assert client.post(MONTH, json=uncheck).json() == [task]
    db.update_account_balance(aid, 50, "2025-01-02")
    assert client.get(NEXT).json()[0]["done"]
    assert client.get(MONTH).json() == [task]
    db.update_account_balance(aid, 30, "2024-12-31")
    assert client.get(MONTH).json()[0]["done"]
    client.post(MONTH, json={"action": "remove", "item": task["id"]})
    assert client.get(NEXT).json()[0]["hidden"]
    assert db.get_account(aid)["balance"] == 50
    assert not client.post(NEXT, json={"action": "restore", "item": task["id"]}).json()[0]["hidden"]
    db.delete_account(aid)
    assert client.get(MONTH).json() == []


def preview(client, key=""):
    file = ("card.csv", b"Date,Description,Amount\n2024-11-30,Cafe,-8\n2024-12-01,Shop,-12\n", "text/csv")
    response = client.post("/intake/parse", files={"files": file},
                           data={"person_id": 1, "source": "credit_card", "account_key": key})
    assert response.status_code == 200, response.text
    return response.json()["files"][0]


def test_card_ambiguity_and_idempotent_import(client):
    for name in ("Blue", "Gold"):
        db.add_account(1, name, "credit_card", False, None)
    file = preview(client)
    assert file["matched_checklist_id"] is None
    file = preview(client, "Gold")
    selected = file["matched_checklist_id"]
    assert selected == file["checklist_items"][1]["id"]
    assert not any(i["done"] for i in client.get(MONTH).json())
    file["rows"][1]["included"] = False
    response = client.post("/intake/commit", json={"files": [file]})
    assert response.status_code == 200, response.text
    assert [i["done"] for i in client.get(MONTH).json()] == [False, True]
    assert not any(i["done"] for i in client.get("/checklist/1/2024-11").json())
    client.post(MONTH, json={"action": "check", "item": selected, "done": False})
    assert client.post("/intake/commit", json={"files": [file]}).json()["imported"] == 0
    assert not any(i["done"] for i in client.get(MONTH).json())


@pytest.mark.parametrize("owner", [1, 2])
def test_review_choice_is_owner_bound(client, owner):
    task, = client.post(f"/checklist/{owner}/2024-12", json={"action": "add", "name": "Monthly card"}).json()
    file = preview(client)
    file["checklist_id"] = task["id"]
    assert client.post("/intake/commit", json={"files": [file]}).json()["imported"] == 2
    assert client.get(f"/checklist/{owner}/2024-12").json()[0]["done"] == (owner == 1)


def test_hidden_card_does_not_cause_a_false_match(client):
    first = db.add_account(1, "Everyday", "credit_card", False, None)
    db.add_account(1, "Travel", "credit_card", False, None)
    client.post(MONTH, json={"action": "remove", "item": f"a{first}"})
    file = preview(client)
    assert len(file["checklist_items"]) == 1
    assert file["matched_checklist_id"] is None
    assert client.post("/intake/commit", json={"files": [file]}).json()["imported"] == 2
    assert not any(i["done"] for i in client.get(MONTH).json())
