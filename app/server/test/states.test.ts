// States (owner, 3 Dec 2026): Victoria's catalogue, glossary and tiles exactly as before; another state's in its own
// folders (catalog/qld, <tiles>/qld) through ?state=; AOIs and saved views filtered by state (no state = Victoria).
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { readStates, stateFiles } from '../src/states.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const root = store.sharedDataDir;
const catalogDir = join(root, 'catalog');
const tilesDir = join(root, 'tiles');
mkdirSync(join(catalogDir, 'qld'), { recursive: true });
mkdirSync(join(tilesDir, 'qld'), { recursive: true });
mkdirSync(join(catalogDir, 'aus'), { recursive: true });
mkdirSync(join(tilesDir, 'aus'), { recursive: true });
const write = (path: string, value: unknown): void => writeFileSync(path, JSON.stringify(value));

write(join(catalogDir, 'states.json'), {
  version: 1,
  states: [
    { id: 'vic', name: 'Victoria', catalog: 'layers.json', glossary: 'glossary.json', tiles: '' },
    { id: 'qld', name: 'Queensland', catalog: 'qld/layers.json', glossary: 'qld/glossary.json', tiles: 'qld' },
    { id: 'nsw', name: 'New South Wales', catalog: 'nsw/layers.json', glossary: 'nsw/glossary.json', tiles: 'nsw' },
    { id: 'aus', name: 'Australia', catalog: 'aus/layers.json', glossary: 'aus/glossary.json', tiles: 'aus', aois: false },
    { id: 'wa', name: 'Western Australia', catalog: 'wa/layers.json', glossary: 'wa/glossary.json', tiles: 'wa', aois: false },
    { id: 'bad', name: 'Escapes', catalog: '../../outside.json', glossary: 'x.json', tiles: '../..' },
  ],
});
// Victoria: a layer whose file sits in the tiles folder itself; the same name in qld/ must not count for Victoria.
write(join(catalogDir, 'layers.json'), { version: 2, groups: [], layers: [{ id: 'transmission-lines', source: { file: 'transmission-lines.pmtiles' }, built: true }, { id: 'roads', source: { file: 'roads.pmtiles' }, built: true }] });
write(join(catalogDir, 'glossary.json'), { version: 1, layers: [{ id: 'roads' }] });
writeFileSync(join(tilesDir, 'transmission-lines.pmtiles'), Buffer.alloc(64, 1));
// Queensland: its own catalogue, glossary and tiles folder.
write(join(catalogDir, 'qld', 'layers.json'), { version: 2, groups: [], layers: [{ id: 'transmission-lines', source: { file: 'transmission-lines.pmtiles' }, built: true }, { id: 'data-centres', source: { file: 'data-centres.pmtiles' }, built: true }] });
write(join(catalogDir, 'qld', 'glossary.json'), { version: 1, state: 'Queensland', layers: [{ id: 'transmission-lines' }] });
writeFileSync(join(tilesDir, 'qld', 'transmission-lines.pmtiles'), Buffer.alloc(32, 2));
// Australia (5 Dec 2026): the national layers in their own folders, like any other state.
write(join(catalogDir, 'aus', 'layers.json'), { version: 2, groups: [], layers: [{ id: 'state-border', source: { file: 'state-border.pmtiles' }, built: true }, { id: 'native-title-determinations', source: { file: 'native-title-determinations.pmtiles' }, built: true }] });
write(join(catalogDir, 'aus', 'glossary.json'), { version: 1, state: 'Australia', layers: [{ id: 'state-border', coverage: 'Australia' }] });
writeFileSync(join(tilesDir, 'aus', 'state-border.pmtiles'), Buffer.alloc(16, 3));

// A Queensland AOI (written by hand: the app cannot make one yet) beside the fixture's Victorian AOIs, which have no state.
cpSync(join(root, 'aois', 'aoi-2-e5f6'), join(root, 'aois', 'aoi-q-1'), { recursive: true });
const qAoi = JSON.parse(readFileSync(join(root, 'aois', 'aoi-q-1', 'aoi.json'), 'utf8')) as Record<string, unknown>;
write(join(root, 'aois', 'aoi-q-1', 'aoi.json'), { ...qAoi, id: 'aoi-q-1', name: 'Queensland test', state: 'qld' });

