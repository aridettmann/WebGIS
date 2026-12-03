// Next steps saves: notes and the checklist as a new version "Next steps"; other saves carry them over.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no-catalog.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());
const json = async (url: string, payload: object) => {
  const res = await app.inject({ method: 'POST', url, payload });
  return { status: res.statusCode, body: res.json() };
};
const read = (n: number) => JSON.parse(readFileSync(join(store.sharedDataDir, 'aois', 'aoi-10-c3d4', 'variations', 'v2-bb', 'versions', `000${n}.json`), 'utf8'));
const URL = '/api/aois/aoi-10-c3d4/variations/v2-bb/next-steps';

describe('POST …/next-steps', () => {
  it('saves notes and steps, stamping who and when only for changed steps', async () => {
    const a = await json(URL, { basedOn: 1, notes: 'Call the shire', nextSteps: [{ id: 'ns-aaaa1111', text: 'Book a site visit', detail: '', done: false }] });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ version: 2, label: 'Next steps', notes: 'Call the shire' });
    expect(read(2).nextSteps).toEqual([{ id: 'ns-aaaa1111', text: 'Book a site visit', detail: '', done: false, by: 'tester', at: expect.any(String) }]);
    expect(read(2).pieces).toEqual(read(1).pieces);
    const b = await json(URL, { basedOn: 2, nextSteps: [{ id: 'ns-bbbb2222', text: 'Ask about the easement', done: false }, { id: 'ns-aaaa1111', text: 'Book a site visit', detail: '', done: true }] });
    expect(b.status).toBe(201);
    const v3 = read(3);
    expect(v3.notes).toBe('Call the shire');
    expect(v3.nextSteps.map((s: { id: string }) => s.id)).toEqual(['ns-bbbb2222', 'ns-aaaa1111']);
  });
  it('refuses stale saves and bad steps', async () => {
    expect((await json(URL, { basedOn: 1, notes: 'x' })).status).toBe(409);
    const bad = await json(URL, { basedOn: 3, nextSteps: [{ id: 'nope', text: 'x' }, { id: 'ns-cccc3333', text: '' }] });
    expect(bad.status).toBe(422);
    expect(bad.body.error.ids).toEqual(['nope', 'ns-cccc3333']);
  });
  it('other saves keep the notes and steps', async () => {
    const g = await json('/api/aois/aoi-10-c3d4/variations/v2-bb/grid', { basedOn: 3, substations: [], routes: [] });
    expect(g.status).toBe(201);
    expect(read(4).nextSteps).toHaveLength(2);
    expect(read(4).notes).toBe('Call the shire');
  });
});
