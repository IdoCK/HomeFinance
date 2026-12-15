import pytest
from pathlib import Path
from modules import database as db


@pytest.fixture()
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(db, 'DB_PATH', tmp_path / 'sources.db')
    db.init_db()
    return tmp_path


def test_sources_redacts_secrets_and_reports_unconfigured(store):
    from modules import sources
    source = sources.create_source('BofA', 'plaid', {'client_id':'example', 'secret':'never-show', 'access_token':'private'})
    public = sources.list_sources()[0]
    assert 'never-show' not in str(public)
    assert 'private' not in str(public)
    assert public['config'].get('access_token') is None
    assert sources.get_source(source['id'])['config']['access_token'] == 'private'


def test_folder_pull_stages_without_importing_and_repeated_pull_is_safe(store):
    from modules import sources
    folder = store / 'statements'
    folder.mkdir()
    (folder / 'card.csv').write_text('date,description,amount\n2026-11-01,Shop,-5', encoding='utf8')
    sources.create_source('Downloads', 'folder', {'folder':str(folder)})
    first = sources.pull_all()
    assert first['results'][0]['status'] == 'ready'
    assert len(sources.list_staged_files()) == 1
    assert db.get_transactions() == []
    sources.pull_all()
    assert len(sources.list_staged_files()) == 1


def test_source_failure_preserves_last_success_and_does_not_block_others(store, monkeypatch):
    from modules import sources
    folder = store / 'statements'; folder.mkdir()
    good = sources.create_source('Files', 'folder', {'folder':str(folder)})
    bad = sources.create_source('IBKR', 'ibkr', {})
    result = sources.pull_all()
    assert len(result['results']) == 2
    statuses = {r['source_id']:r['status'] for r in result['results']}
    assert statuses[good['id']] == 'ready'
    assert statuses[bad['id']] == 'setup_needed'
    assert sources.get_source(bad['id'])['last_success'] is None


def test_disable_source_retains_history_and_hides_staged_paths(store):
    from modules import sources
    folder = store / 'statements'; folder.mkdir()
    (folder / 'data.csv').write_text('a,b\n1,2')
    source = sources.create_source('Files', 'folder', {'folder':str(folder)})
    sources.pull_all()
    sources.update_source(source['id'], {'enabled':False})
    assert sources.list_staged_files() == []
    assert len(sources.list_sources()) == 1


def test_unconfigured_live_provider_does_not_claim_success(store):
    from modules import sources
    sources.create_source('Phoenix', 'manual', {})
    result = sources.pull_all()
    assert result['results'][0]['status'] == 'manual'
    assert sources.list_sources()[0]['last_success'] is None


def test_staged_hash_filter_is_scoped_to_its_owner(store):
    from modules import sources
    import hashlib
    folder = store / 'owner-two'; folder.mkdir()
    statement = folder / 'card.csv'
    statement.write_bytes(b'Date,Description,Amount\n2026-10-01,Cafe,-12\n')
    db.record_import(1, hashlib.sha256(statement.read_bytes()).hexdigest(), 'card.csv', 1, '2026-11-01')
    sources.create_source('Other owner', 'folder', {'folder': str(folder), 'person_id': 2})
    sources.pull_all()
    assert len(sources.list_staged_files()) == 1


def provider_row(external_id='tx1', account='card-A', amount=-12):
    return dict(external_id=external_id, account_key=account, date='2026-10-01',
                description='Cafe', amount=amount, currency='USD', state='posted')


def test_provider_stage_retains_each_account_binding(store):
    from modules import sources
    source = sources.create_source('Cards', 'plaid', {'person_id': 1})
    sources._apply_provider_result(sources.get_source(source['id']), {
        'transactions': [provider_row(), provider_row('tx2', 'card-B')]})
    staged = sources.list_staged_files()
    assert {item['account_key'] for item in staged} == {'card-A', 'card-B'}
    assert all(item['person_id'] == 1 for item in staged)


def test_failed_cache_write_does_not_consume_provider_events(store, monkeypatch):
    from modules import sources
    source = sources.create_source('Cards', 'plaid', {'person_id': 1})
    internal = sources.get_source(source['id'])
    result = {'transactions': [provider_row()]}
    with monkeypatch.context() as patch:
        patch.setattr(Path, 'write_text', lambda *args, **kwargs: (_ for _ in ()).throw(OSError('synthetic disk failure')))
        with pytest.raises(OSError):
            sources._apply_provider_result(internal, result)
    with db.get_conn() as conn:
        assert conn.execute('SELECT COUNT(*) FROM source_event_log').fetchone()[0] == 0
    sources._apply_provider_result(internal, result)
    assert len(sources.list_staged_files()) == 1


def test_multiple_provider_balances_need_explicit_account_mapping(store):
    from modules import sources
    account = db.add_account(1, 'Current', 'checking', True, 500, 'USD')
    source = sources.create_source('Cards', 'plaid', {'person_id': 1, 'account_id': account})
    result = {'balances': [dict(external_id='A', balance=10, currency='USD', as_of='2026-11-02'),
                           dict(external_id='B', balance=20, currency='USD', as_of='2026-11-02')]}
    sources._apply_provider_result(sources.get_source(source['id']), result)
    assert db.get_account(account)['balance'] == 500


