"""One-command launcher for HomeFinance.

Serves the API and the built React SPA together on a single port, then opens
your browser at it. This is the single entry point for everyone:

    python run_app.py        # run from a checkout
    HomeFinance.exe          # double-click the packaged build (same code path)

Source launches rebuild when frontend inputs change. A packaged EXE always
uses its own embedded interface. Use run_api.py with Vite for hot reload.
"""

import argparse
import os
import secrets
import socket
import sys
import threading
import time
import urllib.request
import webbrowser

from modules.paths import bundle_dir, is_frozen

HOST = "127.0.0.1"
DEFAULT_PORT = 8000


def ensure_frontend() -> None:
    if not is_frozen():
        from modules.frontend import ensure_built
        ensure_built(bundle_dir() / "web")


def _choose_port(preferred: int) -> int:
    """Use the preferred port, or any free one if it's taken."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind((HOST, preferred))
            return preferred
        except OSError:
            s.bind((HOST, 0))
            return s.getsockname()[1]


def _open_when_ready(url: str, launch_id: str) -> None:
    """Only open the SPA from this process, never another listener on the same port."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for _ in range(100):
        try:
            with opener.open(url, timeout=1) as resp:
                if resp.status == 200 and resp.headers.get("X-HomeFinance-Launch") == launch_id:
                    webbrowser.open(url)
                    return
        except OSError:
            pass
        time.sleep(0.2)
    print("Could not verify the HomeFinance page. Restart the app to try again.", flush=True)


def _port_number(value: str) -> int:
    try:
        port = int(value)
    except ValueError:
        raise argparse.ArgumentTypeError('Port must be a number between 1 and 65535')
    if not 1 <= port <= 65535:
        raise argparse.ArgumentTypeError('Port must be between 1 and 65535')
    return port


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(description='Run the local HomeFinance app')
    parser.add_argument('--port', type=_port_number, default=DEFAULT_PORT,
                        help='Preferred local port (default: 8000; another free port is used if occupied)')
    parser.add_argument('--no-browser', action='store_true', help='Run without opening a browser window')
    parser.add_argument('--demo', action='store_true', help='Open a separate ledger with fictional example data')
    args = parser.parse_args(argv)
    if args.demo:
        os.environ['HOMEFINANCE_DEMO'] = '1'
        from modules.demo import seed_if_missing

        seed_if_missing()
    ensure_frontend()
    from modules.version import build_info
    print(f"HomeFinance {build_info()['label']}", flush=True)
    port = _choose_port(args.port)
    launch_id = secrets.token_hex(12)
    url = f"http://{HOST}:{port}/?launch={launch_id}"

    # Import AFTER the SPA is built: backend.main decides at import time whether
    # to mount the static files (web/dist) or fall back to the API docs.
    import uvicorn
    from backend.main import app
    app.state.launch_id = launch_id

    print(f"\n  HomeFinance is running at {url}", flush=True)
    if not args.no_browser:
        print("  Your browser will open automatically. Press Ctrl+C here to stop.\n", flush=True)
        threading.Thread(target=_open_when_ready, args=(url, launch_id), daemon=True).start()
    else:
        print("  Press Ctrl+C here to stop.\n", flush=True)
    uvicorn.run(app, host=HOST, port=port, log_level="warning")


if __name__ == "__main__":
    main()
