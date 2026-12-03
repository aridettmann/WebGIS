// A small ESRI Shapefile writer (points and polygons) with its dBASE table, for exports the GIS team opens in
// ArcGIS Pro / ArcGIS Online (docs/spec: Export section). Pure: returns the file contents; nothing is written here.
// Reusable for any layer (dwellings now; turbines, boundary, wetlands later).
//   .shp/.shx  ESRI Shapefile Technical Description (1998): big-endian file header, little-endian records.
//   .dbf       dBASE III with UTF-8 text (declared in the .cpg); fields C (text) and N (number).
//   .prj       ESRI WKT of the coordinate system.

export type ShapeKind = 'point' | 'line' | 'polygon';

export interface DbfField {
  /** At most 10 characters (dBASE). */
  name: string;
  type: 'C' | 'N';
  /** Width in bytes (C up to 254). */
  length: number;
  decimals?: number;
}

export type DbfValue = string | number | null | undefined;

export interface ShapeFeature {
  /** Point: [x, y]. Polygon: rings of [x, y] (outer ring first; any orientation, fixed on writing). */
  geometry:
    | { type: 'Point'; coordinates: number[] }
    | { type: 'LineString'; coordinates: number[][] }
    | { type: 'MultiLineString'; coordinates: number[][][] }
    | { type: 'Polygon'; coordinates: number[][][] }
    | { type: 'MultiPolygon'; coordinates: number[][][][] };
  values: Record<string, DbfValue>;
}

/** GDA2020 geographic (EPSG:7844), as ArcGIS writes it. */
export const PRJ_GDA2020 =
  'GEOGCS["GCS_GDA2020",DATUM["D_GDA2020",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

const SHP_TYPE: Record<ShapeKind, number> = { point: 1, line: 3, polygon: 5 };

/** Signed area of a ring (positive = counter-clockwise with y up). */
const signedArea = (ring: number[][]): number => {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j]![0]! - ring[i]![0]!) * (ring[j]![1]! + ring[i]![1]!);
  return a / 2;
};

/** Shapefile rings: outer rings clockwise, holes counter-clockwise, each closed. */
function shpRings(g: ShapeFeature['geometry']): number[][][] {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  const out: number[][][] = [];
  for (const rings of polys)
    rings.forEach((ring, i) => {
      const closed = ring.length && (ring[0]![0] !== ring.at(-1)![0] || ring[0]![1] !== ring.at(-1)![1]) ? [...ring, ring[0]!] : ring;
      const clockwise = signedArea(closed) < 0;
      const want = i === 0 ? true : false;
      out.push(clockwise === want ? closed : [...closed].reverse());
    });
  return out;
}

interface Box {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}

const grow = (b: Box, x: number, y: number): void => {
  b.xmin = Math.min(b.xmin, x);
  b.ymin = Math.min(b.ymin, y);
  b.xmax = Math.max(b.xmax, x);
  b.ymax = Math.max(b.ymax, y);
};

function header(kind: ShapeKind, bytes: number, box: Box): Buffer {
  const h = Buffer.alloc(100);
  h.writeInt32BE(9994, 0);
  h.writeInt32BE(bytes / 2, 24);
  h.writeInt32LE(1000, 28);
  h.writeInt32LE(SHP_TYPE[kind], 32);
  const empty = !Number.isFinite(box.xmin);
  [box.xmin, box.ymin, box.xmax, box.ymax].forEach((v, i) => h.writeDoubleLE(empty ? 0 : v, 36 + 8 * i));
  return h;
}

