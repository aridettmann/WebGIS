// Reference layers read straight from their source GeoPackages (read only), by box: the features near an AOI with
// their attributes, in lon/lat. Used by the reference sections (Airports, Cultural heritage, Planning, Native
// vegetation, Regional context, Grid stations) for their answers in words and cards, and by the optional land rules
// built on them. The same SQL the tile builder uses (tools/tiles.config.json) picks and names the attributes, so a
// feature's category here is the category the map and legend show. No GDAL: node:sqlite with the GeoPackage's
// R-tree, GeoPackage geometry decoded here, coordinates reprojected with proj4.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isAbsolute, join, resolve } from 'node:path';
import proj4 from 'proj4';
import { ApiError, badRequest, notFound } from './errors.ts';
import { wkbToGeoJSON, type Geometry } from './wkb.ts';

/** Projections the sources use (EPSG codes), lon/lat GDA2020 treated as WGS84-like degrees (as everywhere here). */
const PROJ: Record<number, string> = {
  7855: '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs',
  7854: '+proj=utm +zone=54 +south +ellps=GRS80 +units=m +no_defs',
  28355: '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs',
  28354: '+proj=utm +zone=54 +south +ellps=GRS80 +units=m +no_defs',
  7856: '+proj=utm +zone=56 +south +ellps=GRS80 +units=m +no_defs',
  28356: '+proj=utm +zone=56 +south +ellps=GRS80 +units=m +no_defs',
  3111: '+proj=lcc +lat_0=-37 +lon_0=145 +lat_1=-36 +lat_2=-38 +x_0=2500000 +y_0=2500000 +ellps=GRS80 +units=m +no_defs',
  7899: '+proj=lcc +lat_0=-37 +lon_0=145 +lat_1=-36 +lat_2=-38 +x_0=2500000 +y_0=2500000 +ellps=GRS80 +units=m +no_defs',
};

export const MAX_REFERENCE_FEATURES = 20_000;
export const MAX_REFERENCE_DEG = 3;

interface SourceDef {
  path: string;
  sql: string;
  /** The GeoPackage table to read (the config's `reader.layer`, else `source.layer`; else the first one). */
  table?: string;
}

export interface ReferenceFeature {
  id: string;
  g: Geometry;
  a: Record<string, unknown>;
}

type Json = Record<string, unknown>;

/** Catalogue layer id -> source GeoPackage and SQL, from tools/tiles.config.json (read once). */
export class ReferenceSources {
  private readonly defs = new Map<string, SourceDef>();
  private readonly dbs = new Map<string, { db: DatabaseSync; srs: number; table: string; geom: string; pk: string }>();

  /** Layers read from a local copy (tools/build_reference_copies.py) instead of their source folder. */
  readonly local = new Set<string>();
  /** Other states' copies, <localDir>/<state>/<layer id>.gpkg (tools/build_qld_reference.py): layer id -> their keys in `defs`. */
  private readonly others = new Map<string, string[]>();

  constructor(tilesConfigPath: string, roots?: Record<string, string>, localDir?: string) {
    this.readOtherStates(localDir);
    if (!existsSync(tilesConfigPath)) return;
    const cfg = JSON.parse(readFileSync(tilesConfigPath, 'utf8')) as { settings?: { roots?: Record<string, string> }; layers?: Json[] };
    const r = { ...(cfg.settings?.roots ?? {}), ...(roots ?? {}) };
    for (const layer of cfg.layers ?? []) {
      const src = layer.source as { root?: string; path?: string; layer?: string } | undefined;
      const reader = layer.reader as { layer?: string; sql?: string } | undefined;
      if (!src?.root || !src.path || !src.path.toLowerCase().endsWith('.gpkg') || typeof layer.sql !== 'string') continue;
      const base = r[src.root];
      if (!base) continue;
      const path = isAbsolute(src.path) ? src.path : join(base, src.path);
      const table = reader?.layer ?? src.layer;
      this.defs.set(String(layer.id), { path, sql: typeof reader?.sql === 'string' ? reader.sql : layer.sql, ...(table ? { table } : {}) });
    }
    // Local copies: used while they were made with the SQL the config has now (else the source, when present).
    const manifestPath = localDir ? join(localDir, 'reference.json') : '';
    if (manifestPath && existsSync(manifestPath)) {
      let made: Record<string, { sql?: string }> = {};
      try {
        made = (JSON.parse(readFileSync(manifestPath, 'utf8')) as { layers?: Record<string, { sql?: string }> }).layers ?? {};
      } catch {
        made = {};
      }
      for (const [id, def] of this.defs) {
        const copy = join(localDir!, `${id}.gpkg`);
        if (!existsSync(copy) || !made[id]) continue;
        if (made[id]!.sql !== def.sql && existsSync(def.path)) continue;
        this.defs.set(id, { path: copy, sql: 'SELECT * FROM {table}', table: 'features' });
        this.local.add(id);
      }
    }
  }

