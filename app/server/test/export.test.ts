// Export writers (shapefile, dbf, zip) and "Export dwellings…": files read back here.
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { PRJ_GDA2020, shapefile, utf8Cut, writeDbf, writeShp } from '../src/export/shapefile.ts';
import { crc32, zip } from '../src/export/zip.ts';
import { buildFixtureStore } from './fixtureStore.ts';

/** Files of a zip, read with the central directory (as any unzip tool does). */
function unzip(buf: Buffer): Map<string, Buffer> {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(at)).toBe(0x02014b50);
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30);
    const comment = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    const lnameLen = buf.readUInt16LE(local + 26);
    const lextra = buf.readUInt16LE(local + 28);
    const body = buf.subarray(local + 30 + lnameLen + lextra, local + 30 + lnameLen + lextra + size);
    const data = method === 8 ? inflateRawSync(body) : Buffer.from(body);
    expect(crc32(data)).toBe(crc);
    out.set(name, data);
    at += 46 + nameLen + extra + comment;
  }
  return out;
}

function readDbf(buf: Buffer): { fields: { name: string; type: string; len: number }[]; rows: Record<string, string>[] } {
  const n = buf.readUInt32LE(4);
  const headerLen = buf.readUInt16LE(8);
  const recordLen = buf.readUInt16LE(10);
  const fields: { name: string; type: string; len: number }[] = [];
  for (let at = 32; buf[at] !== 0x0d; at += 32) fields.push({ name: buf.toString('latin1', at, at + 11).replace(/\0.*$/, ''), type: String.fromCharCode(buf[at + 11]!), len: buf[at + 16]! });
  const rows: Record<string, string>[] = [];
  for (let r = 0; r < n; r++) {
    let at = headerLen + r * recordLen + 1;
    const row: Record<string, string> = {};
    for (const f of fields) {
      row[f.name] = buf.toString('utf8', at, at + f.len).trim();
      at += f.len;
    }
    rows.push(row);
  }
  return { fields, rows };
}

describe('shapefile writer', () => {
  it('writes points: header, record count, bbox and the index', () => {
    const { shp, shx } = writeShp('point', [
      { geometry: { type: 'Point', coordinates: [142.1, -38.2] }, values: {} },
      { geometry: { type: 'Point', coordinates: [142.3, -38.0] }, values: {} },
    ]);
    expect(shp.readInt32BE(0)).toBe(9994);
    expect(shp.readInt32BE(24) * 2).toBe(shp.length);
    expect(shp.readInt32LE(32)).toBe(1);
    expect([0, 1, 2, 3].map((i) => shp.readDoubleLE(36 + 8 * i))).toEqual([142.1, -38.2, 142.3, -38.0]);
    expect((shx.length - 100) / 8).toBe(2);
    expect(shx.readInt32BE(100 + 8) * 2).toBe(100 + 28); // second record's offset
    expect(shp.readDoubleLE(100 + 8 + 4)).toBe(142.1);
  });
  it('writes polygons with the outer ring clockwise (closed)', () => {
    const ccw = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const { shp } = writeShp('polygon', [{ geometry: { type: 'Polygon', coordinates: [ccw] }, values: {} }]);
    expect(shp.readInt32LE(32)).toBe(5);
    const c = 108; // first record content
    expect(shp.readInt32LE(c + 36)).toBe(1); // parts
    expect(shp.readInt32LE(c + 40)).toBe(5); // points (closed)
    const pts = [0, 1, 2, 3, 4].map((i) => [shp.readDoubleLE(c + 48 + 16 * i), shp.readDoubleLE(c + 56 + 16 * i)]);
    expect(pts).toEqual([[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]]);
  });
  it('dbf: fixed widths, numbers right-aligned, UTF-8 text cut on a character boundary', () => {
    const dbf = writeDbf([{ name: 'name', type: 'C', length: 5 }, { name: 'm', type: 'N', length: 6 }], [{ name: 'Côté!', m: 1500 }, { name: null, m: null }]);
    const r = readDbf(dbf);
    expect(r.fields).toEqual([{ name: 'name', type: 'C', len: 5 }, { name: 'm', type: 'N', len: 6 }]);
    expect(r.rows).toEqual([{ name: 'Côt', m: '1500' }, { name: '', m: '' }]); // 5 bytes: é would not fit whole
    expect(utf8Cut('ééé', 3).toString()).toBe('é');
    expect(() => writeDbf([{ name: 'much_too_long', type: 'C', length: 2 }], [])).toThrow();
  });
  it('a layer is five files with the GDA2020 .prj and UTF-8 .cpg; the zip reads back', () => {
    const files = shapefile('pts', 'point', [{ name: 'id', type: 'C', length: 8 }], [{ geometry: { type: 'Point', coordinates: [1, 2] }, values: { id: 'a' } }]);
    expect(files.map((f) => f.name)).toEqual(['pts.shp', 'pts.shx', 'pts.dbf', 'pts.prj', 'pts.cpg']);
    expect(files[3]!.data.toString()).toBe(PRJ_GDA2020);
    const back = unzip(zip(files));
    expect([...back.keys()]).toEqual(files.map((f) => f.name));
    expect(back.get('pts.cpg')!.toString()).toBe('UTF-8');
  });
});