def test_stale_provider_balance_only_adds_missing_history(store):
    from modules import sources
    account = db.add_account(1, 'Current', 'checking', True, 500, 'USD')
    source = sources.create_source('Cards', 'plaid', {'account_map': {'A': account}})
    sources._apply_provider_result(sources.get_source(source['id']), {
        'balances': [dict(external_id='A', balance=100, currency='USD', as_of='2026-01-01')]})
    assert db.get_account(account)['balance'] == 500
    assert not any(row['date'] == '2026-01-01' for row in db.account_snapshots(account))
    sources._apply_provider_result(sources.get_source(source['id']), {
        'balances': [dict(external_id='A', balance=200, currency='USD', as_of='2026-01-01')]})
    with db.get_conn() as conn:
        reports = list(conn.execute('SELECT balance,applied_current FROM source_balance_history ORDER BY id'))
    assert [(row['balance'], row['applied_current']) for row in reports] == [(100, 0), (200, 0)]


def test_corrections_are_inspectable_and_do_not_restage_posted_ids(store):
    from modules import sources
    source = sources.create_source('Cards', 'plaid', {'person_id': 1})
    internal = sources.get_source(source['id'])
    sources._apply_provider_result(internal, {'transactions': [provider_row()]})
    sources._apply_provider_result(internal, {'transactions': [provider_row(amount=-15)],
                                             'removed': [{'external_id': 'tx1'}]})
    assert len(sources.list_staged_files()) == 1
    changes = sources.list_source_changes(source['id'])
    assert {change['event_type'] for change in changes} == {'correction', 'removed'}
    assert db.get_transactions() == []


def test_current_provider_update_keeps_prior_values_and_matches_snapshot(store):
    from datetime import date
    from modules import sources
    today = date.today().isoformat()
    account = db.add_account(1, 'Current', 'checking', True, 500, 'USD')
    source = sources.create_source('Cards', 'plaid', {'account_map': {'A': account}})
    sources._apply_provider_result(sources.get_source(source['id']), {
        'balances': [dict(external_id='A', balance=600, currency='USD', as_of=today)]})
    assert db.get_account(account)['balance'] == 600
    assert next(row['balance'] for row in db.account_snapshots(account) if row['date'] == today) == 600
    with db.get_conn() as conn:
        previous = dict(conn.execute('SELECT * FROM source_balance_history').fetchone())
    assert previous['previous_current_balance'] == previous['previous_snapshot_balance'] == 500
    assert previous['applied_current'] == 1 and previous['balance'] == 600


def test_pending_to_posted_id_is_staged_and_identical_account_ids_do_not_collide(store):
    from modules import sources
    source = sources.create_source('Cards', 'plaid', {'person_id': 1})
    internal = sources.get_source(source['id'])
    pending = provider_row(); pending['state'] = 'pending'
    sources._apply_provider_result(internal, {'transactions': [pending]})
    assert sources.list_staged_files() == []
    sources._apply_provider_result(internal, {'transactions': [provider_row()]})
    sources._apply_provider_result(internal, {'transactions': [provider_row(account='card-B')]})
    assert {item['account_key'] for item in sources.list_staged_files()} == {'card-A', 'card-B'}


def test_folder_queue_checks_current_owner_and_handles_changed_files(store):
    import hashlib
    from modules import sources
    path = store / 'card.csv'
    path.write_bytes(b'Date,Description,Amount\n2026-10-01,Cafe,-12\n')
    db.record_import(1, hashlib.sha256(path.read_bytes()).hexdigest(), 'card.csv', 1, '2026-11-01')
    folder = sources.create_source('Card', 'folder', {'folder': str(store), 'person_id': 1})
    sources.pull_all()
    assert sources.list_staged_files() == []
    sources.update_source(folder['id'], {'config': {'person_id': 2}})
    assert sources.list_staged_files()[0]['person_id'] == 2
    sources.update_source(folder['id'], {'config': {'person_id': 1}})
    path.write_bytes(b'Date,Description,Amount\n2026-10-02,Market,-9\n')
    sources.pull_all()
    assert len(sources.list_staged_files()) == 1


def test_duplicate_balance_destinations_are_rejected_before_any_update(store):
    from modules import sources
    account = db.add_account(1, 'Checking', 'checking', True, 500, 'USD')
    config = {'account_map': {'A': account, 'B': str(account)}}
    with pytest.raises(ValueError, match='different local account'):
        sources.create_source('Bank', 'plaid', config)
    source = sources.create_source('Bank', 'plaid', {'account_map': {'A': account}})
    with pytest.raises(ValueError, match='different local account'):
        sources.update_source(source['id'], {'config': config})
    internal = sources.get_source(source['id'])
    assert internal['config']['account_map'] == {'A': account}
    # A mapping saved before validation was introduced must also fail safely.
    internal['config'] = config
    reports = [dict(external_id=key, balance=20, currency='USD', as_of='2099-01-01') for key in ('A','B')]
    with pytest.raises(ValueError, match='different local account'):
        sources._apply_provider_result(internal, {'balances': reports})
    assert db.get_account(account)['balance'] == 500
