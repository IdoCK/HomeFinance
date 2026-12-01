"""Pre-redesign data stays usable; current UI/intake must not rewrite it."""
import hashlib
import sqlite3
from pathlib import Path

from fastapi.testclient import TestClient

from modules import database as db, fx, planning, sources, intake


CSV = (b'Date,Description,Amount,Running Bal.\n'
       b'01/01/2018,LEGACY SALARY,1000,1000\n'
       b'01/02/2018,LEGACY GROCERIES,-100,900\n'
       b',Total credits,1000,\n,Total debits,-100,\n')


def _old_database(path):
    schema = (Path(__file__).parent / 'fixtures/pre_redesign_schema.sql').read_text(encoding='utf-8')
    with sqlite3.connect(path) as conn:
        conn.executescript(schema)
        conn.execute("UPDATE people SET name='Legacy A' WHERE id=1")
        conn.execute("UPDATE people SET name='Legacy B' WHERE id=2")
        conn.execute("INSERT INTO categories(name,keywords,parent) VALUES ('Legacy groceries','legacy grocery','Essentials')")
        conn.execute("INSERT INTO vendors(name,keywords) VALUES ('Legacy store','legacy merchant')")
        rows = [
            (1, 1, '2018-01-01', 'LEGACY SALARY', 1000, 'Salary', 'bank', 1, 1000, hashlib.sha256(CSV).hexdigest(), 'USD', 'registry', 1000),
            (2, 1, '2018-01-02', 'LEGACY GROCERIES', -100, 'Legacy groceries', 'bank', 1, 900, hashlib.sha256(CSV).hexdigest(), 'USD', 'registry', -100),
            (3, 2, '2019-06-01', 'Legacy salary B', 500, 'Salary', 'bank', 1, None, None, 'USD', 'manual', 500),
            (4, 2, '2019-06-12', 'Legacy foreign purchase', -37, 'Shopping', 'credit_card', 1, None, None, 'ILS', 'manual', -10),
            (5, 1, '2020-02-03', 'Legacy card purchase', -100, 'Shopping', 'credit_card', 1, None, None, 'USD', 'registry', -100),
            (6, 1, '2020-02-05', 'Legacy card refund', 20, 'Shopping', 'credit_card', 1, None, None, 'USD', 'registry', 20),
            (7, 1, '2020-02-07', 'Reviewed excluded movement', -999, 'Transfer', 'bank', 0, None, None, 'USD', 'manual', -999),
        ]
        conn.executemany('INSERT INTO transactions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', rows)
        conn.execute('INSERT INTO imported_files(person_id,file_hash,filename,count,imported_at) VALUES (?,?,?,?,?)',
                     (1, hashlib.sha256(CSV).hexdigest(), 'historic-bank.csv', 2, '2018-01-03T10:00:00'))
        conn.execute("INSERT INTO budgets(person_id,category,amount,currency) VALUES (1,'Legacy groceries',300,'USD')")
        conn.execute("INSERT INTO goals(person_id,name,target_amount,saved_amount,target_date,horizon,notes,currency) VALUES (1,'Legacy goal',10000,2500,'2027-12-31','long','Preserve this note','USD')")
        conn.execute("INSERT INTO accounts(id,person_id,name,kind,is_asset,balance,updated_at,currency) VALUES (1,1,'Legacy savings','savings',1,9500,'2020-02-05','USD')")
        conn.execute("INSERT INTO balance_snapshots(account_id,date,balance,currency) VALUES (1,'2019-01-01',9000,'USD'),(1,'2020-02-05',9500,'USD')")
        conn.execute("INSERT INTO events(id,person_id,name,kind,start_date,end_date,rule) VALUES (1,NULL,'Legacy event','one_off','2018-01-01','2018-01-31',NULL)")
        conn.execute('INSERT INTO transaction_tags(event_id,transaction_id) VALUES (1,2)')
        conn.execute("INSERT INTO fx_rates(rate_date,base,quote,rate,source) VALUES ('1970-01-01','USD','ILS',3.7,'manual')")


def _snapshot(path, tables=None):
    with sqlite3.connect(path) as conn:
        if tables is None:
            tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
        return {name: conn.execute(f'SELECT * FROM "{name}" ORDER BY rowid').fetchall() for name in tables}


def test_pre_redesign_records_survive_additive_upgrade_and_all_historical_views(tmp_path, monkeypatch):
    path = tmp_path / 'existing-household.db'
    _old_database(path)
    before = _snapshot(path)
    monkeypatch.setattr(db, 'DB_PATH', path)
    monkeypatch.setattr(fx, 'fetch_rate', lambda *args, **kwargs: None)
    from backend.main import create_app
    client = TestClient(create_app())
    planning.ensure_schema()
    sources.ensure_schema()
    intake.init_tables()

    assert client.get('/api/people').json() == [{'id': 1, 'name': 'Legacy A'}, {'id': 2, 'name': 'Legacy B'}]

    data = client.get('/api/home', params={'person_id': 1}).json()
    assert data['month'] == '2020-02'
    assert {'2018-01', '2019-06', '2020-02'} <= set(client.get('/api/home').json()['months'])
    assert data['summary']['income'] == 0
    assert data['summary']['spend'] == 80  # refund nets; reviewed exclusion remains excluded
    old_month = client.get('/api/home', params={'person_id': 1, 'month': '2018-01'}).json()
    assert old_month['summary']['income'] == 1000
    assert old_month['summary']['spend'] == 100
    assert old_month['summary']['plan'] is None  # today's cap is not a historical plan
    rows = client.get('/api/transactions', params={'person_id': 2, 'display': 'USD'}).json()
    foreign = next(row for row in rows if row['id'] == 4)
    assert (foreign['original_amount'], foreign['original_currency'], foreign['amount']) == (-37, 'ILS', -10)
    for endpoint in ['/api/networth', '/api/goals', '/api/events', '/api/budgets', '/api/recurring', '/api/planning']:
        assert client.get(endpoint, params={'person_id': 1}).status_code == 200, endpoint
    assert _snapshot(path, before) == before


def test_reimport_of_pre_redesign_file_keeps_reviewed_rows_and_import_identity(tmp_path, monkeypatch):
    path = tmp_path / 'existing-imports.db'
    _old_database(path)
    before = _snapshot(path)
    monkeypatch.setattr(db, 'DB_PATH', path)
    monkeypatch.setattr(fx, 'fetch_rate', lambda *args, **kwargs: None)
    from backend.main import create_app
    client = TestClient(create_app())
    response = client.post('/api/intake/parse', data={'person_id': 1, 'source': 'bank', 'currency': 'USD'},
                           files=[('files', ('historic-bank.csv', CSV, 'text/csv'))])
    assert response.status_code == 200, response.text
    preview = response.json()
    assert preview['files'][0]['already_imported'] is True
    body = {'files': [{key: file[key] for key in ('preview_id','person_id','account_key','rows')} for file in preview['files']]}
    committed = client.post('/api/intake/commit', json=body)
    assert committed.status_code == 200, committed.text
    assert committed.json()['imported'] == 0
    assert _snapshot(path, before) == before
