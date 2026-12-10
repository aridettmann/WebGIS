// "Add a local file": GeoPackages. The two fixture files were written by GDAL (fixtures/make_gpkg_fixtures.py, invented
// data) and are compared with GDAL's own answers; odd databases are made here with Node's SQLite.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Point, Polygon, Position } from 'geojson';
import { fullRoom, GeoPackage, readGeometry } from '../localFiles/geoPackage';
import { localFileActions, useLocalFiles } from '../localFiles/localFiles';
import { epsgDef, MAX_FEATURES, MAX_FILE_BYTES } from '../localFiles/readers';
import { parseTable, SqliteFile, type Row } from '../localFiles/sqliteRead';
import proj4 from 'proj4';

const here = (f: string): string => fileURLToPath(new URL(`./fixtures/${f}`, import.meta.url));
const bytes = (f: string): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(here(f)));
const file = (name: string, data: Uint8Array<ArrayBuffer>): File => new File([data], name);
const expected = JSON.parse(readFileSync(here('gpkg_expected.json'), 'utf8')) as {
  layers: Record<string, { count: number; points?: [number, number][] }>;
  systems: { epsg: number; xy: [number, number]; lonlat: [number, number] }[];
};

const metres = (a: Position, b: Position): number => Math.hypot((a[0]! - b[0]!) * 111_320 * Math.cos((a[1]! * Math.PI) / 180), (a[1]! - b[1]!) * 110_950);

const open = (f = 'layers.gpkg'): Promise<GeoPackage> => GeoPackage.open(file(f, bytes(f)));
const layer = async (name: string) => {
  const pkg = await open();
  return pkg.read(pkg.layers.find((l) => l.name === name)!);
};

