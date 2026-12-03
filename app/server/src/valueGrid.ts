// Reads the original cell values of a raster map (wind maps) from its value grid file (`<id>.values`, written by
// tools/build_wind_rasters.py; format in tools/wind_rasters.py) without GDAL: the value at a point (the exact
// float32 of the source cell under it, no interpolation) and the average over a polygon (cells whose centre lies
// inside). Headers and recently used blocks are cached; files are only read.
import { open, stat } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import type { MultiPolygon, Polygon } from 'geojson';

const MAGIC = 'WGRID001';
/** About 256 KB each: 128 blocks is 32 MB (a 3D view's tiles re-read the same blocks). */
const BLOCK_CACHE = 128;
/** Largest number of cells averaged in one request (a very large AOI is refused rather than slowing the server). */
export const MAX_AVERAGE_CELLS = 4_000_000;

export interface GridHeader {
  width: number;
  height: number;
  geotransform: [number, number, number, number, number, number];
  nodata: number;
  block: number;
  blocksX: number;
  blocksY: number;
  name?: string;
  measure?: string;
  units?: string | null;
  source?: string;
}

export interface OpenGrid {
  path: string;
  mtimeMs: number;
  header: GridHeader;
  /** Offset and length of each block (0 length = all no-data). */
  index: Uint32Array;
  blocks: Map<number, Float32Array | null>;
}

const grids = new Map<string, Promise<OpenGrid>>();

async function readAt(path: string, offset: number, length: number): Promise<Buffer> {
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, offset);
    if (bytesRead !== length) throw new Error('value grid file is shorter than its index says');
    return buf;
  } finally {
    await fh.close();
  }
}

async function load(path: string, mtimeMs: number): Promise<OpenGrid> {
  const start = await readAt(path, 0, 12);
  if (start.toString('latin1', 0, 8) !== MAGIC) throw new Error('not a value grid file');
  const hl = start.readUInt32LE(8);
  const header = JSON.parse((await readAt(path, 12, hl)).toString('utf8')) as GridHeader;
  const n = header.blocksX * header.blocksY;
  const raw = await readAt(path, 12 + hl, 8 * n);
  const index = new Uint32Array(2 * n);
  for (let i = 0; i < 2 * n; i++) index[i] = raw.readUInt32LE(4 * i);
  return { path, mtimeMs, header, index, blocks: new Map() };
}

/** The grid of a file (cached until the file changes). */
export async function openGrid(path: string): Promise<OpenGrid> {
  const { mtimeMs } = await stat(path);
  const cached = grids.get(path);
  if (cached) {
    const g = await cached.catch(() => null);
    if (g && g.mtimeMs === mtimeMs) return g;
  }
  const p = load(path, mtimeMs);
  grids.set(path, p);
  p.catch(() => grids.delete(path));
  return p;
}

function unshuffle(data: Buffer): Float32Array {
  const n = data.length / 4;
  const out = new Uint8Array(data.length);
  for (let i = 0; i < 4; i++) for (let j = 0; j < n; j++) out[4 * j + i] = data[i * n + j]!;
  return new Float32Array(out.buffer);
}

async function block(g: OpenGrid, bi: number): Promise<Float32Array | null> {
  if (g.blocks.has(bi)) {
    const b = g.blocks.get(bi)!;
    g.blocks.delete(bi);
    g.blocks.set(bi, b);
    return b;
  }
  const off = g.index[2 * bi]!;
  const len = g.index[2 * bi + 1]!;
  const cells = len === 0 ? null : unshuffle(inflateSync(await readAt(g.path, off, len)));
  g.blocks.set(bi, cells);
  if (g.blocks.size > BLOCK_CACHE) g.blocks.delete(g.blocks.keys().next().value!);
  return cells;
}

const isValue = (v: number, nodata: number): boolean => Number.isFinite(v) && v !== nodata && Math.fround(v) !== Math.fround(nodata);

/** The source value of the cell under a point, or null (no data there, or outside the map). */
export async function valueAt(g: OpenGrid, lon: number, lat: number): Promise<number | null> {
  const [x0, dx, , y0, , dy] = g.header.geotransform;
  const col = Math.floor((lon - x0) / dx);
  const row = Math.floor((lat - y0) / dy);
  if (col < 0 || row < 0 || col >= g.header.width || row >= g.header.height) return null;
  const b = g.header.block;
  const cells = await block(g, Math.floor(row / b) * g.header.blocksX + Math.floor(col / b));
  if (!cells) return null;
  const v = cells[(row % b) * b + (col % b)]!;
  return isValue(v, g.header.nodata) ? v : null;
}

/**
 * The source values under many points at once (`points` = lon, lat, lon, lat, ...; NaN where there is no value):
 * the same answers as `valueAt`, but each block is read once and the lookups run without waiting in between.
 */
export async function valuesAt(g: OpenGrid, points: Float64Array): Promise<Float32Array> {
  const [x0, dx, , y0, , dy] = g.header.geotransform;
  const { width, height, block: b, blocksX, nodata } = g.header;
  const n = points.length / 2;
  const at = new Int32Array(n).fill(-1);
  const wanted = new Set<number>();
  for (let i = 0; i < n; i++) {
    const col = Math.floor((points[2 * i]! - x0) / dx);
    const row = Math.floor((points[2 * i + 1]! - y0) / dy);
    if (col < 0 || row < 0 || col >= width || row >= height) continue;
    at[i] = row * width + col;
    wanted.add(Math.floor(row / b) * blocksX + Math.floor(col / b));
  }
  const blocks = new Map<number, Float32Array | null>();
  for (const bi of [...wanted].sort((p, q) => p - q)) blocks.set(bi, await block(g, bi));
  const out = new Float32Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const cell = at[i]!;
    if (cell < 0) continue;
    const row = Math.floor(cell / width);
    const col = cell - row * width;
    const cells = blocks.get(Math.floor(row / b) * blocksX + Math.floor(col / b));
    if (!cells) continue;
    const v = cells[(row % b) * b + (col % b)]!;
    if (isValue(v, nodata)) out[i] = v;
  }
  return out;
}

