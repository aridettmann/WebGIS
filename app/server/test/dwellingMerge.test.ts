// Dwelling checks made by two people on the same AOI are both kept (3 Dec 2026): a save sends only what changed and
// is merged per dwelling on top of the latest version; saves the sync program set aside are merged in once.
// Runs against a temporary store; two app instances stand for two people.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const config: Config = {
  port: 0,
  host: '127.0.0.1',
  tilesDir: join(store.sharedDataDir, 'no-tiles'),
  catalogPath: join(store.sharedDataDir, 'no-catalog.json'),
  webDistDir: join(store.sharedDataDir, 'no-dist'),
  ...store,
};
const first = await buildApp(config, 'person-a');
const second = await buildApp(config, 'person-b');
afterAll(async () => {
  await first.close();
  await second.close();
});

type App = typeof first;
const versionsDir = join(store.sharedDataDir, 'aois', 'aoi-10-c3d4', 'variations', 'v1-aa', 'versions');
const read = (n: number) => JSON.parse(readFileSync(join(versionsDir, `${String(n).padStart(4, '0')}.json`), 'utf8'));
const URL_DW = '/api/aois/aoi-10-c3d4/variations/v1-aa/dwellings';
const post = async (app: App, payload: object) => {
  const res = await app.inject({ method: 'POST', url: URL_DW, payload });
  return { status: res.statusCode, body: res.json() };
};
const latest = async (app: App): Promise<number> => (await app.inject('/api/aois/aoi-10-c3d4/variations/v1-aa/latest')).json().version;
const rec = (id: string, candidateId: string | null, cls: string, extra: object = {}) => ({ id, candidateId, lon: 142.005, lat: -37.995, class: cls, ...extra });
const find = (file: { dwellings: { candidateId: string | null; id: string }[] }, key: string) => file.dwellings.find((r) => (r.candidateId ?? r.id) === key);

