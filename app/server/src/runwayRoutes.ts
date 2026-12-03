// Runways near an AOI for the Airports section's runway choices (geometry: @webgis/geometry/runways):
//   GET /api/runways?bbox=w,s,e,n
//     -> { runways: [{ id, name, ends: [[lon,lat],[lon,lat]] | null, lengthM, elevM: [a, b], suggestion, airport }],
//          elevation: boolean }
// Runway lines come from the `airport-runways` reference layer (Vicmap runway centrelines, read like the other
// reference layers: local copy, else its source GeoPackage); each gets a direction when its line is straight
// (runwayAxis), the ground elevation at both ends (`<tilesDir>/ground-elevation.values`, null without it) and a size
// suggested from the nearest airport point within 3 km (its Vicmap `hierarchy`). Nothing is written.
// Preliminary prospecting information only.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { joinRunwayPieces, runwayAxis, runwayId, suggestOption, type PresetOption } from '@webgis/geometry/runways';
import { toMga } from '@webgis/geometry/land';
import type { Config } from './config.ts';
import { ApiError } from './errors.ts';
import { parseBox } from './referenceRoutes.ts';
import type { ReferenceSources } from './referenceSources.ts';
import { ELEVATION_FILE } from './terrainRoutes.ts';
import { openGrid, valueAt, type OpenGrid } from './valueGrid.ts';

export const RUNWAY_LAYER = 'airport-runways';
const AIRPORT_LAYER = 'airports';
/** An airport point this close to a runway's middle names it and suggests its size. */
const AIRPORT_NEAR_M = 3000;

export interface RunwayRow {
  id: string;
  name: string;
  ends: [[number, number], [number, number]] | null;
  lengthM: number;
  elevM: [number | null, number | null];
  suggestion: PresetOption | null;
  /** The airport point it was matched with (name and Vicmap hierarchy), if any. */
  airport: { name: string; hierarchy: number | null } | null;
  /** The runway lines it was joined from (pieces of one runway: joinRunwayPieces). */
  pieces?: string[];
}

type Pos = number[];
function linesOf(g: { type: string; coordinates?: unknown }): Pos[][] {
  if (g.type === 'LineString') return [g.coordinates as Pos[]];
  if (g.type === 'MultiLineString') return g.coordinates as Pos[][];
  return [];
}

export async function runwaysIn(references: ReferenceSources, box: [number, number, number, number], elevation: OpenGrid | null): Promise<RunwayRow[]> {
  if (!references.has(RUNWAY_LAYER)) throw new ApiError(503, 'no-runways', 'The runway lines are not on this computer.');
  const lines = references.inBox(RUNWAY_LAYER, box);
  let airports: { x: number; y: number; name: string; hierarchy: number | null }[] = [];
  try {
    const pad = 0.05;
    airports = references
      .inBox(AIRPORT_LAYER, [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad])
      .filter((f) => f.g.type === 'Point')
      .map((f) => {
        const [lon, lat] = (f.g as { coordinates: number[] }).coordinates;
        const [x, y] = toMga(lon!, lat!);
        const h = Number(f.a.hierarchy);
        return { x, y, name: String(f.a.name ?? '').trim(), hierarchy: Number.isFinite(h) ? h : null };
      });
  } catch {
    airports = []; // without airport points: no names or suggestions from them
  }
  const out: RunwayRow[] = [];
  const seen = new Set<string>();
  for (const f of lines) {
    for (const coords of linesOf(f.g)) {
      if (coords.length < 2) continue;
      const axis = runwayAxis(coords);
      const a = coords[0]!;
      const b = coords[coords.length - 1]!;
      const id = runwayId([a[0]!, a[1]!], [b[0]!, b[1]!]);
      if (seen.has(id)) continue;
      seen.add(id);
      const [ax, ay] = toMga(a[0]!, a[1]!);
      const [bx, by] = toMga(b[0]!, b[1]!);
      const mx = (ax + bx) / 2;
      const my = (ay + by) / 2;
      let near: (typeof airports)[number] | null = null;
      let best = AIRPORT_NEAR_M;
      for (const p of airports) {
        const d = Math.hypot(p.x - mx, p.y - my);
        if (d <= best) {
          best = d;
          near = p;
        }
      }
      const lengthM = Math.round(Math.hypot(bx - ax, by - ay));
      const own = String(f.a.name ?? '').trim();
      const name = own || near?.name || 'Unnamed runway';
      const elev = async (p: Pos): Promise<number | null> => {
        if (!elevation) return null;
        const v = await valueAt(elevation, p[0]!, p[1]!);
        return v === null ? null : Math.round(v * 10) / 10;
      };
      out.push({
        id,
        name,
        ends: axis ? axis.ends : null,
        lengthM,
        elevM: axis ? [await elev(axis.ends[0]), await elev(axis.ends[1])] : [null, null],
        suggestion: axis ? suggestOption(near?.hierarchy ?? null, lengthM) : null,
        airport: near ? { name: near.name, hierarchy: near.hierarchy } : null,
      });
    }
  }
  // Pieces of one runway become one (the size suggestion from the whole length).
  return joinRunwayPieces(out)
    .map((r) => (r.pieces ? { ...r, suggestion: suggestOption(r.airport?.hierarchy ?? null, r.lengthM) } : r))
    .sort((p, q) => (p.id < q.id ? -1 : 1));
}

export function registerRunwayRoutes(app: FastifyInstance, config: Config, references: ReferenceSources): void {
  app.get<{ Querystring: { bbox?: string } }>('/api/runways', async (req) => {
    const box = parseBox(req.query.bbox);
    const path = join(config.tilesDir, ELEVATION_FILE);
    const g = existsSync(path) ? await openGrid(path).catch(() => null) : null;
    return { runways: await runwaysIn(references, box, g), elevation: g !== null };
  });
}
