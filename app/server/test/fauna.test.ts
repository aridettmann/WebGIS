// Bird and bat records near an AOI (an invented index; same tables as tools/build_fauna.py).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const dir = mkdtempSync(join(tmpdir(), 'fauna-'));
const path = join(dir, 'fauna.sqlite');
const db = new DatabaseSync(path);
db.exec(`CREATE TABLE records (id INTEGER PRIMARY KEY, record_id TEXT, source TEXT, species TEXT, rank INTEGER, comm_name TEXT, record_date TEXT, start_year INTEGER, max_acc_km REAL, lon REAL, lat REAL);
         CREATE TABLE species (sci TEXT PRIMARY KEY, common TEXT, grp TEXT, rank INTEGER, color TEXT, records INTEGER);
         CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
         INSERT INTO records (record_id, source, species, rank, comm_name, record_date, start_year, max_acc_km, lon, lat) VALUES
           ('1', 'Fauna 25', 'Hieraaetus morphnoides', 0, 'Little Eagle', '2019-03-01', 2019, 0.025, 143.50, -38.00),
           ('2', 'Fauna 100', 'Limosa limosa', 1, 'Black-tailed Godwit', '1990-05-05', 1990, 0.1, 143.51, -38.01),
           ('3', 'Fauna 100', 'Falco subniger', 0, 'Black Falcon', '2020-01-01', 2020, 0.1, 145.00, -37.00);
         INSERT INTO meta VALUES ('source_date', '2026-11-21'), ('newest_record', '2020-01-01'), ('records', '3');`);
db.close();

const store = buildFixtureStore();
const base: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp({ ...base, faunaIndexPath: path }, 'tester');
const without = await buildApp(base, 'tester');
afterAll(async () => {
  await app.close();
  await without.close();
});

describe('bird and bat records', () => {
  it('counts the records per species in any size of box (the home legend)', async () => {
    const r = (await app.inject('/api/fauna/species?bbox=140,-39,146,-34')).json();
    expect(r.species.sort((a: { key: string }, b: { key: string }) => a.key.localeCompare(b.key))).toEqual([
      { key: 'Falco subniger', name: 'Black Falcon', rank: 0, records: 1 },
      { key: 'Hieraaetus morphnoides', name: 'Little Eagle', rank: 0, records: 1 },
      { key: 'Limosa limosa', name: 'Black-tailed Godwit', rank: 1, records: 1 },
    ]);
    expect((await app.inject('/api/fauna/species?bbox=143.4,-38.1,143.6,-37.9')).json().species).toHaveLength(2);
    expect((await app.inject('/api/fauna/species?bbox=bad')).statusCode).toBe(400);
  });
  it('returns the records in a box, with the index dates', async () => {
    const r = (await app.inject('/api/fauna?bbox=143.4,-38.1,143.6,-37.9')).json();
    expect(r.features.map((f: { id: string }) => f.id).sort()).toEqual(['1', '2']);
    expect(r.features[0]).toMatchObject({ g: { type: 'Point' }, a: { species: expect.any(String), rank: expect.any(Number) } });
    expect(r.meta).toEqual({ sourceDate: '2026-11-21', newestRecord: '2020-01-01', records: 3 });
    expect(r.truncated).toBe(false);
    expect((await app.inject('/api/fauna?bbox=140,-39,145,-34')).statusCode).toBe(400);
    expect((await app.inject('/api/capabilities')).json().fauna).toBe(true);
  });
  it('says so when the records are not on this computer', async () => {
    expect((await without.inject('/api/fauna?bbox=143.4,-38.1,143.6,-37.9')).statusCode).toBe(503);
    expect((await without.inject('/api/capabilities')).json().fauna).toBe(false);
  });
});
