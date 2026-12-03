// Dwelling candidates (building cluster centres) from the offline-built SQLite index (node:sqlite, read-only).
// Like the land index, the file is opened per request, so the tool can rebuild it while the server runs.
// Without the file (or the config key) the server still starts; these calls answer 503 with a plain message.
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ApiError, badRequest } from './errors.ts';

/** Largest box one request may ask for, in degrees per side (about 90 km × 110 km). */
export const MAX_BBOX_DEG = 1;
/** Safety cap on one answer; real AOIs need a few hundred to about a thousand. */
const MAX_ROWS = 20_000;

/** Compact candidate: id (cluster id), lon, lat, dwelling (1 = "dwelling candidate", 0 = "small building cluster"). */
export interface CandidateRow {
  id: string;
  lon: number;
  lat: number;
  dwelling: number | null;
}

export type Bbox = [number, number, number, number];

/** "minLon,minLat,maxLon,maxLat" -> numbers, or 400 with a plain message. */
export function parseBbox(value: unknown): Bbox {
  const parts = typeof value === 'string' ? value.split(',').map((s) => Number(s.trim())) : [];
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw badRequest('Give the area as bbox=minLon,minLat,maxLon,maxLat.');
  }
  const [w, s, e, n] = parts as Bbox;
  if (w >= e || s >= n || w < -180 || e > 180 || s < -90 || n > 90) throw badRequest('The bbox corners are the wrong way round or out of range.');
  if (e - w > MAX_BBOX_DEG || n - s > MAX_BBOX_DEG) {
    throw badRequest(`Ask for dwelling candidates in an area of at most ${MAX_BBOX_DEG}° × ${MAX_BBOX_DEG}° at a time.`);
  }
  return [w, s, e, n];
}

export class DwellingIndex {
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  available(): boolean {
    return !!this.path && existsSync(this.path);
  }

  private open<T>(use: (db: DatabaseSync) => T): T {
    if (!this.available()) {
      throw new ApiError(503, 'no-dwelling-index', 'Dwelling candidates are not available yet: the dwelling index has not been built or set up.');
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
      return this.meta().dwellings_version;
    } catch {
      return undefined;
    }
  }

  /** Candidates inside the box. */
  inBox(bbox: Bbox): { version: string | null; candidates: CandidateRow[] } {
    return this.open((db) => {
      const [w, s, e, n] = bbox;
      const rows = db
        .prepare('SELECT id, lon, lat, dwelling FROM candidates WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT ?')
        .all(s, n, w, e, MAX_ROWS + 1) as unknown as CandidateRow[];
      if (rows.length > MAX_ROWS) throw badRequest('Too many dwelling candidates in that area. Ask for a smaller area.');
      const version = (db.prepare("SELECT value FROM meta WHERE key = 'dwellings_version'").get() as { value?: unknown } | undefined)?.value;
      return {
        version: version === undefined ? null : String(version),
        candidates: rows.map((r) => ({ id: String(r.id), lon: r.lon, lat: r.lat, dwelling: r.dwelling ?? null })),
      };
    });
  }
}
