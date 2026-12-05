// Private states (owner, 5 Dec 2026: "show me all the finds but in a section that only I can see"): a card that exists
// only when <localDataDir>/private-states.json is there, answered to this computer only. Without the file (every
// coworker install, the repo) the app is exactly as before and nothing errors.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { readPrivateStates } from '../src/privateStates.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const root = store.sharedDataDir;
const catalogDir = join(root, 'catalog');
const tilesDir = join(root, 'tiles');
const privateDir = join(root, 'private', 'study');
mkdirSync(catalogDir, { recursive: true });
mkdirSync(tilesDir, { recursive: true });
mkdirSync(join(privateDir, 'tiles'), { recursive: true });
mkdirSync(store.localDataDir, { recursive: true });
const write = (path: string, value: unknown): void => writeFileSync(path, JSON.stringify(value));

write(join(catalogDir, 'states.json'), { version: 1, states: [{ id: 'vic', name: 'Victoria', catalog: 'layers.json', glossary: 'glossary.json', tiles: '' }] });
write(join(catalogDir, 'layers.json'), { version: 2, groups: [], layers: [{ id: 'wind-turbines', source: { file: 'wind-turbines.pmtiles' }, built: true }] });
writeFileSync(join(tilesDir, 'wind-turbines.pmtiles'), Buffer.alloc(48, 1));
// The private state: its own catalogue (one own layer, one Victorian layer reused with base "vic"), glossary and tiles.
write(join(privateDir, 'layers.json'), {
  version: 2,
  groups: [],
  layers: [
    { id: 'ds-portfolio', source: { file: 'ds-portfolio.pmtiles' }, built: true },
    { id: 'wind-turbines', source: { file: 'wind-turbines.pmtiles', base: 'vic' }, built: true },
    { id: 'missing', source: { file: 'missing.pmtiles' }, built: true },
  ],
});
write(join(privateDir, 'glossary.json'), { version: 1, layers: [{ id: 'ds-portfolio' }] });
writeFileSync(join(privateDir, 'tiles', 'ds-portfolio.pmtiles'), Buffer.alloc(100, 7));
writeFileSync(join(privateDir, 'secret.gpkg'), 'not a tile');

const privateFile = join(store.localDataDir, 'private-states.json');
const entry = {
  id: 'auto',
  catalogPath: join(privateDir, 'layers.json'),
  glossaryPath: join(privateDir, 'glossary.json'),
  tilesDir: join(privateDir, 'tiles'),
  info: { name: 'Automated Siting Study', blurb: 'Visible on this PC only.', bounds: [[141, -38.4], [144.3, -34.1]], centre: [142.6, -36.2] },
};

