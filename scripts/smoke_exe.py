"""Smoke-test the Windows executable from an isolated installation."""

from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

import httpx


def verify(executable: Path) -> None:
    # Windows can hold an executable open briefly after its process tree exits.
    with tempfile.TemporaryDirectory(prefix="homefinance-smoke-", ignore_cleanup_errors=True) as directory:
        install = Path(directory)
        app = install / "HomeFinance.exe"
        shutil.copy2(executable, app)
        stdout = install / "stdout.log"
        stderr = install / "stderr.log"
        with stdout.open("wb") as output, stderr.open("wb") as errors:
            process = subprocess.Popen(
                [str(app), "--no-browser"],
                cwd=install,
                stdout=output,
                stderr=errors,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )

        try:
            deadline = time.monotonic() + 90
            last_error = None
            with httpx.Client(timeout=3, trust_env=False) as client:
                while process.poll() is None and time.monotonic() < deadline:
                    startup = stdout.read_text(encoding="utf-8", errors="replace")
                    match = re.search(r"HomeFinance is running at (http://127\.0\.0\.1:\d+)", startup)
                    if match:
                        base_url = match[1]
                        try:
                            health = client.get(f"{base_url}/api/health")
                        except httpx.TransportError as error:
                            last_error = error
                        else:
                            health.raise_for_status()
                            assert health.json() == {"status": "ok"}, health.text
                            home = client.get(base_url)
                            home.raise_for_status()
                            assert "/assets/" in home.text, "Packaged frontend assets are missing"
                            assert (install / "data" / "finance.db").is_file(), "Packaged app did not create a local database"
                            print("Packaged API, React frontend, and local database verified.")
                            return
                    time.sleep(0.5)
            print(stdout.read_text(encoding="utf-8", errors="replace"))
            print(stderr.read_text(encoding="utf-8", errors="replace"))
            raise RuntimeError(f"Packaged API did not become healthy. Exit code: {process.poll()}") from last_error
        finally:
            if process.poll() is None:
                subprocess.run(["taskkill.exe", "/PID", str(process.pid), "/T", "/F"], check=False)
                process.wait(timeout=20)


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
