// Reference layers read from a GeoPackage by box (R-tree, GeoPackage geometry, reprojection), with the tile SQL.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { ReferenceSources, gpkgGeometry } from '../src/referenceSources.ts';

const MGA55 = '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs';
const toMga = (lon: number, lat: number): [number, number] => proj4('EPSG:4326', MGA55).forward([lon, lat]) as [number, number];

/** A GeoPackage point blob (no envelope) in EPSG:7855. */
function gpkgPoint(x: number, y: number): Uint8Array {
  const b = Buffer.alloc(8 + 21);
  b.write('GP', 0, 'latin1');
  b.writeUInt8(0, 2);
  b.writeUInt8(0b00000001, 3); // little endian, no envelope
  b.writeInt32LE(7855, 4);
  b.writeUInt8(1, 8);
  b.writeUInt32LE(1, 9);
  b.writeDoubleLE(x, 13);
  b.writeDoubleLE(y, 21);
  return b;
}

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ref-'));
  mkdirSync(join(dir, 'data'));
  const db = new DatabaseSync(join(dir, 'data', 'layer-0447.gpkg'));
  db.exec(`CREATE TABLE gpkg_geometry_columns (table_name TEXT, column_name TEXT, geometry_type_name TEXT, srs_id INTEGER, z INTEGER, m INTEGER);
           INSERT INTO gpkg_geometry_columns VALUES ('features', 'geom', 'POINT', 7855, 0, 0);
           CREATE TABLE features (fid INTEGER PRIMARY KEY, geom BLOB, Terminal_Station_Name TEXT, VoltageKV TEXT);
           CREATE VIRTUAL TABLE rtree_features_geom USING rtree(id, minx, maxx, miny, maxy);`);
  const ins = db.prepare('INSERT INTO features VALUES (?, ?, ?, ?)');
  const rt = db.prepare('INSERT INTO rtree_features_geom VALUES (?, ?, ?, ?, ?)');
  for (const [fid, lon, lat, name] of [[1, 143.75, -38.0, 'Near'], [2, 146.0, -37.0, 'Far']] as [number, number, number, string][]) {
    const [x, y] = toMga(lon, lat);
    ins.run(fid, gpkgPoint(x, y), name, '220');
    rt.run(fid, x, x, y, y);
  }
  db.close();
  writeFileSync(
    join(dir, 'tiles.config.json'),
    JSON.stringify({
      settings: { roots: { local: join(dir, 'data') } },
      layers: [{ id: 'terminal-stations', source: { root: 'local', path: 'layer-0447.gpkg', layer: 'features' }, sql: 'SELECT Terminal_Station_Name AS name, VoltageKV AS voltage_kv, geom FROM {table}' }],
    }),
  );
  return dir;
}

describe('reference sources', () => {
  const dir = fixture();
  const r = new ReferenceSources(join(dir, 'tiles.config.json'));
  it('answers the features in a box, with the SQL attributes, in lon/lat', () => {
    const got = r.inBox('terminal-stations', [143.6, -38.1, 143.9, -37.9]);
    expect(got).toHaveLength(1);
    expect(got[0]!.a).toEqual({ name: 'Near', voltage_kv: '220' });
    const [lon, lat] = (got[0]!.g as { coordinates: number[] }).coordinates;
    expect(lon).toBeCloseTo(143.75, 5);
    expect(lat).toBeCloseTo(-38.0, 5);
    expect(got[0]!.id).toBe('terminal-stations:1');
  });
  it('refuses unknown layers and boxes that are too big', () => {
    expect(() => r.inBox('nope', [143, -38, 144, -37])).toThrow();
    expect(() => r.inBox('terminal-stations', [140, -39, 145, -34])).toThrow(/at most/);
    expect(gpkgGeometry(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