  has(layerId: string): boolean {
    return this.defs.has(layerId) || this.others.has(layerId);
  }

  private readOtherStates(localDir?: string): void {
    if (!localDir || !existsSync(localDir)) return;
    for (const d of readdirSync(localDir, { withFileTypes: true })) {
      if (!d.isDirectory() || !/^[a-z]{2,4}$/.test(d.name)) continue;
      for (const f of readdirSync(join(localDir, d.name))) {
        const id = /^([a-z0-9-]+)\.gpkg$/.exec(f)?.[1];
        if (!id) continue;
        const key = `${d.name}/${id}`;
        this.defs.set(key, { path: join(localDir, d.name, f), sql: 'SELECT * FROM {table}', table: 'features' });
        this.others.set(id, [...(this.others.get(id) ?? []), key]);
      }
    }
  }

  private open(layerId: string) {
    const def = this.defs.get(layerId);
    if (!def) throw notFound('That layer has no readable source.');
    let o = this.dbs.get(layerId);
    if (!o) {
      if (!existsSync(def.path)) throw new ApiError(503, 'no-source', 'The source of this layer is not on this computer.');
      const db = new DatabaseSync(def.path, { readOnly: true });
      const gc = (def.table
        ? db.prepare('SELECT table_name, column_name, srs_id FROM gpkg_geometry_columns WHERE table_name = ?').get(def.table)
        : db.prepare('SELECT table_name, column_name, srs_id FROM gpkg_geometry_columns LIMIT 1').get()) as { table_name: string; column_name: string; srs_id: number } | undefined;
      if (!gc) throw new ApiError(503, 'no-source', 'The source of this layer has no such table on this computer.');
      const cols = db.prepare(`PRAGMA table_info("${gc.table_name}")`).all() as { name: string; pk: number }[];
      const pk = cols.find((c) => c.pk === 1)?.name ?? 'rowid';
      o = { db, srs: Number(gc.srs_id), table: gc.table_name, geom: gc.column_name, pk };
      this.dbs.set(layerId, o);
    }
    return { ...o, sql: def.sql };
  }

  /**
   * Features whose box meets the lon/lat box, with the tile SQL's attributes; geometry in lon/lat. Another state's copy
   * of the layer is read as well (the states do not overlap, so the box picks the state).
   */
  inBox(layerId: string, bbox: [number, number, number, number]): ReferenceFeature[] {
    const keys = this.others.get(layerId);
    if (!keys) return this.readBox(layerId, bbox);
    const out = keys.flatMap((k) => this.readBox(k, bbox));
    try {
      return [...this.readBox(layerId, bbox), ...out];
    } catch (error) {
      // Victoria's source is not on this computer: the other state's answer still stands.
      if (out.length && error instanceof ApiError && error.status !== 400) return out;
      throw error;
    }
  }