/** .shp and .shx contents for features of one kind. */
export function writeShp(kind: ShapeKind, features: readonly ShapeFeature[]): { shp: Buffer; shx: Buffer } {
  const records: Buffer[] = [];
  const index: Buffer[] = [];
  const box: Box = { xmin: Infinity, ymin: Infinity, xmax: -Infinity, ymax: -Infinity };
  let offset = 100;
  features.forEach((f, n) => {
    let content: Buffer;
    if (kind === 'point') {
      if (f.geometry.type !== 'Point') throw new Error('expected a point');
      const [x, y] = f.geometry.coordinates as [number, number];
      grow(box, x, y);
      content = Buffer.alloc(20);
      content.writeInt32LE(1, 0);
      content.writeDoubleLE(x, 4);
      content.writeDoubleLE(y, 12);
    } else {
      // Lines: one part per line; polygons: rings in shapefile order.
      const rings = kind === 'line' ? (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : []) : shpRings(f.geometry);
      const points = rings.flat();
      const rb: Box = { xmin: Infinity, ymin: Infinity, xmax: -Infinity, ymax: -Infinity };
      for (const [x, y] of points) grow(rb, x!, y!);
      for (const [x, y] of points) grow(box, x!, y!);
      content = Buffer.alloc(44 + 4 * rings.length + 16 * points.length);
      content.writeInt32LE(SHP_TYPE[kind], 0);
      [rb.xmin, rb.ymin, rb.xmax, rb.ymax].forEach((v, i) => content.writeDoubleLE(v, 4 + 8 * i));
      content.writeInt32LE(rings.length, 36);
      content.writeInt32LE(points.length, 40);
      let start = 0;
      rings.forEach((r, i) => {
        content.writeInt32LE(start, 44 + 4 * i);
        start += r.length;
      });
      const base = 44 + 4 * rings.length;
      points.forEach(([x, y], i) => {
        content.writeDoubleLE(x!, base + 16 * i);
        content.writeDoubleLE(y!, base + 16 * i + 8);
      });
    }
    const rh = Buffer.alloc(8);
    rh.writeInt32BE(n + 1, 0);
    rh.writeInt32BE(content.length / 2, 4);
    records.push(rh, content);
    const ix = Buffer.alloc(8);
    ix.writeInt32BE(offset / 2, 0);
    ix.writeInt32BE(content.length / 2, 4);
    index.push(ix);
    offset += 8 + content.length;
  });
  const shp = Buffer.concat([header(kind, offset, box), ...records]);
  const shx = Buffer.concat([header(kind, 100 + 8 * features.length, box), ...index]);
  return { shp, shx };
}

/** Cuts UTF-8 text to at most `bytes` bytes without splitting a character. */
export function utf8Cut(text: string, bytes: number): Buffer {
  const b = Buffer.from(text, 'utf8');
  if (b.length <= bytes) return b;
  let end = bytes;
  while (end > 0 && (b[end]! & 0xc0) === 0x80) end--;
  return b.subarray(0, end);
}

/** .dbf contents (dBASE III, UTF-8 text; pair it with a .cpg saying UTF-8). */
export function writeDbf(fields: readonly DbfField[], rows: readonly Record<string, DbfValue>[], date = new Date()): Buffer {
  for (const f of fields) if (f.name.length > 10 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(f.name)) throw new Error(`bad dbf field name ${f.name}`);
  const recordLen = 1 + fields.reduce((s, f) => s + f.length, 0);
  const headerLen = 32 + 32 * fields.length + 1;
  const head = Buffer.alloc(headerLen);
  head.writeUInt8(0x03, 0);
  head.writeUInt8(date.getFullYear() - 1900, 1);
  head.writeUInt8(date.getMonth() + 1, 2);
  head.writeUInt8(date.getDate(), 3);
  head.writeUInt32LE(rows.length, 4);
  head.writeUInt16LE(headerLen, 8);
  head.writeUInt16LE(recordLen, 10);
  fields.forEach((f, i) => {
    const at = 32 + 32 * i;
    head.write(f.name, at, 'latin1');
    head.write(f.type, at + 11, 'latin1');
    head.writeUInt8(f.length, at + 16);
    head.writeUInt8(f.decimals ?? 0, at + 17);
  });
  head.writeUInt8(0x0d, headerLen - 1);
  const body = Buffer.alloc(rows.length * recordLen + 1, 0x20);
  rows.forEach((row, r) => {
    let at = r * recordLen + 1;
    for (const f of fields) {
      const v = row[f.name];
      if (f.type === 'N') {
        const text = v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? '' : Number(v).toFixed(f.decimals ?? 0);
        body.write(text.slice(0, f.length).padStart(f.length, ' '), at, 'latin1');
      } else {
        utf8Cut(v === null || v === undefined ? '' : String(v), f.length).copy(body, at);
      }
      at += f.length;
    }
  });
  body.writeUInt8(0x1a, body.length - 1);
  return Buffer.concat([head, body]);
}

/** Every file of one shapefile layer: `<name>.shp/.shx/.dbf/.prj/.cpg`. */
export function shapefile(name: string, kind: ShapeKind, fields: readonly DbfField[], features: readonly ShapeFeature[], prj = PRJ_GDA2020): { name: string; data: Buffer }[] {
  const { shp, shx } = writeShp(kind, features);
  return [
    { name: `${name}.shp`, data: shp },
    { name: `${name}.shx`, data: shx },
    { name: `${name}.dbf`, data: writeDbf(fields, features.map((f) => f.values)) },
    { name: `${name}.prj`, data: Buffer.from(prj, 'latin1') },
    { name: `${name}.cpg`, data: Buffer.from('UTF-8', 'latin1') },
  ];
}
