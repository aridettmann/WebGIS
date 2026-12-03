// Birds & bats: the species picked to stand out are saved with the AOI (settings.fauna.highlight), at most 8, with a
// stale save refused (409) and other saves keeping them.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no-catalog.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());
const URL = '/api/aois/aoi-10-c3d4/variations/v2-bb/fauna';
const latest = () => {
  const dir = join(store.sharedDataDir, 'aois', 'aoi-10-c3d4', 'variations', 'v2-bb', 'versions');
  return JSON.parse(readFileSync(join(dir, readdirSync(dir).sort().at(-1)!), 'utf8'));
};

describe('highlighted species', () => {
  it('saves the picks as a new version, refuses bad lists and stale saves, and other saves keep them', async () => {
    const v = latest();
    const ok = await app.inject({ method: 'POST', url: URL, payload: { basedOn: v.version, highlight: ['Lathamus discolor', 'Lathamus discolor', 'Haliaeetus leucogaster'] } });
    expect(ok.statusCode).toBe(200);
    const saved = latest();
    expect(saved.label).toBe('Birds & bats: highlighted species');
    expect(saved.settings.fauna).toEqual({ highlight: ['Lathamus discolor', 'Haliaeetus leucogaster'] });
    expect(saved.pieces).toEqual(v.pieces);
    expect((await app.inject({ method: 'POST', url: URL, payload: { basedOn: v.version, highlight: [] } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: URL, payload: { basedOn: saved.version, highlight: Array.from({ length: 9 }, (_, i) => `s${i}`) } })).statusCode).toBe(422);
    // A turbine save keeps them.
    await app.inject({ method: 'POST', url: '/api/aois/aoi-10-c3d4/variations/v2-bb/turbines', payload: { basedOn: saved.version, turbines: [] } });
    expect(latest().settings.fauna).toEqual({ highlight: ['Lathamus discolor', 'Haliaeetus leucogaster'] });
  });
});
