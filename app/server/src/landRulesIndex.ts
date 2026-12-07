// Land rule source shapes (wetlands, watercourses, transmission lines, roads, airport centres, published Brolga
// areas) from the offline-built SQLite index (tools/build_land_rules_index.py; node:sqlite, read-only).
// Like the other indexes, the file is opened per request, so the tool can rebuild it while the server runs.
// Without the file (or the config key) the server still starts; these calls answer 503 with a plain message.
// Another state's file (land-rules-qld.sqlite, stateIndexes.ts) is read beside Victoria's for boxes that meet its
// meta `bounds`; an answer joins the rows of every file the box meets (their ids never meet: Queensland's start
// "qld-" or "ga-").
//
// The stored geometry is GeoJSON text (lon/lat, 6 decimals): answers are put together as text, never parsed, so
// a box with tens of thousands of road pieces still answers quickly.
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { boxesMeet, indexBox } from './stateIndexes.ts';
import { SOURCE_KEYS, type SourceKey } from '@webgis/geometry/rules';
import type { Bbox } from './dwellingIndex.ts';
import { ApiError, badRequest } from './errors.ts';

/** Largest box one request may ask for, in degrees per side (a 20,000 ha AOI plus 5 km is about 0.35°). */
export const MAX_RULES_BBOX_DEG = 1;
/** Index cell size in degrees (the tool cuts shapes at these lines; meta `cell_deg`). */
const CELL = 0.05;
/** Safety caps on one answer (the largest real AOIs need well under a tenth of these). */
const MAX_ROWS = 200_000;
const MAX_BYTES = 60 * 1024 * 1024;

const isRuleKey = (key: string): key is SourceKey => (SOURCE_KEYS as readonly string[]).includes(key);

export function checkRuleKey(key: string): SourceKey {
  if (!isRuleKey(key)) throw new ApiError(404, 'not-found', `There is no land rule called “${key}”.`);
  return key;
}

/** "minLon,minLat,maxLon,maxLat" -> numbers, or 400 with a plain message. */
export function parseRulesBbox(value: unknown): Bbox {
  const parts = typeof value === 'string' ? value.split(',').map((s) => Number(s.trim())) : [];
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) throw badRequest('Give the area as bbox=minLon,minLat,maxLon,maxLat.');
  const [w, s, e, n] = parts as Bbox;
  if (w >= e || s >= n || w < -180 || e > 180 || s < -90 || n > 90) throw badRequest('The bbox corners are the wrong way round or out of range.');
  if (e - w > MAX_RULES_BBOX_DEG || n - s > MAX_RULES_BBOX_DEG) {
    throw badRequest(`Ask for land rule shapes in an area of at most ${MAX_RULES_BBOX_DEG}° × ${MAX_RULES_BBOX_DEG}° at a time.`);
  }
  return [w, s, e, n];
}

interface Row {
  id: string;
  g: string;
  a?: string | null;
}

const BOX_SQL = 'SELECT min(minx) AS a, min(miny) AS b, max(maxx) AS c, max(maxy) AS d FROM features';

export class LandRulesIndex {
  private readonly path: string;
  private readonly extra: () => readonly string[];

  /** `extra`: other states' files that exist (stateIndexFiles(config, 'land-rules')), asked for on every call. */
  constructor(path: string, extra: () => readonly string[] = () => []) {
    this.path = path;
    this.extra = extra;
  }

  available(): boolean {
    return !!this.path && existsSync(this.path);
  }

  /** Victoria's file (when it exists) and the other states' files. */
  private files(): string[] {
    return [...(this.available() ? [this.path] : []), ...this.extra().filter((f) => f !== this.path && existsSync(f))];
  }

