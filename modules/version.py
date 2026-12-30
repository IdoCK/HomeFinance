"""Identify the running checkout or the exact checkout used for packaging."""
import json
import subprocess
from modules.paths import bundle_dir, is_frozen

VERSION = "0.1.16"


def source_info():
    revision = ""
    if (bundle_dir() / ".git").exists():
        try:
            revision = subprocess.check_output(
                ["git", "rev-parse", "HEAD"], cwd=bundle_dir(),
                stderr=subprocess.DEVNULL, text=True, timeout=3,
            ).strip()
        except (OSError, subprocess.SubprocessError):
            pass
    return {"version": VERSION, "revision": revision, "release": 0}


def build_info():
    packaged = is_frozen()
    if packaged:
        info = json.loads((bundle_dir() / 'web/dist/build.json').read_bytes())
    else:
        info = source_info()
    channel = f"Windows build {info['release']}" if info['release'] else ("Local build" if packaged else "Source")
    revision = info["revision"][:7]
    return {**info, "packaged": packaged, "label": f"v{info['version']} · {channel} {revision}".strip()}
