"""Share the same locked frontend dependencies between source and EXE builds."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys


def fingerprint(base: Path, paths) -> str:
    digest = hashlib.sha256()
    for path in sorted(paths):
        if path.is_file():
            digest.update(path.relative_to(base).as_posix().encode() + b'\0')
            digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def sources(web: Path) -> str:
    files = [p for p in web.iterdir() if p.is_file()]
    for folder in ('src', 'public'):
        files.extend((web / folder).rglob('*'))
    return fingerprint(web, files)


def installed(web: Path) -> bool:
    """Reuse a matching npm ci, including checkouts predating the launcher."""
    modules = web / 'node_modules'
    if not all((modules / name).is_file() for name in ('vite/bin/vite.js', 'typescript/bin/tsc')):
        return False
    try:
        expected = json.loads((web / 'package-lock.json').read_bytes())['packages']
        actual = json.loads((modules / '.package-lock.json').read_bytes())['packages']
        return (all(name in actual for name, item in expected.items() if name and not item.get('optional'))
                and all(name in expected and (web / name).is_dir()
                        and all(item.get(k) == expected[name].get(k) for k in ('version', 'integrity'))
                        for name, item in actual.items()))
    except (KeyError, ValueError, OSError):
        return False


def prepare(web: Path) -> str:
    npm = shutil.which("npm")
    if not npm:
        sys.exit("HomeFinance needs Node.js 24 to build the changed frontend. Install it and retry.")
    if not installed(web):
        print("Installing locked frontend dependencies...", flush=True)
        subprocess.run([npm, "ci"], cwd=web, check=True)
    return npm


def outputs(dist: Path) -> str:
    return fingerprint(dist, (p for p in dist.rglob('*') if p.name != '.homefinance-build'))


def ensure_built(web: Path) -> None:
    dist = web / 'dist'
    stamp = dist / '.homefinance-build'
    key = sources(web)
    if stamp.is_file() and (dist / 'index.html').is_file():
        if stamp.read_text() == key + ':' + outputs(dist):
            return
    npm = prepare(web)
    print("Building updated HomeFinance interface...", flush=True)
    stamp.unlink(missing_ok=True)
    subprocess.run([npm, "run", "build"], cwd=web, check=True)
    if not (dist / 'index.html').is_file() or key != sources(web):
        sys.exit("Frontend changed or build incomplete. Please run HomeFinance again.")
    stamp.write_text(key + ':' + outputs(dist))
