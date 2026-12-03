// Ground elevations for terrain screening (spec 03 "Optional terrain screening"; @webgis/geometry terrain.ts):
//   POST /api/terrain/grid { boundary: Polygon | MultiPolygon (lon/lat) }
//     -> { id, x0, y0, step, cols, rows, z: base64 Float32 (NaN = no data), wind: base64 Float32 | null, source }
//     A square grid in the AOI's MGA zone (`?crs=EPSG:785x`; EPSG:7855 without it, as for every Victorian AOI) over the AOI's box plus 500 m (so every site has its neighbours 250 m away),
//     25 m cells (coarser for a very large AOI), sampled from `<tilesDir>/ground-elevation.values` (built by
//     tools/build_terrain.py from Geoscience Australia's 1-second DEM-H) and the mean 150 m wind speed value grid.
//     503 "no-elevation" when the elevation file is not on this computer. Nothing is written.
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { fromMga, toMga } from '@webgis/geometry/land';
import { workingEpsg } from '@webgis/geometry/crs';
import type { Config } from './config.ts';
import { ApiError, badRequest } from './errors.ts';
import { openGrid, valuesAt, type OpenGrid } from './valueGrid.ts';

export const ELEVATION_FILE = 'ground-elevation.values';
export const WIND_LAYER = 'wind-speed-blended-150m';
const MARGIN_M = 500;
const MIN_STEP = 25;
/** At most this many cells (about 6 MB each way); a larger AOI gets coarser cells. */
export const MAX_TERRAIN_CELLS = 1_500_000;

type Ring = number[][];

function boxOf(boundary: unknown): [number, number, number, number] {
  const bad = (): never => {
    throw badRequest('“boundary” must be a Polygon or MultiPolygon in longitude / latitude.');
  };
  if (typeof boundary !== 'object' || boundary === null) return bad();
  const { type, coordinates } = boundary as { type?: unknown; coordinates?: unknown };
  const polys = type === 'Polygon' ? [coordinates] : type === 'MultiPolygon' ? (coordinates as unknown[]) : bad();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of Array.isArray(polys) ? polys : bad()) {
    if (!Array.isArray(p)) bad();
    for (const ring of p as Ring[]) {
      if (!Array.isArray(ring)) bad();
      for (const pt of ring) {
        const [lon, lat] = Array.isArray(pt) ? pt : bad();
        if (typeof lon !== 'number' || typeof lat !== 'number' || !(lon >= 100 && lon <= 170 && lat >= -50 && lat <= -5)) bad();
        const [x, y] = toMga(lon!, lat!);
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }
  if (!Number.isFinite(minX)) bad();
  return [minX, minY, maxX, maxY];
}

/** The cell size and grid for a box: 25 m, or coarser (whole 25 m steps) to stay within MAX_TERRAIN_CELLS. */
export function terrainGridFor(box: [number, number, number, number]): { x0: number; y0: number; step: number; cols: number; rows: number } {
  const w = box[2] - box[0] + 2 * MARGIN_M;
  const h = box[3] - box[1] + 2 * MARGIN_M;
  let step = MIN_STEP;
  while ((Math.ceil(w / step) + 1) * (Math.ceil(h / step) + 1) > MAX_TERRAIN_CELLS) step += MIN_STEP;
  const x0 = Math.floor((box[0] - MARGIN_M) / step) * step;
  const y0 = Math.floor((box[1] - MARGIN_M) / step) * step;
  return { x0, y0, step, cols: Math.ceil((box[2] + MARGIN_M - x0) / step) + 1, rows: Math.ceil((box[3] + MARGIN_M - y0) / step) + 1 };
}

async function windFile(tilesDir: string, catalogPath: string): Promise<string | null> {
  try {
    const catalog = JSON.parse(await readFile(catalogPath, 'utf8')) as { layers?: { id?: string; values?: { file?: string } }[] };
    const file = catalog.layers?.find((l) => l.id === WIND_LAYER)?.values?.file;
    const path = file ? join(tilesDir, basename(file)) : null;
    return path && existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

/** The lon/lat of every grid point, row by row (lon, lat, lon, lat, ...). */
function gridPoints(grid: ReturnType<typeof terrainGridFor>): Float64Array {
  const pts = new Float64Array(grid.cols * grid.rows * 2);
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      const [lon, lat] = fromMga(grid.x0 + c * grid.step, grid.y0 + r * grid.step);
      pts[2 * (r * grid.cols + c)] = lon;
      pts[2 * (r * grid.cols + c) + 1] = lat;
    }
  }
  return pts;
}

const b64 = (a: Float32Array): string => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');

export interface SampledTerrain {
  id: string;
  x0: number;
  y0: number;
  step: number;
  cols: number;
  rows: number;
  z: Float32Array;
  wind: Float32Array | null;
  source: string;
}

/** The elevations (and wind) around an AOI boundary, or null when the elevation file is not on this computer. */
export async function sampleTerrain(tilesDir: string, catalogPath: string, boundary: unknown): Promise<SampledTerrain | null> {
  const box = boxOf(boundary);
  const elevationPath = join(tilesDir, ELEVATION_FILE);
  if (!existsSync(elevationPath)) return null;
  const grid = terrainGridFor(box);
  let elevation: OpenGrid;
  try {
    elevation = await openGrid(elevationPath);
  } catch {
    return null;
  }
  const pts = gridPoints(grid);
  const z = await valuesAt(elevation, pts);
  const wPath = await windFile(tilesDir, catalogPath);
  let wind: Float32Array | null = null;
  if (wPath) {
    try {
      wind = await valuesAt(await openGrid(wPath), pts);
    } catch {
      wind = null;
    }
  }
  const meta = JSON.parse(await readFile(join(dirname(elevationPath), 'ground-elevation.json'), 'utf8').catch(() => '{}')) as { source?: string };
  return {
    id: `${grid.x0},${grid.y0},${grid.step},${grid.cols},${grid.rows}|${Math.round(elevation.mtimeMs)}|${wPath ? 'w' : '-'}`,
    ...grid,
    z,
    wind,
    source: typeof meta.source === 'string' ? meta.source : 'Ground elevation',
  };
}

/** The last few answers (each 2-7 MB of text), so a repeat for the same grid costs nothing (26 Nov 2026). */
const ANSWERS_KEPT = 4;

export function registerTerrainRoutes(app: FastifyInstance, config: Config): void {
  const kept = new Map<string, string>();
  app.post<{ Body: { boundary?: unknown } }>('/api/terrain/grid', async (req, reply) => {
    const g = terrainGridFor(boxOf(req.body?.boundary));
    const elevationPath = join(config.tilesDir, ELEVATION_FILE);
    const mtime = existsSync(elevationPath) ? (await stat(elevationPath)).mtimeMs : 0;
    const key = `${workingEpsg()}:${g.x0},${g.y0},${g.step},${g.cols},${g.rows}|${mtime}`;
    let body = kept.get(key);
    if (body) kept.delete(key);
    else {
      const t = await sampleTerrain(config.tilesDir, config.catalogPath, req.body?.boundary);
      if (!t) throw new ApiError(503, 'no-elevation', 'Ground elevations are not on this computer yet (tools/download_dem.mjs, then python tools/build_terrain.py).');
      body = JSON.stringify({ ...t, z: b64(t.z), wind: t.wind ? b64(t.wind) : null });
    }
    kept.set(key, body);
    if (kept.size > ANSWERS_KEPT) kept.delete(kept.keys().next().value!);
    return reply.type('application/json').send(body);
  });
}
