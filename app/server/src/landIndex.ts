// Authoritative land geometries from the offline-built SQLite index (node:sqlite, read-only).
// The file is opened per request and closed again, so the tool can rebuild it while the server runs.
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ApiError } from './errors.ts';
import { boxesMeet, indexBox, type Box } from './stateIndexes.ts';
import { wkbToGeoJSON, type Geometry } from './wkb.ts';

const MAX_IDS = 5000;
const CHUNK = 500;

interface PropertyRow {
  pfi: string;
  wkb: Uint8Array;
  area_ha: number | null;
  propnum: string | null;
  lga: string | null;
}

export interface PropertyFeature {
  type: 'Feature';
  id: string;
  /**
   * `flag` and `tenure` only from an index that has them (Queensland: '' freehold, lease, reserve, state-land,
   * protected, other; tools/qld_land.py). Victorian features are exactly as before.
   */
  properties: { pfi: string; areaHa: number | null; propnum: string | null; lga: string | null; flag?: string; tenure?: string | null };
  geometry: Geometry;
}

const BOX_SQL = 'SELECT min(minx), min(miny), max(maxx), max(maxy) FROM properties';

/**
 * The WHERE for "box meets w, e, s, n" (four ? in that order). An index with a `properties_rtree` (R*Tree of rowid and
 * box; tools/add_land_rtree.py, 8 Dec 2026) is searched through it: a whole-state box scan took 12-20 s in Queensland.
 * An index without one is scanned as before.
 */
function boxWhere(db: DatabaseSync): string {
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'properties_rtree'").get();
  return has
    ? 'rowid IN (SELECT id FROM properties_rtree WHERE maxx >= ? AND minx <= ? AND maxy >= ? AND miny <= ?)'
    : 'maxx >= ? AND minx <= ? AND maxy >= ? AND miny <= ?';
}

/**
 * Victoria's land index (`path`, exactly as before) and any other state's (Queensland: land-qld.sqlite,
 * stateIndexes.ts; `extra` is asked on every call, so a file built while the server runs is picked up). A property is
 * looked up in Victoria's file first, then in the others (Victorian PFIs are digits; a Queensland id is its lot on
 * plan, so they never clash); a box is looked up only in the files whose own box it meets.
 */
export class LandIndex {
  private readonly path: string;
  private readonly extra: () => readonly string[];

  constructor(path: string, extra: () => readonly string[] = () => []) {
    this.path = path;
    this.extra = extra;
  }

  /** Every index file on this computer, Victoria's first. */
  private files(): string[] {
    return [this.path, ...this.extra()].filter((p) => !!p && existsSync(p));
  }

