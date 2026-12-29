"""Replaceable source registry; pulling stages statements, never rewrites history."""
import csv
import hashlib
import io
import json
import math
import threading
from datetime import date, datetime, timezone
from pathlib import Path
from modules import database as db, connectors

_PULL_LOCK=threading.Lock()
SECRET_KEYS={'secret','token','access_token','credentials','password','public_token'}
PROVIDERS=[
    dict(id='folder',name='Statement folder',description='Read new CSV and Excel files from a folder on this computer.',configured=True,fields=['folder','person_id','account_key','currency']),
    dict(id='manual',name='Manual account',description='Keep using recorded balances and statement imports.',configured=True,fields=[]),
    dict(id='plaid',name='BofA / Schwab via Plaid',description='Requires authorized production access. Actual institution and account coverage must be verified.',configured=False,fields=['client_id','secret','access_token','person_id','product','redirect_uri']),
    dict(id='ibkr',name='Interactive Brokers Flex',description='Saved Equity Summary in Base report, Flex token and query ID. Availability depends on your account.',configured=False,fields=['token','query_id','account_id']),
    dict(id='israeli',name='Discount / Isracard',description='Optional local scraper helper; issuer support and sign-in must be tested.',configured=False,fields=['company','credentials','person_id']),
]


def _now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def ensure_schema():
    with db.get_conn() as c:
        c.executescript('''CREATE TABLE IF NOT EXISTS finance_sources(
            id INTEGER PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, enabled INTEGER NOT NULL,
            config TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'setup_needed', last_attempt TEXT,
            last_success TEXT, data_as_of TEXT, message TEXT);
        CREATE TABLE IF NOT EXISTS source_staged(
            source_id INTEGER NOT NULL, path TEXT NOT NULL, filename TEXT NOT NULL,
            content_hash TEXT NOT NULL, PRIMARY KEY(source_id,path));
        CREATE TABLE IF NOT EXISTS source_account_links(
            source_id INTEGER NOT NULL, external_id TEXT NOT NULL, account_id INTEGER NOT NULL,
            PRIMARY KEY(source_id,external_id));
        CREATE TABLE IF NOT EXISTS source_event_log(
            id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL, external_id TEXT NOT NULL,
            event_type TEXT NOT NULL, payload_hash TEXT NOT NULL, payload TEXT NOT NULL, received_at TEXT NOT NULL,
            UNIQUE(source_id,external_id,event_type,payload_hash));
        CREATE TABLE IF NOT EXISTS source_balance_history(
            id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL, external_id TEXT NOT NULL,
            account_id INTEGER NOT NULL, report_date TEXT NOT NULL, balance REAL NOT NULL,
            currency TEXT NOT NULL, received_at TEXT NOT NULL, applied_current INTEGER NOT NULL,
            previous_current_balance REAL, previous_current_updated_at TEXT,
            previous_snapshot_balance REAL, previous_snapshot_currency TEXT);''')
        c.execute('BEGIN IMMEDIATE')
        staged_columns={row['name'] for row in c.execute('PRAGMA table_info(source_staged)')}
        for column,kind in (('person_id','INTEGER'),('account_key','TEXT')):
            if column not in staged_columns:
                c.execute(f'ALTER TABLE source_staged ADD COLUMN {column} {kind}')


def _redact(config):
    return {k:v for k,v in config.items() if k not in SECRET_KEYS and k not in ('cursor',)}


def _public(row):
    value=dict(row)
    config=json.loads(value['config'])
    value['config']=_redact(config)
    value['has_credentials']=any(config.get(k) for k in SECRET_KEYS)
    value['enabled']=bool(value['enabled'])
    return value


def list_sources():
    ensure_schema()
    with db.get_conn() as c:
        return [_public(r) for r in c.execute('SELECT * FROM finance_sources ORDER BY id')]


def get_source(source_id):
    ensure_schema()
    with db.get_conn() as c:
        row=c.execute('SELECT * FROM finance_sources WHERE id=?',(source_id,)).fetchone()
    if row is None:
        raise ValueError('Source not found')
    data=dict(row);data['config']=json.loads(data['config']);data['enabled']=bool(data['enabled'])
    return data


def _validate_mapping(config):
    mapping = config.get('account_map', {})
    if not isinstance(mapping, dict):
        raise connectors.ConnectionSetupError('Choose a local account for each mapped balance.')
    destinations = set()
    for value in mapping.values():
        if value is None or value == '':
            continue
        if not str(value).isascii() or not str(value).isdigit() or len(str(value)) > 19 or not 0 < int(value) < 2**63:
            raise connectors.ConnectionSetupError('Choose a valid local account.')
        if int(value) in destinations:
            raise connectors.ConnectionSetupError('Choose a different local account for each connected balance.')
        destinations.add(int(value))


