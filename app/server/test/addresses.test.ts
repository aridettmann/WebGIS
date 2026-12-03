// Address search and addresses at properties (an invented address index; same tables as build_address_index.py).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { ftsQuery } from '../src/addressIndex.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const dir = mkdtempSync(join(tmpdir(), 'addr-'));
const path = join(dir, 'addresses.sqlite');
const db = new DatabaseSync(path);
db.exec(`CREATE TABLE addresses (id INTEGER PRIMARY KEY, pfi TEXT, property_pfi TEXT, address TEXT, locality TEXT, postcode TEXT, is_primary INTEGER, lon REAL, lat REAL);
         CREATE VIRTUAL TABLE addresses_fts USING fts5(text, content='', tokenize='unicode61');
         CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);`);
const add = (id: number, ppfi: string, address: string, text: string, primary = 1) => {
  db.prepare('INSERT INTO addresses VALUES (?,?,?,?,?,?,?,?,?)').run(id, `a${id}`, ppfi, address, 'EXAMPLEVILLE', '3999', primary, 142.005, -37.995);
  db.prepare('INSERT INTO addresses_fts (rowid, text) VALUES (?, ?)').run(id, text);
};
add(1, '100', '12 SAMPLE ROAD EXAMPLEVILLE 3999', '12 sample road exampleville 3999 rd');
add(2, '100', '12A SAMPLE ROAD EXAMPLEVILLE 3999', '12a sample road exampleville 3999 rd', 0);
add(3, '300', '7 INVENTED STREET EXAMPLEVILLE 3999', '7 invented street exampleville 3999 st');
db.close();

const store = buildFixtureStore();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store, addressIndexPath: path };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

describe('addresses', () => {
  it('reads "12 Sample Rd, Exampleville" style input', async () => {
    expect(ftsQuery('12 Sample Rd, Exampleville VIC')).toBe('"12"* AND "sample"* AND "rd"* AND "exampleville"*');
    const r = (await app.inject('/api/addresses?q=12 sample rd, examplev')).json();
    expect(r.results.map((x: { address: string }) => x.address)).toEqual(['12 SAMPLE ROAD EXAMPLEVILLE 3999', '12A SAMPLE ROAD EXAMPLEVILLE 3999']);
    expect(r.results[0]).toMatchObject({ propertyPfi: '100', lon: 142.005, lat: -37.995 });
    expect((await app.inject('/api/addresses?q=invented street')).json().results).toHaveLength(1);
    expect((await app.inject('/api/addresses?q=x')).statusCode).toBe(400);
  });
  it('lists the addresses at properties, primary first, and on the landowners page', async () => {
    expect((await app.inject('/api/addresses/at?pfis=100,300,999')).json().addresses).toEqual({ '100': ['12 SAMPLE ROAD EXAMPLEVILLE 3999', '12A SAMPLE ROAD EXAMPLEVILLE 3999'], '300': ['7 INVENTED STREET EXAMPLEVILLE 3999'] });
    const lo = (await app.inject('/api/aois/aoi-10-c3d4/variations/v1-aa/landowners')).json();
    expect(lo.properties[0].addresses[0]).toBe('12 SAMPLE ROAD EXAMPLEVILLE 3999');
  });
});
