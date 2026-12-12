// Personal layers (owner, 13 Dec 2026: "put that properties in the map in local files, but only display it for
// myself"): layers that exist only when <localDataDir>/personal-layers.json is there, added to every state's catalogue
// for this computer only. Without the file (every coworker install, the repo) the app is exactly as before.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const root = store.sharedDataDir;
const catalogDir = join(root, 'catalog');
const tilesDir = join(root, 'tiles');
const personalDir = join(root, 'personal');
mkdirSync(join(catalogDir, 'nsw'), { recursive: true });
mkdirSync(join(tilesDir, 'nsw'), { recursive: true });
mkdirSync(join(personalDir, 'tiles'), { recursive: true });
mkdirSync(store.localDataDir, { recursive: true });
const write = (path: string, value: unknown): void => writeFileSync(path, JSON.stringify(value));

write(join(catalogDir, 'states.json'), {
  version: 1,
  states: [
    { id: 'vic', name: 'Victoria', catalog: 'layers.json', glossary: 'glossary.json', tiles: '' },
    { id: 'nsw', name: 'New South Wales', catalog: 'nsw/layers.json', glossary: 'nsw/glossary.json', tiles: 'nsw' },
  ],
});
const groups = [{ id: 'local-files', name: 'Local files', parent: null, order: 8 }];
write(join(catalogDir, 'layers.json'), { version: 2, groups, layers: [{ id: 'roads', source: { file: 'roads.pmtiles' }, built: true }] });
write(join(catalogDir, 'glossary.json'), { version: 1, layers: [{ id: 'roads' }] });
write(join(catalogDir, 'nsw', 'layers.json'), { version: 2, groups: [], layers: [] });
write(join(catalogDir, 'nsw', 'glossary.json'), { version: 1, layers: [] });
writeFileSync(join(tilesDir, 'roads.pmtiles'), Buffer.alloc(48, 1));
writeFileSync(join(personalDir, 'tiles', 'family-properties.pmtiles'), Buffer.alloc(64, 3));

const personalFile = join(store.localDataDir, 'personal-layers.json');
const mine = {
  tilesDir: join(personalDir, 'tiles'),
  groups,
  layers: [
    { id: 'family-properties', group: 'local-files', kind: 'fill', source: { type: 'pmtiles', file: 'family-properties.pmtiles', sourceLayer: 'family-properties' } },
    { id: 'not-built', group: 'local-files', kind: 'fill', source: { type: 'pmtiles', file: 'missing.pmtiles', sourceLayer: 'x' } },
    { id: 'roads', group: 'local-files', kind: 'line', source: { type: 'pmtiles', file: 'family-properties.pmtiles', sourceLayer: 'x' } },
  ],
  glossary: [{ id: 'family-properties', name: 'Family properties' }],
};

const config: Config = { port: 0, host: '127.0.0.1', tilesDir, catalogPath: join(catalogDir, 'layers.json'), webDistDir: join(root, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

const REMOTE = '192.168.1.50';
const get = async (url: string, remoteAddress = '127.0.0.1') => {
  const res = await app.inject({ url, remoteAddress });
  return { status: res.statusCode, body: res.statusCode < 300 && res.headers['content-type']?.includes('json') ? res.json() : null };
};
const ids = (body: { layers: { id: string }[] }): string[] => body.layers.map((l) => l.id);

describe('personal layers', () => {
  beforeEach(() => rmSync(personalFile, { force: true }));

  it('without the file: catalogues and glossaries exactly as before', async () => {
    expect(ids((await get('/api/catalog')).body)).toEqual(['roads']);
    expect(ids((await get('/api/glossary')).body)).toEqual(['roads']);
    expect((await get('/personal-tiles/family-properties.pmtiles')).status).toBe(404);
  });

  it('with the file: added to every state for this computer, served from /personal-tiles/', async () => {
    write(personalFile, mine);
    const vic = (await get('/api/catalog')).body;
    // The state's own layer wins on a repeated id.
    expect(ids(vic)).toEqual(['roads', 'family-properties', 'not-built']);
    const props = vic.layers.find((l: { id: string }) => l.id === 'family-properties');
    expect(props).toMatchObject({ built: true, personal: true, source: { base: 'personal', file: 'family-properties.pmtiles' } });
    expect(vic.layers.find((l: { id: string }) => l.id === 'not-built').built).toBe(false);
    expect(vic.groups.map((g: { id: string }) => g.id)).toEqual(['local-files']);
    const nsw = (await get('/api/catalog?state=nsw')).body;
    expect(ids(nsw)).toEqual(['family-properties', 'not-built', 'roads']);
    expect(nsw.groups.map((g: { id: string }) => g.id)).toEqual(['local-files']);
    expect(ids((await get('/api/glossary?state=nsw')).body)).toEqual(['family-properties']);
    expect((await get('/personal-tiles/family-properties.pmtiles')).status).toBe(200);
  });

  it('never for another computer, and never a file outside the personal tiles folder', async () => {
    write(personalFile, mine);
    expect(ids((await get('/api/catalog', REMOTE)).body)).toEqual(['roads']);
    expect(ids((await get('/api/glossary', REMOTE)).body)).toEqual(['roads']);
    expect((await get('/personal-tiles/family-properties.pmtiles', REMOTE)).status).toBe(404);
    expect((await get('/personal-tiles/..%2Fpersonal-layers.json')).status).toBe(404);
    expect((await get('/personal-tiles/.hidden')).status).toBe(404);
  });

  it('a malformed file is ignored, not an error', async () => {
    writeFileSync(personalFile, '{ not json');
    expect(ids((await get('/api/catalog')).body)).toEqual(['roads']);
    write(personalFile, { layers: mine.layers });
    expect(ids((await get('/api/catalog')).body)).toEqual(['roads']);
  });
});