def create_source(name,provider,config,enabled=True):
    if provider not in {p['id'] for p in PROVIDERS} or not name.strip() or len(name)>100:
        raise ValueError('Choose a provider and a source name')
    if not isinstance(config,dict) or len(json.dumps(config))>20000:
        raise ValueError('Invalid source configuration')
    _validate_mapping(config)
    ensure_schema()
    with db.get_conn() as c:
        cur=c.execute('INSERT INTO finance_sources(name,provider,enabled,config,status) VALUES (?,?,?,?,?)',
            (name.strip(),provider,int(enabled),json.dumps(config),'manual' if provider=='manual' else 'setup_needed'))
        sid=cur.lastrowid
    return next(s for s in list_sources() if s['id']==sid)


def update_source(source_id,values):
    current=get_source(source_id)
    name=values.get('name',current['name']).strip()
    if not name or len(name)>100:
        raise ValueError('Enter a source name')
    changes = values.get('config', {})
    if not isinstance(changes, dict):
        raise ValueError('Invalid source configuration')
    config = {**current['config'], **changes}
    if 'account_map' in changes:
        _validate_mapping(config)
    with db.get_conn() as c:
        c.execute('UPDATE finance_sources SET name=?,enabled=?,config=? WHERE id=?',
            (name,int(values.get('enabled',current['enabled'])),json.dumps(config),source_id))
    return next(s for s in list_sources() if s['id']==source_id)


def _stage_file(source_id,path,filename=None,person_id=None,account_key=None):
    resolved=path.resolve(strict=True)
    if not resolved.is_file() or resolved.stat().st_size>10*1024*1024:
        return False
    digest=hashlib.sha256(resolved.read_bytes()).hexdigest()
    config=get_source(source_id)['config']
    person_id=config.get('person_id') if person_id is None else person_id
    account_key=config.get('account_key') if account_key is None else account_key
    with db.get_conn() as c:
        old=c.execute('SELECT content_hash FROM source_staged WHERE source_id=? AND path=?',(source_id,str(resolved))).fetchone()
        c.execute('INSERT INTO source_staged(source_id,path,filename,content_hash,person_id,account_key) VALUES (?,?,?,?,?,?) ON CONFLICT(source_id,path) DO UPDATE SET content_hash=excluded.content_hash,filename=excluded.filename,person_id=excluded.person_id,account_key=excluded.account_key',
            (source_id,str(resolved),filename or resolved.name,digest,person_id,account_key))
    return old is None or old[0]!=digest


def list_staged_files():
    ensure_schema()
    with db.get_conn() as c:
        rows=[dict(r) for r in c.execute('SELECT s.*,f.provider,f.config FROM source_staged s JOIN finance_sources f ON f.id=s.source_id WHERE f.enabled=1 ORDER BY s.source_id,s.filename')]
        imported={(r['person_id'],r['file_hash']) for r in c.execute('SELECT person_id,file_hash FROM imported_files')}
    result=[]
    for r in rows:
        p=Path(r['path'])
        if not p.is_file():
            continue
        config = json.loads(r['config'])
        if r['provider'] == 'folder':
            # Folder defaults can change after a scan. Match the owner used by parse_staged.
            r['person_id'] = config.get('person_id')
            r['account_key'] = config.get('account_key')
        # Avoid showing known byte-identical exports repeatedly. No files are moved.
        if r['person_id'] is not None and (r['person_id'],r['content_hash']) in imported:
            continue
        allowed=Path(config['folder']).expanduser().resolve() if r['provider']=='folder' and config.get('folder') else (db.DB_PATH.parent/'source-cache'/str(r['source_id'])).resolve()
        if not p.resolve().is_relative_to(allowed):
            continue
        result.append({k:r[k] for k in ('source_id','path','filename','person_id','account_key')})
    return result


def list_source_changes(source_id,limit=500):
    """Inspectable corrections retained separately from the household ledger."""
    get_source(source_id)
    with db.get_conn() as c:
        rows=c.execute("SELECT * FROM source_event_log WHERE source_id=? AND event_type IN ('modified','removed','correction') ORDER BY id DESC LIMIT ?",(source_id,max(1,min(int(limit),500))))
        return [{**dict(row),'payload':json.loads(row['payload'])} for row in rows]


