// Area lookups through a land index's R*Tree (properties_rtree, 8 Dec 2026): the same answers as the plain box scan.
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const db = new DatabaseSync(store.landIndexPath);
db.exec('CREATE VIRTUAL TABLE properties_rtree USING rtree(id, minx, maxx, miny, maxy)');
db.exec('INSERT INTO properties_rtree SELECT rowid, minx, maxx, miny, maxy FROM properties WHERE minx IS NOT NULL');
db.close();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no-catalog.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

describe('land index with an R*Tree', () => {
  it('finds the properties a route crosses exactly as without one', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/land/crossed', payload: { coordinates: [[142.005, -37.995], [142.015, -37.995]] } });
    expect((res.json().pfis as string[]).sort()).toEqual(['100', '200', '300']);
    const inside = await app.inject({ method: 'POST', url: '/api/land/crossed', payload: { coordinates: [[142.002, -37.995], [142.004, -37.995]] } });
    expect((inside.json().pfis as string[]).sort()).toEqual(['100', '200']);
  });
});
