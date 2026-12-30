"""Verify the static site without a Python app server."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
import re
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
                expect(page.get_by_text('Spending mix')).to_be_visible()
                expect(page.get_by_role('button', name='Household', exact=True)).to_have_attribute('aria-pressed', 'true')
                page.evaluate('document.fonts.ready')
                summary = page.get_by_role('region', name='Monthly funds summary').bounding_box()
                edit = page.get_by_role('button', name='Edit dashboard').bounding_box()
                assert (edit['y'], edit['height']) == (summary['y'], summary['height'])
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
                expect(page.get_by_text('Spending mix')).to_be_visible()
                grip = page.get_by_role('button', name='Reorder Spending mix')
                target = page.get_by_role('heading', name='Category changes')
                nav = page.get_by_role('navigation', name='Main navigation')
                expect(nav.get_by_role('link', name='Import', exact=True)).to_be_disabled()
                expect(nav.get_by_role('button', name='Checklist', exact=True)).to_be_disabled()
                expect(nav.get_by_role('button', name='Open navigation')).to_be_visible()
                grip.hover()
                bounds = target.bounding_box()
                page.mouse.down()
                page.mouse.move(bounds['x'] + 20, bounds['y'] + 10, steps=8)
                # The neighboring card must move into the vacant slot before release.
                page.wait_for_function('''() => {
                    const card = document.querySelector('.db-changes');
                    return card.getBoundingClientRect().left < window.innerWidth / 2;
                }''')
                # A correct final order can still flash the original layout for a frame.
                page.evaluate('''() => {
                    window.dropFrames = new Promise(resolve => {
                        const positions = [];
                        const sample = () => {
                            const left = selector => document.querySelector(selector).getBoundingClientRect().left;
                            positions.push(left('.ls-mix') > left('.db-changes'));
                            if (positions.length < 6) requestAnimationFrame(sample);
                            else resolve(positions);
                        };
                        window.addEventListener('pointerup', sample, {once: true});
                    });
                }''')
                page.mouse.up()
                frames = page.evaluate('window.dropFrames')
                assert all(frames), f'Cards jumped back during drop: {frames}'
                expect(page.locator('[data-block]').first.get_by_role('heading', name='Category changes')).to_be_visible()
                expect(page.locator('.db-block[style*="order:"]')).to_have_count(0)
                page.get_by_role('button', name='Select trend categories').click()
                housing = page.get_by_role('button', name='Housing', exact=True)
                housing.click()
                expect(housing).to_have_attribute('aria-pressed', 'true')
                page.get_by_role('button', name='Done', exact=True).click()
                page.get_by_role('button', name='Remove Housing from trends').click()
                page.get_by_role('button', name='Abby', exact=True).click()
                expect(page.get_by_role('button', name='Abby', exact=True)).to_have_attribute('aria-pressed', 'true')
                page.get_by_role('button', name='Open navigation').click()
                page.get_by_role('combobox', name='Display currency').select_option('ILS')
                expect(page.get_by_text('Spending mix')).to_be_visible()
                expect(nav.get_by_role('link', name='Import', exact=True)).to_be_disabled()
                for label in ('Home', 'Ledger', 'Budgets', 'Net worth'):
                    expect(nav.get_by_role('link', name=label, exact=True)).to_be_enabled()
                for label in ('Analysis', 'Plan', 'Recurring', 'Goals', 'Events',
                              'Financial security', 'Sources', 'Import', 'Chart Studio',
                              'Settings', 'Guide'):
                    tab = page.get_by_role('link', name=label, exact=True)
                    expect(tab).to_be_visible()
                    expect(tab).to_be_disabled()
                    assert tab.get_attribute('href') is None
                page.keyboard.press('Escape')
                page.get_by_role('button', name='Expand category trends').click()
                trends = page.get_by_role('dialog', name='Category trends')
                expect(trends.get_by_role('slider', name='Inspect monthly category spending')).to_be_visible()
                trends.get_by_role('button', name='All', exact=True).click()
                trends.get_by_role('button', name='Close category trends').click()
                nav.get_by_role('link', name='Net worth').click()
                expect(page.get_by_test_id('networth-total')).to_be_visible()
                page.get_by_role('button', name='Assets', exact=True).click()
                page.get_by_role('button', name='6M', exact=True).click()
                expect(page.get_by_role('slider', name='Assets history')).to_be_visible()
                account = page.get_by_role('button', name=re.compile('^(Show|Hide) history for Abby checking,'))
                account.click()
                expect(account).to_have_attribute('aria-expanded', 'true')
                expect(page.get_by_role('slider', name='Abby checking balance history')).to_be_visible()
                nav.get_by_role('link', name='Ledger').click()
                expect(page.get_by_role('textbox', name='Search Description column')).to_be_visible()
                page.get_by_role('searchbox', name='Search transactions').fill('Harbor Grocer')
                table = page.get_by_role('table')
                expect(table.get_by_text('Harbor Grocer', exact=True).first).to_be_visible()
                expect(table.get_by_text('Riverside rent', exact=True)).to_have_count(0)
                expect(page.get_by_role('link', name='+ Import')).to_have_count(0)
                page.reload()
                expect(page.get_by_role('searchbox', name='Search transactions')).to_be_visible()
                assert all(url.startswith(base) for url in requests), requests
                assert not errors, errors
                browser.close()
        finally:
            server.shutdown()
            thread.join()


if __name__ == '__main__':
    verify(Path(sys.argv[1]).resolve())
