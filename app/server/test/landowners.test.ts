// Landowners: titles read from PDFs and linked by parcel, owners, research, the Terrain order list and the export.
// Every name, address and title number here is invented.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import proj4 from 'proj4';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { unzip, zip } from '../src/export/zip.ts';
import { ReferenceSources } from '../src/referenceSources.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const MGA55 = '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs';
const toMga = (lon: number, lat: number): [number, number] => proj4('EPSG:4326', MGA55).forward([lon, lat]) as [number, number];

/** A GeoPackage polygon blob (EPSG:7855, no envelope). */
function gpkgPolygon(ring: [number, number][]): Buffer {
  const pts = ring.map(([lon, lat]) => toMga(lon, lat));
  const b = Buffer.alloc(8 + 1 + 4 + 4 + 4 + pts.length * 16);
  b.write('GP', 0, 'latin1');
  b.writeUInt8(0, 2);
  b.writeUInt8(0b00000001, 3);
  b.writeInt32LE(7855, 4);
  b.writeUInt8(1, 8);
  b.writeUInt32LE(3, 9);
  b.writeUInt32LE(1, 13);
  b.writeUInt32LE(pts.length, 17);
  pts.forEach(([x, y], i) => {
    b.writeDoubleLE(x, 21 + i * 16);
    b.writeDoubleLE(y, 29 + i * 16);
  });
  return b;
}
const rect = (w: number, s: number, e: number, n: number): [number, number][] => [[w, s], [e, s], [e, n], [w, n], [w, s]];

function parcelsFixture(): ReferenceSources {
  const dir = mkdtempSync(join(tmpdir(), 'parcels-'));
  mkdirSync(join(dir, 'data'));
  const db = new DatabaseSync(join(dir, 'data', 'layer-0465.gpkg'));
  db.exec(`CREATE TABLE gpkg_geometry_columns (table_name TEXT, column_name TEXT, geometry_type_name TEXT, srs_id INTEGER, z INTEGER, m INTEGER);
           INSERT INTO gpkg_geometry_columns VALUES ('features', 'geom', 'POLYGON', 7855, 0, 0);
           CREATE TABLE features (fid INTEGER PRIMARY KEY, geom BLOB, parcel_pfi TEXT, parcel_spi TEXT, parcel_lot_number TEXT, parcel_plan_number TEXT,
             parcel_allotment TEXT, parcel_sec TEXT, parcel_parish_code TEXT, parcel_road TEXT, parcel_further_description TEXT);
           CREATE VIRTUAL TABLE rtree_features_geom USING rtree(id, minx, maxx, miny, maxy);`);
  const ins = db.prepare('INSERT INTO features VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const rt = db.prepare('INSERT INTO rtree_features_geom VALUES (?, ?, ?, ?, ?)');
  const add = (fid: number, ring: [number, number][], pfi: string, spi: string, lot: string, plan: string, road = 'N', fd = '') => {
    ins.run(fid, gpkgPolygon(ring), pfi, spi, lot, plan, '', '', '', road, fd);
    const pts = ring.map(([a, b]) => toMga(a, b));
    rt.run(fid, Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1])));
  };
  // Property 100 is 142.00-142.01 x -38.00 to -37.99: two lots and a road; a lot of the neighbour outside it.
  add(1, rect(142.0, -38.0, 142.005, -37.99), '9001', '1\\PS111111', '1', 'PS111111');
  add(2, rect(142.005, -38.0, 142.01, -37.99), '9002', '2\\PS111111', '2', 'PS111111', 'N', 'TP7777');
  add(3, rect(142.0, -38.0, 142.01, -37.9995), '9003', '', '', '', 'Y');
  add(4, rect(142.01, -38.0, 142.02, -37.99), '9004', '7\\LP222222', '7', 'LP222222');
  db.close();
  writeFileSync(
    join(dir, 'tiles.config.json'),
    JSON.stringify({ settings: { roots: { local: join(dir, 'data') } }, layers: [{ id: 'parcels', source: { root: 'local', path: 'layer-0465.gpkg', layer: 'features' }, sql: 'SELECT parcel_pfi, ST_Area(geom) AS a, geom FROM {table}', reader: { sql: 'SELECT parcel_pfi, parcel_spi, parcel_lot_number, parcel_plan_number, parcel_allotment, parcel_sec, parcel_parish_code, parcel_road, parcel_further_description, geom FROM {table}' } }] }),
  );
  return new ReferenceSources(join(dir, 'tiles.config.json'));
}

