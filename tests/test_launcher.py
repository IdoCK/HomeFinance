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
    app = object()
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
    launcher.thread.assert_called_once_with(target=run_app._open_when_ready, args=('http://127.0.0.1:32123',), daemon=True)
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
