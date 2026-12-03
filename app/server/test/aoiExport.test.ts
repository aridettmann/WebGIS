// The AOI export (one zip, every format) and the AOI file (save, preview, open as a new AOI).
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { unzip } from '../src/export/zip.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no-catalog.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

describe('AOI export', () => {
  it('writes every chosen part in every chosen format, with a README', async () => {
    // A substation, a route and a next step first, so the Grid and Notes parts have something.
    await app.inject({ method: 'POST', url: '/api/aois/aoi-10-c3d4/variations/v1-aa/grid', payload: { basedOn: 2, substations: [{ id: 'ss-1', name: 'Sub A', lon: 142.005, lat: -37.995, layout: { option: 'collector-132', angle: 30 } }], routes: [{ id: 'rt-1', name: 'Route A', coordinates: [[142.005, -37.995], [142.015, -37.995]] }] } });
    await app.inject({ method: 'POST', url: '/api/aois/aoi-10-c3d4/variations/v1-aa/next-steps', payload: { basedOn: 3, notes: 'Gate code from the owner', nextSteps: [{ id: 'ns-abcd1234', text: 'Visit the site', done: false }] } });
    const res = await app.inject('/api/aois/aoi-10-c3d4/export?vid=v1-aa&formats=shp,geojson,csv,kmz,html&what=layout,dwellings,turbines,grid,wetlands,titles,notes,next_steps');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    const files = unzip(res.rawPayload);
    const names = files.map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(['README.txt', 'shapefile/aoi_boundary.shp', 'shapefile/properties.dbf', 'shapefile/routes.shp', 'shapefile/substations.shp', 'shapefile/dwellings_points.shp', 'geojson/routes.geojson', 'csv/substations.csv', 'csv/next_steps.csv', 'notes.txt', 'report.html']));
    // Shapefile kinds: polygon (5), line (3), point (1).
    const kind = (n: string): number => files.find((f) => f.name === n)!.data.readInt32LE(32);
    expect([kind('shapefile/aoi_boundary.shp'), kind('shapefile/routes.shp'), kind('shapefile/substations.shp')]).toEqual([5, 3, 1]);
    // The substation layout: its fence and buffer as polygons.
    expect(kind('shapefile/substation_footprints.shp')).toBe(5);
    const fp = JSON.parse(files.find((f) => f.name === 'geojson/substation_footprints.geojson')!.data.toString('utf8'));
    expect(fp.features.map((x: { properties: Record<string, unknown> }) => [x.properties.part, x.properties.length_m, x.properties.width_m, x.properties.angle, x.properties.area_ha])).toEqual([
      ['fence', 120, 100, 30, 1.2],
      ['buffer', 120, 100, 30, 2.21],
    ]);
    const gj = JSON.parse(files.find((f) => f.name === 'geojson/routes.geojson')!.data.toString('utf8'));
    expect(gj.features[0].properties).toMatchObject({ name: 'Route A' });
    expect(gj.features[0].properties.length_km).toBeGreaterThan(0.8);
    const csv = files.find((f) => f.name === 'csv/substations.csv')!.data.toString('utf8');
    expect(csv.split('\r\n')[0]).toBe('﻿id,name,lon,lat,easting_mga54,northing_mga54');
    const kmz = unzip(files.find((f) => f.name.endsWith('.kmz'))!.data);
    const kml = kmz[0]!.data.toString('utf8');
    expect(kml).toContain('<Folder><name>Grid</name>');
    expect(kml).toContain('<LineString>');
    const html = files.find((f) => f.name === 'report.html')!.data.toString('utf8');
    expect(html).toContain('1 proposed substations · 1 connection routes');
    expect(html).toContain('Preliminary prospecting information only');
    const readme = files.find((f) => f.name === 'README.txt')!.data.toString('utf8');
    expect(readme).toContain('EPSG:7844');
    expect(readme).toContain('Owner names: not included');
    expect(files.find((f) => f.name === 'notes.txt')!.data.toString('utf8')).toBe('Gate code from the owner');
  });
  it('available land and everything that limits it: the land, each limit, its buffer, what makes it, and a legend', async () => {
    const res = await app.inject('/api/aois/aoi-10-c3d4/export?vid=v1-aa&formats=shp,geojson,kmz&what=constraints');
    expect(res.statusCode).toBe(200);
    const files = unzip(res.rawPayload);
    const names = files.map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(['geojson/limits_all.geojson', 'shapefile/limits_all.shp', 'shapefile/limits_all.qml', 'csv/land_rules.csv', 'legend.html', 'legend.png']));
    const table = files.find((f) => f.name === 'csv/land_rules.csv')!.data.toString('utf8');
    expect(table.split('\r\n')[0]).toContain('rule,distance,taken_ha,words');
    // Only the rules that take land: each has its area, and nothing else is in the table or the files.
    const rules = table.trim().split('\r\n').slice(1);
    expect(rules.length).toBeGreaterThan(0);
    for (const row of rules) expect(Number(row.split(',').at(-2)!.replace(/[^0-9.]/g, '') || '1')).toBeGreaterThan(0);
    expect(table).not.toContain('Keep-out areas');
    expect(names.filter((n) => n.includes('keep_outs'))).toEqual([]);
    expect(names.filter((n) => /limit_/.test(n) && n.endsWith('.geojson')).length).toBe(rules.length);
    expect(files.find((f) => f.name === 'README.txt')!.data.toString('utf8')).toContain('Turbine constraints');
    expect(files.find((f) => f.name === 'legend.html')!.data.toString('utf8')).toContain(': takes ');
    const png = files.find((f) => f.name === 'legend.png')!.data;
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect(png.readUInt32BE(16)).toBeGreaterThan(200);
    const kmz = unzip(files.find((f) => f.name.endsWith('.kmz'))!.data);
    expect(kmz.map((f) => f.name)).toEqual(['doc.kml', 'legend.png']);
    expect(kmz[0]!.data.toString('utf8')).toContain('<ScreenOverlay>');
  });
  it('the boundary and the properties are separate choices; an older "layout" link is both', async () => {
    const names = async (what: string) => unzip((await app.inject(`/api/aois/aoi-10-c3d4/export?vid=v1-aa&formats=geojson&what=${what}`)).rawPayload).map((f) => f.name).filter((n) => n.startsWith('geojson/')).sort();
    expect(await names('boundary')).toEqual(['geojson/aoi_boundary.geojson']);
    const properties = await names('properties');
    expect(properties).toContain('geojson/properties.geojson');
    expect(properties).not.toContain('geojson/aoi_boundary.geojson');
    expect(await names('layout')).toEqual(['geojson/aoi_boundary.geojson', ...properties, 'geojson/other_land.geojson'].sort());
  });
  it('all variations go in a folder each; nothing chosen is refused', async () => {
    const files = unzip((await app.inject('/api/aois/aoi-10-c3d4/export?scope=all&formats=geojson&what=layout')).rawPayload).map((f) => f.name);
    expect(files).toEqual(expect.arrayContaining(['Main/geojson/aoi_boundary.geojson', 'Small/geojson/aoi_boundary.geojson']));
    expect((await app.inject('/api/aois/aoi-10-c3d4/export?formats=&what=layout')).statusCode).toBe(400);
  });
});

