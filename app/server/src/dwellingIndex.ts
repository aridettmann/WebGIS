// Dwelling candidates (building cluster centres) from the offline-built SQLite index (node:sqlite, read-only).
// Like the land index, the file is opened per request, so the tool can rebuild it while the server runs.
// Without the file (or the config key) the server still starts; these calls answer 503 with a plain message.
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ApiError, badRequest } from './errors.ts';
import { boxesMeet, indexBox } from './stateIndexes.ts';

const BOX_SQL = 'SELECT min(lon), min(lat), max(lon), max(lat) FROM candidates';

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
  /** Only from an index with a `hint` column (Queensland v2): 'possible-other' (tools/qld_gnaf.py). */
  hint?: string;
}

export type Bbox = [number, number, number, number];

/** Whether an index has the `hint` column (Queensland v2; Victoria's and Queensland v1's do not). */
function hasHint(db: DatabaseSync): boolean {
  return (db.prepare('PRAGMA table_info(candidates)').all() as { name?: unknown }[]).some((c) => c.name === 'hint');
}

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

/**
 * Victoria's candidates (`path`, as before) and any other state's (Queensland: dwellings-qld.sqlite, stateIndexes.ts;
 * `extra` is asked on every call). A box is answered from every file whose own box it meets.
 */
export class DwellingIndex {
  private readonly path: string;
  private readonly extra: () => readonly string[];

  constructor(path: string, extra: () => readonly string[] = () => []) {
    this.path = path;
    this.extra = extra;
  }

  private mainAvailable(): boolean {
    return !!this.path && existsSync(this.path);
  }

  private files(): string[] {
    return [...(this.mainAvailable() ? [this.path] : []), ...this.extra().filter((p) => !!p && existsSync(p))];
  }

  available(): boolean {
    return this.files().length > 0;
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
    if (!this.mainAvailable()) {
      throw new ApiError(503, 'no-dwelling-index', 'Dwelling candidates are not available yet: the dwelling index has not been built or set up.');
    }
    return this.openFile(this.path, use);
  }

  meta(): Record<string, string> {
    return this.open((db) =>
      Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: unknown }[]).map((r) => [r.key, String(r.value)])),
    );
  }

  /**
   * The index version, or undefined when there is no index. With a box: the version of the file(s) covering it
   * (another state's, e.g. ms-buildings-qld-…, for an AOI there); without one, Victoria's as before.
   */
  version(bbox?: Bbox): string | undefined {
    if (!this.available()) return undefined;
    try {
      if (bbox) {
        const v = this.filesFor(bbox).map((f) => this.openFile(f, (db) => (db.prepare("SELECT value FROM meta WHERE key = 'dwellings_version'").get() as { value?: unknown } | undefined)?.value)).filter((x) => x !== undefined && x !== null).map(String);
        if (v.length) return [...new Set(v)].join(' + ');
      }
      return this.mainAvailable() ? this.meta().dwellings_version : undefined;
    } catch {
      return undefined;
    }
  }

  /** The files whose own box meets `bbox` (a file whose box cannot be read is always asked). */
  private filesFor(bbox: Bbox): string[] {
    return this.files().filter((f) => {
      const own = indexBox(f, BOX_SQL);
      return !own || boxesMeet(own, bbox);
    });
  }

  /** Candidates inside the box. */
  inBox(bbox: Bbox): { version: string | null; candidates: CandidateRow[] } {
    if (!this.available()) {
      throw new ApiError(503, 'no-dwelling-index', 'Dwelling candidates are not available yet: the dwelling index has not been built or set up.');
    }
    const [w, s, e, n] = bbox;
    const answered: string[] = [];
    let mainVersion: string | null = null;
    const candidates: CandidateRow[] = [];
    // Victoria's file is always asked (as before, so its version is reported even for an empty box); others by box.
    const files = this.filesFor(bbox);
    const asked = this.mainAvailable() && !files.includes(this.path) ? [this.path, ...files] : files;
    for (const file of asked) {
      this.openFile(file, (db) => {
        const hinted = hasHint(db);
        const rows = db
          .prepare(`SELECT id, lon, lat, dwelling${hinted ? ', hint' : ''} FROM candidates WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT ?`)
          .all(s, n, w, e, MAX_ROWS + 1) as unknown as (CandidateRow & { hint?: string | null })[];
        if (rows.length + candidates.length > MAX_ROWS) throw badRequest('Too many dwelling candidates in that area. Ask for a smaller area.');
        const raw = (db.prepare("SELECT value FROM meta WHERE key = 'dwellings_version'").get() as { value?: unknown } | undefined)?.value;
        const version = raw === undefined || raw === null ? null : String(raw);
        if (file === this.path) mainVersion = version;
        if (rows.length && version && !answered.includes(version)) answered.push(version);
        for (const r of rows) {
          const row: CandidateRow = { id: String(r.id), lon: r.lon, lat: r.lat, dwelling: r.dwelling ?? null };
          if (r.hint) row.hint = String(r.hint);
          candidates.push(row);
        }
      });
    }
    // The version of the file(s) that had candidates here; with none, Victoria's (as before).
    return { version: answered.length ? answered.join(' + ') : mainVersion, candidates };
  }
}
