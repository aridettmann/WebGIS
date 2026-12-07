// AOI owners and "What's your name?" (owner, 7 Dec 2026), against temporary folders only (never the real store).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { checkMigratedOwner, cleanPersonName, peopleDir, peopleMap, personFile, readableLogin, resolveOwner } from '../src/people.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
// The old app's AOIs belong to the person named in the local config (invented here).
const MIGRATED = { name: 'Morgan Example', login: 'morgan.example' };
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store, migratedAoiOwner: MIGRATED };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

const aois = join(store.sharedDataDir, 'aois');
const write = (path: string, value: unknown): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2));
};
const readAoi = (id: string) => JSON.parse(readFileSync(join(aois, id, 'aoi.json'), 'utf8'));
const json = async (method: 'GET' | 'PUT' | 'PATCH' | 'POST', url: string, payload?: unknown) => {
  const res = await app.inject({ method, url, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: res.statusCode, body: res.json() };
};
const listed = async (url = '/api/aois') => (await json('GET', url)).body.aois as { id: string; state?: string; owner: { name: string | null; login: string | null; set: boolean } }[];

// Two more invented AOIs: one migrated from the old app, one whose aoi.json has no createdBy (first version says who).
const plainAoi = (id: string, extra: Record<string, unknown>) =>
  write(join(aois, id, 'aoi.json'), { schema: 1, id, name: id, number: null, color: '#123456', createdAt: '2026-11-01T00:00:00Z', abandoned: null, activeVariationId: 'main-1', variationOrder: ['main-1'], ...extra });
plainAoi('old-aoi-1', { createdBy: 'migrated' });
write(join(aois, 'old-aoi-1', 'variations', 'main-1', 'variation.json'), { id: 'main-1', name: 'Main', binned: null });
plainAoi('no-creator-1', {});
write(join(aois, 'no-creator-1', 'variations', 'main-1', 'variation.json'), { id: 'main-1', name: 'Main', binned: null });
write(join(aois, 'no-creator-1', 'variations', 'main-1', 'versions', '0001.json'), { version: 1, savedAt: '2026-11-02T00:00:00Z', savedBy: 'sam.example_xy', label: 'Created', pieces: [] });

describe('people (pure)', () => {
  it('shows a login readably until its person gives their name', () => {
    expect(readableLogin('jane.citizen_abc')).toBe('Jane Citizen');
    expect(readableLogin('DOMAIN\\sam.example')).toBe('Sam Example');
    expect(readableLogin('jsmith')).toBe('Jsmith');
    expect(readableLogin('tester')).toBe('Tester');
  });

  it('cleans a typed name and refuses empty, long or control characters', () => {
    expect(cleanPersonName('  Jane   Citizen ')).toBe('Jane Citizen');
    for (const bad of ['', '   ', 7, null, 'x'.repeat(81), 'a\u0007b']) expect(() => cleanPersonName(bad)).toThrow();
  });

  it('owner: the chosen one, else the creator; migrated AOIs have none; old AOIs need no owner field', () => {
    const people = peopleMap([{ login: 'Jane.Citizen', name: 'Jane Citizen' }]);
    expect(resolveOwner({ createdBy: 'jane.citizen' }, people)).toEqual({ name: 'Jane Citizen', login: 'jane.citizen', set: false });
    expect(resolveOwner({ createdBy: 'sam.example' }, people)).toEqual({ name: 'Sam Example', login: 'sam.example', set: false });
    // The old app's AOIs belong to the app's owner (owner's answer, 7 Dec 2026), shown by their People name when given.
    expect(resolveOwner({ createdBy: 'migrated' }, people)).toEqual({ name: null, login: null, set: false });
    expect(resolveOwner({ createdBy: 'migrated' }, people, undefined, MIGRATED)).toEqual({ ...MIGRATED, set: false });
    expect(resolveOwner({ createdBy: 'migrated' }, peopleMap([{ login: MIGRATED.login, name: 'Chosen Name' }]), undefined, MIGRATED).name).toBe('Chosen Name');
    expect(checkMigratedOwner({ name: ' Morgan Example ', login: 'morgan.example' })).toEqual(MIGRATED);
    for (const bad of [undefined, null, 'x', { name: 'Only name' }, { login: 'only.login' }]) expect(checkMigratedOwner(bad)).toBeNull();
    expect(resolveOwner({ createdBy: 'unknown' }, people)).toEqual({ name: null, login: null, set: false });
    expect(resolveOwner({}, people, 'jane.citizen')).toMatchObject({ name: 'Jane Citizen', login: 'jane.citizen' });
    expect(resolveOwner({ createdBy: 'migrated' }, people, 'jane.citizen', MIGRATED).login).toBe(MIGRATED.login); // createdBy wins when present
    expect(resolveOwner({ createdBy: 'sam.example', owner: { name: 'Someone Else', login: null, at: 'T', by: 'jane.citizen' } }, people)).toEqual({
      name: 'Someone Else', login: null, set: true, at: 'T', by: 'jane.citizen', byName: 'Jane Citizen',
    });
    // A person's own name (People file) wins over the name stored when the AOI was handed over.
    expect(resolveOwner({ owner: { name: 'J. C.', login: 'jane.citizen' } }, people).name).toBe('Jane Citizen');
  });

  it('the People folder sits beside the shared store, or in this computer folder without one', () => {
    expect(peopleDir(config)).toBe(join(dirname(store.sharedDataDir), 'People'));
    expect(peopleDir({ ...config, sharedFolder: { from: 'private', message: 'x' } })).toBe(join(store.localDataDir, 'people'));
    expect(peopleDir({ ...config, peopleDir: 'X:/elsewhere' })).toBe('X:/elsewhere');
    expect(personFile('DOMAIN\\Jane.Citizen')).toBe('domain_jane.citizen.json');
  });
});

// Server round trips on a busy laptop can pass vitest's 5 s default when the whole suite runs at once.
describe('"What\'s your name?" and AOI owners (server)', { timeout: 20000 }, () => {
  it('lists every AOI with an owner worked out from its creator, writing nothing', async () => {
    const before = readFileSync(join(aois, 'aoi-10-c3d4', 'aoi.json'), 'utf8');
    const byId = Object.fromEntries((await listed()).map((a) => [a.id, a.owner]));
    expect(byId['aoi-10-c3d4']).toEqual({ name: 'Tester', login: 'tester', set: false });
    expect(byId['old-aoi-1']).toEqual({ ...MIGRATED, set: false });
    expect(byId['no-creator-1']).toEqual({ name: 'Sam Example', login: 'sam.example_xy', set: false });
    expect(readFileSync(join(aois, 'aoi-10-c3d4', 'aoi.json'), 'utf8')).toBe(before);
    expect(existsSync(join(store.localDataDir, 'me.json'))).toBe(false);
  });

  it('asks for a name until one is given; it is kept on this computer and in the People folder', async () => {
    expect((await json('GET', '/api/me')).body).toEqual({ user: 'tester', name: null, readable: 'Tester', teamActivity: false });
    expect((await json('PUT', '/api/me', { name: '' })).status).toBe(400);
    expect(existsSync(join(store.localDataDir, 'me.json'))).toBe(false);
    const saved = await json('PUT', '/api/me', { name: '  Terry  Tester ' });
    expect(saved).toEqual({ status: 200, body: { user: 'tester', name: 'Terry Tester', readable: 'Tester' } });
    expect(JSON.parse(readFileSync(join(store.localDataDir, 'me.json'), 'utf8'))).toMatchObject({ schema: 1, name: 'Terry Tester' });
    expect(JSON.parse(readFileSync(join(dirname(store.sharedDataDir), 'People', 'tester.json'), 'utf8'))).toMatchObject({ schema: 1, login: 'tester', name: 'Terry Tester' });
    expect((await json('GET', '/api/me')).body.name).toBe('Terry Tester');
    expect((await json('GET', '/api/people')).body.people).toEqual([{ login: 'tester', name: 'Terry Tester' }]);
    // The creator's name now shows on their AOIs.
    expect((await listed()).find((a) => a.id === 'aoi-10-c3d4')!.owner.name).toBe('Terry Tester');
    // Nothing was written inside the AOI store.
    expect(existsSync(join(aois, 'People'))).toBe(false);
  });

  it('saves record the name beside the Windows login, never someone else\'s name from the version before', async () => {
    // The base version was saved by someone else, with their name.
    const base = join(aois, 'aoi-2-e5f6', 'variations', 'main-11', 'versions', '0001.json');
    write(base, { ...JSON.parse(readFileSync(base, 'utf8')), savedBy: 'sam.example', savedByName: 'Sam Example' });
    const res = await json('POST', '/api/aois/aoi-2-e5f6/variations/main-11/versions', { basedOn: 1, label: 'Layout edit', pieces: [{ kind: 'property', pfi: '100' }], settings: { gapJoinM: 30 } });
    expect(res.status).toBe(201);
    const file = JSON.parse(readFileSync(join(aois, 'aoi-2-e5f6', 'variations', 'main-11', 'versions', '0002.json'), 'utf8'));
    expect(file.savedBy).toBe('tester');
    expect(file.savedByName).toBe('Terry Tester');
    expect(Object.keys(file).indexOf('savedByName')).toBe(Object.keys(file).indexOf('savedBy') + 1);
    const versions = (await json('GET', '/api/aois/aoi-2-e5f6')).body.variations.find((v: { id: string }) => v.id === 'main-11').versions;
    expect(versions.map((v: { savedByName?: string }) => v.savedByName)).toEqual(['Sam Example', 'Terry Tester']);
  });

  it('a new AOI is owned by the person who made it', async () => {
    const res = await json('POST', '/api/aois', { name: 'Owner test', pieces: [{ kind: 'property', pfi: '300' }] });
    expect(res.status).toBe(201);
    const aoi = readAoi(res.body.id);
    expect(aoi.owner).toEqual({ name: 'Terry Tester', login: 'tester' });
    expect(aoi.createdBy).toBe('tester');
    expect((await listed()).find((a) => a.id === res.body.id)!.owner).toEqual({ name: 'Terry Tester', login: 'tester', set: true });
  });

  it('hands an AOI to someone else as a recorded change, keeps everything else, and goes back to the creator', async () => {
    const before = readAoi('aoi-10-c3d4');
    const res = await json('PATCH', '/api/aois/aoi-10-c3d4', { owner: { name: 'Pat Example' } });
    expect(res.status).toBe(200);
    const after = readAoi('aoi-10-c3d4');
    expect(after.owner).toMatchObject({ name: 'Pat Example', login: null, by: 'tester', byName: 'Terry Tester' });
    expect(after.ownerChanges).toHaveLength(1);
    expect(after.ownerChanges[0]).toMatchObject({ by: 'tester', from: { name: 'Terry Tester', login: 'tester' }, to: { name: 'Pat Example', login: null } });
    for (const key of Object.keys(before)) expect(after[key]).toEqual(before[key]);
    expect((await listed()).find((a) => a.id === 'aoi-10-c3d4')!.owner).toMatchObject({ name: 'Pat Example', login: null, set: true });
    const detail = (await json('GET', '/api/aois/aoi-10-c3d4')).body;
    expect(detail.owner).toMatchObject({ name: 'Pat Example', set: true });
    expect(detail.ownerChanges[0]).toMatchObject({ byName: 'Terry Tester' });

    expect((await json('PATCH', '/api/aois/aoi-10-c3d4', { owner: null })).status).toBe(200);
    const back = readAoi('aoi-10-c3d4');
    expect(back.owner).toBeUndefined();
    expect(back.ownerChanges.map((c: { to: unknown }) => c.to)).toEqual([{ name: 'Pat Example', login: null }, null]);
    expect((await listed()).find((a) => a.id === 'aoi-10-c3d4')!.owner).toEqual({ name: 'Terry Tester', login: 'tester', set: false });
  });

  it('refuses an owner it cannot read without writing anything', async () => {
    const before = readFileSync(join(aois, 'aoi-10-c3d4', 'aoi.json'), 'utf8');
    for (const owner of [{ name: '' }, 'Pat', { name: 'Pat', login: 'a/b' }, { name: 'x'.repeat(81) }]) {
      expect((await json('PATCH', '/api/aois/aoi-10-c3d4', { owner })).status).toBe(400);
    }
    expect(readFileSync(join(aois, 'aoi-10-c3d4', 'aoi.json'), 'utf8')).toBe(before);
  });

  it('?all=1 lists every state with its state filled in; the plain list is unchanged', async () => {
    plainAoi('qld-aoi-1', { createdBy: 'tester', state: 'qld' });
    const all = await listed('/api/aois?all=1');
    expect(all.find((a) => a.id === 'aoi-10-c3d4')!.state).toBe('vic');
    expect(all.find((a) => a.id === 'qld-aoi-1')!.state).toBe('qld');
    expect((await listed('/api/aois?state=vic')).some((a) => a.id === 'qld-aoi-1')).toBe(false);
    expect((await listed('/api/aois')).find((a) => a.id === 'aoi-10-c3d4')!.state).toBeUndefined();
  });
});
