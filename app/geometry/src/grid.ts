// Grid (docs/spec/05-section-rethink.md "Grid", spec 03 "Grid"): proposed substations and connection routes stored
// per version, the reader for them, and the distances the section's headline and route cards need. Pure; proj4 only
// (through dwellings.ts). Distances are worked out in EPSG:7855. Preliminary prospecting information only.
import { toMga, type MultiPolygon, type Polygon } from './dwellings.ts';
import { normaliseLayout, type SubstationLayout } from './substationLayout.ts';

export interface ProposedSubstation {
  id: string;
  name: string;
  lon: number;
  lat: number;
  /** Optional collector substation layout (substationLayout.ts); older saves have none. */
  layout?: SubstationLayout;
  by?: string;
  at?: string;
}

export interface ConnectionRoute {
  id: string;
  name: string;
  /** lon/lat corners, at least two. */
  coordinates: [number, number][];
  by?: string;
  at?: string;
}

export interface GridSettings {
  /** Houses within this distance of a route are counted on its card (metres). */
  routeM: number;
}

export const DEFAULT_GRID: GridSettings = { routeM: 100 };
export const MAX_SUBSTATIONS = 100;
export const MAX_ROUTES = 100;
export const MAX_ROUTE_POINTS = 2000;
export const MAX_NAME = 80;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const okLon = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 140 && v <= 151;
const okLat = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -40 && v <= -33;
const name = (v: unknown, fallback: string): string => (typeof v === 'string' && v.trim() ? v.trim().slice(0, MAX_NAME) : fallback);

export function normaliseSubstations(raw: unknown): ProposedSubstation[] {
  if (!Array.isArray(raw)) return [];
  const out: ProposedSubstation[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!isObj(r) || typeof r.id !== 'string' || seen.has(r.id) || !okLon(r.lon) || !okLat(r.lat)) continue;
    seen.add(r.id);
    const s: ProposedSubstation = { id: r.id, name: name(r.name, 'Substation'), lon: r.lon, lat: r.lat };
    const layout = normaliseLayout(r.layout);
    if (layout) s.layout = layout;
    if (typeof r.by === 'string') s.by = r.by;
    if (typeof r.at === 'string') s.at = r.at;
    out.push(s);
  }
  return out;
}

export function normaliseRoutes(raw: unknown): ConnectionRoute[] {
  if (!Array.isArray(raw)) return [];
  const out: ConnectionRoute[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!isObj(r) || typeof r.id !== 'string' || seen.has(r.id) || !Array.isArray(r.coordinates)) continue;
    const coords = r.coordinates.filter((p): p is [number, number] => Array.isArray(p) && okLon(p[0]) && okLat(p[1])).map((p) => [p[0], p[1]] as [number, number]);
    if (coords.length < 2 || coords.length !== r.coordinates.length) continue;
    seen.add(r.id);
    const route: ConnectionRoute = { id: r.id, name: name(r.name, 'Connection route'), coordinates: coords };
    if (typeof r.by === 'string') route.by = r.by;
    if (typeof r.at === 'string') route.at = r.at;
    out.push(route);
  }
  return out;
}

export function normaliseGridSettings(raw: unknown): GridSettings {
  const r = isObj(raw) ? raw : {};
  const m = typeof r.routeM === 'number' && Number.isFinite(r.routeM) && r.routeM >= 0 && r.routeM <= 5000 ? r.routeM : DEFAULT_GRID.routeM;
  return { routeM: m };
}

/** "Substation 3": the first free number. */
export function nextSubstationName(existing: readonly { name: string }[], word = 'Substation'): string {
  const used = new Set(existing.map((s) => s.name));
  for (let i = 1; ; i++) if (!used.has(`${word} ${i}`)) return `${word} ${i}`;
}

/** Length of a line in kilometres (EPSG:7855). */
export function routeLengthKm(coords: readonly [number, number][]): number {
  let m = 0;
  for (let i = 1; i < coords.length; i++) {
    const [ax, ay] = toMga(coords[i - 1]![0], coords[i - 1]![1]);
    const [bx, by] = toMga(coords[i]![0], coords[i]![1]);
    m += Math.hypot(bx - ax, by - ay);
  }
  return m / 1000;
}

// ---------------------------------------------------------------------------------------------
// Distances from the AOI boundary.
// ---------------------------------------------------------------------------------------------
type XY = [number, number];
type Seg = [XY, XY];

