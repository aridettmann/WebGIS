// Light checks for shapes and lines a person draws on the map (Draw an area, Draw extra land, Split
// property). No dependencies, so the browser's main thread can use them without loading the geometry
// engine, and the server uses the same rules when it saves. Inputs are lon/lat (GDA2020 treated as WGS84).
// Areas here are a close local approximation for messages and running totals (well within 0.1 % for
// shapes up to tens of kilometres across); saved areas always come from `areaHa` in the AOI's MGA zone (crs.ts:
// EPSG:7855 for Victoria).
// Preliminary prospecting information only.
import { centralMeridian, workingEpsg } from './crs.ts';

export type LonLat = number[];

/** Smallest drawn area that is accepted, m². */
export const MIN_DRAWN_M2 = 100;
/** Most points in one drawn shape or split line. */
export const MAX_DRAWN_POINTS = 2000;

// GRS80 ellipsoid.
const A = 6_378_137;
const E2 = 0.00669438002290;
const RAD = Math.PI / 180;

/** Local east/north metres around `origin` (equirectangular on the ellipsoid's radii at that latitude). */
function localProjector(origin: LonLat): (p: LonLat) => [number, number] {
  const lat0 = origin[1]! * RAD;
  const s = Math.sin(lat0);
  const w = Math.sqrt(1 - E2 * s * s);
  const m = (A * (1 - E2)) / (w * w * w); // meridian radius
  const n = A / w; // prime vertical radius
  const kx = n * Math.cos(lat0) * RAD;
  const ky = m * RAD;
  return (p) => [(p[0]! - origin[0]!) * kx, (p[1]! - origin[1]!) * ky];
}

const samePoint = (a: LonLat, b: LonLat): boolean => a[0] === b[0] && a[1] === b[1];

/** The points without consecutive repeats, and without a repeated closing point. */
export function distinctPoints(points: LonLat[], closed: boolean): LonLat[] {
  const out: LonLat[] = [];
  for (const p of points) if (!out.length || !samePoint(out[out.length - 1]!, p)) out.push(p);
  if (closed && out.length > 1 && samePoint(out[0]!, out[out.length - 1]!)) out.pop();
  return out;
}

/**
 * Point scale of the working MGA zone (crs.ts; EPSG:7855 for Victoria: central meridian 147°E, k0 0.9996) at a
 * point: saved areas are measured in that projection, so the approximate area is scaled the same way to match them.
 */
function mgaScale(p: LonLat): number {
  const phi = p[1]! * RAD;
  const c = Math.cos(phi);
  const dl = (p[0]! - centralMeridian(workingEpsg())) * RAD;
  const ep2 = E2 / (1 - E2);
  return 0.9996 * (1 + ((c * dl) ** 2 / 2) * (1 + ep2 * c * c));
}

/** Approximate area of a ring (closed or not), m², as measured in the working MGA zone like saved areas. */
export function approxAreaM2(ring: LonLat[]): number {
  const pts = distinctPoints(ring, true);
  if (pts.length < 3) return 0;
  const project = localProjector(pts[0]!);
  const xy = pts.map(project);
  let sum = 0;
  for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) sum += (xy[j]![0] + xy[i]![0]) * (xy[j]![1] - xy[i]![1]);
  let lon = 0;
  let lat = 0;
  for (const p of pts) {
    lon += p[0]!;
    lat += p[1]!;
  }
  return (Math.abs(sum) / 2) * mgaScale([lon / pts.length, lat / pts.length]) ** 2;
}

/** Approximate length of a line, m. */
export function approxLengthM(line: LonLat[]): number {
  if (line.length < 2) return 0;
  const project = localProjector(line[0]!);
  let sum = 0;
  for (let i = 1; i < line.length; i++) {
    const [x0, y0] = project(line[i - 1]!);
    const [x1, y1] = project(line[i]!);
    sum += Math.hypot(x1 - x0, y1 - y0);
  }
  return sum;
}

const orient = (a: [number, number], b: [number, number], c: [number, number]): number => {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return v > 0 ? 1 : v < 0 ? -1 : 0;
};
const onSegment = (a: [number, number], b: [number, number], p: [number, number]): boolean =>
  Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);

/** Whether segments ab and cd meet (crossing, touching or overlapping). */
function segmentsMeet(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && onSegment(a, b, c)) || (o2 === 0 && onSegment(a, b, d)) || (o3 === 0 && onSegment(c, d, a)) || (o4 === 0 && onSegment(c, d, b));
}

/**
 * Whether a line (or, with `closed`, a ring) crosses or touches itself anywhere other than where
 * neighbouring segments join. A segment that doubles back over its neighbour counts as touching.
 */
export function selfCrosses(points: LonLat[], closed: boolean): boolean {
  const pts = distinctPoints(points, closed);
  if (pts.length < 3) return false;
  const project = localProjector(pts[0]!);
  const xy = pts.map(project);
  const n = xy.length;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = xy[i]!;
    const b = xy[(i + 1) % n]!;
    for (let j = i + 1; j < segs; j++) {
      const c = xy[j]!;
      const d = xy[(j + 1) % n]!;
      const adjacent = j === i + 1 || (closed && i === 0 && j === segs - 1);
      if (adjacent) {
        // Neighbours share one point; they only fail when one runs back along the other.
        const shared = j === i + 1 ? b : a;
        const other1 = j === i + 1 ? a : b;
        const other2 = j === i + 1 ? d : c;
        if (orient(other1, shared, other2) === 0 && (onSegment(shared, other1, other2) || onSegment(shared, other2, other1))) return true;
        continue;
      }
      if (segmentsMeet(a, b, c, d)) return true;
    }
  }
  return false;
}