def _apply_provider_result(source,result):
    sid=source['id'];config=source['config'];new_files=0
    _validate_mapping(config)
    cache=db.DB_PATH.parent/'source-cache'/str(sid)
    cache.mkdir(parents=True,exist_ok=True)
    groups={};events=[]
    # Keep provider changes as new immutable events. Corrections require review;
    # pending rows never enter actual-spend totals automatically.
    ensure_schema()
    with db.get_conn() as c:
        for event_type in ('transactions','modified','removed'):
            for t in result.get(event_type,[]):
                ext=str(t.get('external_id') or t.get('transaction_id') or '')
                if not ext:
                    continue
                payload=json.dumps(t,sort_keys=True)
                digest=hashlib.sha256(payload.encode()).hexdigest()
                if c.execute('SELECT 1 FROM source_event_log WHERE source_id=? AND external_id=? AND payload_hash=? AND event_type IN (?,?)',
                             (sid,ext,digest,event_type,'correction' if event_type=='transactions' else event_type)).fetchone():
                    continue
                previous=list(c.execute("SELECT payload FROM source_event_log WHERE source_id=? AND external_id=? AND event_type='transactions'",(sid,ext)))
                was_posted=any(json.loads(row['payload']).get('state','posted')=='posted' and
                               json.loads(row['payload']).get('account_key','default')==t.get('account_key','default') for row in previous)
                recorded_type='correction' if event_type=='transactions' and was_posted else event_type
                events.append((sid,ext,recorded_type,digest,payload,_now()))
                if not was_posted and event_type=='transactions' and t.get('state','posted')=='posted':
                    groups.setdefault(t.get('account_key','default'),[]).append(t)
    for account,rows in groups.items():
        digest=hashlib.sha256(json.dumps(rows,sort_keys=True).encode()).hexdigest()[:20]
        filename=cache/(hashlib.sha256(str(account).encode()).hexdigest()[:10]+'-'+digest+'.csv')
        out=io.StringIO();writer=csv.DictWriter(out,fieldnames=['date','description','amount','currency','category','source','external_id'])
        writer.writeheader()
        for row in rows:
            writer.writerow({k:row.get(k,'') for k in writer.fieldnames})
        filename.write_text(out.getvalue(),encoding='utf-8-sig')
        if filename.stat().st_size>10*1024*1024:
            raise connectors.ConnectionSetupError('Provider statement exceeds the 10 MB review limit. Narrow its date range before retrying.')
        new_files+=int(_stage_file(sid,filename,person_id=config.get('person_id'),account_key=str(account)))
    # Cache files must exist and be staged before acknowledging events or the
    # provider cursor. Failed writes are retried with the same provider IDs.
    with db.get_conn() as c:
        c.executemany('INSERT OR IGNORE INTO source_event_log(source_id,external_id,event_type,payload_hash,payload,received_at) VALUES (?,?,?,?,?,?)',events)
    # Update only an explicit local account mapping; never create a second copy
    # of a manually-entered investment account just because a provider is linked.
    unmapped=updated_balances=historical_balances=0
    balances=result.get('balances',[])
    for balance in balances:
        ext=str(balance['external_id'])
        mapped=(config.get('account_map') or {}).get(ext)
        if mapped is None and len(balances)==1:
            mapped=config.get('account_id')
        if not mapped:
            unmapped+=1;continue
        account=db.get_account(int(mapped))
        if not account or account.get('currency','USD')!=balance['currency'] or not balance.get('as_of') or (config.get('person_id') is not None and account.get('person_id') not in (None,int(config['person_id']))):
            unmapped+=1;continue
        amount=float(balance['balance'])
        if not math.isfinite(amount):
            continue
        try:
            as_of=date.fromisoformat(balance['as_of']).isoformat()
        except (ValueError,TypeError):
            unmapped+=1;continue
        with db.get_conn() as c:
            c.execute('BEGIN IMMEDIATE')
            # Persist the provider report and the previous local values before
            # updating the current figure and its same-day snapshot together.
            # Older reports remain immutable evidence outside the raw history.
            current=c.execute('SELECT balance,updated_at FROM accounts WHERE id=?',(int(mapped),)).fetchone()
            latest=c.execute('SELECT MAX(date) FROM balance_snapshots WHERE account_id=?',(int(mapped),)).fetchone()[0]
            previous=c.execute('SELECT balance,currency FROM balance_snapshots WHERE account_id=? AND date=?',(int(mapped),as_of)).fetchone()
            current_date=str(current['updated_at'] or '')[:10]
            applied=as_of<=date.today().isoformat() and as_of>=max(latest or '',current_date)
            c.execute('''INSERT INTO source_balance_history(source_id,external_id,account_id,report_date,balance,currency,
                         received_at,applied_current,previous_current_balance,previous_current_updated_at,
                         previous_snapshot_balance,previous_snapshot_currency) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)''',
                      (sid,ext,int(mapped),as_of,amount,balance['currency'],_now(),int(applied),current['balance'],current['updated_at'],
                       previous['balance'] if previous else None,previous['currency'] if previous else None))
            if applied:
                c.execute('''INSERT INTO balance_snapshots(account_id,date,balance,currency) VALUES (?,?,?,?)
                             ON CONFLICT(account_id,date) DO UPDATE SET balance=excluded.balance,currency=excluded.currency''',
                          (int(mapped),as_of,amount,balance['currency']))
                c.execute('UPDATE accounts SET balance=?,updated_at=? WHERE id=?',(amount,as_of+'T00:00:00',int(mapped)))
                c.execute("INSERT OR REPLACE INTO balance_origins(account_id,date,source) VALUES (?,?, 'connected')",
                          (int(mapped),as_of))
                updated_balances+=1
            else:
                historical_balances+=1
            c.execute('INSERT INTO source_account_links VALUES (?,?,?) ON CONFLICT(source_id,external_id) DO UPDATE SET account_id=excluded.account_id',(sid,ext,int(mapped)))
    if result.get('cursor'):
        update_source(sid,{'config':{'cursor':result['cursor']}})
    message=result.get('message','Pulled available data.')
    message+=f' Retrieved {len(balances)} dated balance report(s); updated {updated_balances} current local balance(s).'
    if historical_balances:
        message+=f' Retained {historical_balances} older report(s) in source history without changing current balances or ledger snapshots.'
    if unmapped:
        message+=f' {unmapped} account balances need a local account mapping or dated provider balance before updating.'
    corrections=sum(event[2] in ('modified','removed','correction') for event in events)
    if corrections:
        message+=f' {corrections} provider corrections were retained for review; historical ledger rows were not changed.'
    return new_files,message


