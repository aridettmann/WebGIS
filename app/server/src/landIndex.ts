// Authoritative land geometries from the offline-built SQLite index (node:sqlite, read-only).
// The file is opened per request and closed again, so the tool can rebuild it while the server runs.
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ApiError } from './errors.ts';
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
  properties: { pfi: string; areaHa: number | null; propnum: string | null; lga: string | null };
  geometry: Geometry;
}

export class LandIndex {
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  private open<T>(use: (db: DatabaseSync) => T): T {
    if (!existsSync(this.path)) throw new ApiError(503, 'no-land-index', 'The land index has not been built yet.');
    const db = new DatabaseSync(this.path, { readOnly: true });
    try {
      return use(db);
    } finally {
      db.close();
    }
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
    const pfis = this.open((db) => {
      const rows = db.prepare('SELECT pfi, wkb, minx, miny, maxx, maxy FROM properties WHERE maxx >= ? AND minx <= ? AND maxy >= ? AND miny <= ?').all(w, e, s, n) as unknown as (PropertyRow & { minx: number; miny: number; maxx: number; maxy: number })[];
      const out: string[] = [];
      for (const row of rows) {
        // Only rows whose box meets one of the segments' boxes are decoded.
        if (!segs.some(([ax, ay, bx, by]) => row.maxx >= Math.min(ax, bx) && row.minx <= Math.max(ax, bx) && row.maxy >= Math.min(ay, by) && row.miny <= Math.max(ay, by))) continue;
        if (lineMeetsPolygon(segs, wkbToGeoJSON(row.wkb))) out.push(String(row.pfi));
      }
      return out;
    });
    return { count: pfis.length, pfis };
  }

  /**
   * Properties whose box meets a lon/lat box and whose outline passes `near` (asked about points at most `stepDeg` apart
   * along it): the neighbours of an AOI. Stops at the first point that is near.
   */
  outlinesNear(box: [number, number, number, number], stepDeg: number, near: (lon: number, lat: number) => boolean, skip: ReadonlySet<string>): string[] {
    const [w, s, e, n] = box;
    return this.open((db) => {
      const rows = db.prepare('SELECT pfi, wkb FROM properties WHERE maxx >= ? AND minx <= ? AND maxy >= ? AND miny <= ?').all(w, e, s, n) as unknown as PropertyRow[];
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
    });
  }

  /** Properties by PFI; ids not in the index are listed in `missing`. */
  properties(ids: string[]): { type: 'FeatureCollection'; features: PropertyFeature[]; missing: string[] } {
    const wanted = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    if (wanted.length > MAX_IDS) throw new ApiError(400, 'too-many', `Ask for at most ${MAX_IDS} properties at once.`);
    const features = this.open((db) => {
      const found: PropertyFeature[] = [];
      for (let i = 0; i < wanted.length; i += CHUNK) {
        const chunk = wanted.slice(i, i + CHUNK);
        const sql = `SELECT pfi, wkb, area_ha, propnum, lga FROM properties WHERE pfi IN (${chunk.map(() => '?').join(',')})`;
        for (const row of db.prepare(sql).all(...chunk) as unknown as PropertyRow[]) {
          found.push({
            type: 'Feature',
            id: String(row.pfi),
            properties: { pfi: String(row.pfi), areaHa: row.area_ha, propnum: row.propnum, lga: row.lga },
            geometry: wkbToGeoJSON(row.wkb),
          });
        }
      }
      return found;
    });
    const got = new Set(features.map((f) => f.id));
    return { type: 'FeatureCollection', features, missing: wanted.filter((id) => !got.has(id)) };
  }

  meta(): Record<string, string> {
    return this.open((db) =>
      Object.fromEntries(
        (db.prepare('SELECT key, value FROM meta').all() as { key: string; value: unknown }[]).map((r) => [r.key, String(r.value)]),
      ),
    );
  }
}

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