export type DrawCheck = { ok: true; areaM2: number } | { ok: false; message: string };

/** Checks the points of a drawn area before it becomes land. */
export function checkDrawnArea(points: LonLat[]): DrawCheck {
  const pts = distinctPoints(points, true);
  if (pts.length < 3) return { ok: false, message: 'An area needs at least three corners.' };
  if (pts.length > MAX_DRAWN_POINTS) return { ok: false, message: `An area can have at most ${MAX_DRAWN_POINTS.toLocaleString('en-AU')} corners.` };
  if (selfCrosses(pts, true)) return { ok: false, message: 'The shape crosses over itself. Draw it again without crossing its own edges.' };
  const areaM2 = approxAreaM2(pts);
  if (areaM2 < MIN_DRAWN_M2) {
    return { ok: false, message: `The shape is too small (${Math.round(areaM2)} m²). Areas must be at least ${MIN_DRAWN_M2} m².` };
  }
  return { ok: true, areaM2 };
}

/** Checks a stored drawn shape (every ring of a Polygon or MultiPolygon), as the server does when saving. */
export function checkDrawnGeometry(geometry: { type: string; coordinates: unknown }): string | null {
  const polygons = (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) as LonLat[][][];
  let total = 0;
  for (const rings of polygons) {
    for (const ring of rings) {
      if (selfCrosses(ring, true)) return 'A drawn area crosses over itself.';
    }
    total += approxAreaM2(rings[0]!) - rings.slice(1).reduce((s, r) => s + approxAreaM2(r), 0);
  }
  if (total < MIN_DRAWN_M2) return `A drawn area is too small (${Math.round(total)} m²; at least ${MIN_DRAWN_M2} m² is needed).`;
  return null;
}

/** Checks a split line before it is used. */
export function checkSplitLine(points: LonLat[]): string | null {
  const pts = distinctPoints(points, false);
  if (pts.length < 2) return 'Click at least two points to draw the cut line.';
  if (pts.length > MAX_DRAWN_POINTS) return `A cut line can have at most ${MAX_DRAWN_POINTS.toLocaleString('en-AU')} points.`;
  if (selfCrosses(pts, false)) return 'The cut line crosses over itself. Draw it again as one line that does not cross itself.';
  return null;
}

/** A closed GeoJSON polygon from drawn corners, anticlockwise (RFC 7946). */
export function drawnPolygon(points: LonLat[]): { type: 'Polygon'; coordinates: LonLat[][] } {
  const pts = distinctPoints(points, true).map((p) => [p[0]!, p[1]!]);
  const project = localProjector(pts[0]!);
  const xy = pts.map(project);
  let sum = 0;
  for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) sum += (xy[j]![0] - xy[i]![0]) * (xy[j]![1] + xy[i]![1]);
  const ring = sum < 0 ? [...pts].reverse() : pts; // sum > 0: anticlockwise already
  return { type: 'Polygon', coordinates: [[...ring, [...ring[0]!]]] };
}

/** FNV-1a of a string, as 8 hex digits. */
function hash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/**
 * Key of a split piece within a layout: the property, plus a short fingerprint of its cut line and kept
 * side, so a different cut of the same property is a different piece (for undo and the preview cache).
 */
export function splitPieceKey(pfi: string, line: unknown, keep: unknown): string {
  return `split:${pfi}:${hash(JSON.stringify([line, keep]))}`;
}

// ---------------------------------------------------------------------------------------------
// Measure tool: lengths along the earth (haversine, GRS80 mean radius) and areas on a local equal-area projection
// around the shape (error well under 0.1 % at wind-farm scale). Points are lon/lat.
// ---------------------------------------------------------------------------------------------
const EARTH_R = 6_371_008.8;
const rad = (d: number): number => (d * Math.PI) / 180;

/** Metres between two lon/lat points. */
export function haversineM(a: readonly [number, number], b: readonly [number, number]): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Length of a path in metres (closed: back to the first point too). */
export function pathLengthM(points: readonly (readonly [number, number])[], closed = false): number {
  let m = 0;
  for (let i = 1; i < points.length; i++) m += haversineM(points[i - 1]!, points[i]!);
  if (closed && points.length > 2) m += haversineM(points[points.length - 1]!, points[0]!);
  return m;
}

/** Area of a simple ring in square metres (any winding; self-crossing rings give the net area). */
export function ringAreaM2(points: readonly (readonly [number, number])[]): number {
  if (points.length < 3) return 0;
  const lat0 = points.reduce((s, p) => s + p[1], 0) / points.length;
  const kx = EARTH_R * Math.cos(rad(lat0));
  const xy = points.map((p) => [rad(p[0]) * kx, rad(p[1]) * EARTH_R] as const);
  let a = 0;
  for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) a += (xy[j]![0] - xy[i]![0]) * (xy[j]![1] + xy[i]![1]);
  return Math.abs(a / 2);
}

/** "850 m" / "4.23 km" / "12.4 km" / "125 km". */
export function lengthWords(m: number): string {
  if (m < 1000) return `${Math.round(m).toLocaleString('en-AU')} m`;
  const km = m / 1000;
  return `${km.toLocaleString('en-AU', { maximumFractionDigits: km < 10 ? 2 : km < 100 ? 1 : 0 })} km`;
}

/** "0.42 ha" / "125 ha (1.25 km²)". */
export function areaWords(m2: number): string {
  const ha = m2 / 10_000;
  if (ha < 10) return `${ha.toLocaleString('en-AU', { maximumFractionDigits: 2 })} ha`;
  return `${Math.round(ha).toLocaleString('en-AU')} ha (${(m2 / 1e6).toLocaleString('en-AU', { maximumFractionDigits: 2 })} km²)`;
}