def _pull_one(source):
    sid=source['id'];provider=source['provider'];config=source['config'];now=_now()
    with db.get_conn() as c:
        c.execute('UPDATE finance_sources SET last_attempt=? WHERE id=?',(now,sid))
    try:
        if provider=='manual':
            status='manual';message='Update balances manually or import statement files.';new_files=0;as_of=None
        elif provider=='folder':
            folder=Path(config.get('folder','')).expanduser()
            if not config.get('folder') or not folder.is_dir():
                raise connectors.ConnectionSetupError('Choose an existing statement folder on this computer.')
            root=folder.resolve();new_files=0
            for path in sorted(root.iterdir()):
                if path.suffix.lower() in ('.csv','.tsv','.xlsx','.xls') and path.resolve().is_relative_to(root):
                    new_files+=int(_stage_file(sid,path))
            status='ready';message='Statement files are ready for review in Import. Files are never moved or deleted.';as_of=None
        else:
            adapter={'plaid':connectors.pull_plaid,'ibkr':connectors.pull_ibkr,'israeli':connectors.pull_israeli}[provider]
            result=adapter(config)
            new_files,message=_apply_provider_result(source,result)
            status='ready';as_of=result.get('data_as_of')
        with db.get_conn() as c:
            if status=='ready':
                c.execute('UPDATE finance_sources SET status=?,message=?,last_success=?,data_as_of=? WHERE id=?',(status,message,_now(),as_of,sid))
            else:
                c.execute('UPDATE finance_sources SET status=?,message=? WHERE id=?',(status,message,sid))
    except connectors.ConnectionSetupError as e:
        status='setup_needed';message=str(e);new_files=0
        with db.get_conn() as c:
            c.execute('UPDATE finance_sources SET status=?,message=? WHERE id=?',(status,message,sid))
    except Exception:
        status='error';message='This source could not update. Previous data is unchanged; check its settings and try again.';new_files=0
        with db.get_conn() as c:
            c.execute('UPDATE finance_sources SET status=?,message=? WHERE id=?',(status,message,sid))
    return dict(source_id=sid,name=source['name'],status=status,message=message,new_files=new_files)


def pull_all():
    if not _PULL_LOCK.acquire(blocking=False):
        return dict(results=[],finished_at=_now(),running=True)
    try:
        sources=[get_source(s['id']) for s in list_sources() if s['enabled']]
        # Each source commits independently; one failure cannot prevent later pulls.
        results=[_pull_one(source) for source in sources]
        return dict(results=results,finished_at=_now(),running=False)
    finally:
        _PULL_LOCK.release()
