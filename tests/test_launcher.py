import sys
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

import run_app


@pytest.fixture
def launcher(monkeypatch):
    # Real git subprocesses also start reader threads on Windows.
    monkeypatch.setattr('modules.version.build_info', lambda: {"label": "test build"})
    frontend = Mock()
    choose_port = Mock(return_value=32123)
    thread = Mock()
    run = Mock()
    app = SimpleNamespace(state=SimpleNamespace())
    monkeypatch.setattr(run_app.secrets, 'token_hex', lambda n: 'abc123')
    monkeypatch.setattr(run_app, 'ensure_frontend', frontend)
    monkeypatch.setattr(run_app, '_choose_port', choose_port)
    monkeypatch.setattr(run_app.threading, 'Thread', thread)
    monkeypatch.setitem(sys.modules, 'uvicorn', SimpleNamespace(run=run))
    monkeypatch.setitem(sys.modules, 'backend.main', SimpleNamespace(app=app))
    return SimpleNamespace(frontend=frontend, choose_port=choose_port, thread=thread, run=run, app=app)


def test_default_launch_preserves_browser_and_loopback_behavior(launcher):
    run_app.main([])
    launcher.frontend.assert_called_once_with()
    launcher.choose_port.assert_called_once_with(run_app.DEFAULT_PORT)
    launcher.thread.assert_called_once_with(target=run_app._open_when_ready, args=('http://127.0.0.1:32123/?launch=abc123', 'abc123'), daemon=True)
    launcher.thread.return_value.start.assert_called_once_with()
    launcher.run.assert_called_once_with(launcher.app, host='127.0.0.1', port=32123, log_level='warning')


def test_no_browser_with_requested_port_runs_without_opening_a_window(launcher):
    run_app.main(['--no-browser', '--port', '18766'])
    launcher.choose_port.assert_called_once_with(18766)
    launcher.thread.assert_not_called()
    launcher.run.assert_called_once_with(launcher.app, host='127.0.0.1', port=32123, log_level='warning')


@pytest.mark.parametrize('port', ['0', '-1', '65536', 'not-a-port'])
def test_invalid_port_fails_before_loading_frontend_or_database(launcher, port):
    with pytest.raises(SystemExit) as error:
        run_app.main(['--port', port])
    assert error.value.code == 2
    launcher.frontend.assert_not_called()
    launcher.run.assert_not_called()


@pytest.mark.parametrize('actual, opened', [('abc123', True), ('older', False), (None, False)])
def test_browser_only_opens_verified_page(monkeypatch, actual, opened):
    from contextlib import nullcontext
    opener = Mock()
    response = SimpleNamespace(status=200, headers={'X-HomeFinance-Launch': actual})
    opener.open.side_effect = lambda *args, **kwargs: nullcontext(response)
    monkeypatch.setattr(run_app.urllib.request, 'build_opener', lambda *a: opener)
    monkeypatch.setattr(run_app.time, 'sleep', lambda n: None)
    browser = Mock()
    monkeypatch.setattr(run_app.webbrowser, 'open', browser)
    url = 'http://127.0.0.1:8000/?launch=abc123'
    run_app._open_when_ready(url, 'abc123')
    if opened:
        browser.assert_called_once_with(url)
    else:
        browser.assert_not_called()