describe('GET /api/aois/:id/variations/:vid/export/dwellings', () => {
  const store = buildFixtureStore();
  const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'none.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
  const appP = buildApp(config, 'tester');
  afterAll(async () => (await appP).close());

  it('one zip: points as Shapefile, GeoJSON and CSV, circles, README; notes only when asked', async () => {
    const app = await appP;
    const res = await app.inject('/api/aois/aoi-10-c3d4/variations/v1-aa/export/dwellings?scope=all&circles=1');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/zip/);
    expect(String(res.headers['content-disposition'])).toMatch(/attachment; filename="[A-Za-z0-9._-]+_dwellings_\d{4}-\d{2}-\d{2}\.zip"/);
    const files = unzip(res.rawPayload);
    expect([...files.keys()].sort()).toEqual(
      ['README.txt', 'dwelling_setbacks.cpg', 'dwelling_setbacks.dbf', 'dwelling_setbacks.geojson', 'dwelling_setbacks.prj', 'dwelling_setbacks.shp', 'dwelling_setbacks.shx',
        'dwellings_points.cpg', 'dwellings_points.csv', 'dwellings_points.dbf', 'dwellings_points.geojson', 'dwellings_points.prj', 'dwellings_points.shp', 'dwellings_points.shx'].sort(),
    );
    const dbf = readDbf(files.get('dwellings_points.dbf')!);
    expect(dbf.fields.map((f) => f.name)).toEqual(['id', 'type', 'where', 'setback_m', 'sb_basis', 'sb_reason', 'checked', 'chk_by', 'chk_date', 'added', 'aoi', 'variation', 'version']);
    const n = Number(res.headers['x-export-points']);
    expect(dbf.rows).toHaveLength(n);
    expect(files.get('dwellings_points.shp')!.readInt32BE(24) * 2).toBe(100 + 28 * n);
    const gj = JSON.parse(files.get('dwellings_points.geojson')!.toString());
    expect(gj.features).toHaveLength(n);
    const csv = files.get('dwellings_points.csv')!.toString('utf8').replace(/^﻿/, '').trim().split('\r\n');
    expect(csv[0]).toMatch(/^id,type,where,setback_m,sb_basis,sb_reason,checked,chk_by,chk_date,added,aoi,variation,version,lon,lat,easting_mga5[45],northing_mga5[45]$/);
    expect(csv).toHaveLength(n + 1);
    expect(files.get('README.txt')!.toString()).toMatch(/EPSG:7844/);
    expect(files.get('README.txt')!.toString()).toMatch(/preliminary prospecting information only/);
    // Checked only (the default), without circles and with notes.
    const checked = await app.inject('/api/aois/aoi-10-c3d4/variations/v1-aa/export/dwellings?circles=0&notes=1');
    const cf = unzip(checked.rawPayload);
    expect([...cf.keys()].some((k) => k.startsWith('dwelling_setbacks'))).toBe(false);
    const cdbf = readDbf(cf.get('dwellings_points.dbf')!);
    expect(cdbf.fields.at(-1)!.name).toBe('note');
    expect(cdbf.rows.every((r) => r.checked === 'Yes')).toBe(true);
  });
});

describe('MGA zone for the CSV', () => {
  it('zone 54 west of 144°E, 55 otherwise', async () => {
    const { mgaZone } = await import('../src/export/dwellingsExport.ts');
    expect([mgaZone(142.1), mgaZone(143.99), mgaZone(144), mgaZone(146.5)]).toEqual([54, 54, 55, 55]);
    // Queensland and NSW: 56 from 150°E (Victoria ends just west of it).
    expect([mgaZone(149.99), mgaZone(150), mgaZone(153.5)]).toEqual([55, 56, 56]);
  });
});

