"""Build the standalone HomeFinance.exe.

Two steps:
  1. Build the React frontend in a fresh staging directory.
  2. Bundle Python + backend + frontend into one exe via PyInstaller

Run:

    python build.py

Output: dist/<build timestamp>/HomeFinance.exe (on Windows). Existing outputs
and intermediates are retained. Ship that single file; the user's data/ folder
beside it stays outside the bundle. --output-dir and --work-dir accept new paths.
"""

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path
from datetime import datetime
import json

from modules.frontend import prepare
from modules.version import source_info

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"


def _run(cmd, **kw):
    print(">", " ".join(str(c) for c in cmd))
    subprocess.run(cmd, check=True, **kw)


def build_frontend(output_dir: Path) -> None:
    prepare(WEB)
    node = shutil.which("node")
    if node is None:
        sys.exit("Node.js not found. Install Node.js and retry.")
    _run([node, str(WEB / "node_modules/typescript/bin/tsc"), "-b"], cwd=WEB)
    _run([node, "--input-type=module", "-e",
          "import { build } from 'vite'; await build({mode:process.env.HOMEFINANCE_DEMO_BUILD==='1'?'local-demo':'production',build:{outDir:process.argv[1],emptyOutDir:false}});",
          str(output_dir)], cwd=WEB)
    if not (output_dir / "index.html").is_file():
        sys.exit("Frontend build did not produce index.html -- aborting.")


def ensure_pyinstaller() -> None:
    try:
        import PyInstaller  # noqa: F401
    except ImportError:
        _run([sys.executable, "-m", "pip", "install", "pyinstaller"])


def build_exe(output_dir: Path, work_dir: Path, frontend_dir: Path) -> Path:
    ensure_pyinstaller()
    environment = {**os.environ, "HOMEFINANCE_BUILD_WEB_DIR": str(frontend_dir)}
    _run([sys.executable, "-m", "PyInstaller", "--distpath", str(output_dir),
          "--workpath", str(work_dir / "pyinstaller"), "HomeFinance.spec"], cwd=ROOT, env=environment)
    name = "HomeFinance.exe" if sys.platform == "win32" else "HomeFinance"
    exe = output_dir / name
    if not exe.is_file():
        raise RuntimeError("Packaging did not produce the executable")
    print(f"\nBuild complete: {exe}")
    print("Double-click it (or run it) to launch HomeFinance.")
    return exe


def reserve_build_directories(output_dir: Path, work_dir: Path) -> None:
    output_dir = output_dir.resolve()
    work_dir = work_dir.resolve()
    if output_dir == work_dir or output_dir in work_dir.parents or work_dir in output_dir.parents:
        raise ValueError("Output and work directories must be separate")
    for path in (output_dir, work_dir):
        if path.exists():
            raise ValueError(f"Use a new directory; existing files are retained: {path}")
    for path in (output_dir, work_dir):
        path.mkdir(parents=True, exist_ok=False)


def main(argv=None) -> None:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    parser = argparse.ArgumentParser(description="Build HomeFinance in fresh, retained directories")
    parser.add_argument("--output-dir", type=Path, default=ROOT / "dist" / stamp)
    parser.add_argument("--work-dir", type=Path, default=ROOT / "work" / f"build-{stamp}")
    args = parser.parse_args(argv)
    output_dir, work_dir = args.output_dir.resolve(), args.work_dir.resolve()
    reserve_build_directories(output_dir, work_dir)
    frontend_dir = work_dir / "web-dist"
    build_frontend(frontend_dir)
    info = source_info()
    if os.environ.get("GITHUB_REPOSITORY") == "IdoCK/HomeFinance" and os.environ.get("GITHUB_REF") == "refs/heads/main":
        info["release"] = int(os.environ["GITHUB_RUN_NUMBER"])
    (frontend_dir / "build.json").write_text(json.dumps(info), encoding="utf-8")
    build_exe(output_dir, work_dir, frontend_dir)


if __name__ == "__main__":
    main()
