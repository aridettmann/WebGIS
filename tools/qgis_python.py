"""Run Python with GDAL's `osgeo` bindings, using the Python bundled with QGIS.

The ordinary `python` (3.14) has no GDAL bindings and nothing may be pip-installed,
so scripts that need geometry operations re-start themselves under QGIS's Python:

    from qgis_python import ensure_osgeo
    ensure_osgeo()          # returns at once if `osgeo` imports; otherwise re-runs this script

It can also be used directly, for example to run the tool tests:

    python tools/qgis_python.py -m unittest discover -s tools/tests

The QGIS folder is read from `settings.gdal_bin` in tools/tiles.config.json (read only),
or from the WEBGIS_QGIS_BIN environment variable.
"""
import json
import os
import subprocess
import sys
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
DEFAULT_BIN = r"C:\Program Files\QGIS 3.44.10\bin"


def qgis_bin():
    if os.environ.get("WEBGIS_QGIS_BIN"):
        return Path(os.environ["WEBGIS_QGIS_BIN"])
    try:
        cfg = json.loads((TOOLS / "tiles.config.json").read_text(encoding="utf-8"))
        return Path(cfg["settings"]["gdal_bin"])
    except (OSError, KeyError, ValueError):
        return Path(DEFAULT_BIN)


def qgis_env():
    """Environment for QGIS's python.exe (its own PYTHONHOME, GDAL and PROJ data)."""
    bin_dir = qgis_bin()
    root = bin_dir.parent
    homes = sorted((root / "apps").glob("Python3*"))
    if not homes:
        raise SystemExit(f"QGIS Python not found under {root / 'apps'}")
    env = dict(os.environ)
    windir = env.get("WINDIR", r"C:\Windows")
    env["PATH"] = os.pathsep.join([str(bin_dir), str(Path(windir) / "system32"), windir])
    env["PYTHONHOME"] = str(homes[-1])
    env["PYTHONPATH"] = str(TOOLS)
    env["GDAL_DATA"] = str(root / "apps" / "gdal" / "share" / "gdal")
    env["PROJ_DATA"] = env["PROJ_LIB"] = str(root / "share" / "proj")
    env["PYTHONIOENCODING"] = "utf-8"
    env["WEBGIS_UNDER_QGIS_PYTHON"] = "1"
    return env


def run_under_qgis(args):
    exe = qgis_bin() / "python.exe"
    if not exe.exists():
        raise SystemExit(f"QGIS python.exe not found: {exe}")
    return subprocess.call([str(exe), *args], env=qgis_env())


def ensure_osgeo():
    try:
        import osgeo  # noqa: F401
        return
    except ImportError:
        pass
    if os.environ.get("WEBGIS_UNDER_QGIS_PYTHON"):
        raise SystemExit("GDAL Python bindings (osgeo) are not available, even under QGIS Python.")
    script = Path(sys.argv[0]).resolve()
    sys.exit(run_under_qgis([str(script), *sys.argv[1:]]))


if __name__ == "__main__":
    sys.exit(run_under_qgis(sys.argv[1:]))