const dir = mkdtempSync(join(tmpdir(), 'webgis-gpkg-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let made = 0;
/** A database made by SQLite itself. */
function database(sql: string, also: (db: DatabaseSync) => void = () => {}): Uint8Array<ArrayBuffer> {
  const path = join(dir, `${made++}.gpkg`);
  const db = new DatabaseSync(path);
  db.exec(sql);
  // One change on the disk, not one per row.
  db.exec('BEGIN');
  also(db);
  db.exec('COMMIT');
  db.close();
  return new Uint8Array(readFileSync(path));
}
const rowsOf = async (data: Uint8Array<ArrayBuffer>, name: string): Promise<Row[]> => (await SqliteFile.open(new Blob([data]))).all(name);

const REGISTER = `
  CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL);
  CREATE TABLE gpkg_geometry_columns (table_name TEXT, column_name TEXT, geometry_type_name TEXT, srs_id INTEGER, z, m);
  CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT, srs_id INTEGER PRIMARY KEY, organization TEXT, organization_coordsys_id INTEGER, definition TEXT);
  INSERT INTO gpkg_spatial_ref_sys VALUES ('WGS 84', 4326, 'EPSG', 4326, ''), ('undefined', -1, 'NONE', -1, 'undefined'),
    ('My own grid', 100001, 'NONE', 100001, 'PROJCS["My own grid"]'), ('Named in words', 100002, 'ESRI', 102100, 'PROJCS["x",AUTHORITY["EPSG","7855"]]'), ('MGA 55', 7855, 'EPSG', 7855, '');`;
const point = (x: number, y: number): Uint8Array => {
  const v = new DataView(new ArrayBuffer(29));
  v.setUint16(0, 0x4750);
  v.setUint8(3, 1);
  v.setUint8(8, 1);
  v.setUint32(9, 1, true);
  v.setFloat64(13, x, true);
  v.setFloat64(21, y, true);
  return new Uint8Array(v.buffer);
};
/** A GeoPackage of one point layer. */
const pointLayer = (srs: number, positions: [number, number][], before = ''): Uint8Array<ArrayBuffer> =>
  database(`${before}${REGISTER} CREATE TABLE p (fid INTEGER PRIMARY KEY, geom BLOB); INSERT INTO gpkg_contents VALUES ('p', 'features'); INSERT INTO gpkg_geometry_columns VALUES ('p', 'geom', 'POINT', ${srs}, 0, 0);`, (db) => {
    const add = db.prepare('INSERT INTO p (geom) VALUES (?)');
    for (const [x, y] of positions) add.run(point(x, y));
  });
const readOnly = async (data: Uint8Array<ArrayBuffer>) => {
  const pkg = await GeoPackage.open(new Blob([data]));
  return pkg.read(pkg.layers[0]!);
};

describe('GeoPackage layers written by GDAL', () => {
  it('lists the layers with their counts; tables and pictures are left out and named', async () => {
    const pkg = await open();
    expect(Object.fromEntries(pkg.layers.map((l) => [l.name, l.count]))).toEqual(Object.fromEntries(Object.entries(expected.layers).map(([n, l]) => [n, l.count])));
    expect(pkg.notes).toEqual(['Left out (picture layers, not shapes): picture.', 'Left out (tables without shapes): owners_list.']);
  });

  it.each(['turbines', 'boundary'])('%s: in the same place as GDAL puts it, within 1 m', async (name) => {
    const r = await layer(name);
    expect(r.fc.features).toHaveLength(expected.layers[name]!.count);
    const at: Position[] = name === 'turbines' ? r.fc.features.map((f) => (f.geometry as Point).coordinates) : (r.fc.features[0]!.geometry as { coordinates: Position[][][] }).coordinates[0]![0]!.filter((_, i) => i % 100 === 0);
    const gdal = expected.layers[name]!.points!;
    expect(at).toHaveLength(gdal.length);
    at.forEach((p, i) => expect(metres(p, gdal[i]!)).toBeLessThan(1));
    // Height dropped; a row over many pages whole, hole and second part included.
    expect(at[0]).toHaveLength(2);
    if (name === 'boundary') expect((r.fc.features[0]!.geometry as { coordinates: Position[][][] }).coordinates.map((p) => p.map((ring) => ring.length))).toEqual([[3001, 4], [4]]);
  });

  it('attributes: text, numbers, yes / no, dates, whole numbers too long for a number, and no value', async () => {
    const { fc, notes } = await layer('turbines');
    expect(fc.features[0]!.properties).toEqual({ fid: 1, name: 'T1 é', height: 149.5, number: '9007199254740993', built: false, day: '2026-12-10' });
    expect(fc.features[1]!.properties).toMatchObject({ fid: 2, number: -70000, built: true });
    expect(fc.features[119]!.properties).toMatchObject({ number: -119 * 70000 });
    expect(fc.features[120]!.properties).toEqual({ fid: 121, name: null, height: null, number: null, built: null, day: null });
    expect(notes).toEqual(['Converted from EPSG:7855 to longitude/latitude.']);
  });

  it('lines with heights and measures, multi shapes, collections in collections; a true arc is left out', async () => {
    expect((await layer('tracks')).fc.features[0]!.geometry).toEqual({ type: 'LineString', coordinates: [[146, -38], [146.1, -38.1]] });
    const mixed = await layer('mixed');
    expect(mixed.fc.features.map((f) => f.geometry.type)).toEqual(['Point', 'LineString', 'Polygon', 'MultiPoint', 'MultiLineString', 'MultiPolygon']);
    expect(mixed.fc.features.slice(0, 3).map((f) => f.properties!.name)).toEqual(['Nested', 'Nested', 'Nested']);
    expect(mixed.notes).toEqual(['1 shape was left out: curved, which this app does not read.']);
  });

  it('empty shapes are left out and counted', async () => {
    const r = await layer('gaps');
    expect(r.fc.features.map((f) => f.properties!.name)).toEqual(['Real']);
    expect(r.notes).toEqual(['3 shapes were left out: empty.']);
  });

  it('a system the app does not know is refused, in words', async () => {
    await expect(layer('amg')).rejects.toThrow(/does not know \(AGD66.*EPSG:20255\).*save it again/);
  });

  it.each(expected.systems)('EPSG:$epsg agrees with GDAL within 1 m', ({ epsg, xy, lonlat }) => {
    expect(metres(proj4(epsgDef(epsg), 'EPSG:4326').forward([...xy]), lonlat)).toBeLessThan(1);
  });
});

describe('coordinate systems', () => {
  it('none, or one of its own: refused', async () => {
    await expect(readOnly(pointLayer(-1, [[146, -38]]))).rejects.toThrow('does not say which coordinate system');
    await expect(readOnly(pointLayer(100001, [[146, -38]]))).rejects.toThrow('does not say which coordinate system');
    await expect(readOnly(pointLayer(555, [[146, -38]]))).rejects.toThrow('does not say which coordinate system');
  });
  it('one named only in its description is used', async () => {
    const r = await readOnly(pointLayer(100002, [[500000, 5800000]]));
    expect((r.fc.features[0]!.geometry as Point).coordinates[0]).toBeCloseTo(147, 6);
  });
  it('positions that do not fit the system they name are never drawn', async () => {
    await expect(readOnly(pointLayer(7855, [[146, -38]]))).rejects.toThrow('do not fit the coordinate system');
    await expect(readOnly(pointLayer(4326, [[500000, 5800000]]))).rejects.toThrow('do not fit the coordinate system');
    const some = await readOnly(pointLayer(4326, [[146, -38], [500000, 5800000]]));
    expect(some.notes).toEqual(['1 shape was left out: not where its coordinate system says it can be.']);
  });
});

describe('limits', () => {
  it('too many features, or too much data, is said plainly', async () => {
    const pkg = await open();
    const turbines = pkg.layers.find((l) => l.name === 'turbines')!;
    await expect(pkg.read({ ...turbines, count: MAX_FEATURES + 1 })).rejects.toThrow('The layer has 200,001 features; this app draws at most 200,000 features and 60 MB from a GeoPackage at a time.');
    await expect(pkg.read({ ...turbines, count: null }, { bytes: MAX_FILE_BYTES, features: 50 })).rejects.toThrow('The layers added together are too big');
    await expect(pkg.read(turbines, { bytes: 4000, features: MAX_FEATURES })).rejects.toThrow('The layers added together are too big');
  });
  it('layers added together share the limit; one that fails takes nothing from it', async () => {
    const pkg = await open();
    const room = fullRoom();
    await expect(pkg.read(pkg.layers.find((l) => l.name === 'amg')!, room)).rejects.toThrow();
    expect(room).toEqual(fullRoom());
    await pkg.read(pkg.layers.find((l) => l.name === 'turbines')!, room);
    expect(room.features).toBe(MAX_FEATURES - 121);
    expect(room.bytes).toBeLessThan(MAX_FILE_BYTES);
  });
  it('asks a large file only for the parts it needs', async () => {
    const data = bytes('layers.gpkg');
    let asked = 0;
    const big = {
      // As if the file went on for another gigabyte.
      size: data.length + 2 ** 30,
      slice: (a: number, b: number) => ({ arrayBuffer: async () => ((asked += b - a), data.slice(a, b).buffer) }),
    };
    const pkg = await GeoPackage.open(big);
    expect((await pkg.read(pkg.layers.find((l) => l.name === 'turbines')!)).fc.features).toHaveLength(121);
    expect(asked).toBeLessThan(1024 * 1024);
  });
});

describe('files that cannot be read say why', () => {
  const opened = (data: Uint8Array<ArrayBuffer>): Promise<GeoPackage> => GeoPackage.open(new Blob([data]));
  it('empty, not a database, a database of something else, only pictures', async () => {
    await expect(opened(new Uint8Array(0))).rejects.toThrow('The file is empty.');
    await expect(opened(new TextEncoder().encode('PK this is something else entirely'))).rejects.toThrow('not a GeoPackage, or it is damaged or protected by a password');
    await expect(opened(database('CREATE TABLE a (b)'))).rejects.toThrow('a database, but not a GeoPackage');
    await expect(opened(database(`${REGISTER} INSERT INTO gpkg_contents VALUES ('photo', 'tiles')`))).rejects.toThrow('holds no points, lines or areas this app can show. Left out (picture layers, not shapes): photo.');
  });
  it('cut short', async () => {
    const good = bytes('layers.gpkg');
    await expect(opened(good.slice(0, good.length / 2))).rejects.toThrow('only partly downloaded');
    await expect(opened(good.slice(0, 60))).rejects.toThrow('damaged');
  });
  it('damaged anywhere: an answer or plain words, never a hang and never a slip of the code', async () => {
    const good = bytes('one.gpkg');
    let seed = 7;
    const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 250; round++) {
      const bad = good.slice();
      for (let k = 0; k < 40; k++) bad[100 + random(bad.length - 100)] = random(256);
      useLocalFiles.setState({ files: [], choices: [], busy: null, error: null });
      await localFileActions.add(file('bad.gpkg', bad));
      const s = useLocalFiles.getState();
      expect(s.busy).toBeNull();
      expect(s.files.length + s.choices.length + (s.error ? 1 : 0)).toBe(1);
      if (s.error) expect(s.error).not.toMatch(/undefined|RangeError|Offset|outside the bounds|not a function|Invalid/);
    }
  });
  it('a file that loops back on itself stops', async () => {
    const bad = pointLayer(4326, Array.from({ length: 3000 }, () => [146, -38]));
    const db = await SqliteFile.open(new Blob([bad]));
    const root = db.table('p')!.root;
    const v = new DataView(bad.buffer);
    const pageSize = v.getUint16(16);
    v.setUint32((root - 1) * pageSize + 8, root); // its last branch is itself
    await expect(readOnly(bad)).rejects.toThrow('damaged');
  });
  it('damaged shapes', () => {
    expect(readGeometry(new Uint8Array(4))).toBe('damaged');
    const cut = point(146, -38).slice(0, 20);
    expect(readGeometry(cut)).toBe('damaged');
    const huge = point(146.123, -38);
    new DataView(huge.buffer).setUint32(9, 2, true); // "a line" whose count is a part of a position
    expect(readGeometry(huge)).toBe('damaged');
  });
});

describe('SQLite as other programs write it', () => {
  it.each(["PRAGMA page_size=512;", "PRAGMA page_size=65536;", "PRAGMA encoding='UTF-16le';", "PRAGMA encoding='UTF-16be';", "PRAGMA auto_vacuum=FULL;"])('%s', async (pragma) => {
    const long = 'Vögel 鳥 '.repeat(9000);
    const data = database(`${pragma} CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT, b REAL)`, (db) => {
      const add = db.prepare('INSERT INTO t VALUES (?, ?, ?)');
      for (let i = -300; i < 300; i++) add.run(i * 7, i === 5 ? long : `row ${i}`, i / 4);
    });
    const rows = await rowsOf(data, 't');
    expect(rows).toHaveLength(600);
    expect(rows[0]).toEqual({ id: -2100, a: 'row -300', b: -75 });
    expect(rows.find((r) => r.id === 35)!.a).toBe(long);
  });

  it('every length near the edge of a page is whole', async () => {
    const lengths = Array.from({ length: 1300 }, (_, i) => i + 1);
    const fill = (db: DatabaseSync): void => {
      const add = db.prepare('INSERT INTO t VALUES (?, ?)');
      for (const n of lengths) add.run(n, 'x'.repeat(n - 1) + 'y');
    };
    for (const sql of ['CREATE TABLE t (n INTEGER, s TEXT)', 'CREATE TABLE t (n INTEGER, s TEXT, PRIMARY KEY (n, s)) WITHOUT ROWID']) {
      const rows = await rowsOf(database(`PRAGMA page_size=512; ${sql}`, fill), 't');
      expect(rows.map((r) => r.n)).toEqual(lengths);
      expect(rows.every((r) => r.s === 'x'.repeat((r.n as number) - 1) + 'y')).toBe(true);
    }
  });

  it('a table without row numbers: its key is saved first', async () => {
    const data = database('CREATE TABLE t (a TEXT, b INTEGER, c TEXT, PRIMARY KEY (c, b)) WITHOUT ROWID', (db) => {
      const add = db.prepare('INSERT INTO t VALUES (?, ?, ?)');
      for (let i = 0; i < 2000; i++) add.run(`a${i}`, i, `c${String(i).padStart(5, '0')}`);
    });
    const rows = await rowsOf(data, 't');
    expect(rows).toHaveLength(2000);
    expect(rows[1999]).toEqual({ a: 'a1999', b: 1999, c: 'c01999' });
  });

  it('columns added later, worked-out columns, odd names and comments', async () => {
    const data = database(`CREATE TABLE t (/* key, first */ "fid" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, -- a, b
      [odd (name), here] TEXT(20) DEFAULT 'x, y', "say ""hi""" MEDIUMINT CHECK ("say ""hi""" IN (1, 2)), twice INTEGER GENERATED ALWAYS AS (fid * 2) VIRTUAL, thrice INTEGER AS (fid * 3) STORED,
      CONSTRAINT one UNIQUE (fid, thrice));
      INSERT INTO t ("say ""hi""") VALUES (1); ALTER TABLE t ADD COLUMN later BOOLEAN DEFAULT TRUE; ALTER TABLE t ADD COLUMN words TEXT DEFAULT 'it''s'; ALTER TABLE t ADD COLUMN none REAL;`);
    expect(await rowsOf(data, 't')).toEqual([{ fid: 1, 'odd (name), here': 'x, y', 'say "hi"': 1, twice: null, thrice: 3, later: 1, words: "it's", none: null }]);
  });

  it('a key that is not a whole-number one keeps its own value', () => {
    expect(parseTable('t', 2, 'CREATE TABLE t (id INT PRIMARY KEY, b)').rowid).toBe(-1);
    expect(parseTable('t', 2, 'CREATE TABLE t (b, id INTEGER, PRIMARY KEY ("ID"))').rowid).toBe(1);
  });

  it('a saved query is left out; a file QGIS has open says changes may be missing', async () => {
    const data = pointLayer(4326, [[146, -38]]);
    data[18] = data[19] = 2;
    expect((await GeoPackage.open(new Blob([data]))).notes[0]).toMatch(/may be open in QGIS/);
    const view = database(`${REGISTER} CREATE VIEW v AS SELECT 1; INSERT INTO gpkg_contents VALUES ('v', 'features'); INSERT INTO gpkg_geometry_columns VALUES ('v', 'geom', 'POINT', 4326, 0, 0);`);
    await expect(GeoPackage.open(new Blob([view]))).rejects.toThrow('Left out (saved queries, which this app does not run): v.');
  });
});

describe('the list', () => {
  const state = useLocalFiles.getState;
  beforeEach(() => useLocalFiles.setState({ files: [], choices: [], busy: null, error: null, frame: null }));

  it('one layer is added at once, like any other file', async () => {
    await localFileActions.add(file('One.GPKG', bytes('one.gpkg')));
    expect(state().error).toBeNull();
    expect(state().files.map((f) => [f.name, f.format, f.count])).toEqual([['One.GPKG', 'GeoPackage', 1]]);
    expect((state().files[0]!.fc.features[0]!.geometry as Polygon).coordinates[0]).toHaveLength(4);
    expect(state().frame!.box).toEqual(state().files[0]!.box);
  });

  it('several layers: asks first; each chosen one is a row, and one that cannot be read is named', async () => {
    await localFileActions.add(file('site.gpkg', bytes('layers.gpkg')));
    expect(state().files).toEqual([]);
    const { id, pkg } = state().choices[0]!;
    await localFileActions.addLayers(id, pkg.layers.filter((l) => ['tracks', 'amg', 'turbines'].includes(l.name)));
    expect(state().choices).toEqual([]);
    expect(state().busy).toBeNull();
    expect(state().files.map((f) => f.name)).toEqual(['tracks (site.gpkg)', 'turbines (site.gpkg)']);
    expect(new Set(state().files.map((f) => f.color)).size).toBe(2);
    expect(state().error).toMatch(/^site\.gpkg, amg: The layer uses a coordinate system this app does not know/);
    const [w, s, e, n] = state().frame!.box;
    expect([w < 145.9, s < -38.5, e > 146.05, n > -38.1]).toEqual([true, true, true, true]);
  });

  it('Cancel adds nothing', async () => {
    await localFileActions.add(file('site.gpkg', bytes('layers.gpkg')));
    localFileActions.cancelChoice(state().choices[0]!.id);
    expect([state().choices, state().files]).toEqual([[], []]);
  });
});
