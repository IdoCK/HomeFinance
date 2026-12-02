"""Verify the static site without a Python app server."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
from threading import Thread

from playwright.sync_api import expect, sync_playwright


def verify(directory):
    handler = partial(SimpleHTTPRequestHandler, directory=directory)
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch()
                page = browser.new_page(viewport={'width': 1440, 'height': 1000})
                requests = []
                errors = []
                page.on('request', lambda request: requests.append(request.url))
                page.on('pageerror', lambda error: errors.append(str(error)))
                base = f'http://127.0.0.1:{server.server_port}/HomeFinance/'
                page.goto(base)
                expect(page.get_by_text('Where the spending went')).to_be_visible()
                expect(page.get_by_role('button', name='Household', exact=True)).to_have_attribute('aria-pressed', 'true')
                page.evaluate('document.fonts.ready')
                month = page.get_by_role('heading', level=1)
                previous = page.get_by_role('button', name='Previous month', exact=True)
                following = page.get_by_role('button', name='Next month', exact=True)
                initial_month = month.inner_text()
                initial_positions = [arrow.bounding_box() for arrow in (previous, following)]
                assert all(initial_positions)
                previous.click()
                expect(month).not_to_have_text(initial_month)
                assert [arrow.bounding_box() for arrow in (previous, following)] == initial_positions
                following.click()
                expect(month).to_have_text(initial_month)
                expect(page.get_by_text('Where the spending went')).to_be_visible()
                page.get_by_role('button', name='Abby', exact=True).click()
                expect(page.get_by_role('button', name='Abby', exact=True)).to_have_attribute('aria-pressed', 'true')
                page.get_by_role('combobox', name='Display currency').select_option('ILS')
                expect(page.get_by_text('Where the spending went')).to_be_visible()
                nav = page.get_by_role('navigation', name='Main navigation')
                for label in ('Home', 'Trends', 'Transactions'):
                    expect(nav.get_by_role('link', name=label, exact=True)).to_be_enabled()
                for label in ('Analysis', 'Plan', 'Category budgets', 'Recurring', 'Goals', 'Events',
                              'Net worth', 'Financial Security', 'Sources', 'Import statements', 'Studio',
                              'AI insights', 'Settings', 'Guide'):
                    tab = nav.get_by_role('link', name=label, exact=True)
                    expect(tab).to_be_visible()
                    expect(tab).to_be_disabled()
                    assert tab.get_attribute('href') is None
                nav.get_by_role('link', name='Trends').click()
                expect(page.get_by_text('Spending by category over time', exact=True)).to_be_visible()
                nav.get_by_role('link', name='Transactions').click()
                page.get_by_role('searchbox', name='Search transactions').fill('Harbor Grocer')
                table = page.get_by_role('table')
                expect(table.get_by_text('Harbor Grocer', exact=True).first).to_be_visible()
                expect(table.get_by_text('Riverside rent', exact=True)).to_have_count(0)
                expect(page.get_by_role('link', name='+ Import')).to_have_count(0)
                page.reload()
                expect(page.get_by_role('heading', name='Transactions', exact=True)).to_be_visible()
                assert all(url.startswith(base) for url in requests), requests
                assert not errors, errors
                browser.close()
        finally:
            server.shutdown()
            thread.join()


if __name__ == '__main__':
    verify(Path(sys.argv[1]).resolve())