/** A small text PDF (Helvetica, one line per row), like a title statement. */
export function textPdf(lines: string[]): Buffer {
  const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const content = `BT /F1 10 Tf 14 TL 40 800 Td ${lines.map((l) => `(${esc(l)}) Tj T*`).join(' ')} ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const title = (lot: string, volume: string, owners: string[]): Buffer =>
  textPdf([
    'Copyright State of Victoria. REGISTER SEARCH STATEMENT (Title Search) Transfer of Land Act 1958',
    `VOLUME ${volume} FOLIO 678`,
    'Produced 01/11/2026 10:00 AM',
    'LAND DESCRIPTION',
    '----------------',
    `Lot ${lot} on Plan of Subdivision 111111.`,
    'REGISTERED PROPRIETOR',
    '---------------------',
    'Estate Fee Simple',
    owners.length > 1 ? 'Joint Proprietors' : 'Sole Proprietor',
    ...owners.slice(0, -1),
    `${owners[owners.length - 1]} both of 1 TEST ROAD NOWHERE VIC 3999`,
    'AB123456C 01/01/2020',
    'ENCUMBRANCES, CAVEATS AND NOTICES',
  ]);

const fx = buildFixtureStore();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(fx.sharedDataDir, 'no-tiles'), catalogPath: join(fx.sharedDataDir, 'none.json'), webDistDir: join(fx.sharedDataDir, 'no-dist'), ...fx };
const app = await buildApp(config, 'tester', { references: parcelsFixture() });
afterAll(() => app.close());
const BASE = '/api/aois/aoi-10-c3d4/variations/v1-aa';
const get = async (url: string) => (await app.inject(url)).json();
const post = async (url: string, payload: unknown, type = 'application/json') =>
  app.inject({ method: 'POST', url, payload: payload as never, headers: { 'content-type': type } });

describe('parcels of a property (Edit layout, use part of a property)', () => {
  it('lists the parcels with their shapes, leaving out roads and the neighbour', async () => {
    const r = (await app.inject('/api/land/parcels/100')).json();
    expect(r.parcels.map((p: { parcelPfi: string }) => p.parcelPfi)).toEqual(['9001', '9002']);
    expect(r.parcels[0]).toMatchObject({ spi: '1\\PS111111', geometry: { type: 'Polygon' } });
    expect(r.parcels[0].areaHa).toBeGreaterThan(0);
    expect((await app.inject('/api/land/parcels/abc')).statusCode).toBe(400);
    expect((await app.inject('/api/land/parcels/999999')).statusCode).toBe(404);
  });
});

describe('landowners', () => {
  it('lists the layout properties with their parcels (roads left out) and no owners yet', async () => {
    const d = await get(`${BASE}/landowners`);
    expect(d.properties.map((p: { pfi: string }) => p.pfi)).toEqual(['100']);
    const p = d.properties[0];
    expect(p.parcels.map((x: { spi: string }) => x.spi)).toEqual(['1\\PS111111', '2\\PS111111']);
    expect(p.parcels[1].alternatives).toEqual(['Lot 2 on TP7777']);
    expect(p.owners).toMatchObject({ owners: [], basis: 'unknown', titleStatus: 'none' });
    expect(d.counts).toMatchObject({ properties: 1, ownersKnown: 0, unknownProperties: 1, titlesToGet: 1 });
  });

  let firstId = '';
  it('reads a dropped title, links it by parcel and files it once', async () => {
    const pdf = title('1', '12345', ['ALICE EXAMPLE', 'BOB SAMPLE']);
    const r = await post('/api/titles?pfi=100&name=t1.pdf', pdf, 'application/pdf');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ outcome: 'attached', pfis: ['100'], reason: null });
    firstId = r.json().titleId;
    const again = await post('/api/titles?pfi=100&name=copy.pdf', pdf, 'application/pdf');
    expect(again.json().outcome).toBe('already-held');
    const d = await get(`${BASE}/landowners`);
    const p = d.properties[0];
    expect(p.titles).toHaveLength(1);
    expect(p.titles[0]).toMatchObject({ volume: '12345', folio: '678', owners: ['ALICE EXAMPLE', 'BOB SAMPLE'], tenure: 'freehold_fee_simple', registration: 'torrens', confirmed: true, parcels: ['1\\PS111111'] });
    expect(p.owners).toMatchObject({ basis: 'title', titleStatus: 'partial', conflict: false, titledParcels: ['1\\PS111111'] });
    expect(d.counts).toMatchObject({ ownersKnown: 2, unknownProperties: 0, titlesToGet: 0 });
  });

  it('prepares the Terrain list without the parcel already titled, and changes no status', async () => {
    const r = await post(`${BASE}/landowners/order`, { pfis: ['100'] });
    expect(r.statusCode).toBe(200);
    expect(r.json().titlesCsv).toBe('Volume,Folio\r\n,\r\nLot,Plan\r\n2,PS111111\r\n,\r\n');
    expect(r.json().plansCsv).toBe('PS111111\r\n');
    expect(r.json().counts).toMatchObject({ parcels: 1, alreadyHeld: 1, titleRows: 1 });
    const d = await get(`${BASE}/landowners`);
    expect(d.orders[0]).toMatchObject({ kind: 'download', parcels: 1 });
    expect(d.properties[0].owners.titleStatus).toBe('partial');
  });

  it('takes back a zip from Terrain: a matching title attaches itself, another asks for its property', async () => {
    const z = zip([
      { name: 'Title 2.pdf', data: title('2', '12346', ['ALICE EXAMPLE', 'BOB SAMPLE']) },
      { name: 'Other.pdf', data: title('9', '55555', ['CAROL INVENTED PTY LTD']) },
      { name: 'readme.txt', data: Buffer.from('x') },
    ]);
    const r = await post(`${BASE}/landowners/import?name=order.zip`, z, 'application/zip');
    expect(r.statusCode).toBe(200);
    expect(r.json().results.map((x: { outcome: string }) => x.outcome)).toEqual(['attached', 'needs-property', 'skipped']);
    const d = await get(`${BASE}/landowners`);
    expect(d.properties[0].owners.titleStatus).toBe('full');
    expect(d.orders[0]).toMatchObject({ kind: 'received', attached: 1, needsProperty: 1 });
  });

  it('a scan with no text is kept and asks for the names; names can be typed; titles can be binned', async () => {
    const scan = textPdf([]);
    const r = await post('/api/titles?pfi=100&name=scan.pdf', scan, 'application/pdf');
    expect(r.json()).toMatchObject({ outcome: 'attached' });
    expect(r.json().reason).toMatch(/Owner from upload, parcel not confirmed: no text could be read/);
    const t = (await get(`${BASE}/landowners`)).properties[0].titles.find((x: { id: string }) => x.id === r.json().titleId);
    expect(t.readable).toBe(false);
    const typed = await post(`/api/titles/${t.id}`, { basedOn: t.revision, owners: ['DAVE PLACEHOLDER'] });
    expect(typed.json()).toMatchObject({ owners: ['DAVE PLACEHOLDER'], ownersFrom: 'typed', revision: 2 });
    const d = await get(`${BASE}/landowners`);
    expect(d.properties[0].owners.conflict).toBe(true); // two different owner sets: shown, never merged
    const stale = await post(`/api/titles/${t.id}`, { basedOn: 1, binned: true });
    expect(stale.statusCode).toBe(409);
    expect(JSON.stringify(stale.json().error)).not.toMatch(/DAVE/); // the message never quotes names (the latest record travels beside it)
    expect((await post(`/api/titles/${t.id}`, { basedOn: 2, binned: true })).json().binned).toBeTruthy();
    expect((await get(`${BASE}/landowners`)).properties[0].owners.conflict).toBe(false);
    const pdf = await app.inject(`/api/titles/${firstId}/pdf`);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('keeps research per owner with revisions, files and restore', async () => {
    const key = (await get(`${BASE}/landowners`)).properties[0].researchKey;
    expect(key).toMatch(/^own-[a-f0-9]{16}$/);
    const a = await post(`/api/research/${key}`, { basedOn: 0, notes: 'first note', contacts: [{ name: 'E. Fictional', phone: '0400 000 000', status: 'verified business', checked: '2026-11-21' }] });
    expect(a.json()).toMatchObject({ revision: 1, notes: 'first note' });
    const b = await post(`/api/research/${key}`, { basedOn: 1, notes: 'second note' });
    expect(b.json().revision).toBe(2);
    expect((await post(`/api/research/${key}`, { basedOn: 1, notes: 'late' })).statusCode).toBe(409);
    const f = await post(`/api/research/${key}/files?name=letter.txt&basedOn=2`, Buffer.from('hello'), 'application/octet-stream');
    expect(f.json().files).toHaveLength(1);
    const hist = await get(`/api/research/${key}/history`);
    expect(hist.revisions.map((x: { revision: number }) => x.revision)).toEqual([2, 1]);
    const back = await post(`/api/research/${key}/restore`, { revision: 1, basedOn: 3 });
    expect(back.json()).toMatchObject({ revision: 4, notes: 'first note' });
    const d = await get(`${BASE}/landowners`);
    expect(d.properties[0].contactColour).toBe('green');
  });

  it('records owners confirmed by other means, labelled as such', async () => {
    const r = await post('/api/ownership/300', { basedOn: 0, entries: [{ owners: ['FRANK MADEUP'], parcels: [] }] });
    expect(r.json()).toMatchObject({ revision: 1 });
    expect(r.json().entries[0]).toMatchObject({ owners: ['FRANK MADEUP'], by: 'tester' });
  });

  it('exports one row per parcel; owner names only when ticked', async () => {
    const plain = await app.inject(`${BASE}/export/titles`);
    expect(plain.statusCode).toBe(200);
    const files = unzip(plain.rawPayload);
    const csv = files.find((f) => f.name === 'titles-and-SPIs.csv')!.data.toString('utf8');
    expect(csv.split('\r\n')[0]).toBe('﻿prop_pfi,propnum,address,parcel_pfi,spi,title_ref,owner_basis,conflict,titled_pcl');
    expect(csv).toContain('100,P100,,9001,1\\PS111111,12345/678,title,no,2 of 2');
    expect(csv).not.toContain('ALICE');
    expect(files.map((f) => f.name)).toEqual(expect.arrayContaining(['README.txt', 'parcels.shp', 'parcels.dbf']));
    const named = unzip((await app.inject(`${BASE}/export/titles?owners=1`)).rawPayload).find((f) => f.name === 'titles-and-SPIs.csv')!.data.toString('utf8');
    expect(named).toContain('ALICE EXAMPLE; BOB SAMPLE');
  });
});

describe('landowners of part of a property (Edit layout, use part of a property)', () => {
  it('lists the property with only the chosen parcels and draws the saved part, not nothing', async () => {
    const part = { type: 'Polygon', coordinates: [rect(142.0, -38.0, 142.005, -37.99)] };
    const made = await post('/api/aois', { name: 'Part test', pieces: [{ kind: 'shape', id: 'parcels-100-a', origin: 'parcels', pfi: '100', parcelPfis: ['9001'], geometry: part }] });
    expect(made.statusCode).toBe(201);
    const { id, variationId } = made.json();
    const d = await get(`/api/aois/${id}/variations/${variationId}/landowners`);
    expect(d.properties.map((p: { pfi: string }) => p.pfi)).toEqual(['100']);
    expect(d.properties[0].parcels.map((x: { parcelPfi: string }) => x.parcelPfi)).toEqual(['9001']);
    expect(d.geometry.features).toHaveLength(1);
    expect(d.geometry.features[0]).toMatchObject({ id: '100', geometry: part });
    expect(d.counts.properties).toBe(1);
    const csv = unzip((await app.inject(`/api/aois/${id}/variations/${variationId}/export/titles`)).rawPayload).find((f) => f.name === 'titles-and-SPIs.csv')!.data.toString('utf8');
    expect(csv).toContain('100,P100,,9001,');
    expect(csv).not.toContain(',9002,');
  });
});
