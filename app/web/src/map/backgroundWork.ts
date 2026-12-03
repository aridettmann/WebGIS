// Pure parts of the background work done after the map settles (legend presence and per-feature
// colours), kept cheap and bounded so it can never freeze the page (docs/dev/performance.md):
// - it reads the loaded tiles once per layer (querySourceFeatures, about 5x cheaper than querying
//   everything rendered in view), and checks the shape against the view only for values not seen yet;
// - it is skipped when nothing it depends on changed (a hover outline reloads tiles but changes nothing);
// - it runs one layer per task and stops as soon as the map moves (see MapController).
import type { Geometry, Position } from 'geojson';
import type { CategoryValue } from '../catalog/types';
import { boundsIntersect, type Bounds } from '../legend/legend';
import { communityKey } from '../legend/communities';

/**
 * Shapes checked against the view per layer: at most this many, and for at most this long
 * (big polygons are slow to read). Values found after that count as present.
 */
export const MAX_SHAPE_CHECKS = 1000;
export const MAX_SHAPE_MS = 10;

export interface ShapeBudget {
  checks: number;
  /** Time limit in ms, measured with `now`. */
  ms: number;
  now?: () => number;
}

export interface FeatureLike {
  properties: Record<string, unknown>;
  /** Read only when needed: MapLibre builds it on first access. */
  readonly geometry: Geometry;
}

function extend(box: Bounds, p: Position): void {
  const [x, y] = p as [number, number];
  if (x < box[0]) box[0] = x;
  if (y < box[1]) box[1] = y;
  if (x > box[2]) box[2] = x;
  if (y > box[3]) box[3] = y;
}

/** Bounding box of a GeoJSON geometry, or null when it has no coordinates. */
export function geometryBounds(geometry: Geometry | null | undefined): Bounds | null {
  if (!geometry) return null;
  const box: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (g: Geometry): void => {
    switch (g.type) {
      case 'Point':
        extend(box, g.coordinates);
        break;
      case 'MultiPoint':
      case 'LineString':
        g.coordinates.forEach((p) => extend(box, p));
        break;
      case 'MultiLineString':
      case 'Polygon':
        g.coordinates.forEach((line) => line.forEach((p) => extend(box, p)));
        break;
      case 'MultiPolygon':
        g.coordinates.forEach((poly) => poly.forEach((line) => line.forEach((p) => extend(box, p))));
        break;
      case 'GeometryCollection':
        g.geometries.forEach(walk);
        break;
    }
  };
  walk(geometry);
  return box[0] <= box[2] ? box : null;
}

/**
 * Category values of `features` that are in `view`, added to `seen`. Hidden categories are skipped.
 * A feature's shape is only checked when its value is new, within `budget` (a number of checks and a
 * time limit); once it is used up, new values count as present without a check (slightly generous at the edges).
 */
export function collectValues(
  features: Iterable<FeatureLike>,
  field: string,
  hidden: readonly CategoryValue[],
  view: Bounds,
  seen: Set<CategoryValue>,
  budget: ShapeBudget = { checks: MAX_SHAPE_CHECKS, ms: MAX_SHAPE_MS },
): void {
  const skip = new Set<unknown>(hidden);
  const now = budget.now ?? (() => performance.now());
  const until = now() + budget.ms;
  for (const f of features) {
    const value = (f.properties[field] ?? '') as CategoryValue;
    if (seen.has(value) || skip.has(value)) continue;
    if (budget.checks <= 0) {
      seen.add(value);
      continue;
    }
    budget.checks--;
    // The clock is read every 8 checks: reading it is not free either.
    if (budget.checks % 8 === 0 && now() > until) budget.checks = 0;
    const box = geometryBounds(f.geometry);
    if (!box || boundsIntersect(box, view)) seen.add(value);
  }
}

/** What the background work depends on; equal signatures mean the last result still holds. */
export function workSignature(parts: {
  structure: number;
  view: Bounds;
  zoom: number;
  legend: boolean;
  expanded: readonly string[];
}): string {
  const round = (n: number): string => n.toFixed(5);
  return [parts.structure, ...parts.view.map(round), parts.zoom.toFixed(3), parts.legend ? 1 : 0, parts.expanded.join(',')].join('|');
}

/**
 * Native vegetation communities in view (zoom 10+, where the tiles carry names), each with its distance from the view
 * centre (nearest patch, by its box centre; longitude scaled by the latitude). Bounded like collectValues: shapes
 * are read for at most MAX_SHAPE_CHECKS features / MAX_SHAPE_MS; after that a community not seen yet counts as in
 * view, at the end of its status.
 */
export function communitiesInView(
  features: Iterable<FeatureLike>,
  view: Bounds,
  colorOf: (props: Record<string, unknown>) => string,
  budget: ShapeBudget = { checks: MAX_SHAPE_CHECKS * 3, ms: MAX_SHAPE_MS * 3 },
): CommunityRowLike[] {
  const cx = (view[0] + view[2]) / 2;
  const cy = (view[1] + view[3]) / 2;
  const k = Math.cos((cy * Math.PI) / 180);
  const out = new Map<string, CommunityRowLike>();
  const now = budget.now ?? (() => performance.now());
  const until = now() + budget.ms;
  for (const f of features) {
    const p = f.properties;
    if (!p.evc_name) continue;
    // One row per EVC and bioregion (per EVC and status where the tiles carry no bioregion): legend/communities.ts.
    const key = communityKey(p);
    let d = Infinity;
    if (budget.checks > 0) {
      budget.checks--;
      if (budget.checks % 8 === 0 && now() > until) budget.checks = 0;
      const box = geometryBounds(f.geometry);
      if (box && !boundsIntersect(box, view)) continue;
      if (box) d = Math.hypot(((box[0] + box[2]) / 2 - cx) * k, (box[1] + box[3]) / 2 - cy);
    } else if (out.has(key)) continue;
    const had = out.get(key);
    if (had && had.d <= d) continue;
    out.set(key, { key, name: String(p.evc_name), evc: String(p.evc ?? ''), bioregion: String(p.bioregion ?? ''), status: String(p.status ?? 'Not applicable'), color: had?.color ?? colorOf(p), d });
  }
  return [...out.values()];
}

/** Same shape as legend/communities.ts CommunityRow (kept here so this file has no UI imports). */
export interface CommunityRowLike {
  key: string;
  name: string;
  evc: string;
  bioregion: string;
  status: string;
  color: string;
  d: number;
}
