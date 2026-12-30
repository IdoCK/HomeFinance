import hashlib
from pathlib import Path
import subprocess
from unittest.mock import Mock

from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
import pytest

from backend.api import updates
from modules import frontend


def test_source_changes_rebuild_and_failures_do_not_reuse_old_ui(tmp_path, monkeypatch):
    web = tmp_path
    (web / "dist").mkdir()
    (web / "src").mkdir()
    src = web / "src" / "index.tsx"
    src.write_text("first")
    index = web / "dist" / "index.html"
    index.write_text("legacy")
    monkeypatch.setattr(frontend, 'prepare', lambda _: "npm")
    build = Mock(side_effect=lambda *a, **kw: index.write_text("new"))
    monkeypatch.setattr(frontend.subprocess, 'run', build)
    frontend.ensure_built(web)
    frontend.ensure_built(web)
    assert build.call_count == 1
    src.write_text("other")
    frontend.ensure_built(web)
    index.write_text("out of band")
    frontend.ensure_built(web)
    assert build.call_count == 3
    src.unlink()
    build.side_effect = subprocess.CalledProcessError(1, "npm")
    with pytest.raises(subprocess.CalledProcessError):
        frontend.ensure_built(web)
    assert not (web / "dist" / ".homefinance-build").exists()


def test_update_requires_same_origin_and_explicit_header():
    app = FastAPI()
    app.include_router(updates.router)
    client = TestClient(app, base_url="http://127.0.0.1:8000")
    for headers in [{}, {"Origin": "https://example.org", "X-HomeFinance-Update": "1"},
                    {"Origin": "http://127.0.0.1:8000"}]:
        assert client.post("/updates/install", headers=headers).status_code == 403


def test_release_pins_repository_tag_and_digest():
    sha = "a" * 40
    tag = f"windows-82-{sha}"
    data = {"draft": False, "prerelease": False, "tag_name": tag,
            "assets": [{"name": "HomeFinance.exe", "digest": "sha256:" + "b" * 64, "size": 100}]}
    with httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json=data))) as client:
        assert updates.latest(client) == (82, f"{updates.DOWNLOAD}/{tag}/HomeFinance.exe", "b" * 64, 100)
        data["tag_name"] = "../bad"
        with pytest.raises(ValueError):
            updates.latest(client)


def test_verified_update_preserves_ledger_and_old_binary(tmp_path, monkeypatch):
    exe = tmp_path / "HomeFinance.exe"
    exe.write_bytes(b"old")
    ledger = tmp_path / "data" / "finance.db"
    ledger.parent.mkdir()
    ledger.write_bytes(b"ledger")
    monkeypatch.setattr(updates, 'check_publisher', lambda *a: None)
    with httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, content=b"new"))) as client:
        url = "https://example.org/file.exe"
        with pytest.raises(ValueError):
            updates.stage(client, exe, url, "0" * 64, 3)
        assert exe.read_bytes() == b"old"
        updates.stage(client, exe, url, hashlib.sha256(b"new").hexdigest(), 3)
    assert exe.read_bytes() == b"new"
    assert exe.with_suffix(".exe.previous").read_bytes() == b"old"
    assert ledger.read_bytes() == b"ledger"

@pytest.mark.skipif(updates.sys.platform != "win32", reason="Windows publisher verification")
def test_signature_check_uses_windows_modules(monkeypatch, tmp_path):
    monkeypatch.setenv("PSModulePath", str(tmp_path))
    program = Path(updates.sys.executable)
    updates.check_publisher(program, program)
