// Linking an AOI to a real ACCIONA project (10 Dec 2026), the RenewMap file's route and what the exports say, against a
// temporary fixture store and an invented project.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { unzip } from '../src/export/zip.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const referenceDir = mkdtempSync(join(tmpdir(), 'webgis-acciona-'));
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store, referenceDir };
const app = await buildApp(config, 'tester');
afterAll(async () => {
  await app.close();
  rmSync(referenceDir, { recursive: true, force: true });
});

const ID = 'aoi-10-c3d4';
const raw = (): Record<string, unknown> => JSON.parse(readFileSync(join(store.sharedDataDir, 'aois', ID, 'aoi.json'), 'utf8'));
const json = async (method: 'GET' | 'PATCH', url: string, payload?: unknown) => {
  const res = await app.inject({ method, url, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: res.statusCode, body: res.json() };
};
const LINK = { source: 'renewmap', id: 'inv-1', name: 'Invented Wind Farm', company: 'ACCIONA' };
const PROJECT = {
  id: 'inv-1', name: 'Invented Wind Farm', state: 'VIC', technology: 'Onshore Wind', status: 'Operating', approval: 'Approved', sizeMw: 9, turbinesListed: 3, developer: 'ACCIONA', owner: 'ACCIONA', point: [142.005, -37.995],
  machines: [{ mw: [3], oem: 'Maker', model: 'M-120', hubM: [90], rotorM: [120], tipM: [150] }],
  turbines: [[142.004, -37.995, 0], [142.006, -37.995, 0], [142.5, -37.5, 0]],
};
const writeFile = (projects: unknown[]): void => {
  mkdirSync(referenceDir, { recursive: true });
  writeFileSync(join(referenceDir, 'acciona-projects.json'), JSON.stringify({ source: 'RenewMap', date: '2026-01-02', projects }));
};
const exported = async (extra = ''): Promise<{ readme: string; turbines: { properties: Record<string, unknown> }[]; summary: string }> => {
  const res = await app.inject(`/api/aois/${ID}/export?formats=geojson,csv&what=turbine_positions,summary${extra}`);
  expect(res.statusCode).toBe(200);
  const files = unzip(res.rawPayload);
  const text = (n: string): string => files.find((f) => f.name.endsWith(n))?.data.toString('utf8') ?? '';
  return { readme: text('README.txt'), turbines: text('turbines.geojson') ? JSON.parse(text('turbines.geojson')).features : [], summary: text('site_summary.csv') };
};

describe('ACCIONA projects (server)', { timeout: 30000 }, () => {
  it('without the file it says so, plainly and without an error; a new file is read by itself', async () => {
    expect(await json('GET', '/api/acciona-projects')).toEqual({ status: 200, body: { available: false, date: null, projects: [] } });
    writeFile([PROJECT]);
    const { body } = await json('GET', '/api/acciona-projects');
    expect([body.available, body.date, body.projects.length]).toEqual([true, '2026-01-02', 1]);
  });

  it('an AOI without a link is as before', async () => {
    expect(raw().project).toBeUndefined();
    expect((await json('GET', `/api/aois/${ID}`)).body.project).toBeUndefined();
    expect((await exported('&project=1')).readme).not.toContain('ACCIONA');
  });

  it('links and unlinks as recorded changes, keeping everything else; a bad link is refused', async () => {
    const before = raw();
    for (const bad of ['x', {}, { ...LINK, company: 'Other' }, { ...LINK, id: '../../x' }, { ...LINK, name: '' }]) expect((await json('PATCH', `/api/aois/${ID}`, { project: bad })).status).toBe(400);
    expect(raw()).toEqual(before);
    expect((await json('PATCH', `/api/aois/${ID}`, { project: LINK })).status).toBe(200);
    const linked = raw();
    expect(linked.project).toMatchObject({ ...LINK, by: 'tester' });
    for (const key of Object.keys(before)) expect(linked[key]).toEqual(before[key]);
    const listed = (await json('GET', '/api/aois')).body.aois.find((a: { id: string }) => a.id === ID);
    expect(listed.project).toMatchObject(LINK);
    expect(listed.projectChanges).toBeUndefined();
    // The same project again records nothing.
    await json('PATCH', `/api/aois/${ID}`, { project: LINK });
    expect((await json('GET', `/api/aois/${ID}`)).body.projectChanges).toHaveLength(1);
    expect((await json('PATCH', `/api/aois/${ID}`, { project: null })).status).toBe(200);
    expect(raw().project).toBeUndefined();
    expect((raw().projectChanges as unknown[]).at(-1)).toMatchObject({ by: 'tester', from: { id: 'inv-1', name: LINK.name }, to: null });
  });

  it('a link nobody can read is ignored, never an error', async () => {
    const path = join(store.sharedDataDir, 'aois', ID, 'aoi.json');
    const before = readFileSync(path, 'utf8');
    writeFileSync(path, JSON.stringify({ ...raw(), project: { from: 'the future' } }));
    const { status, body } = await json('GET', `/api/aois/${ID}`);
    expect([status, body.project]).toEqual([200, undefined]);
    writeFileSync(path, before);
  });

  it('exports say what the AOI is, and hold its real turbines only when they are the layout on screen', async () => {
    await json('PATCH', `/api/aois/${ID}`, { project: LINK });
    const saved = await exported();
    expect(saved.readme).toContain('ACCIONA project: Existing ACCIONA wind farm · Operating (Invented Wind Farm; RenewMap, 2 Jan 2026)');
    expect(saved.summary).toContain('Existing ACCIONA wind farm');
    expect(saved.readme).not.toContain('ACCIONA layout');
    const real = await exported('&project=1');
    expect(real.turbines).toHaveLength(3);
    expect(real.turbines[0]!.properties).toMatchObject({ id: 'RM1', layout: 'ACCIONA layout (RenewMap)', model: 'Maker M-120', rotor_m: 120, hub_m: 90, tip_agl_m: 150 });
    expect(real.readme).toContain('3 turbines · 9 MW (3 MW · Maker M-120');
    expect(real.readme).toContain('read-only, from RenewMap, 2 Jan 2026');
    expect(real.summary).toContain('ACCIONA layout (RenewMap)');
    // Not built yet: the same AOI says so from the new file, without a save.
    writeFile([{ ...PROJECT, status: 'Development' }, {}]);
    expect((await exported()).readme).toContain('ACCIONA development · Not built yet');
    writeFile([]);
    expect((await exported('&project=1')).readme).toContain('ACCIONA project · Status not known on this computer (Invented Wind Farm; RenewMap)');
  });
});
