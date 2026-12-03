import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';

const dir = mkdtempSync(join(tmpdir(), 'webgis-server-'));
const tilesDir = join(dir, 'tiles');
const catalogPath = join(dir, 'layers.json');
const fakeTiles = Buffer.alloc(4096, 7);

mkdirSync(tilesDir);
writeFileSync(join(tilesDir, 'roads.pmtiles'), fakeTiles);
writeFileSync(
  catalogPath,
  JSON.stringify({
    version: 1,
    groups: [],
    layers: [
      { id: 'roads', source: { file: 'roads.pmtiles' }, built: true },
      { id: 'missing', source: { file: 'missing.pmtiles' }, built: true },
      { id: 'disabled', source: { file: 'roads.pmtiles' }, built: false },
    ],
  }),
);

const config: Config = {
  port: 0,
  host: '127.0.0.1',
  tilesDir,
  catalogPath,
  webDistDir: join(dir, 'no-dist'),
  sharedDataDir: join(dir, 'shared'),
  localDataDir: join(dir, 'local'),
  landIndexPath: join(dir, 'land.sqlite'),
  dwellingIndexPath: '',
  landRulesIndexPath: '',
};
const app = await buildApp(config);
afterAll(() => app.close());

describe('server', () => {
  it('serves the layer glossary beside the catalogue (503 until it is built)', async () => {
    const none = await app.inject('/api/glossary');
    expect(none.statusCode).toBe(503);
    expect(none.json().error.code).toBe('no-glossary');
    writeFileSync(join(dir, 'glossary.json'), JSON.stringify({ version: 1, layers: [{ id: 'roads', rating: 'Current' }] }));
    const res = await app.inject('/api/glossary');
    expect(res.statusCode).toBe(200);
    expect(res.json().layers[0].id).toBe('roads');
  });

  it('reports health', async () => {
    const res = await app.inject('/api/health');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, tilesDir: true, catalog: true, webApp: false });
  });

  it('marks layers built only when the catalogue says so and the file exists', async () => {
    const res = await app.inject('/api/catalog');
    const built = Object.fromEntries(
      (res.json().layers as { id: string; built: boolean }[]).map((l) => [l.id, l.built]),
    );
    expect(built).toEqual({ roads: true, missing: false, disabled: false });
  });

  it('serves tile byte ranges with 206', async () => {
    const res = await app.inject({ url: '/tiles/roads.pmtiles', headers: { range: 'bytes=0-127' } });
    expect(res.statusCode).toBe(206);
    expect(res.rawPayload.length).toBe(128);
  });

  it('returns 404 for a missing tile file', async () => {
    const res = await app.inject({ url: '/tiles/missing.pmtiles', headers: { range: 'bytes=0-127' } });
    expect(res.statusCode).toBe(404);
  });

  it('returns 503 when the catalogue is missing', async () => {
    const other = await buildApp({ ...config, catalogPath: join(dir, 'nope.json') });
    const res = await other.inject('/api/catalog');
    expect(res.statusCode).toBe(503);
    await other.close();
  });
});
