// Queensland dwellings v2 (owner, 7 Dec 2026: "fix the house gaps"): the server reads the new index named in the
// config (`stateIndexes.qld.dwellings`, beside the untouched v1 file) and passes its `hint` on, so a building group
// with no address near it or on its lot counts as a possible shed, not a house, until someone says otherwise.
// Victoria's candidates and counts are unchanged.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { deriveDwellings, isChecked, type Candidate } from '@webgis/geometry/dwellings';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const root = store.sharedDataDir;
const catalogDir = join(root, 'catalog');
mkdirSync(join(catalogDir, 'qld'), { recursive: true });
writeFileSync(join(catalogDir, 'states.json'), JSON.stringify({
  version: 1,
  states: [
    { id: 'vic', name: 'Victoria', catalog: 'layers.json', glossary: 'glossary.json', tiles: '', aois: true },
    { id: 'qld', name: 'Queensland', catalog: 'qld/layers.json', glossary: 'qld/glossary.json', tiles: 'qld', aois: true, victorianRules: false },
  ],
}));
writeFileSync(join(catalogDir, 'layers.json'), JSON.stringify({ version: 2, groups: [], layers: [] }));

const candidatesDb = (path: string, withHint: boolean, rows: [string, number, number, number, string | null][], version: string): void => {
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE candidates (id TEXT PRIMARY KEY, lon REAL, lat REAL, dwelling INTEGER, class TEXT, count_150m INTEGER,
           component_n INTEGER, other_n INTEGER, max_span_m REAL${withHint ? ', source TEXT, hint TEXT' : ''});
           CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);`);
  const ins = db.prepare(withHint ? 'INSERT INTO candidates VALUES (?, ?, ?, ?, ?, 1, 1, 0, 10, ?, ?)' : 'INSERT INTO candidates VALUES (?, ?, ?, ?, ?, 1, 1, 0, 10)');
  for (const [id, lon, lat, dwelling, hint] of rows) {
    if (withHint) ins.run(id, lon, lat, dwelling, 'x', id.startsWith('QA') ? 'address' : 'buildings', hint);
    else ins.run(id, lon, lat, dwelling, 'x');
  }
  db.prepare('INSERT INTO meta VALUES (?, ?)').run('dwellings_version', version);
  db.close();
};

// v1 (the live file, never changed) and v2 (v1's ids, one marked possible-other, one address added).
const v1 = join(store.dwellingIndexPath, '..', 'dwellings-qld.sqlite');
candidatesDb(v1, false, [['Q000001', 151.805, -26.495, 1, null], ['Q000002', 151.806, -26.496, 1, null]], 'ms-buildings-qld-test');
const v2 = join(store.dwellingIndexPath, '..', 'dwellings-qld-v2.sqlite');
candidatesDb(v2, true, [['Q000001', 151.805, -26.495, 1, null], ['Q000002', 151.806, -26.496, 0, 'possible-other'], ['QA0000001', 151.81, -26.49, 1, null]], 'ms-buildings-qld-test+gnaf');

const base: Config = { port: 0, host: '127.0.0.1', tilesDir: join(root, 'tiles'), catalogPath: join(catalogDir, 'layers.json'), webDistDir: join(root, 'no-dist'), ...store };
const appV1 = await buildApp(base, 'tester');
const appV2 = await buildApp({ ...base, stateIndexes: { qld: { dwellings: v2 } } }, 'tester');
afterAll(async () => {
  await appV1.close();
  await appV2.close();
});

const candidates = async (app: typeof appV1, bbox: string) => (await app.inject(`/api/dwelling-candidates?bbox=${bbox}`)).json() as { version: string; candidates: Candidate[] };

describe('Queensland dwellings v2', () => {
  it('without the config the server keeps the v1 file, with no hints', async () => {
    const r = await candidates(appV1, '151.7,-26.6,151.9,-26.4');
    expect(r.version).toBe('ms-buildings-qld-test');
    expect(r.candidates.map((c) => c.id)).toEqual(['Q000001', 'Q000002']);
    expect(r.candidates.every((c) => !('hint' in c))).toBe(true);
  });

  it('with stateIndexes.qld.dwellings it reads v2: the same ids, address candidates, and the possible-shed hint', async () => {
    const r = await candidates(appV2, '151.7,-26.6,151.9,-26.4');
    expect(r.version).toBe('ms-buildings-qld-test+gnaf');
    expect(r.candidates.map((c) => c.id).sort()).toEqual(['Q000001', 'Q000002', 'QA0000001']);
    expect(r.candidates.find((c) => c.id === 'Q000002')?.hint).toBe('possible-other');
    expect('hint' in r.candidates.find((c) => c.id === 'Q000001')!).toBe(false);
    // A possible shed counts as "other" (no setback) and is not "checked"; a house answer by a person wins.
    const square = { type: 'Polygon' as const, coordinates: [[[151.80, -26.50], [151.82, -26.50], [151.82, -26.48], [151.80, -26.48], [151.80, -26.50]]] };
    const all = deriveDwellings(square, r.candidates, [], { internalM: 1000, externalM: 1500 });
    const shed = all.find((d) => d.key === 'Q000002')!;
    expect(shed.class).toBe('other');
    expect(shed.radiusM).toBe(0);
    expect(isChecked(shed)).toBe(false);
    expect(all.find((d) => d.key === 'Q000001')!.class).toBe('unverified');
    const answered = deriveDwellings(square, r.candidates, [{ id: 'r1', candidateId: 'Q000002', lon: 151.806, lat: -26.496, class: 'house' }], { internalM: 1000, externalM: 1500 });
    expect(answered.find((d) => d.key === 'Q000002')!.radiusM).toBe(1000);
  });

  it('leaves Victoria exactly as before', async () => {
    const a = await candidates(appV1, '141.99,-38.02,142.04,-37.98');
    const b = await candidates(appV2, '141.99,-38.02,142.04,-37.98');
    expect(b).toEqual(a);
    expect(b.candidates.every((c) => !('hint' in c))).toBe(true);
  });
});