type Ring = number[][];
const polygonsOf = (g: Polygon | MultiPolygon): Ring[][] => (g.type === 'Polygon' ? [g.coordinates as Ring[]] : (g.coordinates as Ring[][]));

export interface GridAverage {
  mean: number;
  min: number;
  max: number;
  /** Cells with a value whose centre lies inside. */
  cells: number;
}

/**
 * The columns whose cell centre lies inside the polygons on one row (centre latitude `y`): where the rings' edges cross
 * the row, then the columns between each pair of crossings ([first, last] pairs). The same even-odd answer as testing each centre against every edge
 * (a centre exactly on a west edge counts), without testing every cell against every edge: that took 161 s on an AOI
 * with 31,000 outline points and stopped the whole app meanwhile (26 Nov 2026).
 */
function rowSpans(polys: Ring[][], y: number, x0: number, dx: number, c0: number, c1: number, xs: number[]): number[] {
  xs.length = 0;
  for (const rings of polys)
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const yi = ring[i]![1]!;
        const yj = ring[j]![1]!;
        if (yi > y !== yj > y) {
          const xi = ring[i]![0]!;
          xs.push(((ring[j]![0]! - xi) * (y - yi)) / (yj - yi) + xi);
        }
      }
  xs.sort((p, q) => p - q);
  const spans: number[] = [];
  for (let k = 0; k + 1 < xs.length; k += 2) {
    let from = Math.max(c0, Math.ceil((xs[k]! - x0) / dx - 0.5));
    let to = Math.min(c1, Math.ceil((xs[k + 1]! - x0) / dx - 0.5) - 1);
    // Rounding at the ends: keep exactly the centres with xs[k] <= x < xs[k + 1].
    while (from <= to && x0 + (from + 0.5) * dx < xs[k]!) from++;
    while (from - 1 >= c0 && x0 + (from - 0.5) * dx >= xs[k]! && x0 + (from - 0.5) * dx < xs[k + 1]!) from--;
    while (to >= from && x0 + (to + 0.5) * dx >= xs[k + 1]!) to--;
    while (to + 1 <= c1 && x0 + (to + 1.5) * dx < xs[k + 1]! && x0 + (to + 1.5) * dx >= xs[k]!) to++;
    if (from <= to) spans.push(from, to);
  }
  return spans;
}

/** Average of the cells whose centre lies inside the polygon (null when none has a value). */
export async function averageIn(g: OpenGrid, geometry: Polygon | MultiPolygon): Promise<GridAverage | null> {
  const polys = polygonsOf(geometry);
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const rings of polys)
    for (const p of rings[0] ?? []) {
      w = Math.min(w, p[0]!);
      e = Math.max(e, p[0]!);
      s = Math.min(s, p[1]!);
      n = Math.max(n, p[1]!);
    }
  if (!Number.isFinite(w)) return null;
  const { geotransform: [x0, dx, , y0, , dy], width, height, block: b, blocksX, nodata } = g.header;
  const c0 = Math.max(0, Math.floor((w - x0) / dx));
  const c1 = Math.min(width - 1, Math.floor((e - x0) / dx));
  const r0 = Math.max(0, Math.floor((n - y0) / dy));
  const r1 = Math.min(height - 1, Math.floor((s - y0) / dy));
  if (c1 < c0 || r1 < r0) return null;
  if ((c1 - c0 + 1) * (r1 - r0 + 1) > MAX_AVERAGE_CELLS) throw new Error('area too large');
  const xs: number[] = [];
  const spans: number[][] = [];
  for (let row = r0; row <= r1; row++) spans.push(rowSpans(polys, y0 + (row + 0.5) * dy, x0, dx, c0, c1, xs));
  let sum = 0;
  let count = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let br = Math.floor(r0 / b); br <= Math.floor(r1 / b); br++)
    for (let bc = Math.floor(c0 / b); bc <= Math.floor(c1 / b); bc++) {
      const bFrom = bc * b;
      const bTo = bc * b + b - 1;
      let any = false;
      for (let row = Math.max(r0, br * b); row <= Math.min(r1, br * b + b - 1) && !any; row++) {
        const sp = spans[row - r0]!;
        for (let k = 0; k < sp.length; k += 2) if (sp[k]! <= bTo && sp[k + 1]! >= bFrom) any = true;
      }
      if (!any) continue;
      const cells = await block(g, br * blocksX + bc);
      if (!cells) continue;
      for (let row = Math.max(r0, br * b); row <= Math.min(r1, br * b + b - 1); row++) {
        const sp = spans[row - r0]!;
        for (let k = 0; k < sp.length; k += 2)
          for (let col = Math.max(sp[k]!, bFrom); col <= Math.min(sp[k + 1]!, bTo); col++) {
            const v = cells[(row - br * b) * b + (col - bFrom)]!;
            if (!isValue(v, nodata)) continue;
            sum += v;
            count++;
            if (v < min) min = v;
            if (v > max) max = v;
          }
      }
    }
  return count ? { mean: sum / count, min, max, cells: count } : null;
}