function segmentsOf(rings: readonly (readonly number[][])[]): Seg[] {
  const out: Seg[] = [];
  for (const ring of rings) for (let i = 1; i < ring.length; i++) out.push([toMga(ring[i - 1]![0]!, ring[i - 1]![1]!), toMga(ring[i]![0]!, ring[i]![1]!)]);
  return out;
}

function ringsOf(g: Polygon | MultiPolygon): number[][][] {
  return g.type === 'Polygon' ? (g.coordinates as number[][][]) : (g.coordinates as number[][][][]).flat();
}

function pointSeg2(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  const x = a[0] + t * dx - p[0];
  const y = a[1] + t * dy - p[1];
  return x * x + y * y;
}

function cross(a: XY, b: XY, c: XY): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function segsCross(p: Seg, q: Seg): boolean {
  const d1 = cross(q[0], q[1], p[0]);
  const d2 = cross(q[0], q[1], p[1]);
  const d3 = cross(p[0], p[1], q[0]);
  const d4 = cross(p[0], p[1], q[1]);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

function insideBoundary(p: XY, rings: readonly XY[][]): boolean {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!;
      const [xj, yj] = ring[j]!;
      if (yi > p[1] !== yj > p[1] && p[0] < xi + ((p[1] - yi) * (xj - xi)) / (yj - yi)) inside = !inside;
    }
  return inside;
}

type Box = { minX: number; minY: number; maxX: number; maxY: number };
const boxOfPts = (pts: readonly XY[]): Box => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
};
/** Squared gap between two boxes (0 when they touch or overlap). */
const boxGap2 = (a: Box, b: Box): number => {
  const dx = Math.max(0, a.minX - b.maxX, b.minX - a.maxX);
  const dy = Math.max(0, a.minY - b.maxY, b.minY - a.maxY);
  return dx * dx + dy * dy;
};

/** A prepared boundary for many distance questions. */
export class BoundaryDistance {
  private readonly segs: Seg[];
  private readonly segBoxes: Box[];
  private readonly rings: XY[][];
  readonly box: { minX: number; minY: number; maxX: number; maxY: number };

  constructor(boundary: Polygon | MultiPolygon) {
    const rings = ringsOf(boundary);
    this.rings = rings.map((r) => r.map((p) => toMga(p[0]!, p[1]!)));
    this.segs = segmentsOf(rings);
    this.segBoxes = this.segs.map((sg) => boxOfPts(sg));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of this.rings)
      for (const [x, y] of r) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    this.box = { minX, minY, maxX, maxY };
  }

  /** Metres from a point to the AOI (0 inside). */
  toPoint(lon: number, lat: number): number {
    const p = toMga(lon, lat);
    if (insideBoundary(p, this.rings)) return 0;
    let best = Infinity;
    for (const [a, b] of this.segs) best = Math.min(best, pointSeg2(p, a, b));
    return Math.sqrt(best);
  }

  /**
   * Metres from a line (lon/lat corners) to the AOI (0 when it crosses or lies inside). With `limit`: Infinity when
   * the line is no nearer than that (far parts are skipped by their boxes; every line against every outline edge froze
   * the page for about a second on each AOI opened, 26 Nov 2026).
   */
  toLine(coords: readonly (readonly number[])[], limit = Infinity): number {
    const pts = coords.map((c) => toMga(c[0]!, c[1]!));
    if (!pts.length) return Infinity;
    const lim2 = limit * limit;
    const gap = boxGap2(boxOfPts(pts), this.box);
    if (gap >= lim2) return Infinity;
    // Not crossing the outline, a line is all inside or all outside: one corner tells which.
    if (gap === 0 && insideBoundary(pts[0]!, this.rings)) return 0;
    let best = lim2;
    let found = Infinity;
    for (let i = 1; i < pts.length; i++) {
      const s: Seg = [pts[i - 1]!, pts[i]!];
      const sb = boxOfPts(s);
      if (boxGap2(sb, this.box) >= best) continue;
      for (let j = 0; j < this.segs.length; j++) {
        if (boxGap2(sb, this.segBoxes[j]!) >= best) continue;
        const b = this.segs[j]!;
        if (segsCross(s, b)) return 0;
        const d = Math.min(pointSeg2(b[0], s[0], s[1]), pointSeg2(s[0], b[0], b[1]), pointSeg2(s[1], b[0], b[1]));
        if (d < best) {
          best = d;
          found = d;
        }
      }
    }
    return Number.isFinite(found) ? Math.sqrt(found) : Infinity;
  }
}

