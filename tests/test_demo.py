from datetime import date

from modules import database as db, demo, paths


def test_demo_seeds_separate_ledger_and_keeps_existing_edits(tmp_path, monkeypatch):
    monkeypatch.setattr(paths, '_PROJECT_ROOT', tmp_path)
    monkeypatch.delenv('HOMEFINANCE_DEMO', raising=False)
    personal = paths.data_dir() / 'finance.db'
    personal.parent.mkdir()
    personal.write_bytes(b'personal ledger placeholder')

    monkeypatch.setenv('HOMEFINANCE_DEMO', '1')
    monkeypatch.setattr(db, 'DB_PATH', paths.data_dir() / 'finance.db')
    demo.seed_if_missing(date(2026, 12, 1))

    with db.get_conn() as conn:
        rows = conn.execute("""
            SELECT people.name, COUNT(*) AS transactions,
                   COUNT(DISTINCT SUBSTR(date, 1, 7)) AS months,
                   MAX(date) AS newest
            FROM transactions JOIN people ON transactions.person_id = people.id
            GROUP BY people.name
        """).fetchall()
        assert {row['name'] for row in rows} == {'Dom', 'Abby'}
        assert all(row['months'] == 20 and row['transactions'] > 650 for row in rows)
        assert all(row['newest'] == '2026-12-01' for row in rows)
        assert conn.execute('SELECT COUNT(*) FROM balance_snapshots').fetchone()[0] >= 100
        for table in ('budgets', 'goals', 'events', 'plan_expenses'):
            assert conn.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0] > 0

    db.rename_person(db.list_people()[0]['id'], 'Edited Demo')
    demo.seed_if_missing(date(2026, 12, 2))
    assert db.list_people()[0]['name'] == 'Edited Demo'
    assert personal.read_bytes() == b'personal ledger placeholder'
