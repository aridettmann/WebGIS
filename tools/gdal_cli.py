"""ogr2ogr, ogrinfo and gdaltransform for computers whose GDAL tools are too old to write PMTiles.

tools/build_tiles.py runs GDAL's command-line tools from `settings.gdal_bin`. The PMTiles writer needs GDAL 3.8 or
newer; a computer with only an older QGIS (the home PC has QGIS 3.32 = GDAL 3.7) cannot build tiles. pyogrio's wheel
ships a recent GDAL (3.12 on the home PC) but no command-line tools. This module runs the same commands through that
library (GDALVectorTranslate / GDALVectorInfo through ctypes; gdaltransform through pyproj), and makes small .exe
launchers for them, so build_tiles.py runs unchanged:

    python tools/gdal_cli.py --make-launchers E:/WebGIS-data/webgis-local-nsw/gdal-bin
    # then in tools/tiles.settings.local.json: "gdal_bin": "E:/WebGIS-data/webgis-local-nsw/gdal-bin",
    # "gdal_data" and "proj_data": the folders printed by --make-launchers

Also usable directly: python tools/gdal_cli.py ogr2ogr <ogr2ogr arguments>. Only reads and writes local files.
"""
import ctypes
import glob
import json
import os
import sys
from pathlib import Path

# ogr2ogr options that take values (the rest of the "-x" words are flags); used to find the two positional names.
_VALUES = {"-f": 1, "-of": 1, "-nln": 1, "-t_srs": 1, "-s_srs": 1, "-a_srs": 1, "-dim": 1, "-lco": 1, "-dsco": 1,
           "-gt": 1, "-sql": 1, "-dialect": 1, "-where": 1, "-nlt": 1, "-spat": 4, "-spat_srs": 1, "-select": 1,
           "-simplify": 1, "-segmentize": 1, "-oo": 1, "-doo": 1, "-clipsrc": 1, "-clipdst": 1, "-fieldTypeToString": 1,
           "-mapFieldType": 1, "-limit": 1, "-geomfield": 1, "-xyRes": 1, "-zRes": 1, "-mRes": 1}

GDAL_OF_UPDATE, GDAL_OF_VECTOR, GDAL_OF_VERBOSE_ERROR = 0x01, 0x04, 0x40


def _pyogrio_dir():
    import importlib.util
    spec = importlib.util.find_spec("pyogrio")
    if not spec or not spec.origin:
        raise SystemExit("pyogrio is not installed in this Python")
    return Path(spec.origin).parent


def data_dirs():
    p = _pyogrio_dir()
    return {"gdal_data": str(p / "gdal_data"), "proj_data": str(p / "proj_data")}


