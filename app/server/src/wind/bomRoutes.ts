// 150 m wind roses from a LOCAL statewide file (Bureau of Meteorology BARRA-R2; owner approved the download,
// 21 Nov 2026; built by tools/download_barra_wind.ts --build into `windRosesPath`, default <data>/index/wind-roses.json).
//   POST /api/aois/:id/variations/:vid/wind/bom { replace?: boolean }
//     The rose of the grid square (about 12 km) NEAREST the AOI's saved sample point, else a point well inside the AOI,
//     saved as `settings.wind.rose` in a new version labelled "Wind rose (Bureau of Meteorology)". A direction set by
//     hand is kept; otherwise the direction becomes the rose's top sector (a tie keeps the direction). An AOI that
//     already holds a rose from another source keeps it unless `replace` is true (409 "has-rose"). A point outside the
//     grid: 422. No outside request anywhere here. Preliminary prospecting information only.
// Other states' roses (tools/download_barra_wind.ts --state <s> --build) sit beside that file as
// wind-roses-<state>.json; the first grid (Victoria's file first, then the others by name) holding the point is used.
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { normaliseWind } from '@webgis/geometry/turbines';
import { dominantFrom, type WindRose } from '@webgis/geometry/wind';
import type { MultiPolygon, Polygon } from '@webgis/geometry/dwellings';
import type { AoiStore } from '../aoiStore.ts';
import { ApiError, checkId } from '../errors.ts';
import type { LayoutSaver } from '../layoutSaving.ts';
import { atlasPoint } from './atlasRoutes.ts';

export const BOM_LABEL = 'Wind rose (Bureau of Meteorology)';

export interface RoseProduct {
  source: 'bom';
  sourceName: string;
  licence?: string;
  heightM: number;
  period: string;
  months?: number;
  hours?: number;
  builtAt: string;
  sectorsDeg: number[];
  grid: { cols: number; rows: number; lons: number[]; lats: number[] };
  freq: number[][];
  power?: number[][];
  meanSpeed?: number[];
}

/** The file's contents when it has the expected shape, else null. */
export function checkProduct(raw: unknown): RoseProduct | null {
  const p = raw as Partial<RoseProduct> | null;
  if (!p || typeof p !== 'object' || p.source !== 'bom' || !p.grid || !Array.isArray(p.sectorsDeg) || !Array.isArray(p.freq)) return null;
  const { cols, rows, lons, lats } = p.grid;
  if (!Array.isArray(lons) || !Array.isArray(lats) || lons.length !== cols || lats.length !== rows || cols < 1 || rows < 1) return null;
  if (p.freq.length !== cols * rows) return null;
  if (typeof p.heightM !== 'number' || typeof p.period !== 'string' || typeof p.builtAt !== 'string') return null;
  return p as RoseProduct;
}

/** Index of the grid square whose centre is nearest (lon, lat), or null when the point is beyond the grid's outer squares. */
export function nearestSquare(g: RoseProduct['grid'], lon: number, lat: number): { index: number; lon: number; lat: number } | null {
  const nearest = (a: number[], v: number): number | null => {
    const step = a.length > 1 ? Math.abs(a[1]! - a[0]!) : 1;
    const lo = Math.min(a[0]!, a.at(-1)!) - step / 2;
    const hi = Math.max(a[0]!, a.at(-1)!) + step / 2;
    if (v < lo || v > hi) return null;
    let best = 0;
    for (let i = 1; i < a.length; i++) if (Math.abs(a[i]! - v) < Math.abs(a[best]! - v)) best = i;
    return best;
  };
  const c = nearest(g.lons, lon);
  const r = nearest(g.lats, lat);
  if (c === null || r === null) return null;
  return { index: r * g.cols + c, lon: g.lons[c]!, lat: g.lats[r]! };
}

/** The saved rose for one square (the sample point is where the AOI asked, not the square's centre). */
export function roseOf(p: RoseProduct, index: number, samplePoint: [number, number]): WindRose | null {
  const pct = p.freq[index];
  if (!Array.isArray(pct) || pct.length !== p.sectorsDeg.length || !pct.some((v) => v > 0)) return null;
  return {
    kind: 'frequency',
    source: 'bom',
    sourceName: p.sourceName,
    heightM: p.heightM,
    period: p.period,
    samplePoint,
    capturedAt: p.builtAt,
    sectors: p.sectorsDeg.map((deg, i) => ({ deg, pct: pct[i]! })),
  };
}

