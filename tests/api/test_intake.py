"""Intake guarantees against synthetic SQLite databases only."""
from concurrent.futures import ThreadPoolExecutor
import io
import sys
from types import SimpleNamespace

import pandas as pd
from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from modules import database as db


ROW = {"date": "2026-10-01", "description": "Cafe", "amount": -12.0,
       "currency": "USD", "currency_source": "file_default"}
CSV = b"Date,Description,Amount\n2026-10-01,Cafe,-12\n"


@pytest.fixture
def intake_client(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "intake.db")
    db.init_db()
    from backend.api import imports
    app = FastAPI()
    app.include_router(imports.router, prefix="/api")
    # Absence is a real 404 before this task implements the endpoint.
    try:
        from backend.api import intake
    except ImportError:
        pass
    else:
        app.include_router(intake.router, prefix="/api")
    return TestClient(app, raise_server_exceptions=False)


def legacy_body(file_hash="known"):
    return {"person_id": 1, "filename": "one.csv", "file_hash": file_hash,
            "rows": [dict(ROW)]}


def parse(client, files=None, **fields):
    response = client.post("/api/intake/parse", data={"person_id": 1, **fields},
                           files=files or [("files", ("one.csv", CSV, "text/csv"))])
    assert response.status_code == 200, response.text
    return response.json()


def commit_body(preview):
    return {"files": [{k: f[k] for k in ("preview_id", "person_id", "account_key", "rows")}
                       for f in preview["files"]]}


def test_legacy_repeat_commit_does_not_repeat_transactions(intake_client):
    assert intake_client.post("/api/import/commit", json=legacy_body()).json()["imported"] == 1
    second = intake_client.post("/api/import/commit", json=legacy_body())
    assert second.status_code == 200
    assert second.json()["imported"] == 0
    assert len(db.get_transactions(1)) == 1


def test_file_record_failure_rolls_back_transactions(intake_client):
    with db.get_conn() as conn:
        conn.execute("CREATE TRIGGER reject_file BEFORE INSERT ON imported_files "
                     "BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END")
    response = intake_client.post("/api/import/commit", json=legacy_body())
    assert response.status_code == 500
    assert db.get_transactions(1) == []
    assert db.get_import(1, "known") is None


def test_simultaneous_legacy_commit_inserts_known_file_once(intake_client):
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(lambda _: intake_client.post("/api/import/commit", json=legacy_body()), range(4)))
    assert all(r.status_code == 200 for r in responses)
    assert sum(r.json()["imported"] for r in responses) == 1
    assert len(db.get_transactions(1)) == 1


def test_batch_combines_files_flags_overlap_and_keeps_legitimate_rows(intake_client):
    preview = parse(intake_client, files=[("files", ("one.csv", CSV, "text/csv")),
                                         ("files", ("two.tsv", CSV.replace(b",", b"\t") + b"\n", "text/tab-separated-values"))],
                    account_key="checking")
    assert len(preview["files"]) == 2 and len(preview["rows"]) == 2
    assert preview["duplicate_candidates"] == 2
    assert all(row["duplicate_candidate"] for row in preview["rows"])
    assert preview["rows"][0]["provenance"] == {"filename": "one.csv", "sheet": None, "row_number": 2}
    result = intake_client.post("/api/intake/commit", json=commit_body(preview))
    assert result.status_code == 200, result.text
    assert result.json()["imported"] == 2
    assert len(db.get_transactions(1)) == 2
    again = intake_client.post("/api/intake/commit", json=commit_body(preview))
    assert again.json() == {"imported": 0, "skipped_files": 2, "duplicates": 2}


def test_deselected_file_can_be_parsed_and_imported_later(intake_client):
    second = ("files", ("two.csv", CSV.replace(b"Cafe", b"Shop"), "text/csv"))
    preview = parse(intake_client, files=[("files", ("one.csv", CSV, "text/csv")), second])
    body = commit_body(preview)
    body["files"][1]["rows"] = []
    result = intake_client.post("/api/intake/commit", json=body)
    assert result.json() == {"imported": 1, "skipped_files": 0, "duplicates": 0}
    assert db.get_import(1, preview["files"][1]["file_hash"]) is None

    retry = parse(intake_client, files=[second])
    assert not retry["files"][0]["already_imported"]
    assert intake_client.post("/api/intake/commit", json=commit_body(retry)).json()["imported"] == 1
    assert sorted(row["description"] for row in db.get_transactions(1)) == ["Cafe", "Shop"]