def _lib():
    p = _pyogrio_dir()
    libs = p.parent / "pyogrio.libs"
    dlls = sorted(glob.glob(str(libs / "gdal-*.dll"))) or sorted(glob.glob(str(libs / "libgdal*")))
    if not dlls:
        raise SystemExit(f"no GDAL library found in {libs}")
    d = data_dirs()
    os.environ.setdefault("GDAL_DATA", d["gdal_data"])
    os.environ.setdefault("PROJ_DATA", d["proj_data"])
    os.environ.setdefault("PROJ_LIB", d["proj_data"])
    if hasattr(os, "add_dll_directory"):
        os.add_dll_directory(str(libs))
    lib = ctypes.CDLL(dlls[0])
    lib.GDALAllRegister()
    lib.GDALOpenEx.restype = ctypes.c_void_p
    lib.GDALOpenEx.argtypes = [ctypes.c_char_p, ctypes.c_uint, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
    lib.GDALClose.argtypes = [ctypes.c_void_p]
    lib.GDALClose.restype = ctypes.c_int
    lib.GDALVectorTranslateOptionsNew.restype = ctypes.c_void_p
    lib.GDALVectorTranslateOptionsNew.argtypes = [ctypes.POINTER(ctypes.c_char_p), ctypes.c_void_p]
    lib.GDALVectorTranslateOptionsFree.argtypes = [ctypes.c_void_p]
    lib.GDALVectorTranslate.restype = ctypes.c_void_p
    lib.GDALVectorTranslate.argtypes = [ctypes.c_char_p, ctypes.c_void_p, ctypes.c_int,
                                        ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p, ctypes.POINTER(ctypes.c_int)]
    lib.GDALVectorInfoOptionsNew.restype = ctypes.c_void_p
    lib.GDALVectorInfoOptionsNew.argtypes = [ctypes.POINTER(ctypes.c_char_p), ctypes.c_void_p]
    lib.GDALVectorInfoOptionsFree.argtypes = [ctypes.c_void_p]
    lib.GDALVectorInfo.restype = ctypes.c_void_p
    lib.GDALVectorInfo.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    lib.VSIFree.argtypes = [ctypes.c_void_p]
    lib.OSRSetPROJSearchPaths.argtypes = [ctypes.POINTER(ctypes.c_char_p)]
    lib.OSRSetPROJSearchPaths(_argv([os.environ["PROJ_DATA"]]))
    lib.CPLSetConfigOption.argtypes = [ctypes.c_char_p, ctypes.c_char_p]
    lib.CPLSetConfigOption(b"GDAL_DATA", os.environ["GDAL_DATA"].encode())
    return lib


def _argv(words):
    arr = (ctypes.c_char_p * (len(words) + 1))()
    for i, w in enumerate(words):
        arr[i] = w.encode("utf-8")
    arr[len(words)] = None
    return arr


def split_ogr2ogr(args):
    """(destination, source, the other arguments) from an ogr2ogr argument list."""
    rest, pos, i = [], [], 0
    while i < len(args):
        a = args[i]
        if a.startswith("-") and len(a) > 1 and not _is_number(a):
            n = _VALUES.get(a, 0)
            rest += args[i:i + 1 + n]
            i += 1 + n
            continue
        if len(pos) < 2:
            pos.append(a)
        else:
            rest.append(a)  # layer names after the source
        i += 1
    if len(pos) < 2:
        raise SystemExit("ogr2ogr: needs a destination and a source")
    return pos[0], pos[1], rest


def _is_number(a):
    try:
        float(a)
        return True
    except ValueError:
        return False


def ogr2ogr(args):
    dst, src, rest = split_ogr2ogr(args)
    lib = _lib()
    hsrc = lib.GDALOpenEx(src.encode("utf-8"), GDAL_OF_VECTOR | GDAL_OF_VERBOSE_ERROR, None, None, None)
    if not hsrc:
        print(f"ogr2ogr: cannot open {src}", file=sys.stderr)
        return 1
    hdst = None
    if ("-append" in rest or "-update" in rest) and Path(dst).exists():
        hdst = lib.GDALOpenEx(dst.encode("utf-8"), GDAL_OF_VECTOR | GDAL_OF_UPDATE | GDAL_OF_VERBOSE_ERROR, None, None, None)
        if not hdst:
            print(f"ogr2ogr: cannot open {dst} for update", file=sys.stderr)
            lib.GDALClose(hsrc)
            return 1
    opts = lib.GDALVectorTranslateOptionsNew(_argv(rest), None)
    if not opts:
        print("ogr2ogr: bad options: " + " ".join(rest)[:400], file=sys.stderr)
        return 1
    usage = ctypes.c_int(0)
    srcs = (ctypes.c_void_p * 1)(hsrc)
    out = lib.GDALVectorTranslate(None if hdst else dst.encode("utf-8"), hdst, 1, srcs, opts, ctypes.byref(usage))
    lib.GDALVectorTranslateOptionsFree(opts)
    ok = bool(out) and not usage.value
    if out:
        ok = lib.GDALClose(out) == 0 and ok
    lib.GDALClose(hsrc)
    return 0 if ok else 1


def ogrinfo(args):
    words = [a for a in args if a not in ("-ro",)]
    pos = [i for i, a in enumerate(words) if not a.startswith("-")]
    if not pos:
        raise SystemExit("ogrinfo: needs a file")
    path = words.pop(pos[0])
    lib = _lib()
    h = lib.GDALOpenEx(path.encode("utf-8"), GDAL_OF_VECTOR | GDAL_OF_VERBOSE_ERROR, None, None, None)
    if not h:
        print(f"ogrinfo: cannot open {path}", file=sys.stderr)
        return 1
    opts = lib.GDALVectorInfoOptionsNew(_argv(words), None)
    res = lib.GDALVectorInfo(h, opts)
    lib.GDALVectorInfoOptionsFree(opts)
    if res:
        sys.stdout.write(ctypes.string_at(res).decode("utf-8", "replace"))
        lib.VSIFree(res)
    lib.GDALClose(h)
    return 0 if res else 1


def gdaltransform(args):
    """gdaltransform -s_srs A -t_srs B -output_xy, reading "x y" lines on stdin (B may be a .wkt file)."""
    from pyproj import CRS, Transformer
    s = args[args.index("-s_srs") + 1]
    t = args[args.index("-t_srs") + 1]
    if Path(t).exists():
        t = Path(t).read_text(encoding="utf-8")
    tr = Transformer.from_crs(CRS.from_user_input(s), CRS.from_user_input(t), always_xy=True)
    for line in sys.stdin.read().splitlines():
        if line.strip():
            x, y = map(float, line.split()[:2])
            print(*tr.transform(x, y))
    return 0


def ogr2ogr_main():
    return ogr2ogr(sys.argv[1:])


def ogrinfo_main():
    return ogrinfo(sys.argv[1:])


def gdaltransform_main():
    return gdaltransform(sys.argv[1:])


def make_launchers(target):
    """ogr2ogr.exe, ogrinfo.exe and gdaltransform.exe in `target`, each running this file with this Python."""
    from pip._vendor.distlib.scripts import ScriptMaker
    Path(target).mkdir(parents=True, exist_ok=True)
    maker = ScriptMaker(None, target)
    maker.executable = sys.executable
    maker.variants = {""}
    here = str(Path(__file__).resolve().parent)
    maker.script_template = ("import sys\nsys.path.insert(0, %r)\nfrom gdal_cli import %%(func)s\n"
                             "sys.exit(%%(func)s())\n" % here)
    made = maker.make_multiple([f"{n} = gdal_cli:{n}_main" for n in ("ogr2ogr", "ogrinfo", "gdaltransform")])
    print(json.dumps({"made": made, **data_dirs()}, indent=1))


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "--make-launchers":
        make_launchers(sys.argv[2])
    elif len(sys.argv) > 1 and sys.argv[1] in ("ogr2ogr", "ogrinfo", "gdaltransform"):
        sys.exit(globals()[sys.argv[1]](sys.argv[2:]))
    else:
        print(__doc__)
