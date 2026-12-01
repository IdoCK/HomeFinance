"""Optional read-only source adapters. Nothing here places trades or payments."""
import json
import subprocess
import sys
import time
from datetime import date, datetime, timezone
from pathlib import Path
from xml.etree import ElementTree as ET
import httpx


class ConnectionSetupError(ValueError):
    pass


def _date(value):
    value = str(value or '')[:10]
    if len(value) == 8 and value.isdigit():
        return f'{value[:4]}-{value[4:6]}-{value[6:]}'
    return date.fromisoformat(value).isoformat()


def plaid_request(config, endpoint, body=None):
    env = config.get('environment','production')
    if env not in ('sandbox','production'):
        raise ConnectionSetupError('Choose production or sandbox for Plaid')
    if not config.get('client_id') or not config.get('secret'):
        raise ConnectionSetupError('Add your Plaid client ID and secret after obtaining provider access.')
    payload = {'client_id':config['client_id'],'secret':config['secret'],**(body or {})}
    if config.get('access_token') and 'access_token' not in payload:
        payload['access_token'] = config['access_token']
    response = httpx.post(f'https://{env}.plaid.com/{endpoint}',json=payload,timeout=35)
    if response.status_code != 200:
        # Never copy requests, tokens or raw remote errors into logs/UI.
        try:
            code = response.json().get('error_code','PROVIDER_ERROR')
        except ValueError:
            code = 'PROVIDER_ERROR'
        raise ConnectionSetupError('Plaid could not complete the request (' + str(code)[:80] + '). Check the connection in Sources.')
    return response.json()


def plaid_transaction(t, accounts):
    account = accounts.get(t['account_id'],{})
    return dict(external_id=t['transaction_id'],account_key=t['account_id'],date=t['date'],
        description=t.get('merchant_name') or t.get('name') or 'Transaction',amount=-float(t['amount']),
        currency=t.get('iso_currency_code') or t.get('unofficial_currency_code') or '',
        category='Uncategorized',source='credit_card' if account.get('type') == 'credit' else 'bank',
        included=True,state='pending' if t.get('pending') else 'posted',pending_transaction_id=t.get('pending_transaction_id'))


def pull_plaid(config):
    if not config.get('access_token'):
        raise ConnectionSetupError('Connect an account through Plaid Link, or add a previously authorized access token.')
    if config.get('environment') == 'sandbox':
        raise ConnectionSetupError('Sandbox data is not allowed in the real household ledger. Use production for a live source.')
    accounts_data = plaid_request(config,'accounts/get')
    accounts = {a['account_id']:a for a in accounts_data.get('accounts',[])}
    item = plaid_request(config,'item/get')
    status = item.get('status',{})
    data_as_of = (status.get('transactions') or status.get('investments') or {}).get('last_successful_update')
    transactions, changed, removed = [], [], []
    cursor = config.get('cursor')
    if config.get('product','transactions') == 'transactions':
        for _ in range(100):
            body = {'count':500}
            if cursor:
                body['cursor'] = cursor
            page = plaid_request(config,'transactions/sync',body)
            transactions.extend(plaid_transaction(t,accounts) for t in page.get('added',[]))
            changed.extend(plaid_transaction(t,accounts) for t in page.get('modified',[]))
            removed.extend(page.get('removed',[]))
            cursor = page.get('next_cursor')
            if not page.get('has_more'):
                break
        else:
            raise ConnectionSetupError('This initial import is too large for one pull. Narrow the provider history range.')
    balances=[]
    for key,a in accounts.items():
        b=a.get('balances',{})
        if b.get('current') is None:
            continue
        balances.append(dict(external_id=key,name=a.get('name','Account'),balance=float(b['current']),
            currency=b.get('iso_currency_code') or '',kind=a.get('subtype') or a.get('type','other'),
            is_asset=a.get('type') not in ('credit','loan'),as_of=data_as_of[:10] if data_as_of else None))
    return dict(transactions=transactions,modified=changed,removed=removed,balances=balances,data_as_of=data_as_of,cursor=cursor,
        message='Downloaded provider-available data. New statement rows are ready for review; balances are updated only for mapped accounts.')


def parse_ibkr_report(raw):
    if len(raw) > 30*1024*1024 or b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
        raise ConnectionSetupError('Unsupported or oversized IBKR report')
    tree=ET.fromstring(raw)
    balances=[]
    for statement in tree.iter('FlexStatement'):
        account=statement.get('accountId')
        values=list(statement.iter('EquitySummaryByReportDateInBase'))
        if not values:
            values=list(statement.iter('EquitySummaryByReportDate'))
        if not values:
            continue
        value=sorted(values,key=lambda e:e.get('reportDate',''))[-1]
        amount=value.get('total')
        if not account or amount is None:
            continue
        on=_date(value.get('reportDate') or statement.get('toDate'))
        currency=value.get('currency') or statement.get('currency')
        if not currency or currency=='BASE_SUMMARY':
            raise ConnectionSetupError('Include the account base currency in your Flex report.')
        balances.append(dict(external_id=account,name='Interactive Brokers '+account[-4:],balance=float(amount),currency=currency,kind='investment',is_asset=True,as_of=on))
    if not balances:
        raise ConnectionSetupError('Include Equity Summary in Base and report dates in the saved IBKR Flex query.')
    return dict(balances=balances,transactions=[],modified=[],removed=[],data_as_of=max(b['as_of'] for b in balances),
        message='Downloaded the latest available Flex report; investment values use its report date.')


def pull_ibkr(config):
    if not config.get('token') or not config.get('query_id'):
        raise ConnectionSetupError('Enable IBKR Flex Web Service, then add its token and saved query ID.')
    base='https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/'
    headers={'User-Agent':'HomeFinance/1.0'}
    response=httpx.get(base+'SendRequest',params={'t':config['token'],'q':config['query_id'],'v':'3'},headers=headers,timeout=35)
    if response.status_code != 200:
        raise ConnectionSetupError('IBKR could not generate the report. Check your Flex connection.')
    tree=ET.fromstring(response.content)
    reference=tree.findtext('ReferenceCode')
    if not reference:
        raise ConnectionSetupError('IBKR declined the report request. Check token expiry and query permissions.')
    for attempt in range(6):
        response=httpx.get(base+'GetStatement',params={'t':config['token'],'q':reference,'v':'3'},headers=headers,timeout=35)
        if response.status_code == 200 and b'FlexQueryResponse' in response.content:
            return parse_ibkr_report(response.content)
        if attempt<5:
            time.sleep(2)
    raise ConnectionSetupError('IBKR report is still being prepared. Try Pull latest again shortly.')


def pull_israeli(config):
    if config.get('company') not in ('discount','isracard','visaCal','max','leumi','hapoalim'):
        raise ConnectionSetupError('Choose the bank/card issuer for the Israeli connection.')
    if not config.get('credentials'):
        raise ConnectionSetupError('Add connection credentials locally, or continue using statement imports.')
    script=Path(__file__).resolve().parent.parent/'scripts'/'pull-israeli.mjs'
    try:
        run=subprocess.run(['node',str(script)],input=json.dumps(config),capture_output=True,text=True,encoding='utf8',timeout=150,cwd=str(script.parent))
        data=json.loads(run.stdout)
    except (OSError,subprocess.TimeoutExpired,ValueError):
        raise ConnectionSetupError('The Israeli connector helper is unavailable. Install its optional dependencies or import the statement file.') from None
    if not data.get('success'):
        raise ConnectionSetupError('The Israeli connection needs attention: '+str(data.get('code','LOGIN_REQUIRED'))[:80]+'. A verification code or manual export may be needed.')
    return data['result']