def test_empty_review_does_not_claim_any_file(intake_client):
    preview = parse(intake_client)
    body = commit_body(preview)
    body["files"][0]["rows"] = []
    result = intake_client.post("/api/intake/commit", json=body)
    assert result.json() == {"imported": 0, "skipped_files": 0, "duplicates": 0}
    assert db.get_import(1, preview["files"][0]["file_hash"]) is None


def test_preview_binding_rejects_owner_or_account_switch(intake_client):
    preview = parse(intake_client, account_key="checking")
    for key, value in (("person_id", 2), ("account_key", "other-account")):
        body = commit_body(preview)
        body["files"][0][key] = value
        response = intake_client.post("/api/intake/commit", json=body)
        assert response.status_code == 409, response.text
    assert db.get_transactions() == []


def test_batch_failure_rolls_back_earlier_file(intake_client):
    preview = parse(intake_client, files=[("files", ("one.csv", CSV, "text/csv")),
                                         ("files", ("two.csv", CSV.replace(b"Cafe", b"FAIL"), "text/csv"))])
    with db.get_conn() as conn:
        conn.execute("CREATE TRIGGER reject_row BEFORE INSERT ON transactions WHEN NEW.description='FAIL' "
                     "BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END")
    result = intake_client.post("/api/intake/commit", json=commit_body(preview))
    assert result.status_code == 500
    assert db.get_transactions() == []
    with db.get_conn() as conn:
        assert conn.execute("SELECT COUNT(*) FROM imported_files").fetchone()[0] == 0


def test_edited_rows_retain_original_provenance_and_account(intake_client):
    preview = parse(intake_client, account_key="card-main")
    body = commit_body(preview)
    row = body["files"][0]["rows"][0]
    row.update(description="Reviewed cafe", amount=-13, provenance={"filename": "forged", "row_number": 99})
    result = intake_client.post("/api/intake/commit", json=body)
    assert result.status_code == 200, result.text
    assert db.get_transactions(1)[0]["description"] == "Reviewed cafe"
    with db.get_conn() as conn:
        metadata = dict(conn.execute("SELECT * FROM intake_transaction_metadata").fetchone())
    assert metadata["account_key"] == "card-main"
    assert metadata["filename"] == "one.csv" and metadata["row_number"] == 2


def test_excel_sheets_keep_original_rows_after_skips(intake_client):
    content = io.BytesIO()
    with pd.ExcelWriter(content, engine="openpyxl") as writer:
        pd.DataFrame([["Date", "Description", "Amount"], ["not-date", "Footer", ""],
                      ["2026-10-01", "Cafe", "-12"]]).to_excel(writer, sheet_name="Card", header=False, index=False)
        pd.DataFrame([["Date", "Description", "Amount"], ["2026-10-02", "Shop", "-20"]]).to_excel(writer, sheet_name="Bank", header=False, index=False)
        pd.DataFrame([["Statement summary"], ["no transactions"]]).to_excel(writer, sheet_name="Summary", header=False, index=False)
    result = parse(intake_client, files=[("files", ("both.xlsx", content.getvalue(), "application/octet-stream"))])
    assert len(result["rows"]) == 2
    assert [(r["provenance"]["sheet"], r["provenance"]["row_number"]) for r in result["rows"]] == [("Card", 3), ("Bank", 2)]
    assert any("Summary" in warning for warning in result["warnings"])


def test_unknown_currency_rejected_instead_of_relabelled(intake_client):
    preview = parse(intake_client)
    body = commit_body(preview)
    body["files"][0]["rows"][0]["currency"] = "XYZ"
    response = intake_client.post("/api/intake/commit", json=body)
    assert response.status_code == 422, response.text
    assert db.get_transactions() == []
    body = legacy_body("unknown")
    body["rows"][0]["currency"] = "XYZ"
    assert intake_client.post("/api/import/commit", json=body).status_code == 422


def test_same_file_may_be_imported_by_each_owner(intake_client):
    first = parse(intake_client)
    second = parse(intake_client, person_id=2)
    assert intake_client.post("/api/intake/commit", json=commit_body(first)).json()["imported"] == 1
    assert intake_client.post("/api/intake/commit", json=commit_body(second)).json()["imported"] == 1
    assert len(db.get_transactions(1)) == len(db.get_transactions(2)) == 1