/** The file, read once and again only when it changes. */
export class WindRoses {
  private cache: { mtimeMs: number; product: RoseProduct | null } | null = null;
  readonly path: string;
  constructor(path: string) {
    this.path = path;
  }
  available(): boolean {
    return !!this.path && existsSync(this.path);
  }
  async product(): Promise<RoseProduct | null> {
    if (!this.available()) return null;
    try {
      const { mtimeMs } = await stat(this.path);
      if (this.cache?.mtimeMs === mtimeMs) return this.cache.product;
      const product = checkProduct(JSON.parse(await readFile(this.path, 'utf8')));
      this.cache = { mtimeMs, product };
      return product;
    } catch {
      return null;
    }
  }
}

const shared = new Map<string, WindRoses>();
/** One reader per file for the whole server (the capability and the route share it). */
export const windRosesAt = (path: string): WindRoses => {
  let r = shared.get(path);
  if (!r) shared.set(path, (r = new WindRoses(path)));
  return r;
};

/** The other states' roses files beside the main one (wind-roses-<state>.json), by name. */
export function stateRoseFiles(path: string): string[] {
  if (!path) return [];
  try {
    return readdirSync(dirname(path))
      .filter((f) => /^wind-roses-[a-z]+\.json$/.test(f) && f !== basename(path))
      .sort()
      .map((f) => join(dirname(path), f));
  } catch {
    return [];
  }
}
/** Every roses product on this computer: the main file first, then the other states' files. */
export async function roseProducts(path: string): Promise<RoseProduct[]> {
  const out: RoseProduct[] = [];
  for (const p of [path, ...stateRoseFiles(path)]) {
    const product = await windRosesAt(p).product();
    if (product) out.push(product);
  }
  return out;
}
/** The rose of the square nearest a point in the first grid holding it (a grid whose square there has no data is passed over). */
export function roseFrom(products: RoseProduct[], point: [number, number]): { rose: WindRose; square: { lon: number; lat: number } } | 'outside' | 'no-data' {
  let inside = false;
  for (const p of products) {
    const square = nearestSquare(p.grid, point[0], point[1]);
    if (!square) continue;
    inside = true;
    const rose = roseOf(p, square.index, point);
    if (rose) return { rose, square: { lon: square.lon, lat: square.lat } };
  }
  return inside ? 'no-data' : 'outside';
}

/** The file the config names, else <data>/index/wind-roses.json beside the land index. */
export const windRosesPath = (config: { windRosesPath?: string; landIndexPath: string }): string => config.windRosesPath || join(dirname(config.landIndexPath), 'wind-roses.json');

export function registerBomRoutes(app: FastifyInstance, deps: { roses: WindRoses; store: AoiStore; saver: LayoutSaver }): void {
  app.post<{ Params: { id: string; vid: string }; Body: { replace?: unknown } | undefined }>('/api/aois/:id/variations/:vid/wind/bom', async (req) => {
    const id = checkId(req.params.id, 'AOI');
    const vid = checkId(req.params.vid, 'variation');
    const products = await roseProducts(deps.roses.path);
    if (!products.length) throw new ApiError(503, 'no-wind-roses', 'The Bureau of Meteorology wind roses are not on this computer (windRosesPath in webgis.config.json).');
    const version = (await deps.store.version(id, vid, 'latest')) as unknown as { derived?: { boundary?: Polygon | MultiPolygon }; settings?: { wind?: unknown } };
    const wind = normaliseWind(version.settings?.wind);
    if (wind.rose && wind.rose.source !== 'bom' && req.body?.replace !== true)
      throw new ApiError(409, 'has-rose', `This AOI already has a wind rose (${wind.rose.sourceName}); it is kept unless you choose to switch.`);
    const point = atlasPoint(version.derived?.boundary, wind.rose?.samplePoint ?? null);
    if (!point) throw new ApiError(422, 'no-boundary', 'This AOI has no outline yet, so there is no point to take the wind rose for.');
    const found = roseFrom(products, point);
    if (found === 'outside') throw new ApiError(422, 'outside-grid', 'This AOI is outside the areas the Bureau of Meteorology wind roses on this computer cover, so no rose was saved.');
    if (found === 'no-data') throw new ApiError(422, 'no-rose-here', 'The wind roses have no data for the square nearest this AOI (for example over the sea), so no rose was saved.');
    const { rose, square } = found;
    const top = dominantFrom(rose.sectors);
    const next = wind.source === 'manual' ? { fromDeg: wind.fromDeg, source: 'manual', rose } : { fromDeg: top ?? wind.fromDeg, source: top === null ? wind.source : 'bom', rose };
    const saved = await deps.saver.saveWind(id, vid, next, BOM_LABEL);
    return { ...saved, rose, dominant: top, kept: wind.source === 'manual', square };
  });
}
