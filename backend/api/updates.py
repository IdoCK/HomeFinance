"""Explicit local Windows updates. No startup network calls or automatic execution."""
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading

from fastapi import APIRouter, HTTPException, Request
import httpx

from modules.version import build_info

router = APIRouter()
LATEST = "https://api.github.com/repos/IdoCK/HomeFinance/releases/latest"
DOWNLOAD = "https://github.com/IdoCK/HomeFinance/releases/download"
MAX_BYTES = 256 * 1024 * 1024
_lock = threading.Lock()
_pending = None


@router.get("/version")
def version():
    return {**build_info(), "pending": _pending}


def latest(client):
    response = client.get(LATEST)
    response.raise_for_status()
    release = response.json()
    tag = release["tag_name"]
    match = re.fullmatch(r"windows-(\d+)-([0-9a-f]{40})", tag)
    if not match or release["draft"] or release["prerelease"]:
        raise ValueError("Unexpected release")
    asset, = [a for a in release["assets"] if a["name"] == "HomeFinance.exe"]
    digest = asset.get("digest") or ""
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest) or not 0 < asset["size"] <= MAX_BYTES:
        raise ValueError("Invalid release asset")
    return int(match[1]), f"{DOWNLOAD}/{tag}/HomeFinance.exe", digest[7:], asset["size"]


def check_publisher(current, incoming):
    """Never silently replace a signed installation with an unsigned or different publisher."""
    shell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    subprocess.run([str(shell), "-NoProfile", "-NonInteractive", "-Command", """
        $ErrorActionPreference = 'Stop'
        $old = Get-AuthenticodeSignature -LiteralPath $env:HF_CURRENT
        $new = Get-AuthenticodeSignature -LiteralPath $env:HF_NEW
        if ($new.Status -notin 'Valid','NotSigned') { exit 1 }
        if ($old.Status -ne 'NotSigned' -and
            ($new.Status -ne 'Valid' -or $old.SignerCertificate.Subject -ne $new.SignerCertificate.Subject)) { exit 1 }
    """], check=True, timeout=45, creationflags=subprocess.CREATE_NO_WINDOW,
        env={**os.environ, "PSMODULEPATH": str(shell.parent / "Modules"),
             "HF_CURRENT": str(current), "HF_NEW": str(incoming)}, capture_output=True)


def stage(client, current, url, expected, size):
    # Windows allows a running executable to be renamed but cannot overwrite its image.
    # Keep the prior file until the user has verified the new version.
    with tempfile.NamedTemporaryFile(dir=current.parent, suffix=".exe", delete=False) as out:
        incoming = Path(out.name)
    try:
        sha = hashlib.sha256()
        with client.stream("GET", url) as response, incoming.open("wb") as out:
            response.raise_for_status()
            if response.url.scheme != "https":
                raise ValueError("Insecure redirect")
            for chunk in response.iter_bytes():
                if out.tell() + len(chunk) > size:
                    raise ValueError("Oversized download")
                sha.update(chunk)
                out.write(chunk)
            if out.tell() != size or sha.hexdigest() != expected:
                raise ValueError("Invalid download")
        if sys.platform == "win32":
            check_publisher(current, incoming)
            # Preserve Windows Internet-zone checks on the downloaded program.
            Path(str(incoming) + ":Zone.Identifier").write_bytes(b"[ZoneTransfer]\r\nZoneId=3\r\n")
        previous = incoming.with_suffix(".previous")
        current.rename(previous)
        try:
            incoming.rename(current)
        except OSError:
            previous.rename(current)
            raise
        # Keep a single recognizable backup. An in-use previous backup is harmless.
        try:
            previous.replace(current.with_suffix(".exe.previous"))
        except OSError:
            pass
    finally:
        incoming.unlink(missing_ok=True)


@router.post("/updates/{action}")
def update(request: Request, action: str, release: int = 0):
    global _pending
    host = request.headers.get("host", "")
    if (not re.fullmatch(r"127\.0\.0\.1:\d+", host)
            or request.headers.get("origin") != "http://" + host
            or request.headers.get("x-homefinance-update") != "1"):
        raise HTTPException(403, "Use the Settings page in HomeFinance.")
    info = build_info()
    if action not in ("check", "install") or not info["packaged"] or not info["release"] or sys.platform != "win32":
        raise HTTPException(400, "Updates require a Windows release.")
    if not _lock.acquire(blocking=False):
        raise HTTPException(409, "Another update is in progress.")
    try:
        if _pending:
            return {"pending": _pending}
        with httpx.Client(follow_redirects=True, timeout=30) as client:
            number, url, digest, size = latest(client)
            if number <= info["release"]:
                return {"available": None}
            if action == "check":
                return {"available": number}
            if number != release:
                raise HTTPException(409, "The release changed. Check for updates again.")
            stage(client, Path(sys.executable), url, digest, size)
            _pending = number
            return {"pending": number}
    except (httpx.HTTPError, ValueError, TypeError, KeyError, OSError, subprocess.SubprocessError) as error:
        raise HTTPException(502, "Update failed. Check your connection and folder permissions, then try again.") from error
    finally:
        _lock.release()