const config: Config = { port: 0, host: '127.0.0.1', tilesDir, catalogPath: join(catalogDir, 'layers.json'), webDistDir: join(root, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

const get = async (url: string) => {
  const res = await app.inject(url);
  return { status: res.statusCode, body: res.json() };
};

describe('states', () => {
  it('lists the states for the start page, with whether each one is installed', async () => {
    const { body } = await get('/api/states');
    expect(body.states.map((s: { id: string; installed: boolean }) => [s.id, s.installed])).toEqual([
      ['vic', true],
      ['qld', true],
      ['nsw', false],
      ['aus', true],
      ['wa', false],
      ['bad', false],
    ]);
  });

  it('serves Victoria exactly as before with no state or ?state=vic', async () => {
    const plain = (await get('/api/catalog')).body;
    expect(plain.layers.map((l: { id: string; built: boolean }) => [l.id, l.built])).toEqual([
      ['transmission-lines', true],
      ['roads', false],
    ]);
    expect((await get('/api/catalog?state=vic')).body).toEqual(plain);
    expect((await get('/api/glossary')).body.layers).toEqual([{ id: 'roads' }]);
  });

  it("serves another state's catalogue and glossary, built only from files in its own tiles folder", async () => {
    const qld = (await get('/api/catalog?state=qld')).body;
    expect(qld.layers.map((l: { id: string; built: boolean }) => [l.id, l.built])).toEqual([
      ['transmission-lines', true],
      ['data-centres', false],
    ]);
    expect((await get('/api/glossary?state=qld')).body.state).toBe('Queensland');
    const tile = await app.inject('/tiles/qld/transmission-lines.pmtiles');
    expect(tile.statusCode).toBe(200);
    expect(tile.rawPayload.length).toBe(32);
    expect((await app.inject('/tiles/transmission-lines.pmtiles')).rawPayload.length).toBe(64);
  });

  it('serves Australia from its own catalogue, glossary and tiles folder, with no AOIs', async () => {
    const aus = (await get('/api/catalog?state=aus')).body;
    expect(aus.layers.map((l: { id: string; built: boolean }) => [l.id, l.built])).toEqual([
      ['state-border', true],
      ['native-title-determinations', false],
    ]);
    expect((await get('/api/glossary?state=aus')).body.state).toBe('Australia');
    expect((await app.inject('/tiles/aus/state-border.pmtiles')).rawPayload.length).toBe(16);
    expect((await get('/api/aois?state=aus')).body.aois).toEqual([]);
    const res = await app.inject({ method: 'POST', url: '/api/aois', payload: { name: 'Aus', state: 'aus', pieces: [] } });
    expect(res.statusCode).toBe(400);
  });

  it('refuses unknown or malformed states and paths that leave the folders', async () => {
    expect((await get('/api/catalog?state=xyz')).status).toBe(400);
    expect((await get('/api/catalog?state=../vic')).status).toBe(400);
    expect((await get('/api/catalog?state=bad')).status).toBe(400);
    expect((await get('/api/catalog?state=nsw')).status).toBe(503);
    expect((await get('/api/catalog?state=wa')).status).toBe(503);
  });

  it('filters AOIs by state; an AOI without a state is Victorian; no state lists every AOI as before', async () => {
    const ids = async (url: string) => (await get(url)).body.aois.map((a: { id: string }) => a.id).sort();
    expect(await ids('/api/aois')).toEqual(['aoi-10-c3d4', 'aoi-2-e5f6', 'aoi-q-1']);
    expect(await ids('/api/aois?state=vic')).toEqual(['aoi-10-c3d4', 'aoi-2-e5f6']);
    expect(await ids('/api/aois?state=qld')).toEqual(['aoi-q-1']);
    expect(await ids('/api/aois?state=nsw')).toEqual([]);
    expect((await get('/api/aois?state=Q!')).status).toBe(400);
  });

  it('does not make AOIs in a state whose states.json entry does not switch them on', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/aois', payload: { name: 'Qld', state: 'qld', pieces: [] } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/cannot be made in that state yet/);
  });

  it('keeps saved views apart by state (a view without a state is Victorian)', async () => {
    const vic = (await app.inject({ method: 'POST', url: '/api/views', payload: { name: 'Vic view', view: { layers: {} } } })).json();
    const qld = (await app.inject({ method: 'POST', url: '/api/views', payload: { name: 'Qld view', view: { layers: {} }, state: 'qld' } })).json();
    expect(vic.state).toBeUndefined();
    expect(qld.state).toBe('qld');
    const names = async (url: string) => (await get(url)).body.views.map((v: { name: string }) => v.name);
    expect(await names('/api/views')).toEqual(['Qld view', 'Vic view']);
    expect(await names('/api/views?state=vic')).toEqual(['Vic view']);
    expect(await names('/api/views?state=qld')).toEqual(['Qld view']);
  });

  it('falls back to Victoria alone when states.json is missing (an older install)', async () => {
    expect((await readStates(join(root, 'nowhere', 'layers.json'))).map((s) => s.id)).toEqual(['vic']);
    const files = await stateFiles({ catalogPath: join(root, 'nowhere', 'layers.json'), tilesDir }, null);
    expect(files.tilesDir).toBe(tilesDir);
  });
});
