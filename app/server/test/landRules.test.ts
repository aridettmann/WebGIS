// Land rule source shapes by box (docs/aoi-model.md, "Turbines and available land") against a temporary index.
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
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

const get = async (url: string) => {
  const res = await app.inject({ method: 'GET', url });
  return { status: res.statusCode, body: res.json(), type: res.headers['content-type'] };
};

describe('GET /api/land-rules/:key', () => {
  it('returns the shapes touching the box, with the index version', async () => {
    const { status, body, type } = await get('/api/land-rules/roads?bbox=141.98,-38.02,142.05,-37.98');
    expect(status).toBe(200);
    expect(type).toMatch(/application\/json/);
    expect(body.version).toBe('land-rules-test');
    expect(body.key).toBe('roads');
    expect(body.features).toEqual([{ id: '430:1', g: { type: 'LineString', coordinates: [[141.99, -37.995], [142.03, -37.995]] } }]);
    const airports = await get('/api/land-rules/airports?bbox=142.0,-38.05,142.1,-37.95');
    expect(airports.body.features.map((f: { id: string }) => f.id)).toEqual(['387:1']);
    const wetlands = await get('/api/land-rules/wetlands?bbox=142.0,-38.0,142.013,-37.99');
    expect(wetlands.body.features).toHaveLength(1);
    expect((await get('/api/land-rules/brolgaWillatook?bbox=142.0,-38.0,142.1,-37.9')).body.features).toEqual([]);
  });

  it('refuses an unknown rule (404) and a missing, malformed or too large box (400)', async () => {
    expect((await get('/api/land-rules/pubs?bbox=142,-38,142.1,-37.9')).status).toBe(404);
    expect((await get('/api/land-rules/roads')).status).toBe(400);
    expect((await get('/api/land-rules/roads?bbox=1,2,3')).status).toBe(400);
    const big = await get('/api/land-rules/roads?bbox=141,-39,143,-37');
    expect(big.status).toBe(400);
    expect(big.body.error.message).toMatch(/at most 1°/);
  });

  it('the server still starts without the index, and says land rules are unavailable (503)', async () => {
    for (const landRulesIndexPath of ['', join(store.localDataDir, 'missing.sqlite')]) {
      const other = await buildApp({ ...config, landRulesIndexPath }, 'tester');
      const res = await other.inject('/api/land-rules/roads?bbox=141.98,-38.02,142.05,-37.98');
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('no-land-rules-index');
      expect((await other.inject('/api/health')).json().landRulesIndex).toBe(false);
      expect((await other.inject('/api/aois')).statusCode).toBe(200);
      await other.close();
    }
  });
});