def test_staged_files_use_configured_binding_and_reject_unregistered_paths(intake_client, tmp_path, monkeypatch):
    import modules
    folder = tmp_path / "statements"
    folder.mkdir()
    statement = folder / "card.csv"
    statement.write_bytes(CSV)
    outside = tmp_path / "outside.csv"
    outside.write_bytes(CSV)
    registry = SimpleNamespace(
        list_staged_files=lambda: [{"source_id": 7, "path": str(statement), "filename": "card.csv"}],
        get_source=lambda source_id: {"id": 7, "provider": "folder", "config": {
            "folder": str(folder), "person_id": 2, "account_key": "configured-card", "currency": "USD"}})
    monkeypatch.setitem(sys.modules, "modules.sources", registry)
    monkeypatch.setattr(modules, "sources", registry, raising=False)
    response = intake_client.post("/api/intake/staged", json={"person_id": 1, "account_key": "wrong"})
    assert response.status_code == 200, response.text
    file = response.json()["files"][0]
    assert file["person_id"] == 2 and file["account_key"] == "configured-card"
    assert intake_client.post("/api/intake/staged", json={"paths": [str(outside)], "person_id": 1}).status_code == 422
    registry.list_staged_files = lambda: [{"source_id": 7, "path": str(outside), "filename": "outside.csv"}]
    assert intake_client.post("/api/intake/staged", json={"person_id": 1}).status_code == 422
    assert statement.exists() and outside.exists()


def test_csv_physical_row_and_pending_state_preserved(intake_client):
    content = b'Date,Description,Amount,Status\n\n2026-10-01,"Cafe\nSecond line",-12,Pending\n'
    preview = parse(intake_client, files=[("files", ("pending.csv", content, "text/csv"))])
    assert preview["rows"][0]["provenance"]["row_number"] == 3
    assert preview["rows"][0]["state"] == "pending"
    assert intake_client.post("/api/intake/commit", json=commit_body(preview)).status_code == 200
    with db.get_conn() as conn:
        assert conn.execute("SELECT state FROM intake_transaction_metadata").fetchone()[0] == "pending"


def test_forged_or_repeated_row_ids_rejected(intake_client):
    preview = parse(intake_client)
    body = commit_body(preview)
    body["files"][0]["rows"][0]["row_id"] = "forged"
    assert intake_client.post("/api/intake/commit", json=body).status_code == 422
    body = commit_body(preview)
    body["files"][0]["rows"] *= 2
    assert intake_client.post("/api/intake/commit", json=body).status_code == 422
    assert db.get_transactions() == []


def test_explicit_currency_column_wins_over_generic_format_default(intake_client):
    content = b"Date,Description,Amount,Currency\n2026-10-01,Cafe,-12,ILS\n2026-10-02,Shop,-20,XYZ\n"
    preview = parse(intake_client, files=[("files", ("mixed.csv", content, "text/csv"))])
    assert preview["rows"][0]["currency"] == "ILS"
    assert preview["rows"][0]["currency_source"] == "column"
    assert preview["rows"][1]["currency_source"] == "unknown"
    assert preview["warnings"]
    assert intake_client.post("/api/intake/commit", json=commit_body(preview)).status_code == 422


def test_simultaneous_batch_commits_insert_each_file_once(intake_client):
    preview = parse(intake_client)
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(lambda _: intake_client.post("/api/intake/commit", json=commit_body(preview)), range(4)))
    assert all(response.status_code == 200 for response in responses)
    assert sum(response.json()["imported"] for response in responses) == 1
    assert len(db.get_transactions()) == 1


