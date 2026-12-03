// Ground heights as map tiles for the 3D view (Topography section, owner 24 Nov 2026):
//   GET /api/terrain/dem/:z/:x/:y  -> 256 px PNG, MapLibre "raster-dem" with Mapbox encoding
//     (height = -10000 + (R * 65536 + G * 256 + B) / 10), read on request from `<tilesDir>/ground-elevation.values`
//     (Geoscience Australia's DEM-H 1 second, built by tools/build_terrain.py). Nothing is written to disk: tiles are
//     made from the value grid when asked and the latest few hundred are kept in memory. Below zoom 8 the tiles are
//     flat (the 3D view is for one site; a whole-state tile would read hundreds of blocks). Zoom 12 is the finest
//     made (a pixel is about one 1-second cell); the map enlarges it beyond that. 404 when the file is missing.
//     Zooms 8 and 9 (wide tiles: the far side of a tilted view, hill shading zoomed out) read
//     `ground-elevation-overview.values` (8 x 8 cells averaged, tools/build_terrain_overview.py) when it is there: from
//     the full grid each took 0.5-0.8 s and a tilted view's dozens kept other requests waiting a minute (26 Nov 2026).
//     Ground only: trees and buildings are not in these heights. Preliminary prospecting information only.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.ts';
import { crc32 } from '../export/zip.ts';
import { ELEVATION_FILE } from '../terrainRoutes.ts';
import { openGrid, valuesAt } from '../valueGrid.ts';
import { ApiError, badRequest } from '../errors.ts';

export const DEM_TILE = 256;
export const DEM_MIN_ZOOM = 8;
export const DEM_MAX_ZOOM = 12;
export const OVERVIEW_FILE = 'ground-elevation-overview.values';
/** Up to this zoom the overview is used (a z9 pixel is about 300 m; the overview's cells about 240 m). */
export const OVERVIEW_MAX_ZOOM = 9;
const CACHE = 300;

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** A plain RGB PNG (8 bits a channel, no filtering). */
export function rgbPng(width: number, height: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let r = 0; r < height; r++) {
    raw[r * (width * 3 + 1)] = 0;
    raw.set(rgb.subarray(r * width * 3, (r + 1) * width * 3), r * (width * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Mapbox terrain-RGB for one height (0.1 m steps; below -10,000 m or missing = 0 m). */
export function encodeHeight(h: number, out: Uint8Array, i: number): void {
  const v = Math.max(0, Math.min(16_777_215, Math.round(((Number.isFinite(h) ? h : 0) + 10_000) * 10)));
  out[i] = (v >> 16) & 255;
  out[i + 1] = (v >> 8) & 255;
  out[i + 2] = v & 255;
}

const lonOf = (x: number, z: number): number => (x / 2 ** z) * 360 - 180;
const latOf = (y: number, z: number): number => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

/** The heights of one tile (pixel centres), row by row from the north. */
export async function demTile(path: string, z: number, x: number, y: number): Promise<Buffer> {
  const rgb = new Uint8Array(DEM_TILE * DEM_TILE * 3);
  if (z >= DEM_MIN_ZOOM) {
    const g = await openGrid(path);
    const [gx0, dx, , gy0, , dy] = g.header.geotransform;
    const west = lonOf(x, z);
    const east = lonOf(x + 1, z);
    const north = latOf(y, z);
    const south = latOf(y + 1, z);
    const covers = east > gx0 && west < gx0 + dx * g.header.width && north > gy0 + dy * g.header.height && south < gy0;
    if (covers) {
      const pts = new Float64Array(DEM_TILE * DEM_TILE * 2);
      for (let r = 0; r < DEM_TILE; r++) {
        const lat = latOf(y + (r + 0.5) / DEM_TILE, z);
        for (let c = 0; c < DEM_TILE; c++) {
          pts[2 * (r * DEM_TILE + c)] = lonOf(x + (c + 0.5) / DEM_TILE, z);
          pts[2 * (r * DEM_TILE + c) + 1] = lat;
        }
      }
      const h = await valuesAt(g, pts);
      for (let i = 0; i < h.length; i++) encodeHeight(h[i]!, rgb, i * 3);
    } else for (let i = 0; i < DEM_TILE * DEM_TILE; i++) encodeHeight(0, rgb, i * 3);
  } else for (let i = 0; i < DEM_TILE * DEM_TILE; i++) encodeHeight(0, rgb, i * 3);
  return rgbPng(DEM_TILE, DEM_TILE, rgb);
}

export function registerDemTileRoutes(app: FastifyInstance, config: Config): void {
  const cache = new Map<string, Promise<Buffer>>();
  app.get<{ Params: { z: string; x: string; y: string } }>('/api/terrain/dem/:z/:x/:y', async (req, reply) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y.replace(/\.png$/, ''));
    if (![z, x, y].every(Number.isInteger) || z < 0 || z > DEM_MAX_ZOOM || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) throw badRequest('Not a ground height tile.');
    const full = join(config.tilesDir, ELEVATION_FILE);
    if (!existsSync(full)) throw new ApiError(404, 'no-elevation', 'Ground elevations are not on this computer yet.');
    const overview = join(config.tilesDir, OVERVIEW_FILE);
    const path = z <= OVERVIEW_MAX_ZOOM && existsSync(overview) ? overview : full;
    const key = `${z}/${x}/${y}`;
    let png = cache.get(key);
    if (png) cache.delete(key);
    else {
      png = demTile(path, z, x, y);
      png.catch(() => cache.delete(key));
    }
    cache.set(key, png);
    if (cache.size > CACHE) cache.delete(cache.keys().next().value!);
    reply.header('content-type', 'image/png').header('cache-control', 'max-age=3600');
    return reply.send(await png);
  });
}
