// The address index (tools/build_address_index.py, Vicmap Address): search ("12 Smith Rd, Ballarat", partial numbers,
// street-type words short or long) and the addresses at properties (by the property link of each address point).
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { ApiError, badRequest } from './errors.ts';

export interface AddressHit {
  address: string;
  locality: string;
  postcode: string;
  propertyPfi: string | null;
  lon: number;
  lat: number;
}

/** Words of a search, ready for FTS5: each a quoted prefix ("12"* AND "smith"* AND "rd"*). */
export function ftsQuery(q: string): string | null {
  const words = (q.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !['vic', 'victoria', 'australia'].includes(w)).slice(0, 10);
  if (!words.length) return null;
  // A single letter is a whole word ("1 a" would otherwise match every word starting with a: millions of rows).
  return words.map((w) => (w.length === 1 && !/\d/.test(w) ? `"${w}"` : `"${w}"*`)).join(' AND ');
}

export class AddressIndex {
  private db: DatabaseSync | null = null;
  private readonly path: string;
  constructor(path: string) {
    this.path = path;
  }

  available(): boolean {
    return !!this.path && existsSync(this.path);
  }

  private open(): DatabaseSync {
    if (!this.available()) throw new ApiError(503, 'no-address-index', 'The address index has not been built on this computer (python tools/build_address_index.py).');
    this.db ??= new DatabaseSync(this.path, { readOnly: true });
    return this.db;
  }

  search(q: string, limit = 8): AddressHit[] {
    const match = ftsQuery(q);
    if (!match) return [];
    const rows = this.open()
      .prepare(
        // The first 200 matches (no ranking of every match: a short word can match millions), primary addresses
        // and shorter addresses first.
        `SELECT a.address, a.locality, a.postcode, a.property_pfi AS propertyPfi, a.lon, a.lat
           FROM (SELECT rowid FROM addresses_fts WHERE addresses_fts MATCH ? LIMIT 200) f JOIN addresses a ON a.id = f.rowid
          ORDER BY a.is_primary DESC, length(a.address), a.address LIMIT ?`,
      )
      .all(match, Math.min(25, Math.max(1, limit))) as unknown as AddressHit[];
    return rows;
  }

  /** Addresses at each property (primary first), at most `per` each. */
  atProperties(pfis: readonly string[], per = 5): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    if (!this.available() || !pfis.length) return out;
    const db = this.open();
    const stmt = db.prepare('SELECT address FROM addresses WHERE property_pfi = ? ORDER BY is_primary DESC, address LIMIT ?');
    for (const p of pfis.slice(0, 2000)) {
      const rows = stmt.all(p, per) as { address: string }[];
      if (rows.length) out[p] = rows.map((r) => r.address);
    }
    return out;
  }

  meta(): Record<string, string> {
    return Object.fromEntries((this.open().prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
  }
}

export function registerAddressRoutes(app: FastifyInstance, index: AddressIndex): void {
  app.get<{ Querystring: { q?: string; limit?: string } }>('/api/addresses', async (req) => {
    const q = String(req.query.q ?? '').slice(0, 200);
    if (q.trim().length < 2) throw badRequest('Type at least two letters or numbers.');
    return { results: index.search(q, Number(req.query.limit ?? 8) || 8) };
  });
  app.get<{ Querystring: { pfis?: string } }>('/api/addresses/at', async (req) => {
    const pfis = String(req.query.pfis ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d{1,12}$/.test(s));
    return { addresses: index.atProperties(pfis) };
  });
}