def test_provider_staged_review_binds_accounts_and_deduplicates_known_provider_ids(intake_client):
    from modules import sources
    source = sources.create_source("Cards", "plaid", {"person_id": 1})
    internal = sources.get_source(source["id"])
    row = {"external_id": "same-provider-id", "account_key": "card-A", "date": "2026-10-01",
           "description": "Cafe", "amount": -12, "currency": "USD", "state": "posted",
           "source": "credit_card", "category": "Dining"}
    sources._apply_provider_result(internal, {"transactions": [row]})
    response = intake_client.post("/api/intake/staged", json={"person_id": 2})
    assert response.status_code == 200, response.text
    preview = response.json()
    assert preview["files"][0]["account_key"] == "card-A"
    assert preview["files"][0]["person_id"] == 1
    assert preview["rows"][0]["source"] == "credit_card"
    assert preview["rows"][0]["category"] == "Dining"
    assert intake_client.post("/api/intake/commit", json=commit_body(preview)).json()["imported"] == 1
    # A retry may leave a second cache file after a filesystem success and DB
    # failure. Exact provider IDs still protect the ledger across changed files.
    staged = sources.list_staged_files()
    cache_file = db.DB_PATH.parent / "source-cache" / str(source["id"]) / "retry.csv"
    cache_file.write_text("Date,Description,Amount,Currency,external_id\n2026-10-01,Cafe,-12,USD,same-provider-id\n", encoding="utf8")
    sources._stage_file(source["id"], cache_file, person_id=1, account_key="card-A")
    second = intake_client.post("/api/intake/staged", json={}).json()
    result = intake_client.post("/api/intake/commit", json=commit_body(second))
    assert result.status_code == 200, result.text
    assert result.json()["imported"] == 0 and result.json()["duplicates"] == 1
    assert len(db.get_transactions(1)) == 1


def test_xls_reader_dependency_failure_is_reviewable(intake_client, monkeypatch):
    def unavailable(*args, **kwargs):
        raise ImportError("Missing optional dependency xlrd")
    monkeypatch.setattr(pd, "read_excel", unavailable)
    result = intake_client.post("/api/intake/parse", data={"person_id": 1},
                               files=[("files", ("old.xls", b"synthetic", "application/octet-stream"))])
    assert result.status_code == 422
    assert "old.xls" in result.json()["detail"]
    assert db.get_transactions() == []


@pytest.mark.parametrize('legacy', [False, True])
def test_auto_registry_source_nets_card_refund_instead_of_income(intake_client, legacy):
    from modules import analytics
    content = b'Date,Description,Amount\n2026-10-01,Purchase,-100\n2026-10-02,Refund,20\n'
    if legacy:
        response = intake_client.post('/api/import/parse', data={'person_id': 1},
                                      files={'file': ('card.csv', content, 'text/csv')})
        assert response.status_code == 200, response.text
        preview = response.json()
        assert all(row['source'] == 'credit_card' for row in preview['rows'])
        result = intake_client.post('/api/import/commit', json={**preview, 'person_id': 1})
    else:
        preview = parse(intake_client, files=[('files', ('card.csv', content, 'text/csv'))])
        assert all(row['source'] == 'credit_card' for row in preview['rows'])
        result = intake_client.post('/api/intake/commit', json=commit_body(preview))
    assert result.status_code == 200, result.text
    monthly = analytics.monthly_savings(db.get_transactions())
    assert monthly.iloc[0]['spend'] == 80
    assert monthly.iloc[0]['income'] == 0


def balance_body(client, lines, key=None, source="bank"):
    raw = ("Date,Description,Amount,Balance,Status\n" + lines).encode()
    fields = {"account_key": key} if key else {}
    preview = parse(client, files=[("files", ("bank.csv", raw, "text/csv"))], source=source, **fields)
    return commit_body(preview)


def test_statement_monthly_actual_dates_and_manual_zero(intake_client):
    aid = db.add_account(1, "Current", "checking", True, None)
    db.write_snapshot(aid, "2024-02-12", 0)
    body = balance_body(intake_client, "2024-02-12,A,-2,91,posted\n2024-01-25,B,-5,93,posted\n"
                        "2024-01-25,C,-2,98,posted\n2024-01-04,D,10,100,posted\n")
    result = intake_client.post("/api/intake/commit", json=body).json()
    assert result["balances_recorded"] == 1 and result["balance_skips"] == ["preserved"]
    assert [(s["date"], s["balance"]) for s in db.account_snapshots(aid)] == [
        ("2024-01-25", 93), ("2024-02-12", 0)]
    assert db.get_account(aid)["balance"] == 0
    assert intake_client.post("/api/intake/commit", json=body).json()["imported"] == 0