/** Lines of a GeoJSON-like geometry (LineString / MultiLineString; polygon rings count as lines). */
export function linesOf(g: { type: string; coordinates: unknown } | null | undefined): number[][][] {
  if (!g) return [];
  if (g.type === 'LineString') return [g.coordinates as number[][]];
  if (g.type === 'MultiLineString' || g.type === 'Polygon') return g.coordinates as number[][][];
  if (g.type === 'MultiPolygon') return (g.coordinates as number[][][][]).flat();
  return [];
}

export interface NearestLine {
  id: string;
  kv: number | null;
  name: string | null;
  m: number;
}

/** The nearest transmission line to the AOI (ties: the higher voltage). */
export function nearestLine(boundary: Polygon | MultiPolygon, lines: readonly { id: string; g: { type: string; coordinates: unknown }; a?: { kv?: number; name?: string } }[]): NearestLine | null {
  const bd = new BoundaryDistance(boundary);
  let best: NearestLine | null = null;
  for (const f of lines) {
    let m = Infinity;
    // Only a line nearer than the best so far (or within the 0.5 m tie that prefers higher voltage) can matter.
    for (const l of linesOf(f.g)) m = Math.min(m, bd.toLine(l, Math.min(m, best ? best.m + 0.6 : Infinity)));
    if (!Number.isFinite(m)) continue;
    const kv = typeof f.a?.kv === 'number' ? f.a.kv : null;
    if (!best || m < best.m - 0.5 || (Math.abs(m - best.m) <= 0.5 && (kv ?? 0) > (best.kv ?? 0))) best = { id: f.id, kv, name: f.a?.name ?? null, m };
  }
  return best;
}

/** The nearest point feature to the AOI. */
export function nearestPoint<T extends { g: { type: string; coordinates: unknown } }>(boundary: Polygon | MultiPolygon, points: readonly T[]): { item: T; m: number } | null {
  const bd = new BoundaryDistance(boundary);
  let best: { item: T; m: number } | null = null;
  for (const p of points) {
    if (p.g?.type !== 'Point') continue;
    const [lon, lat] = p.g.coordinates as number[];
    const m = bd.toPoint(lon!, lat!);
    if (!best || m < best.m) best = { item: p, m };
  }
  return best;
}

/** "220 kV" / "unknown voltage". */
export const voltageWords = (kv: number | null | undefined): string => (typeof kv === 'number' && kv > 0 ? `${Math.round(kv)} kV` : 'unknown voltage');

/** "4.2 km", "0.6 km", "crosses the AOI". */
export function kmWords(m: number): string {
  if (m <= 0.5) return 'crosses the AOI';
  const km = m / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km).toLocaleString('en-AU')} km`;
}

/** "Nearest line: 220 kV, 4.2 km · nearest terminal station: Moorabool, 18 km". */
export function gridHeadline(line: NearestLine | null, station: { name: string | null; m: number } | null, searchedKm: number, word = 'terminal station'): string {
  const l = line ? `Nearest line: ${voltageWords(line.kv)}, ${line.m <= 0.5 ? 'crosses the AOI' : kmWords(line.m)}` : `No transmission line within ${searchedKm} km`;
  const s = station ? `nearest ${word}: ${station.name ? `${station.name.trim()}, ` : ''}${station.m <= 0.5 ? 'inside the AOI' : kmWords(station.m)}` : `no ${word} within ${searchedKm} km`;
  return `${l} · ${s}`;
}

/** Points within `m` metres of a route (count). */
export function pointsNearRoute(coords: readonly [number, number][], points: readonly { lon: number; lat: number }[], m: number): number {
  const segs: Seg[] = [];
  for (let i = 1; i < coords.length; i++) segs.push([toMga(coords[i - 1]![0], coords[i - 1]![1]), toMga(coords[i]![0], coords[i]![1])]);
  const m2 = m * m;
  let n = 0;
  for (const p of points) {
    const xy = toMga(p.lon, p.lat);
    if (segs.some(([a, b]) => pointSeg2(xy, a, b) <= m2)) n++;
  }
  return n;
}