describe('AOI file', () => {
  it('saves a portable copy and opens it as a NEW AOI, never overwriting', async () => {
    const file = (await app.inject('/api/aois/aoi-10-c3d4/aoi-file')).json();
    expect(file).toMatchObject({ format: 'web-gis-aoi', schema: 1, aoi: { name: 'AOI 10' } });
    expect(JSON.stringify(file)).not.toMatch(/legacyFile|carried/);
    expect(file.owners).toBeUndefined();
    const preview = await app.inject({ method: 'POST', url: '/api/aoi-files?dryRun=1', payload: file });
    expect(preview.json()).toMatchObject({ name: 'AOI 10 (copy)' });
    expect(preview.json().variations.map((v: { name: string }) => v.name)).toEqual(['Main', 'Small']);
    const before = (await app.inject('/api/aois')).json().aois.length;
    const made = await app.inject({ method: 'POST', url: '/api/aoi-files', payload: file });
    expect(made.statusCode).toBe(201);
    const list = (await app.inject('/api/aois')).json().aois as { id: string; name: string }[];
    expect(list.length).toBe(before + 1);
    expect(list.find((a) => a.id === made.json().id)?.name).toBe('AOI 10 (copy)');
    const copy = (await app.inject(`/api/aois/${made.json().id}`)).json();
    expect(copy.variations).toHaveLength(2);
    expect((await app.inject({ method: 'POST', url: '/api/aoi-files', payload: { format: 'other' } })).statusCode).toBe(400);
  }, 30_000);
});

describe('export items', () => {
  it('the box in the app offers exactly the items the server knows', async () => {
    const { EXPORT_ITEMS } = await import('../src/export/exportItems.ts');
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../../web/src/export/ExportDialog.tsx', import.meta.url), 'utf8');
    const groups = source.slice(source.indexOf('export const GROUPS'), source.indexOf('export type PartId'));
    const offered = [...groups.matchAll(/id: '([a-z_]+)'/g)].map((m) => m[1]!).sort();
    expect(offered).toEqual(Object.keys(EXPORT_ITEMS).sort());
  });
  it('gives only what is ticked, each piece on its own', async () => {
    const names = async (what: string) => unzip((await app.inject(`/api/aois/aoi-10-c3d4/export?vid=v1-aa&formats=geojson&what=${what}`)).rawPayload).map((f) => f.name).filter((n) => n !== 'README.txt');
    expect(await names('summary')).toEqual(['csv/site_summary.csv']);
    expect((await names('dwelling_points')).every((n) => n === 'geojson/dwellings_points.geojson')).toBe(true);
    expect((await names('wetland_areas,brolga_records')).some((n) => /corridor|published|flocking|setback/.test(n))).toBe(false);
    expect((await app.inject('/api/aois/aoi-10-c3d4/export?what=nonsense')).statusCode).toBe(400);
  });
});