  private open<T>(use: (db: DatabaseSync) => T, path = this.path): T {
    if (!path || !existsSync(path)) {
      throw new ApiError(503, 'no-land-rules-index', 'Land rules are not available yet: the land rules index has not been built or set up.');
    }
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return use(db);
    } finally {
      db.close();
    }
  }

  meta(path = this.path): Record<string, string> {
    return this.open(
      (db) => Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: unknown }[]).map((r) => [r.key, String(r.value)])),
      path,
    );
  }

  /** The other states' files with their meta (GET /api/land-rules). */
  stateMeta(): { path: string; meta: Record<string, string> }[] {
    return this.extra()
      .filter((f) => f !== this.path && existsSync(f))
      .map((path) => {
        try {
          return { path, meta: this.meta(path) };
        } catch {
          return { path, meta: {} };
        }
      });
  }

  /** The index version, or undefined when there is no index. */
  version(): string | undefined {
    if (!this.available()) return undefined;
    try {
      return this.meta().land_rules_version;
    } catch {
      return undefined;
    }
  }

  /**
   * The rule's source shapes touching the box, as a JSON text:
   * `{ "version", "key", "features": [{ "id", "g": <GeoJSON geometry> }, …] }` (ids sorted, so equal boxes give
   * equal answers).
   */
  inBoxJson(key: SourceKey, bbox: Bbox): string {
    const all = this.files();
    // No file at all: the same 503 as before.
    if (all.length === 0) this.open(() => null);
    // Victoria's file is always read, as before; another state's only for boxes that meet its bounds.
    const files = all.filter((f) => {
      if (f === this.path) return true;
      const own = indexBox(f, BOX_SQL);
      return !own || boxesMeet(own, bbox);
    });
    const rows: Row[] = [];
    const versions: string[] = [];
    let first: string | undefined;
    for (const f of files) {
      const got = this.open((db) => this.rowsIn(db, key, bbox, MAX_ROWS + 1 - rows.length), f);
      rows.push(...got.rows);
      first ??= got.version;
      // The version names the files the answer came from (Victoria's alone when no file had rows).
      if (got.rows.length && got.version !== undefined) versions.push(got.version);
      if (rows.length > MAX_ROWS) throw badRequest('Too many land rule shapes in that area. Ask for a smaller area.');
    }
    if (versions.length > 1) rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const version = versions.length ? versions.join('+') : first;
    const parts: string[] = [];
    let bytes = 0;
    for (const r of rows) {
      const part = `{"id":${JSON.stringify(String(r.id))},"g":${r.g}${r.a ? `,"a":${r.a}` : ''}}`;
      bytes += part.length + 1;
      if (bytes > MAX_BYTES) throw badRequest('Too much land rule data in that area. Ask for a smaller area.');
      parts.push(part);
    }
    return `{"version":${JSON.stringify(version === undefined ? null : String(version))},"key":${JSON.stringify(key)},"features":[${parts.join(',')}]}`;
  }

  /** One file's rows of a rule touching the box (ids sorted), and its version. */
  private rowsIn(db: DatabaseSync, key: SourceKey, bbox: Bbox, limit: number): { rows: Row[]; version: string | undefined } {
    const [w, s, e, n] = bbox;
    // A row's lower-left corner is at most one cell to the left of / below the box when it reaches into it.
    // Indexes built before 21 Nov 2026 have no attribute column `a`.
    const hasA = (db.prepare("SELECT count(*) AS n FROM pragma_table_info('features') WHERE name = 'a'").get() as { n: number }).n > 0;
    const rows = db
      .prepare(
        `SELECT id, g${hasA ? ', a' : ''} FROM features WHERE key = ? AND cx BETWEEN ? AND ? AND cy BETWEEN ? AND ?
         AND maxx >= ? AND minx <= ? AND maxy >= ? AND miny <= ? ORDER BY id LIMIT ?`,
      )
      .all(key, Math.floor(w / CELL) - 1, Math.floor(e / CELL), Math.floor(s / CELL) - 1, Math.floor(n / CELL), w, e, s, n, limit) as unknown as Row[];
    const version = (db.prepare("SELECT value FROM meta WHERE key = 'land_rules_version'").get() as { value?: unknown } | undefined)?.value;
    return { rows, version: version === undefined ? undefined : String(version) };
  }
}