describe('dwelling saves from two people', () => {
  it('GET …/latest gives the newest version number', async () => {
    expect(await latest(first)).toBe(2);
    expect((await first.inject('/api/aois/aoi-10-c3d4/variations/nope/latest')).json().version).toBeNull();
  });

  it('both people’s checks are kept when they save on top of the same version', async () => {
    const a = await post(first, { basedOn: 2, label: 'Check dwellings', changed: [rec('dw-a', 'C000001', 'house')], removed: [] });
    expect(a.status).toBe(201);
    expect(a.body.version).toBe(3);
    expect(a.body.merged).toBe(false);
    // The second person still works from version 2: before, this was refused (409) and their checks were undone.
    const b = await post(second, { basedOn: 2, label: 'Check dwellings', changed: [rec('dw-b', 'C000002', 'shed', { note: 'Hay shed' })], removed: [] });
    expect(b.status).toBe(201);
    expect(b.body.version).toBe(4);
    expect(b.body.merged).toBe(true);
    const v4 = read(4);
    expect(find(v4, 'C000001')).toMatchObject({ class: 'house', by: 'person-a' });
    expect(find(v4, 'C000002')).toMatchObject({ class: 'shed', note: 'Hay shed', by: 'person-b' });
    expect(v4.basedOn).toBe(3);
    // Everything else comes from the latest version.
    expect(v4.pieces).toEqual(read(3).pieces);
    expect(v4.futureField).toEqual({ kept: true });
    expect(b.body.dwellings).toHaveLength(2);
  });

  it('the same dwelling: the later answer wins; untouched dwellings keep their stamp', async () => {
    const before = find(read(4), 'C000002') as unknown as { at: string; by: string };
    const r = await post(first, { basedOn: 3, label: 'Check dwellings', changed: [rec('dw-a2', 'C000001', 'nothing')], removed: [] });
    expect(r.status).toBe(201);
    const v5 = read(5);
    expect(find(v5, 'C000001')).toMatchObject({ id: 'dw-a2', class: 'nothing', by: 'person-a' });
    expect(v5.dwellings.filter((d: { candidateId: string }) => d.candidateId === 'C000001')).toHaveLength(1);
    expect(find(v5, 'C000002')).toMatchObject({ by: before.by, at: before.at });
  });

  it('a removal does not take away a dwelling someone else changed meanwhile', async () => {
    const hand = rec('dw-hand', null, 'house');
    await post(first, { basedOn: 5, label: 'Check dwellings', changed: [hand], removed: [] }); // v6
    await post(second, { basedOn: 6, label: 'Check dwellings', changed: [{ ...hand, note: 'Occupied' }], removed: [] }); // v7
    // The first person, still at version 6, takes their point away again.
    await post(first, { basedOn: 6, label: 'Check dwellings', changed: [], removed: [hand] }); // v8
    expect(find(read(8), 'dw-hand')).toMatchObject({ note: 'Occupied' });
    // Without a change in between, the removal goes through.
    await post(first, { basedOn: 8, label: 'Check dwellings', changed: [], removed: [{ ...hand, note: 'Occupied' }] }); // v9
    expect(find(read(9), 'dw-hand')).toBeUndefined();
  });

  it('setbacks sent with the changes are saved; not sent, the latest are kept', async () => {
    const r = await post(second, { basedOn: 9, label: 'Setbacks', changed: [], removed: [], setbacks: { internalM: 900, externalM: 1400 } });
    expect(r.status).toBe(201);
    expect(read(10).settings.setbacks).toEqual({ internalM: 900, externalM: 1400 });
    await post(first, { basedOn: 9, label: 'Check dwellings', changed: [rec('dw-c', 'C000003', 'house')], removed: [] });
    expect(read(11).settings.setbacks).toEqual({ internalM: 900, externalM: 1400 });
  });

  it('refuses unreadable changes (422) and a version that does not exist (400)', async () => {
    expect((await post(first, { basedOn: 11, changed: [rec('dw-x', 'C000003', 'castle')], removed: [] })).status).toBe(422);
    expect((await post(first, { basedOn: 99, changed: [], removed: [] })).status).toBe(400);
    expect(await latest(first)).toBe(11);
  });

  it('merges the checks of a save the sync program set aside, once, and says so in the AOI’s problems', async () => {
    // Another computer saved version 12 on top of 11 at the same moment as this one; the sync program kept this
    // computer's 0012.json and set the other aside under the other computer's name.
    const v11 = read(11);
    const at = new Date(Date.now() + 1000).toISOString();
    const setAside = {
      ...v11,
      version: 12,
      basedOn: 11,
      savedBy: 'person-c',
      dwellings: [...v11.dwellings, { ...rec('dw-far', 'C000009', 'house'), by: 'person-c', at }],
    };
    const own = { ...v11, version: 12, basedOn: 11, label: 'Edit turbines' };
    writeFileSync(join(versionsDir, '0012.json'), JSON.stringify(own));
    writeFileSync(join(versionsDir, '0012-OTHERPC.json'), JSON.stringify(setAside));
    const r = await post(first, { basedOn: 12, label: 'Check dwellings', changed: [], removed: [], setbacks: { internalM: 900, externalM: 1400 } });
    expect(r.status).toBe(201);
    expect(r.body.merged).toBe(true);
    const v13 = read(13);
    expect(find(v13, 'C000009')).toMatchObject({ class: 'house', by: 'person-c', at });
    expect(v13.mergedSetAside).toEqual(['0012-OTHERPC.json']);
    const detail = (await first.inject('/api/aois/aoi-10-c3d4')).json();
    const problem = detail.problems.find((p: { path: string }) => p.path.endsWith('0012-OTHERPC.json'));
    expect(problem.message).toMatch(/dwelling checks have been merged in/);
    // Someone then answers that dwelling differently: later saves do not bring the set-aside answer back.
    await post(second, { basedOn: 13, label: 'Check dwellings', changed: [rec('dw-far2', 'C000009', 'shed')], removed: [] }); // v14
    await post(first, { basedOn: 14, label: 'Check dwellings', changed: [rec('dw-d', 'C000004', 'house')], removed: [] }); // v15
    expect(find(read(15), 'C000009')).toMatchObject({ class: 'shed' });
    expect(read(15).mergedSetAside).toEqual(['0012-OTHERPC.json']);
    expect(readdirSync(versionsDir)).toContain('0012-OTHERPC.json'); // nothing deleted
  });

  it('a set-aside answer older than the saved one for the same dwelling is not applied', async () => {
    const v15 = read(15);
    const setAside = { ...v15, version: 16, basedOn: 15, dwellings: v15.dwellings.map((d: { candidateId: string }) => (d.candidateId === 'C000009' ? { ...d, id: 'dw-old', class: 'nothing', at: '2000-01-01T00:00:00Z' } : d)) };
    writeFileSync(join(versionsDir, '0016.json'), JSON.stringify({ ...v15, version: 16, basedOn: 15 }));
    writeFileSync(join(versionsDir, '0016-OTHERPC.json'), JSON.stringify(setAside));
    await post(first, { basedOn: 16, label: 'Check dwellings', changed: [], removed: [], setbacks: { internalM: 1000, externalM: 1500 } }); // v17
    const v17 = read(17);
    expect(find(v17, 'C000009')).toMatchObject({ class: 'shed' });
    expect(v17.mergedSetAside).toEqual(['0012-OTHERPC.json', '0016-OTHERPC.json']);
  });

  it('the older full-list form still refuses a stale save (409)', async () => {
    const r = await post(first, { basedOn: 2, label: 'Check dwellings', dwellings: [rec('dw-a', 'C000001', 'house')] });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('stale');
  });
});
