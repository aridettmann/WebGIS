// Land rule source shapes (wetlands, watercourses, transmission lines, roads, airport centres, published Brolga
// areas) from the offline-built SQLite index (tools/build_land_rules_index.py; node:sqlite, read-only).
// Like the other indexes, the file is opened per request, so the tool can rebuild it while the server runs.
// Without the file (or the config key) the server still starts; these calls answer 503 with a plain message.
//
// The stored geometry is GeoJSON text (lon/lat, 6 decimals): answers are put together as text, never parsed, so
// a box with tens of thousands of road pieces still answers quickly.
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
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

export class LandRulesIndex {
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  available(): boolean {
    return !!this.path && existsSync(this.path);
  }

  private open<T>(use: (db: DatabaseSync) => T): T {
    if (!this.available()) {
      throw new ApiError(503, 'no-land-rules-index', 'Land rules are not available yet: the land rules index has not been built or set up.');
    }
    const db = new DatabaseSync(this.path, { readOnly: true });
    try {
      return use(db);
    } finally {
      db.close();
    }
  }

  meta(): Record<string, string> {
    return this.open((db) =>
      Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: unknown }[]).map((r) => [r.key, String(r.value)])),
    );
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
    return this.open((db) => {
      const [w, s, e, n] = bbox;
      // A row's lower-left corner is at most one cell to the left of / below the box when it reaches into it.
      // Indexes built before 21 Nov 2026 have no attribute column `a`.
      const hasA = (db.prepare("SELECT count(*) AS n FROM pragma_table_info('features') WHERE name = 'a'").get() as { n: number }).n > 0;
      const rows = db
        .prepare(
          `SELECT id, g${hasA ? ', a' : ''} FROM features WHERE key = ? AND cx BETWEEN ? AND ? AND cy BETWEEN ? AND ?
           AND maxx >= ? AND minx <= ? AND maxy >= ? AND miny <= ? ORDER BY id LIMIT ?`,
        )
        .all(key, Math.floor(w / CELL) - 1, Math.floor(e / CELL), Math.floor(s / CELL) - 1, Math.floor(n / CELL), w, e, s, n, MAX_ROWS + 1) as unknown as Row[];
      if (rows.length > MAX_ROWS) throw badRequest('Too many land rule shapes in that area. Ask for a smaller area.');
      const version = (db.prepare("SELECT value FROM meta WHERE key = 'land_rules_version'").get() as { value?: unknown } | undefined)?.value;
      const parts: string[] = [];
      let bytes = 0;
      for (const r of rows) {
        const part = `{"id":${JSON.stringify(String(r.id))},"g":${r.g}${r.a ? `,"a":${r.a}` : ''}}`;
        bytes += part.length + 1;
        if (bytes > MAX_BYTES) throw badRequest('Too much land rule data in that area. Ask for a smaller area.');
        parts.push(part);
      }
      return `{"version":${JSON.stringify(version === undefined ? null : String(version))},"key":${JSON.stringify(key)},"features":[${parts.join(',')}]}`;
    });
  }
}
