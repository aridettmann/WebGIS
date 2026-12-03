// Reference layers read from a local copy (tools/build_reference_copies.py) when the source folder is not there.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { ReferenceSources } from '../src/referenceSources.ts';

/** A GeoPackage point blob in lon/lat (EPSG:4326). */
function gpkgPoint(lon: number, lat: number): Buffer {
  const b = Buffer.alloc(8 + 21);
  b.write('GP', 0, 'latin1');
  b.writeUInt8(0, 2);
  b.writeUInt8(0b00000001, 3);
  b.writeInt32LE(4326, 4);
  b.writeUInt8(1, 8);
  b.writeUInt32LE(1, 9);
  b.writeDoubleLE(lon, 13);
  b.writeDoubleLE(lat, 21);
  return b;
}

function copyGpkg(path: string, rows: [string, number, number][]): void {
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE gpkg_geometry_columns (table_name TEXT, column_name TEXT, geometry_type_name TEXT, srs_id INTEGER, z INTEGER, m INTEGER);
           INSERT INTO gpkg_geometry_columns VALUES ('features', 'geom', 'POINT', 4326, 0, 0);
           CREATE TABLE features (fid INTEGER PRIMARY KEY, geom BLOB, name TEXT);
           CREATE VIRTUAL TABLE rtree_features_geom USING rtree(id, minx, maxx, miny, maxy);`);
  rows.forEach(([name, lon, lat], i) => {
    db.prepare('INSERT INTO features VALUES (?, ?, ?)').run(i + 1, gpkgPoint(lon, lat), name);
    db.prepare('INSERT INTO rtree_features_geom VALUES (?, ?, ?, ?, ?)').run(i + 1, lon, lon, lat, lat);
  });
  db.close();
}

describe('local copies of reference layers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'refcopy-'));
  const sql = 'SELECT name, geom FROM {table}';
  writeFileSync(
    join(dir, 'tiles.config.json'),
    JSON.stringify({ settings: { roots: { local: join(dir, 'onedrive-not-here') } }, layers: [{ id: 'airports', source: { root: 'local', path: 'layer-0387.gpkg', layer: 'features' }, sql }] }),
  );
  const local = join(dir, 'reference');
  mkdirSync(local);
  copyGpkg(join(local, 'airports.gpkg'), [['Invented Field', 144.1, -37.1], ['Far Strip', 147, -36]]);

  it('reads the copy (attributes only, no fid) when the source folder is missing', () => {
    writeFileSync(join(local, 'reference.json'), JSON.stringify({ layers: { airports: { sql } } }));
    const s = new ReferenceSources(join(dir, 'tiles.config.json'), undefined, local);
    expect([...s.local]).toEqual(['airports']);
    const f = s.inBox('airports', [144, -37.2, 144.2, -37]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ a: { name: 'Invented Field' }, g: { type: 'Point', coordinates: [144.1, -37.1] } });
  });

  it('without a copy (or with no manifest) it reads the source, which here is missing', () => {
    const s = new ReferenceSources(join(dir, 'tiles.config.json'));
    expect(s.local.size).toBe(0);
    expect(() => s.inBox('airports', [144, -37.2, 144.2, -37])).toThrow(/not on this computer/);
  });
});