const config: Config = { port: 0, host: '127.0.0.1', tilesDir, catalogPath: join(catalogDir, 'layers.json'), webDistDir: join(root, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

const REMOTE = '192.168.1.50';
const get = async (url: string, remoteAddress = '127.0.0.1') => {
  const res = await app.inject({ url, remoteAddress });
  return { status: res.statusCode, body: res.statusCode < 300 && res.headers['content-type']?.includes('json') ? res.json() : null, raw: res.rawPayload };
};

describe('private states', () => {
  beforeEach(() => rmSync(privateFile, { force: true }));

  it('without the file (a coworker install): only the public states, and the private id is not known', async () => {
    expect((await get('/api/states')).body.states.map((s: { id: string }) => s.id)).toEqual(['vic']);
    expect((await get('/api/catalog?state=auto')).status).toBe(400);
    expect((await get('/api/glossary?state=auto')).status).toBe(400);
    expect((await get('/private-tiles/auto/ds-portfolio.pmtiles')).status).toBe(404);
    expect(await readPrivateStates(config)).toEqual([]);
  });

  it('with the file: the card is listed for this computer, with what the start page needs', async () => {
    write(privateFile, { states: [entry] });
    const states = (await get('/api/states')).body.states;
    expect(states.map((s: { id: string }) => s.id)).toEqual(['vic', 'auto']);
    const mine = states[1];
    expect(mine).toMatchObject({ id: 'auto', name: 'Automated Siting Study', installed: true, private: true });
    // No AOI store in the entry: no AOIs.
    expect(mine.info).toMatchObject({ id: 'auto', name: 'Automated Siting Study', tilesUrl: '/private-tiles/auto/', aois: false, private: true });
    // The answer carries no file paths.
    expect(JSON.stringify(states)).not.toContain(privateDir.replace(/\\/g, '\\\\'));
  });

  it("serves its catalogue (Victorian layers checked in the main tiles folder), glossary and tiles", async () => {
    write(privateFile, { states: [entry] });
    const cat = (await get('/api/catalog?state=auto')).body;
    expect(cat.layers.map((l: { id: string; built: boolean }) => [l.id, l.built])).toEqual([
      ['ds-portfolio', true],
      ['wind-turbines', true],
      ['missing', false],
    ]);
    expect((await get('/api/glossary?state=auto')).body.layers).toEqual([{ id: 'ds-portfolio' }]);
    const tile = await app.inject({ url: '/private-tiles/auto/ds-portfolio.pmtiles', headers: { range: 'bytes=0-9' } });
    expect(tile.statusCode).toBe(206);
    expect(tile.rawPayload.length).toBe(10);
  });

  it('never answers another computer, even with the file', async () => {
    write(privateFile, { states: [entry] });
    expect((await get('/api/states', REMOTE)).body.states.map((s: { id: string }) => s.id)).toEqual(['vic']);
    expect((await get('/api/catalog?state=auto', REMOTE)).status).toBe(400);
    expect((await get('/private-tiles/auto/ds-portfolio.pmtiles', REMOTE)).status).toBe(404);
  });

  it('serves only tile files from its own tiles folder', async () => {
    write(privateFile, { states: [entry] });
    expect((await get('/private-tiles/auto/..%2Fsecret.gpkg')).status).toBe(404);
    expect((await get('/private-tiles/auto/.hidden')).status).toBe(404);
    expect((await get('/private-tiles/other/ds-portfolio.pmtiles')).status).toBe(404);
  });

  it('cannot replace Victoria or another public state, and skips malformed entries without an error', async () => {
    write(privateFile, { states: [{ ...entry, id: 'vic' }, { ...entry, id: 'Bad id' }, { ...entry, id: 'rel', catalogPath: 'relative.json' }, null, entry] });
    expect((await get('/api/states')).body.states.map((s: { id: string }) => s.id)).toEqual(['vic', 'auto']);
    expect((await get('/api/catalog')).body.layers.map((l: { id: string }) => l.id)).toEqual(['wind-turbines']);
    writeFileSync(privateFile, '{ not json');
    expect((await get('/api/states')).body.states.map((s: { id: string }) => s.id)).toEqual(['vic']);
  });
});

// The study's own AOIs (owner, 5 Dec 2026: "I want all the AOIs in the AOI view with all of the layers"): with an
// "aoiStore" the state has AOIs, kept in that store only, never in the shared folder, and for this computer only.
describe('a private AOI store', () => {
  const aoiStore = join(root, 'private', 'store');
  const sharedAois = join(root, 'aois');
  const withStore = { ...entry, aoiStore, withVictoria: true };
  const send = async (method: 'POST' | 'PATCH', url: string, payload: object, remoteAddress = '127.0.0.1') => {
    const res = await app.inject({ method, url, payload, remoteAddress });
    return { status: res.statusCode, body: res.json() };
  };
  const sharedIds = (): string[] => (existsSync(sharedAois) ? readdirSync(sharedAois) : []);
  beforeEach(() => {
    rmSync(aoiStore, { recursive: true, force: true });
    write(privateFile, { states: [withStore] });
  });

  it('turns AOIs and every section on for the card', async () => {
    const mine = (await get('/api/states')).body.states.find((s: { id: string }) => s.id === 'auto');
    expect(mine.info).toMatchObject({ aois: true, sections: 'all' });
  });

  it('makes, lists, opens, saves and groups AOIs in its own store, never the shared one', async () => {
    const before = sharedIds();
    const made = await send('POST', '/api/aois', { name: 'DS 01 Test', state: 'auto', pieces: [{ kind: 'property', pfi: '100' }] });
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    expect(sharedIds()).toEqual(before);
    const aoi = JSON.parse(readFileSync(join(aoiStore, 'aois', id, 'aoi.json'), 'utf8'));
    expect(aoi).toMatchObject({ id, name: 'DS 01 Test', state: 'auto', crs: 'EPSG:7855' });
    // Listed for the study only; Victoria's list (and the unfiltered one) never shows it.
    expect((await get('/api/aois?state=auto')).body.aois.map((a: { id: string }) => a.id)).toEqual([id]);
    expect((await get('/api/aois?state=vic')).body.aois.map((a: { id: string }) => a.id)).not.toContain(id);
    expect((await get('/api/aois')).body.aois.map((a: { id: string }) => a.id)).not.toContain(id);
    expect((await get(`/api/aois/${id}`)).body.name).toBe('DS 01 Test');
    // A heading for All AOIs, and a new turbine layout: both written in the study's store.
    expect((await send('PATCH', `/api/aois/${id}`, { group: 'Design search (non-overlapping)', groupOrder: 1 })).status).toBe(200);
    const vid = made.body.variationId as string;
    const saved = await send('POST', `/api/aois/${id}/variations/${vid}/turbines`, { basedOn: 1, turbines: [], label: 'Layout' });
    expect(saved.status).toBe(201);
    expect(readdirSync(join(aoiStore, 'aois', id, 'variations', vid, 'versions'))).toEqual(['0001.json', '0002.json']);
    expect(JSON.parse(readFileSync(join(aoiStore, 'aois', id, 'aoi.json'), 'utf8')).group).toBe('Design search (non-overlapping)');
    expect(sharedIds()).toEqual(before);
  });

  it('is invisible to another computer, and gone without the file', async () => {
    const made = await send('POST', '/api/aois', { name: 'DS 02 Test', state: 'auto', pieces: [{ kind: 'property', pfi: '100' }] });
    const id = made.body.id as string;
    expect((await get(`/api/aois/${id}`, REMOTE)).status).toBe(404);
    expect((await send('POST', '/api/aois', { name: 'X', state: 'auto', pieces: [{ kind: 'property', pfi: '100' }] }, REMOTE)).status).toBe(400);
    rmSync(privateFile);
    expect((await get(`/api/aois/${id}`)).status).toBe(404);
    expect((await send('POST', '/api/aois', { name: 'X', state: 'auto', pieces: [{ kind: 'property', pfi: '100' }] })).status).toBe(400);
  });

  it('serves every Victorian layer with its own catalogue (reused from /tiles/), its own layers first', async () => {
    const cat = (await get('/api/catalog?state=auto')).body;
    const ids = cat.layers.map((l: { id: string }) => l.id);
    expect(ids.slice(0, 3)).toEqual(['ds-portfolio', 'wind-turbines', 'missing']);
    expect(ids.filter((i: string) => i === 'wind-turbines')).toHaveLength(1);
    expect(cat.layers.every((l: { id: string; source: { base?: string } }) => l.id === 'ds-portfolio' || l.id === 'missing' || l.source.base === 'vic')).toBe(true);
  });
});

// Nothing about a private AOI reaches the shared folder (owner's follow-up, 5 Dec 2026): slides, suggestions, change
// requests, saved views and AOI files go to the study's own store; landowner research is refused; the backup copies
// the study's store beside it, never into the shared folder's backups.
describe("a private AOI's team data", () => {
  const aoiStore = join(root, 'private', 'store');
  const withStore = { ...entry, aoiStore, withVictoria: true };
  const teamFolder = join(dirname(root), 'Change requests');
  const sharedBackups = join(dirname(root), 'backups');
  const H = { 'x-webgis-state': 'auto' };
  /** Every file of the shared folder (the private test folder inside it left out), the team folder and its backups. */
  const sharedFiles = (): string[] => {
    const out: string[] = [];
    const walk = (dir: string): void => {
      if (!existsSync(dir)) return;
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (p === join(root, 'private')) continue;
        if (e.isDirectory()) walk(p);
        else out.push(`${p}:${statSync(p).size}:${statSync(p).mtimeMs}`);
      }
    };
    for (const d of [root, teamFolder, sharedBackups]) walk(d);
    return out.sort();
  };
  const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, headers: Record<string, string> = {}, remoteAddress = '127.0.0.1') => {
    const res = await app.inject({ method, url, payload, headers, remoteAddress });
    return { status: res.statusCode, body: res.headers['content-type']?.includes('json') ? res.json() : null };
  };
  let id = '';
  let vid = '';
  beforeEach(async () => {
    rmSync(aoiStore, { recursive: true, force: true });
    write(privateFile, { states: [withStore] });
    const made = await call('POST', '/api/aois', { name: 'DS 01 Team', state: 'auto', pieces: [{ kind: 'property', pfi: '100' }] });
    id = made.body.id;
    vid = made.body.variationId;
  });

  it('keeps slides in the study store', async () => {
    const before = sharedFiles();
    const put = await call('PUT', `/api/aois/${id}/variations/${vid}/slides`, { basedOn: 0, title: 'Study', slides: [{ id: 's1', text: 'x' }] });
    expect(put.status).toBeLessThan(300);
    expect(existsSync(join(aoiStore, 'slides', id, vid))).toBe(true);
    expect((await call('GET', `/api/aois/${id}/variations/${vid}/slides`)).body.slides).toHaveLength(1);
    expect(sharedFiles()).toEqual(before);
  });

  it('keeps suggestions about it in the study store (listed on this computer only)', async () => {
    const before = sharedFiles();
    const s = await call('POST', '/api/suggestions', { text: 'Check the north edge', aoiId: id, aoiName: 'DS 01 Team' });
    expect(s.status).toBe(200);
    expect(readdirSync(join(aoiStore, 'review'))).toEqual([`${s.body.id}.json`]);
    expect((await call('POST', '/api/suggestions', { text: 'From the study page' }, H)).status).toBe(200);
    expect(readdirSync(join(aoiStore, 'review'))).toHaveLength(2);
    expect((await call('GET', '/api/suggestions')).body.suggestions.map((x: { id: string }) => x.id)).toContain(s.body.id);
    expect((await call('GET', '/api/suggestions', undefined, {}, REMOTE)).body.suggestions.map((x: { id: string }) => x.id)).not.toContain(s.body.id);
    expect((await call('POST', `/api/suggestions/${s.body.id}/reviewed`, { reviewed: true })).status).toBe(200);
    expect(sharedFiles()).toEqual(before);
  });

  it('never sends change requests from the study to the team folder', async () => {
    const before = sharedFiles();
    const a = await call('POST', '/api/change-requests', { text: 'Make the layout tighter', context: { aoiId: id, aoiName: 'DS 01 Team', state: 'auto' } });
    expect(a.status).toBe(201);
    expect(a.body.private).toBe(true);
    // Context left off ("attach" unticked): the page's header still says where it came from.
    const b = await call('POST', '/api/change-requests', { text: 'Another one', attach: false }, H);
    expect(b.status).toBe(201);
    expect(readdirSync(join(aoiStore, 'change-requests'))).toHaveLength(2);
    expect(readdirSync(join(aoiStore, 'review'))).toHaveLength(2);
    expect(sharedFiles()).toEqual(before);
  });

  it('keeps views saved in the study in its store', async () => {
    const before = sharedFiles();
    const v = await call('POST', '/api/views', { name: 'Study view', state: 'auto', view: { camera: { center: [142, -37.5], zoom: 9 } } });
    expect(v.status).toBe(200);
    expect(readdirSync(join(aoiStore, 'views'))).toEqual([`${v.body.id}.json`]);
    expect((await call('GET', '/api/views?state=auto')).body.views.map((x: { id: string }) => x.id)).toEqual([v.body.id]);
    expect((await call('GET', '/api/views')).body.views.map((x: { id: string }) => x.id)).not.toContain(v.body.id);
    expect((await call('GET', `/api/views/${v.body.id}`)).status).toBe(200);
    expect((await call('DELETE', `/api/views/${v.body.id}`)).status).toBe(200);
    expect(sharedFiles()).toEqual(before);
  });

  it('refuses landowner titles, ownership and research from the study', async () => {
    const before = sharedFiles();
    const order = await call('POST', `/api/aois/${id}/variations/${vid}/landowners/order`, { pfis: ['100'] });
    expect(order.status).toBe(403);
    expect(order.body.error.message).toMatch(/^Not available in the Automated Siting Study \(private\)/);
    expect((await call('POST', '/api/research/pfi-100', { basedOn: 0, notes: 'x' }, H)).status).toBe(403);
    expect((await call('POST', '/api/ownership/100', { basedOn: 0, entries: [] }, H)).status).toBe(403);
    // Victoria (no header, not a study AOI) is not affected by the guard.
    expect((await call('POST', '/api/research/pfi-100', { basedOn: 0, notes: 'x' })).status).not.toBe(403);
    rmSync(join(root, 'research'), { recursive: true, force: true });
    const after = sharedFiles().filter((f) => !f.includes(join(root, 'research')));
    expect(after).toEqual(before.filter((f) => !f.includes(join(root, 'research'))));
  });

  it('opens an AOI file in the study into its store; a study file is never added to the shared store', async () => {
    const file = (await call('GET', `/api/aois/${id}/aoi-file`)).body;
    expect(file.aoi.state).toBe('auto');
    const before = sharedFiles();
    const added = await call('POST', '/api/aoi-files?state=auto', file);
    expect(added.status).toBe(201);
    expect(JSON.parse(readFileSync(join(aoiStore, 'aois', added.body.id, 'aoi.json'), 'utf8')).state).toBe('auto');
    const viaHeader = await call('POST', '/api/aoi-files', file, H);
    expect(viaHeader.status).toBe(201);
    expect(existsSync(join(aoiStore, 'aois', viaHeader.body.id))).toBe(true);
    expect((await call('POST', '/api/aoi-files', file)).status).toBe(400);
    expect((await call('POST', '/api/aoi-files?state=auto', file, {}, REMOTE)).status).toBe(400);
    expect(sharedFiles()).toEqual(before);
  });

  it("backs the study's store up beside it, not into the shared folder's backups", async () => {
    const r = await call('POST', '/api/backup');
    expect(r.status).toBe(200);
    expect(r.body.private).toHaveLength(1);
    expect(r.body.private[0].folder.startsWith(join(root, 'private', 'backups'))).toBe(true);
    expect(existsSync(join(r.body.private[0].folder, 'store', 'aois', id, 'aoi.json'))).toBe(true);
    const sharedCopy = r.body.folder as string;
    expect(sharedCopy.startsWith(sharedBackups)).toBe(true);
    // The shared folder's backup holds the shared folder only (this test's private folder sits inside it, so it is
    // copied there too; on the home PC the study's store is not inside the shared folder at all).
    rmSync(sharedBackups, { recursive: true, force: true });
    rmSync(join(root, 'private', 'backups'), { recursive: true, force: true });
  });
});
