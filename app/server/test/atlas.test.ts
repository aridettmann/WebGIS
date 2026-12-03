// Global Wind Atlas: off by default; one request per rose with only the point; raw answer cached; rose saved; a
// direction set by hand is kept; refusals stop. No real request is made (a fake fetcher stands in).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import type { Fetcher } from '../src/wind/atlasRoutes.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const base: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no-catalog.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const sent: { url: string; body: unknown; ua: string }[] = [];
let answer: { status: number; type: string; text: string } = {
  status: 200,
  type: 'application/json',
  text: JSON.stringify({ height: 150, rose: [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((d) => ({ center_degrees: d, value: d === 300 ? 0.2 : 0.8 / 11 })) }),
};
const fetcher: Fetcher = async (url, init) => {
  sent.push({ url, body: JSON.parse(init.body), ua: init.headers['user-agent']! });
  return { status: answer.status, headers: { get: (n: string) => (n === 'content-type' ? answer.type : null) }, text: async () => answer.text };
};
const off = await buildApp(base, 'tester', { fetcher });
const on = await buildApp({ ...base, outside: { globalWindAtlas: true } }, 'tester', { fetcher });
afterAll(async () => {
  await off.close();
  await on.close();
});
const URL = '/api/aois/aoi-10-c3d4/variations/v2-bb/wind/atlas';
const latest = () => {
  const dir = join(store.sharedDataDir, 'aois', 'aoi-10-c3d4', 'variations', 'v2-bb', 'versions');
  const last = readdirSync(dir).sort().at(-1)!;
  return JSON.parse(readFileSync(join(dir, last), 'utf8'));
};

describe('Global Wind Atlas', () => {
  it('is off unless switched on in the config, and then sends nothing', async () => {
    const r = await off.inject({ method: 'POST', url: URL });
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe('not-enabled');
    expect(sent).toHaveLength(0);
  });
  it('asks once for a point inside the AOI, keeps the raw answer and saves the rose and its direction', async () => {
    const r = await on.inject({ method: 'POST', url: URL });
    expect(r.statusCode).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('https://globalwindatlas.info/api/gwa/custom/windFrequencyRose');
    expect(sent[0]!.ua).toBe('web-gis-prospecting/1.0');
    const body = sent[0]!.body as { height: number; coord: unknown };
    expect(Object.keys(body).sort()).toEqual(['coord', 'height']);
    expect(body.height).toBe(150);
    expect(r.json()).toMatchObject({ dominant: 300, kept: false });
    const v = latest();
    expect(v.label).toBe('Wind rose (Global Wind Atlas)');
    expect(v.settings.wind).toMatchObject({ fromDeg: 300, source: 'gwa', rose: { source: 'gwa', heightM: 150 } });
    const sample = (v.settings.wind as { rose: { samplePoint: number[] } }).rose.samplePoint;
    expect(sample[0]).toBeGreaterThan(142);
    expect(sample[0]).toBeLessThan(142.01);
    const cacheDir = join(dirname(store.sharedDataDir), 'cache', 'gwa');
    const cached = JSON.parse(readFileSync(join(cacheDir, readdirSync(cacheDir)[0]!), 'utf8'));
    expect(cached).toMatchObject({ host: 'globalwindatlas.info', status: 200, request: body });
    expect(cached.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it('keeps a direction set by hand and stops at a refusal', async () => {
    await on.inject({ method: 'POST', url: '/api/aois/aoi-10-c3d4/variations/v2-bb/turbines', payload: { basedOn: latest().version, turbines: [], settings: { wind: { fromDeg: 90, source: 'manual' } } } });
    const r = await on.inject({ method: 'POST', url: URL });
    expect(r.json()).toMatchObject({ kept: true });
    expect(latest().settings.wind).toMatchObject({ fromDeg: 90, source: 'manual', rose: { source: 'gwa' } });
    answer = { status: 403, type: 'text/html', text: '<html>captcha</html>' };
    const refused = await on.inject({ method: 'POST', url: URL });
    expect(refused.statusCode).toBe(502);
    expect(refused.json().error.code).toBe('refused');
  });
});