  private readBox(layerId: string, bbox: [number, number, number, number]): ReferenceFeature[] {
    const [w, s, e, n] = bbox;
    if (!(w < e && s < n) || e - w > MAX_REFERENCE_DEG || n - s > MAX_REFERENCE_DEG) throw badRequest(`Ask for an area of at most ${MAX_REFERENCE_DEG}° × ${MAX_REFERENCE_DEG}°.`);
    const o = this.open(layerId);
    const def = PROJ[o.srs];
    const toLonLat = o.srs === 4326 || o.srs === 4283 || o.srs === 7844 ? null : def ? proj4(def, 'EPSG:4326') : undefined;
    if (toLonLat === undefined) throw new ApiError(503, 'unknown-crs', `The source of this layer uses a coordinate system this server does not know (EPSG:${o.srs}).`);
    // The box in the source's coordinates (corners and edge middles).
    let minx = Infinity;
    let miny = Infinity;
    let maxx = -Infinity;
    let maxy = -Infinity;
    for (const [x, y] of [[w, s], [e, s], [e, n], [w, n], [(w + e) / 2, s], [(w + e) / 2, n], [w, (s + n) / 2], [e, (s + n) / 2]] as [number, number][]) {
      const [px, py] = toLonLat ? (toLonLat.inverse([x, y]) as [number, number]) : [x, y];
      minx = Math.min(minx, px);
      maxx = Math.max(maxx, px);
      miny = Math.min(miny, py);
      maxy = Math.max(maxy, py);
    }
    const rtree = `rtree_${o.table}_${o.geom}`;
    const where = `"${o.pk}" IN (SELECT id FROM "${rtree}" WHERE maxx >= ${minx} AND minx <= ${maxx} AND maxy >= ${miny} AND miny <= ${maxy})`;
    const sql = o.sql
      .replace(/^\s*SELECT\s+/i, `SELECT "${o.pk}" AS _fid, `)
      .replace(/FROM\s+\{table\}(\s+WHERE\s+)?/i, (_m, w) => `FROM "${o.table}" WHERE ${where}${w ? ' AND ' : ''}`);
    const rows = o.db.prepare(`${sql} LIMIT ${MAX_REFERENCE_FEATURES + 1}`).all() as Json[];
    if (rows.length > MAX_REFERENCE_FEATURES) throw badRequest('Too many features in that area. Ask for a smaller area.');
    const out: ReferenceFeature[] = [];
    for (const row of rows) {
      const blob = row[o.geom] as Uint8Array | null | undefined;
      if (!blob) continue;
      const g = gpkgGeometry(blob);
      if (!g) continue;
      const a: Json = {};
      for (const [k, v] of Object.entries(row)) if (k !== o.geom && k !== '_fid' && k !== o.pk && !(v instanceof Uint8Array)) a[k] = typeof v === 'bigint' ? Number(v) : v;
      out.push({ id: `${layerId}:${String(row._fid)}`, g: toLonLat ? project(g, (p) => toLonLat.forward(p) as [number, number]) : g, a });
    }
    return out;
  }
}

/** GeoPackage geometry blob -> GeoJSON-like geometry (null for empty). */
export function gpkgGeometry(blob: Uint8Array): Geometry | null {
  if (blob[0] !== 0x47 || blob[1] !== 0x50) return null;
  const flags = blob[3]!;
  if (flags & 0b10000) return null; // empty
  const env = (flags >> 1) & 0b111;
  const size = [0, 32, 48, 48, 64][env] ?? 0;
  return wkbToGeoJSON(blob.subarray(8 + size));
}

type Pos = [number, number];
function project(g: Geometry, f: (p: Pos) => Pos): Geometry {
  const r6 = (p: Pos): Pos => {
    const [x, y] = f(p);
    return [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6];
  };
  switch (g.type) {
    case 'Point':
      return { type: 'Point', coordinates: r6(g.coordinates) };
    case 'LineString':
    case 'MultiPoint':
      return { type: g.type, coordinates: g.coordinates.map(r6) };
    case 'Polygon':
    case 'MultiLineString':
      return { type: g.type, coordinates: g.coordinates.map((r) => r.map(r6)) };
    case 'MultiPolygon':
      return { type: 'MultiPolygon', coordinates: g.coordinates.map((p) => p.map((r) => r.map(r6))) };
    case 'GeometryCollection':
      return { type: 'GeometryCollection', geometries: g.geometries.map((x) => project(x, f)) };
  }
}

/** The repo's tools/tiles.config.json. */
export const tilesConfigPath = (repoRoot: string): string => resolve(repoRoot, 'tools', 'tiles.config.json');
