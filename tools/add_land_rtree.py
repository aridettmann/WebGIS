"""Add an R*Tree box index (properties_rtree) to a land index (land-*.sqlite) for fast area lookups.

Preliminary prospecting information only. Works on a COPY: writes <file>.rtree-work, never the live file in place;
swap it in yourself while the server is stopped. 8 Dec 2026: Queensland area lookups went from 12-20 s to well under 1 s.

    python tools/add_land_rtree.py C:/.../index/land-qld.sqlite
"""
import shutil
import sqlite3
import sys
from pathlib import Path

RTREE = "CREATE VIRTUAL TABLE IF NOT EXISTS properties_rtree USING rtree(id, minx, maxx, miny, maxy)"
FILL = "INSERT INTO properties_rtree SELECT rowid, minx, maxx, miny, maxy FROM properties WHERE minx IS NOT NULL"


def add_rtree(db: sqlite3.Connection) -> int:
    db.execute("DROP TABLE IF EXISTS properties_rtree")
    db.execute(RTREE)
    db.execute(FILL)
    db.commit()
    return db.execute("SELECT count(*) FROM properties_rtree").fetchone()[0]


def main(argv):
    src = Path(argv[0])
    work = src.with_name(src.name + ".rtree-work")
    if work.exists():
        sys.exit(f"{work} already exists; remove it first")
    shutil.copy2(src, work)
    db = sqlite3.connect(work)
    n = add_rtree(db)
    ok = db.execute("PRAGMA integrity_check").fetchone()[0]
    db.close()
    print(f"{work}: {n} boxes, integrity {ok}")


if __name__ == "__main__":
    main(sys.argv[1:])