  private openFile<T>(path: string, use: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return use(db);
    } finally {
      db.close();
    }
  }

  private open<T>(use: (db: DatabaseSync) => T): T {
    if (!existsSync(this.path)) throw new ApiError(503, 'no-land-index', 'The land index has not been built yet.');
    return this.openFile(this.path, use);
  }

  /** The files whose box meets `box` (all of them when a file's box cannot be read); 503 when there are none at all. */
  private filesFor(box: Box): string[] {
    const files = this.files();
    if (!files.length) throw new ApiError(503, 'no-land-index', 'The land index has not been built yet.');
    return files.filter((f) => {
      const own = indexBox(f, BOX_SQL);
      return !own || boxesMeet(own, box);
    });
  }

  /** Properties a line crosses or touches (Grid route cards): their count and PFIs. */
  crossed(line: [number, number][]): { count: number; pfis: string[] } {
    let w = Infinity;
    let s = Infinity;
    let e = -Infinity;
    let n = -Infinity;
    for (const [x, y] of line) {
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
    }
    if (e - w > 1.5 || n - s > 1.5) throw new ApiError(400, 'too-large', 'That route is too long to check (at most about 150 km across).');
    const segs: [number, number, number, number][] = [];
    for (let i = 1; i < line.length; i++) segs.push([line[i - 1]![0], line[i - 1]![1], line[i]![0], line[i]![1]]);
    const pfis = this.filesFor([w, s, e, n]).flatMap((file) => this.openFile(file, (db) => {
      const rows = db.prepare(`SELECT pfi, wkb, minx, miny, maxx, maxy FROM properties WHERE ${boxWhere(db)}`).all(w, e, s, n) as unknown as (PropertyRow & { minx: number; miny: number; maxx: number; maxy: number })[];
      const out: string[] = [];
      for (const row of rows) {
        // Only rows whose box meets one of the segments' boxes are decoded.
        if (!segs.some(([ax, ay, bx, by]) => row.maxx >= Math.min(ax, bx) && row.minx <= Math.max(ax, bx) && row.maxy >= Math.min(ay, by) && row.miny <= Math.max(ay, by))) continue;
        if (lineMeetsPolygon(segs, wkbToGeoJSON(row.wkb))) out.push(String(row.pfi));
      }
      return out;
    }));
    return { count: pfis.length, pfis };
  }

  /**
   * Properties whose box meets a lon/lat box and whose outline passes `near` (asked about points at most `stepDeg` apart
   * along it): the neighbours of an AOI. Stops at the first point that is near.
   */
  outlinesNear(box: [number, number, number, number], stepDeg: number, near: (lon: number, lat: number) => boolean, skip: ReadonlySet<string>): string[] {
    const [w, s, e, n] = box;
    return this.filesFor(box).flatMap((file) => this.openFile(file, (db) => {
      const rows = db.prepare(`SELECT pfi, wkb FROM properties WHERE ${boxWhere(db)}`).all(w, e, s, n) as unknown as PropertyRow[];
      const out: string[] = [];
      for (const row of rows) {
        const pfi = String(row.pfi);
        if (skip.has(pfi)) continue;
        const g = wkbToGeoJSON(row.wkb) as { type: string; coordinates: unknown };
        const rings = (g.type === 'Polygon' ? g.coordinates : (g.coordinates as unknown[]).flat()) as [number, number][][];
        const hit = rings.some((ring) => {
          for (let i = 1; i < ring.length; i++) {
            const [ax, ay] = ring[i - 1]!;
            const [bx, by] = ring[i]!;
            const k = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) / stepDeg));
            for (let j = 0; j < k; j++) {
              const x = ax + ((bx - ax) * j) / k;
              const y = ay + ((by - ay) * j) / k;
              if (x >= w && x <= e && y >= s && y <= n && near(x, y)) return true;
            }
          }
          return false;
        });
        if (hit) out.push(pfi);
      }
      return out;
    }));
  }

  /** Properties by PFI; ids not in the index are listed in `missing`. */
  properties(ids: string[]): { type: 'FeatureCollection'; features: PropertyFeature[]; missing: string[] } {
    const { features, missing } = this.find(ids);
    return { type: 'FeatureCollection', features, missing };
  }

  /** The properties found, the ids not found, and the `properties_version` of each file that answered. */
  private find(ids: string[]): { features: PropertyFeature[]; missing: string[]; versions: string[] } {
    const wanted = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    if (wanted.length > MAX_IDS) throw new ApiError(400, 'too-many', `Ask for at most ${MAX_IDS} properties at once.`);
    const files = this.files();
    if (!files.length) throw new ApiError(503, 'no-land-index', 'The land index has not been built yet.');
    const features: PropertyFeature[] = [];
    const versions: string[] = [];
    let left = wanted;
    for (const file of files) {
      if (!left.length) break;
      const found = this.openFile(file, (db) => this.lookUp(db, left));
      if (!found.length) continue;
      features.push(...found);
      const v = this.versionOf(file);
      if (v && !versions.includes(v)) versions.push(v);
      const got = new Set(found.map((f) => f.id));
      left = left.filter((id) => !got.has(id));
    }
    return { features, missing: left, versions };
  }

  private lookUp(db: DatabaseSync, wanted: string[]): PropertyFeature[] {
      const found: PropertyFeature[] = [];
      const flagged = hasFlagColumns(db);
      for (let i = 0; i < wanted.length; i += CHUNK) {
        const chunk = wanted.slice(i, i + CHUNK);
        const sql = `SELECT pfi, wkb, area_ha, propnum, lga${flagged ? ', flag, tenure' : ''} FROM properties WHERE pfi IN (${chunk.map(() => '?').join(',')})`;
        for (const row of db.prepare(sql).all(...chunk) as unknown as (PropertyRow & { flag?: string | null; tenure?: string | null })[]) {
          const properties: PropertyFeature['properties'] = { pfi: String(row.pfi), areaHa: row.area_ha, propnum: row.propnum, lga: row.lga };
          if (flagged) {
            properties.flag = row.flag ?? '';
            properties.tenure = row.tenure ?? null;
          }
          found.push({ type: 'Feature', id: String(row.pfi), properties, geometry: wkbToGeoJSON(row.wkb) });
        }
      }
      return found;
  }

  private readonly versions = new Map<string, string | null>();

  /** A file's `properties_version` (kept while the server runs; a rebuilt file under the same name keeps its first). */
  private versionOf(file: string): string | null {
    if (!this.versions.has(file)) {
      let v: string | null = null;
      try {
        v = this.openFile(file, (db) => (db.prepare("SELECT value FROM meta WHERE key = 'properties_version'").get() as { value?: unknown } | undefined)?.value as string | undefined) ?? null;
      } catch {
        v = null;
      }
      this.versions.set(file, v);
    }
    return this.versions.get(file) ?? null;
  }

  /**
   * The `properties_version` a layout's land came from: Victoria's as before, or another state's (e.g.
   * qld-dcdb-2026-12-03) when every property is in that state's file; both joined with " + " if mixed.
   */
  versionFor(ids: readonly string[]): string | undefined {
    if (ids.length) {
      try {
        const v = this.find([...ids]).versions;
        if (v.length) return v.join(' + ');
      } catch {
        // fall through to Victoria's meta
      }
    }
    try {
      return this.meta().properties_version;
    } catch {
      return undefined;
    }
  }

  meta(): Record<string, string> {
    return this.open((db) =>
      Object.fromEntries(
        (db.prepare('SELECT key, value FROM meta').all() as { key: string; value: unknown }[]).map((r) => [r.key, String(r.value)]),
      ),
    );
  }
}

