// Builds a small throwaway AOI store and land index in a temp folder (never the real shared folder).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const write = (path: string, content: unknown): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
};

const square = (x: number, y: number, d = 0.01): number[][][] => [
  [
    [x, y],
    [x + d, y],
    [x + d, y + d],
    [x, y + d],
    [x, y],
  ],
];

/** Little-endian ISO WKB for a polygon (type 3) or multipolygon (type 6). */
export function polygonWkb(polygons: number[][][][]): Buffer {
  const parts: Buffer[] = [];
  const header = (type: number): void => {
    const b = Buffer.alloc(5);
    b.writeUInt8(1, 0);
    b.writeUInt32LE(type, 1);
    parts.push(b);
  };
  const u32 = (n: number): void => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n, 0);
    parts.push(b);
  };
  const polygon = (rings: number[][][]): void => {
    header(3);
    u32(rings.length);
    for (const ring of rings) {
      u32(ring.length);
      for (const [x, y] of ring) {
        const b = Buffer.alloc(16);
        b.writeDoubleLE(x!, 0);
        b.writeDoubleLE(y!, 8);
        parts.push(b);
      }
    }
  };
  if (polygons.length === 1) polygon(polygons[0]!);
  else {
    header(6);
    u32(polygons.length);
    polygons.forEach(polygon);
  }
  return Buffer.concat(parts);
}

export const UNKNOWN_PIECE = { kind: 'future-kind', something: { nested: [1, 2, 3] } };

function version(aoiId: string, variationId: string, n: number, label: string, pieces: unknown[]): unknown {
  return {
    schema: 1,
    aoiId,
    variationId,
    version: n,
    basedOn: n > 1 ? n - 1 : null,
    savedAt: `2026-11-0${n}T01:00:00Z`,
    savedBy: 'tester',
    label,
    dataVersions: { properties: 'interim-test' },
    settings: { gapJoinM: 30 },
    pieces,
    dwellings: [],
    constraints: [],
    derived: {
      by: 'migrated-legacy',
      boundary: { type: 'MultiPolygon', coordinates: [square(142, -38)] },
      areaHa: 100 * n,
      propertyCount: pieces.length,
      hasOtherLand: n > 1,
    },
    carried: { legacyFile: 'legacy/x/r0001.json', sections: ['dwellings', 'turbines'] },
    futureField: { kept: true },
  };
}

