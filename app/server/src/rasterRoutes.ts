// Original cell values of raster maps that have a value grid (catalogue `values`, e.g. the wind maps):
//   GET  /api/raster-values/:layerId?lon=&lat=   -> { layerId, value | null, measure, units }
//   POST /api/raster-values/:layerId/average { geometry: Polygon | MultiPolygon } -> { layerId, mean, min, max, cells } | { layerId, mean: null }
// Values come from `<tilesDir>/<values.file>` (valueGrid.ts); nothing is written. `?state=nsw` reads that state's
// catalogue and tiles folder (states.ts), as /api/catalog does; no state or vic: Victoria's.
import { basename, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { MultiPolygon, Polygon } from 'geojson';
import { readCatalog } from './catalog.ts';
import type { Config } from './config.ts';
import { ApiError, ID_PATTERN, badRequest, notFound } from './errors.ts';
import { isLocalRequest } from './privateStates.ts';
import { stateFiles, stateParam } from './states.ts';
import { averageIn, openGrid, valueAt } from './valueGrid.ts';

interface ValuesInfo {
  file: string;
  measure?: string;
  units?: string;
}

async function gridFor(config: Config, layerId: string, state: string | null, local: boolean): Promise<{ path: string; info: ValuesInfo }> {
  if (!ID_PATTERN.test(layerId)) throw badRequest('That layer id is not valid.');
  const files = await stateFiles(config, state, local);
  type Entry = { id?: string; values?: ValuesInfo; source?: { base?: string } };
  const find = async (catalogPath: string, tilesDir: string): Promise<Entry | undefined> =>
    ((await readCatalog(catalogPath, tilesDir, config.tilesDir)).layers as Entry[] | undefined)?.find((l) => l.id === layerId);
  let layer = await find(files.catalogPath, files.tilesDir);
  let dir = layer?.source?.base === 'vic' ? config.tilesDir : files.tilesDir;
  if (!layer && files.withVictoria) {
    // A private state also shows every Victorian layer (app.ts withVictoria): their values are Victoria's.
    layer = await find(config.catalogPath, config.tilesDir);
    dir = config.tilesDir;
  }
  if (!layer?.values?.file) throw notFound('That map has no readable values.');
  return { path: join(dir, basename(layer.values.file)), info: layer.values };
}

const coordOk = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

function checkGeometry(g: unknown): Polygon | MultiPolygon {
  const bad = (): never => {
    throw badRequest('“geometry” must be a Polygon or MultiPolygon in longitude / latitude.');
  };
  if (typeof g !== 'object' || g === null) return bad();
  const { type, coordinates } = g as { type?: unknown; coordinates?: unknown };
  const ring = (r: unknown): boolean => Array.isArray(r) && r.length >= 4 && r.every((p) => Array.isArray(p) && coordOk(p[0], -180, 180) && coordOk(p[1], -90, 90));
  const poly = (p: unknown): boolean => Array.isArray(p) && p.length >= 1 && p.every(ring);
  if (type === 'Polygon' && poly(coordinates)) return g as Polygon;
  if (type === 'MultiPolygon' && Array.isArray(coordinates) && coordinates.length >= 1 && coordinates.every(poly)) return g as MultiPolygon;
  return bad();
}

async function opened(path: string) {
  try {
    return await openGrid(path);
  } catch {
    throw new ApiError(503, 'no-values', 'The values of this map are not available on this computer (its value file is missing or unreadable).');
  }
}

export function registerRasterRoutes(app: FastifyInstance, config: Config): void {
  app.get<{ Params: { layerId: string }; Querystring: { lon?: string; lat?: string; state?: string } }>('/api/raster-values/:layerId', async (req) => {
    const lon = Number(req.query.lon);
    const lat = Number(req.query.lat);
    if (!coordOk(lon, -180, 180) || !coordOk(lat, -90, 90)) throw badRequest('“lon” and “lat” must be numbers.');
    const { path, info } = await gridFor(config, req.params.layerId, stateParam(req.query), isLocalRequest(req));
    const g = await opened(path);
    return { layerId: req.params.layerId, value: await valueAt(g, lon, lat), measure: info.measure ?? null, units: info.units ?? null };
  });

  app.post<{ Params: { layerId: string }; Querystring: { state?: string }; Body: { geometry?: unknown } }>('/api/raster-values/:layerId/average', async (req) => {
    const geometry = checkGeometry(req.body?.geometry);
    const { path, info } = await gridFor(config, req.params.layerId, stateParam(req.query), isLocalRequest(req));
    const g = await opened(path);
    let avg;
    try {
      avg = await averageIn(g, geometry);
    } catch (error) {
      if ((error as Error).message === 'area too large') throw new ApiError(422, 'too-large', 'That area is too large to average.');
      throw error;
    }
    return { layerId: req.params.layerId, measure: info.measure ?? null, units: info.units ?? null, ...(avg ?? { mean: null }) };
  });
}