/** Whether an index's properties table has Queensland's `flag` and `tenure` columns (Victoria's does not). */
function hasFlagColumns(db: DatabaseSync): boolean {
  const cols = (db.prepare('PRAGMA table_info(properties)').all() as { name?: unknown }[]).map((c) => String(c.name));
  return cols.includes('flag') && cols.includes('tenure');
}

/** The `flag` of a Queensland reserve lot (tools/qld_land.py); such a lot cannot be part of an AOI (owner, 7 Dec 2026). */
export const RESERVE_FLAG = 'reserve';

type Seg4 = [number, number, number, number];
const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
function segsMeet(p: Seg4, q: Seg4): boolean {
  const d1 = orient(q[0], q[1], q[2], q[3], p[0], p[1]);
  const d2 = orient(q[0], q[1], q[2], q[3], p[2], p[3]);
  const d3 = orient(p[0], p[1], p[2], p[3], q[0], q[1]);
  const d4 = orient(p[0], p[1], p[2], p[3], q[2], q[3]);
  return d1 * d2 <= 0 && d3 * d4 <= 0 && !(d1 === 0 && d2 === 0 && d3 === 0 && d4 === 0);
}

/** Whether a polyline crosses, touches or lies inside a (multi)polygon (lon/lat; fine at property scale). */
export function lineMeetsPolygon(segs: readonly Seg4[], g: { type: string; coordinates?: unknown }): boolean {
  const polys = g.type === 'Polygon' ? [g.coordinates as number[][][]] : g.type === 'MultiPolygon' ? (g.coordinates as number[][][][]) : [];
  for (const rings of polys) {
    for (const ring of rings)
      for (let i = 1; i < ring.length; i++) {
        const e: Seg4 = [ring[i - 1]![0]!, ring[i - 1]![1]!, ring[i]![0]!, ring[i]![1]!];
        if (segs.some((s) => segsMeet(s, e))) return true;
      }
    // A route wholly inside the property.
    const [x, y] = [segs[0]![0], segs[0]![1]];
    let inside = false;
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i]!;
        const [xj, yj] = ring[j]!;
        if (yi! > y !== yj! > y && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) inside = !inside;
      }
    if (inside) return true;
  }
  return false;
}

