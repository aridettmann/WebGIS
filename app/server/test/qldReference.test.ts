// Other states' reference copies (<reference folder>/<state>/<layer>.gpkg): Queensland's airports and substations are
// read beside Victoria's, by box; Victoria's answers stay as they were.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { ReferenceSources } from '../src/referenceSources.ts';

function points(path: string, rows: [string, number, number][]): void {
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE gpkg_geometry_columns (table_name TEXT, column_name TEXT, geometry_type_name TEXT, srs_id INTEGER, z INTEGER, m INTEGER);
           INSERT INTO gpkg_geometry_columns VALUES ('features', 'geom', 'POINT', 7844, 0, 0);
           CREATE TABLE features (fid INTEGER PRIMARY KEY, geom BLOB, name TEXT);
           CREATE VIRTUAL TABLE rtree_features_geom USING rtree(id, minx, maxx, miny, maxy);`);
  rows.forEach(([name, lon, lat], i) => {
    const b = Buffer.alloc(29);
    b.write('GP', 0, 'latin1');
    b.writeUInt8(1, 3);
    b.writeInt32LE(7844, 4);
    b.writeUInt8(1, 8);
    b.writeUInt32LE(1, 9);
    b.writeDoubleLE(lon, 13);
    b.writeDoubleLE(lat, 21);
    db.prepare('INSERT INTO features VALUES (?, ?, ?)').run(i + 1, b, name);
    db.prepare('INSERT INTO rtree_features_geom VALUES (?, ?, ?, ?, ?)').run(i + 1, lon, lon, lat, lat);
  });
  db.close();
}

it('reads Queensland’s copy for a Queensland box and Victoria’s for a Victorian one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qldref-'));
  const sql = 'SELECT name, geom FROM {table}';
  const config = (path: string): string => {
    const f = join(dir, `${path}.json`);
    writeFileSync(f, JSON.stringify({ settings: { roots: { local: dir } }, layers: [{ id: 'airports', source: { root: 'local', path, layer: 'features' }, sql }] }));
    return f;
  };
  const ref = join(dir, 'reference');
  mkdirSync(join(ref, 'qld'), { recursive: true });
  points(join(dir, 'vic.gpkg'), [['Victorian Field', 144.1, -37.1]]);
  points(join(ref, 'qld', 'airports.gpkg'), [['Queensland Strip', 149.7, -24.7]]);
  const s = new ReferenceSources(config('vic.gpkg'), undefined, ref);
  const names = (src: ReferenceSources, box: [number, number, number, number]): unknown[] => src.inBox('airports', box).map((f) => f.a.name);
  expect(names(s, [149, -25, 150, -24])).toEqual(['Queensland Strip']);
  expect(names(s, [144, -38, 145, -37])).toEqual(['Victorian Field']);
  expect(s.has('terminal-stations')).toBe(false);
  // Without Victoria's source: Queensland still answers; a Victorian box still says the source is missing.
  const only = new ReferenceSources(config('not-here.gpkg'), undefined, ref);
  expect(names(only, [149, -25, 150, -24])).toEqual(['Queensland Strip']);
  expect(() => only.inBox('airports', [144, -38, 145, -37])).toThrow(/not on this computer/);
});
