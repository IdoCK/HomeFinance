"""Verify a packaged app against retained synthetic legacy data, never a user DB."""
import argparse
from datetime import datetime
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import time

import httpx
from openpyxl import Workbook


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
MENU_ACCENTS = {'joint': '#81d1f0', 'you': '#89ceff', 'spouse': '#efa4bf'}


def _fixture_helpers():
    path = ROOT / 'tests' / 'test_legacy_data_compatibility.py'
    spec = importlib.util.spec_from_file_location('frozen_legacy_fixture', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def _stop(process):
    if process.poll() is not None:
        return
    if sys.platform == 'win32':
        result = subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'],
                                capture_output=True, text=True)
        if result.returncode and process.poll() is None:
            raise RuntimeError(f'Could not stop owned smoke process {process.pid}: {result.stderr}')
    else:
        process.terminate()
    process.wait(timeout=30)


def _start(exe, cwd, log_dir, label, startup_timeout):
    stdout_path, stderr_path = log_dir / f'{label}-stdout.log', log_dir / f'{label}-stderr.log'
    with stdout_path.open('wb') as stdout, stderr_path.open('wb') as stderr:
        process = subprocess.Popen([str(exe), '--no-browser', '--port', str(_free_port())],
                                   cwd=cwd, stdout=stdout, stderr=stderr,
                                   creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    deadline = time.monotonic() + startup_timeout
    try:
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise RuntimeError(f'Executable exited {process.returncode}: '
                                   f'{stderr_path.read_text(encoding="utf-8", errors="replace")[-6000:]}')
            text = stdout_path.read_text(encoding='utf-8', errors='replace')
            match = re.search(r'HomeFinance is running at (http://127\.0\.0\.1:\d+)', text)
            if match:
                base = match.group(1)
                try:
                    result = httpx.get(base + '/api/health', timeout=2)
                    if result.status_code == 200 and result.json() == {'status': 'ok'}:
                        return process, base
                except httpx.HTTPError:
                    pass
            time.sleep(.2)
        raise RuntimeError(f'Executable did not become healthy in {startup_timeout}s; see {log_dir}')
    except BaseException:
        _stop(process)
        raise


def _xlsx():
    book = Workbook()
    first = book.active
    first.title = 'Synthetic bank'
    first.append(['Date', 'Description', 'Amount', 'Running Bal.'])
    first.append(['01/03/2021', 'EXAMPLE XLSX salary', 500, 500])
    first.append(['01/04/2021', 'EXAMPLE XLSX groceries', -25, 475])
    second = book.create_sheet('Synthetic second sheet')
    second.append(['Date', 'Description', 'Amount', 'Running Bal.'])
    second.append(['01/05/2021', 'EXAMPLE XLSX cafe', -35, 440])
    stream = io.BytesIO()
    book.save(stream)
    return stream.getvalue()


def _browser(base, directory):
    from playwright.sync_api import sync_playwright, expect
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(viewport={'width': 1440, 'height': 1000})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.add_init_script("localStorage.setItem('hf-theme', 'dark')")
        page.goto(base, wait_until='networkidle')
        expect(page.get_by_role('heading', name='February 2020', exact=True)).to_be_visible()
        page.get_by_role('button', name='February 2020', exact=True).click()
        picker = page.get_by_role('dialog', name='Choose month and year')
        picker.get_by_label('Year', exact=True).select_option('2018')
        picker.get_by_role('button', name='January 2018', exact=True).click()
        expect(page.get_by_role('heading', name='January 2018', exact=True)).to_be_visible()
        menu = page.locator('.ls-bar')
        for label, persona in [('Household', 'joint'), ('Legacy B', 'spouse'), ('Legacy A', 'you')]:
            page.get_by_role('button', name=label, exact=True).click()
            expect(page.locator('html')).to_have_attribute('data-persona', persona)
            expect(menu).to_have_attribute('data-member', persona)
            selected = menu.get_by_role('button', name=label, exact=True)
            expect(selected).to_have_attribute('aria-pressed', 'true')
            accent = MENU_ACCENTS[persona].lstrip('#')
            red, green, blue = bytes.fromhex(accent)
            page.wait_for_function("""color => getComputedStyle(document.querySelector('.persona-rail'),
                '::before').backgroundColor === color""", arg=f'rgb({red}, {green}, {blue})')
        page.wait_for_load_state('networkidle')
        page.evaluate("""()=>{let e=document.createElement('div');e.textContent='ISOLATED EXECUTABLE UPGRADE FIXTURE - EXAMPLE AMOUNTS';e.style.cssText='position:fixed;bottom:0;left:0;right:0;z-index:99999;background:#ffe19a;color:#262329;text-align:center;padding:5px;font:700 12px sans-serif';document.body.append(e)}""")
        page.screenshot(path=str(directory / 'frozen-upgrade-home.png'), full_page=True)
        browser.close()
    assert not errors, errors
    return {'page_errors': errors, 'historical_month_switch': True, 'final_persona_palettes': True}


def run(exe, work_dir, browser_check=False, startup_timeout=180):
    exe = exe.resolve(strict=True)
    work_dir = work_dir.resolve()
    work_dir.mkdir(parents=True, exist_ok=False)
    install = work_dir / 'isolated-install'
    install.mkdir()
    data = install / 'data'
    data.mkdir()
    different_cwd = work_dir / 'different-working-directory'
    different_cwd.mkdir()
    copied_exe = install / 'HomeFinance.exe'
    shutil.copy2(exe, copied_exe)
    fixture = _fixture_helpers()
    database = data / 'finance.db'
    fixture._old_database(database)
    baseline = fixture._snapshot(database)
    marker = data / 'source-cache' / 'retained-marker.txt'
    marker.parent.mkdir()
    marker.write_text('Synthetic existing cache must survive application update.\n', encoding='utf-8')
    report = {'status': 'running', 'synthetic_only': True, 'exe': str(exe),
              'sha256': hashlib.sha256(exe.read_bytes()).hexdigest(), 'checks': []}
    report_path = work_dir / 'report.json'
    process = None
    try:
        process, base = _start(copied_exe, different_cwd, work_dir, 'first-start', startup_timeout)
        report['url'] = base
        report['checks'].append('frozen executable healthy without opening a browser')
        with httpx.Client(base_url=base, timeout=90) as client:
            def get(path, **params):
                response = client.get(path, params=params)
                response.raise_for_status()
                return response.json()

            build = get('/api/version')
            assert build['packaged'] and build['revision'] == get('/build.json')['revision']
            import os
            if os.getenv('GITHUB_SHA'):
                assert build['revision'] == os.environ['GITHUB_SHA']
            report['checks'].append('packaged frontend matches the build commit')
            assert get('/api/people') == [{'id': 1, 'name': 'Legacy A'}, {'id': 2, 'name': 'Legacy B'}]
            home = get('/api/home', person_id=1)
            assert home['month'] == '2020-02' and home['summary']['spend'] == 80
            assert {'2018-01', '2019-06', '2020-02'} <= set(get('/api/home')['months'])
            old = get('/api/home', person_id=1, month='2018-01')
            assert old['summary']['income'] == 1000 and old['summary']['spend'] == 100
            assert old['summary']['plan'] is None
            foreign = next(row for row in get('/api/transactions', person_id=2, display='USD') if row['id'] == 4)
            assert (foreign['original_amount'], foreign['original_currency'], foreign['amount']) == (-37, 'ILS', -10)
            for endpoint in ['/api/networth', '/api/goals', '/api/events', '/api/budgets', '/api/recurring', '/api/planning']:
                get(endpoint, person_id=1)
            assert fixture._snapshot(database, baseline) == baseline
            report['checks'].append('all original legacy table rows, member IDs, snapshots, goals, exclusions and native amounts unchanged')

            index = client.get('/')
            index.raise_for_status()
            assert index.headers['Cache-Control'] == 'no-store'
            launch_id = index.headers['X-HomeFinance-Launch']
            assert launch_id and f"{base}/?launch={launch_id}" in (work_dir / "first-start-stdout.log").read_text(encoding="utf-8", errors="replace")
            report['checks'].append('launcher URL matches the running server and the HTML is never cached')
            assets = re.findall(r'(?:src|href)="(/assets/[^\"]+)"', index.text)
            assert assets, 'Packaged frontend entry/assets missing'
            styles = []
            for asset in assets:
                response = client.get(asset)
                response.raise_for_status()
                assert response.content
                if asset.endswith('.css'):
                    styles.append(response.text)
            css = '\n'.join(styles)
            assert '.persona-rail' in css, 'Packaged frontend is missing the household selector'
            for persona, accent in MENU_ACCENTS.items():
                assert accent in css.lower(), f'Packaged frontend is missing the {persona} menu accent'
            for path in ['/analysis', '/transactions', '/plan', '/settings', '/homefinancelogo.png', '/api/guide']:
                response = client.get(path)
                response.raise_for_status()
                assert response.content
            report['checks'].append('bundled current frontend, final palettes, logo, deep links and portable guide available')

            response = client.post('/api/intake/parse', data={'person_id': '1', 'source': 'bank', 'currency': 'USD'},
                                   files=[('files', ('historic-bank.csv', fixture.CSV, 'text/csv'))])
            response.raise_for_status()
            preview = response.json()
            assert preview['files'][0]['already_imported'] is True
            body = {'files': [{key: file[key] for key in ('preview_id', 'person_id', 'account_key', 'rows')}
                              for file in preview['files']]}
            response = client.post('/api/intake/commit', json=body)
            response.raise_for_status()
            assert response.json()['imported'] == 0
            assert fixture._snapshot(database, baseline) == baseline
            report['checks'].append('repeat historical import inserts zero rows and preserves reviewed records')

            xls = (ROOT / 'tests/fixtures/frozen-smoke.xls').read_bytes()
            assert xls.startswith(bytes.fromhex('D0CF11E0A1B11AE1')), 'Expected genuine BIFF/OLE XLS fixture'
            response = client.post('/api/intake/parse', data={'person_id': '1', 'source': 'bank', 'currency': 'USD'},
                                   files=[('files', ('synthetic.csv', fixture.CSV.replace(b'LEGACY', b'EXAMPLE CSV'), 'text/csv')),
                                          ('files', ('synthetic.xlsx', _xlsx(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')),
                                          ('files', ('synthetic.xls', xls, 'application/vnd.ms-excel'))])
            response.raise_for_status()
            batch = response.json()
            counts = {name: sum(len(file['rows']) for file in batch['files'] if file['filename'] == name)
                      for name in ['synthetic.csv', 'synthetic.xlsx', 'synthetic.xls']}
            assert counts == {'synthetic.csv': 2, 'synthetic.xlsx': 3, 'synthetic.xls': 2}, counts
            assert fixture._snapshot(database, baseline) == baseline
            report['checks'].append('combined CSV, multi-sheet XLSX and genuine XLS parse correctly without saving financial rows')
            report['parsed_row_counts'] = counts
        layout = dict(version=1, headlines=["spend"], widgets=[{"kind": "mix"}], excluded=["Rent"])
        response = httpx.put(base + '/api/dashboard', json=dict(layout=layout, revision=0), timeout=20)
        response.raise_for_status()
        assert httpx.get(base + '/api/dashboard?person_id=1').json()['layout'] is None
        if browser_check:
            report['browser'] = _browser(base, work_dir)
        _stop(process)
        process = None
        assert fixture._snapshot(database, baseline) == baseline
        assert marker.read_text(encoding='utf-8').startswith('Synthetic existing cache')
        assert not (different_cwd / 'data' / 'finance.db').exists()
        process, base = _start(copied_exe, different_cwd, work_dir, 'second-start', startup_timeout)
        response = httpx.get(base + '/api/home', params={'person_id': 1, 'month': '2020-02'}, timeout=60)
        response.raise_for_status()
        assert response.json()['summary']['spend'] == 80
        assert fixture._snapshot(database, baseline) == baseline
        assert httpx.get(base + '/api/dashboard').json()['layout']['excluded'] == ['Rent']
        report['checks'].append('dashboard preferences survive restart and remain separate from personal views')
        report['checks'].append('second executable launch retains old records and cache at exe-adjacent data path, independent of working directory')
        report['status'] = 'passed'
    except BaseException as error:
        report['status'] = 'failed'
        report['error'] = f'{type(error).__name__}: {error}'
        raise
    finally:
        try:
            if process is not None:
                _stop(process)
        finally:
            report_path.write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps({'status': report['status'], 'report': str(report_path), 'checks': report['checks']}, indent=2))
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--exe', required=True, type=Path)
    parser.add_argument('--work-dir', type=Path,
                        default=ROOT / 'work' / f'frozen-smoke-{datetime.now():%Y%m%d-%H%M%S}')
    parser.add_argument('--browser-check', action='store_true')
    parser.add_argument('--startup-timeout', type=int, default=180)
    args = parser.parse_args()
    run(args.exe, args.work_dir, args.browser_check, args.startup_timeout)


if __name__ == '__main__':
    main()