def test_shared_requires_explicit_link_and_key_remains_bound(intake_client):
    aid = db.add_account(None, "House", "checking", True, None)
    for day, explicit, expected in [(1, False, 0), (2, True, 1), (3, False, 1)]:
        body = balance_body(intake_client, f"2024-01-0{day},A,-1,90,posted\n", "House")
        if explicit:
            body["files"][0]["account_id"] = aid
        result = intake_client.post("/api/intake/commit", json=body).json()
        assert result["balances_recorded"] == expected
    assert len(db.account_snapshots(aid)) == 2
    assert db.get_account(aid)["balance"] == 90


@pytest.mark.parametrize("case", ["ambiguous", "other", "currency", "pending", "broken", "missing",
                                  "edited", "forged", "skip", "future", "unsupported", "partial"])
def test_unsafe_balances_leave_transactions_importable(intake_client, case):
    aid = db.add_account(1, "Current", "checking", True, None)
    body = balance_body(intake_client, "2024-01-01,A,-1,90,posted\n2024-01-02,B,-5,85,posted\n",
                        source="amazon" if case == "unsupported" else "bank")
    file = body["files"][0]
    if case == "ambiguous":
        db.add_account(1, "Second", "checking", True, None)
    elif case in {"other", "currency"}:
        file["account_id"] = db.add_account(2 if case == "other" else 1, "Other", "checking", True,
                                            None, "USD" if case == "other" else "EUR")
    elif case in {"broken", "missing", "pending", "future"}:
        data = {"broken": "2024-01-01,A,-1,90,posted\n2024-01-02,B,-5,89,posted\n",
                "missing": "2024-01-01,A,-1,,posted\n2024-01-02,B,-5,89,posted\n",
                "pending": "2024-01-01,A,-1,90,pending\n",
                "future": "2999-01-01,A,-1,90,posted\n"}
        body = balance_body(intake_client, data[case])
    elif case == "edited":
        file["rows"][0]["date"] = "2023-01-01"
    elif case == "forged":
        file["rows"][0]["balance"] = 555
    elif case == "partial":
        file["rows"].pop()
    elif case == "skip":
        file["skip_balance"] = True
    result = intake_client.post("/api/intake/commit", json=body).json()
    assert result["imported"] > 0 and not result.get("balances_recorded")
    assert not db.account_snapshots(aid)


@pytest.mark.parametrize("sign", [-1, 1])
def test_explicit_card_requires_reconciled_debt(intake_client, sign):
    aid = db.add_account(1, "Card", "credit_card", False, None)
    body = balance_body(intake_client, f"2024-01-01,A,-1,{90*sign},posted\n2024-01-02,B,-5,{95*sign},posted\n",
                        source="credit_card")
    body["files"][0]["account_id"] = aid
    assert intake_client.post("/api/intake/commit", json=body).json()["balances_recorded"] == 1
    assert db.get_account(aid)["balance"] == 95


def test_conflicting_files_and_rollback(intake_client, monkeypatch):
    aid = db.add_account(1, "Checking", "checking", True, None)
    body = balance_body(intake_client, "2024-01-15,A,-1,90,posted\n")
    body["files"].extend(balance_body(intake_client, "2024-01-15,B,-1,91,posted\n")["files"])
    response = intake_client.post("/api/intake/commit", json=body).json()
    assert response["imported"] == 2 and response["balance_skips"] == ["inconsistent"]
    assert not db.account_snapshots(aid)

    def fail(*args):
        raise RuntimeError("synthetic failure")

    monkeypatch.setattr(db, "record_statement_balance", fail)
    retry = balance_body(intake_client, "2024-01-17,C,-2,88,posted\n")
    assert intake_client.post("/api/intake/commit", json=retry).status_code == 500
    assert len(db.get_transactions(1)) == 2


def test_legacy_commit_uses_same_balance_writer(intake_client):
    aid = db.add_account(1, "Current", "checking", True, None)
    body = legacy_body()
    body.update(source="bank")
    body["rows"][0].update(date="2024-01-12", balance=20)
    assert intake_client.post("/api/import/commit", json=body).json()["balances_recorded"] == 1
    assert db.get_account(aid)["balance"] == 20


def test_pending_balance_in_legacy_commit_is_not_an_observation(intake_client):
    aid = db.add_account(1, "Current", "checking", True, None)
    body = legacy_body()
    body.update(source="bank")
    body["rows"][0].update(date="2024-01-12", balance=20, state="pending")
    response = intake_client.post("/api/import/commit", json=body)
    assert response.status_code == 200
    assert not db.account_snapshots(aid)