export function buildFixtureStore(): {
  sharedDataDir: string;
  localDataDir: string;
  landIndexPath: string;
  dwellingIndexPath: string;
  landRulesIndexPath: string;
} {
  const root = mkdtempSync(join(tmpdir(), 'webgis-aoi-'));
  const shared = join(root, 'shared');
  const aois = join(shared, 'aois');

  const aoi = (id: string, name: string, number: number | null, variations: string[], extra = {}) =>
    write(join(aois, id, 'aoi.json'), {
      schema: 1,
      id,
      name,
      number,
      color: '#e4572e',
      createdAt: '2026-11-01T00:00:00Z',
      createdBy: 'tester',
      abandoned: null,
      activeVariationId: variations[0],
      variationOrder: variations,
      legacy: { projectId: 'x' },
      ...extra,
    });
  const variation = (aoiId: string, id: string, name: string) =>
    write(join(aois, aoiId, 'variations', id, 'variation.json'), {
      id,
      name,
      createdAt: '2026-11-01T00:00:00Z',
      createdBy: 'tester',
      binned: null,
    });

  // AOI 10 listed before AOI 2 alphabetically, but numbers must order them.
  aoi('aoi-10-c3d4', 'AOI 10', 10, ['v1-aa', 'v2-bb']);
  variation('aoi-10-c3d4', 'v1-aa', 'Main');
  variation('aoi-10-c3d4', 'v2-bb', 'Small');
  const pieces = [
    { kind: 'property', pfi: '100' },
    { kind: 'shape', id: 's1', geometry: { type: 'Polygon', coordinates: square(142.02, -38) }, origin: 'drawn' },
    UNKNOWN_PIECE,
  ];
  write(join(aois, 'aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0001.json'), version('aoi-10-c3d4', 'v1-aa', 1, 'Migrated', pieces.slice(0, 1)));
  write(join(aois, 'aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0002.json'), version('aoi-10-c3d4', 'v1-aa', 2, 'Layout edit', pieces));
  write(join(aois, 'aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0001.json'), version('aoi-10-c3d4', 'v2-bb', 1, 'Migrated', pieces.slice(0, 1)));

  aoi('aoi-2-e5f6', 'AOI 2', 2, ['main-11', 'lost-22']);
  variation('aoi-2-e5f6', 'main-11', 'Main');
  mkdirSync(join(aois, 'aoi-2-e5f6', 'variations', 'lost-22', 'versions'), { recursive: true }); // no variation.json
  write(join(aois, 'aoi-2-e5f6', 'variations', 'main-11', 'versions', '0001.json'), version('aoi-2-e5f6', 'main-11', 1, 'Migrated', []));

  write(join(aois, 'broken-1', 'aoi.json'), '{ "id": "broken-1", "name": '); // half-written
  mkdirSync(join(aois, 'half-2', 'variations'), { recursive: true }); // no aoi.json at all

  const landIndexPath = join(root, 'index', 'land.sqlite');
  mkdirSync(dirname(landIndexPath), { recursive: true });
  const db = new DatabaseSync(landIndexPath);
  db.exec(`CREATE TABLE properties (pfi TEXT PRIMARY KEY, wkb BLOB, area_ha REAL, propnum TEXT, lga TEXT,
           minx REAL, miny REAL, maxx REAL, maxy REAL);
           CREATE TABLE meta (key TEXT, value TEXT);`);
  const insert = db.prepare('INSERT INTO properties VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  insert.run('100', polygonWkb([square(142, -38)]), 12.5, 'P100', 'MOYNE', 142, -38, 142.01, -37.99);
  insert.run('200', polygonWkb([square(142, -38), square(142.1, -38)]), 40, 'P200', 'MOYNE', 142, -38, 142.11, -37.99);
  insert.run('300', polygonWkb([square(142.01, -38)]), 12.5, 'P300', 'MOYNE', 142.01, -38, 142.02, -37.99); // shares an edge with 100
  db.prepare('INSERT INTO meta VALUES (?, ?)').run('properties_version', 'interim-test');
  db.close();

  // Dwelling candidates: three near the fixture properties (142.00-142.02, -38.00 to -37.99), one far away.
  const dwellingIndexPath = join(root, 'index', 'dwellings.sqlite');
  const dw = new DatabaseSync(dwellingIndexPath);
  dw.exec(`CREATE TABLE candidates (id TEXT PRIMARY KEY, lon REAL, lat REAL, dwelling INTEGER, class TEXT,
           count_150m INTEGER, component_n INTEGER, other_n INTEGER, max_span_m REAL);
           CREATE INDEX candidates_lat_lon ON candidates(lat, lon);
           CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);`);
  const add = dw.prepare('INSERT INTO candidates VALUES (?, ?, ?, ?, ?, 1, 1, 0, 10)');
  add.run('C000001', 142.005, -37.995, 1, 'dwelling candidate');
  add.run('C000002', 142.015, -37.985, 0, 'small building cluster');
  add.run('C000003', 142.03, -38.01, 1, 'dwelling candidate');
  add.run('C000004', 145.5, -37.5, 1, 'dwelling candidate');
  dw.prepare('INSERT INTO meta VALUES (?, ?)').run('dwellings_version', 'building-clusters-test');
  dw.close();

  // Land rule shapes: a road through the fixture land, a far road, an airport centre, a wetland.
  const landRulesIndexPath = join(root, 'index', 'land-rules.sqlite');
  const lr = new DatabaseSync(landRulesIndexPath);
  lr.exec(`CREATE TABLE features (key TEXT, id TEXT, kind TEXT, cx INTEGER, cy INTEGER, minx REAL, miny REAL, maxx REAL, maxy REAL, g TEXT);
           CREATE INDEX features_cell ON features(key, cx, cy);
           CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);`);
  const rule = lr.prepare('INSERT INTO features VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const addRule = (key: string, id: string, kind: string, g: { type: string; coordinates: unknown }, box: number[]) =>
    rule.run(key, id, kind, Math.floor(box[0]! / 0.05), Math.floor(box[1]! / 0.05), box[0]!, box[1]!, box[2]!, box[3]!, JSON.stringify(g));
  addRule('roads', '430:1', 'line', { type: 'LineString', coordinates: [[141.99, -37.995], [142.03, -37.995]] }, [141.99, -37.995, 142.03, -37.995]);
  addRule('roads', '430:2', 'line', { type: 'LineString', coordinates: [[145.5, -37.5], [145.6, -37.5]] }, [145.5, -37.5, 145.6, -37.5]);
  addRule('airports', '387:1', 'point', { type: 'Point', coordinates: [142.06, -38.0] }, [142.06, -38.0, 142.06, -38.0]);
  addRule('wetlands', '411:1', 'polygon', { type: 'Polygon', coordinates: square(142.012, -37.999, 0.002) }, [142.012, -37.999, 142.014, -37.997]);
  lr.prepare('INSERT INTO meta VALUES (?, ?)').run('land_rules_version', 'land-rules-test');
  lr.close();

  return { sharedDataDir: shared, localDataDir: join(root, 'local'), landIndexPath, dwellingIndexPath, landRulesIndexPath };
}
