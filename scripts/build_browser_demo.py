"""Build the static demo from a freshly generated fictional ledger."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient

from modules import database as db
from modules.demo import seed_if_missing


def build(output):
    output.mkdir(parents=True, exist_ok=True)

    def write(name, data):
        (output / f'{name}.json').write_text(
            json.dumps(data, separators=(',', ':'), ensure_ascii=False, allow_nan=False), encoding='utf-8')

    old_path = db.DB_PATH
    try:
        with TemporaryDirectory(prefix='homefinance-browser-demo-') as temp:
            db.DB_PATH = Path(temp) / 'finance.db'
            seed_if_missing()
            from backend.main import create_app

            with TestClient(create_app()) as client:
                def get(path, **params):
                    response = client.get(f'/api{path}', params=params)
                    response.raise_for_status()
                    return response.json()

                people = get('/people')
                write('people', people)
                # The account history endpoint returns native-currency snapshots.
                accounts = get('/networth', display='USD')['accounts']
                write('account-history', {
                    str(a['id']): get(f"/networth/accounts/{a['id']}/history") for a in accounts
                })
                for person in [None, *(member['id'] for member in people)]:
                    for display in ('USD', 'ILS'):
                        scope = {'display': display}
                        if person is not None:
                            scope['person_id'] = person
                        transactions = get('/transactions', **scope)
                        months = sorted({transaction['date'][:7] for transaction in transactions})
                        if len(months) < 19:
                            raise ValueError('Expected at least 19 months of fictional activity')
                        home = {month: get('/home', month=month, compact=1, **scope) for month in months}
                        overview = {month: get('/overview', month=month, **scope) for month in months}
                        home['default'] = home[months[-1]]
                        overview['default'] = get('/overview', **scope)
                        write(f'{person or "household"}-{display}', {
                            'budgetSummary': get('/budgets/summary', **scope),
                            'projection': get('/networth/projection', **scope),
                            'growth': get('/networth/growth', **scope),
                            'worth': get('/networth', **scope), 'budgets': get('/budgets', **scope),
                            'safe': get('/planning', **scope)['comfortable_spending'],
                            'home': home, 'overview': overview, 'transactions': transactions,
                            'categoryHistory': get('/home/category-history', **scope),
                            'categoryTrend': get('/analysis/category-trend', **scope),
                        })
    finally:
        db.DB_PATH = old_path


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    build(parser.parse_args().output)
