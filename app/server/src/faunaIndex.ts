// The bird and bat records index (tools/build_fauna.py): records of the 57 concern species near an AOI, for the Birds &
// bats section's answer in words. GET /api/fauna?bbox=w,s,e,n -> { features: [{ id, g, a }], truncated, meta }.
// Read only. Preliminary prospecting information: a screening order, not a risk score.
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { ApiError } from './errors.ts';
import { parseBox } from './referenceRoutes.ts';

export const FAUNA_LIMIT = 20_000;

export interface FaunaFeature {
  id: string;
  g: { type: 'Point'; coordinates: [number, number] };
  a: { species: string; comm_name: string | null; rank: number; record_date: string | null; source: string };
}

export class FaunaIndex {
  private db: DatabaseSync | null = null;
  private readonly path: string;
  constructor(path: string) {
    this.path = path;
  }

  available(): boolean {
    return !!this.path && existsSync(this.path);
  }

  private open(): DatabaseSync {
    if (!this.available()) throw new ApiError(503, 'no-fauna-index', 'The bird and bat records have not been built on this computer (python tools/build_fauna.py).');
    this.db ??= new DatabaseSync(this.path, { readOnly: true });
    return this.db;
  }

  inBox(box: [number, number, number, number]): { features: FaunaFeature[]; truncated: boolean } {
    const [w, s, e, n] = box;
    if (e - w > 3 || n - s > 3) throw new ApiError(400, 'bad-request', 'Ask for at most 3 degrees across.');
    const rows = this.open()
      .prepare('SELECT record_id, species, comm_name, rank, record_date, source, lon, lat FROM records WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT ?')
      .all(s, n, w, e, FAUNA_LIMIT + 1) as { record_id: string; species: string; comm_name: string | null; rank: number; record_date: string | null; source: string; lon: number; lat: number }[];
    const truncated = rows.length > FAUNA_LIMIT;
    return {
      truncated,
      features: rows.slice(0, FAUNA_LIMIT).map((r) => ({
        id: r.record_id,
        g: { type: 'Point', coordinates: [r.lon, r.lat] },
        a: { species: r.species, comm_name: r.comm_name, rank: r.rank, record_date: r.record_date, source: r.source },
      })),
    };
  }

  /** Records per species in a box (the home map legend): any size of box, grouped in the database, so it stays small. */
  speciesInBox(box: [number, number, number, number]): { key: string; name: string; rank: number; records: number }[] {
    const [w, s, e, n] = box;
    const rows = this.open()
      .prepare('SELECT species, MAX(comm_name) AS comm_name, MIN(rank) AS rank, COUNT(*) AS records FROM records WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? GROUP BY species')
      .all(s, n, w, e) as { species: string; comm_name: string | null; rank: number; records: number }[];
    return rows.map((r) => ({ key: r.species, name: r.comm_name || r.species, rank: r.rank, records: r.records }));
  }

  meta(): Record<string, string> {
    return Object.fromEntries((this.open().prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
  }
}

export function registerFaunaRoutes(app: FastifyInstance, index: FaunaIndex): void {
  app.get<{ Querystring: { bbox?: string } }>('/api/fauna/species', async (req) => ({ species: index.speciesInBox(parseWideBox(req.query.bbox)) }));
  app.get<{ Querystring: { bbox?: string } }>('/api/fauna', async (req) => {
    const out = index.inBox(parseBox(req.query.bbox));
    const m = index.meta();
    return { ...out, meta: { sourceDate: m.source_date || null, newestRecord: m.newest_record || null, records: Number(m.records) || 0 } };
  });
}

/** w,s,e,n of any size (cut to the world); the species counts are grouped in the database. */
function parseWideBox(raw: string | undefined): [number, number, number, number] {
  const v = String(raw ?? '').split(',').map(Number);
  if (v.length !== 4 || v.some((x) => !Number.isFinite(x)) || v[0]! > v[2]! || v[1]! > v[3]!) throw new ApiError(400, 'bad-request', 'bbox must be w,s,e,n.');
  return [Math.max(-180, v[0]!), Math.max(-90, v[1]!), Math.min(180, v[2]!), Math.min(90, v[3]!)];
}
