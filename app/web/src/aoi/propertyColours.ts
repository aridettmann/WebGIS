// Colours for the open AOI's properties in the Layout section (owner, 30 Nov 2026: neighbouring properties came out in
// near-identical greens). Properties that touch or nearly touch never share a colour: an adjacency graph is built in
// metres (EPSG:7855) and coloured greedily, largest-degree first, from a palette whose colours are all far apart.
// Stable: each property prefers the colour its key (the PFI) hashes to and keeps it unless a neighbour already has it,
// so the same AOI always opens in the same colours and adding or removing one property changes few others.
// Pure (no map code), so tests can load it.
import type { Geometry, Position } from 'geojson';
import { toMga } from '@webgis/geometry/land';

/**
 * Ten strong colours that read over satellite imagery (no dull greens or browns, which vanish into farmland; no pale
 * veil colours), every pair at least 26 CIE76 ΔE apart. Kept clear of the map's reserved colours: the hover and
 * selection yellow (#ffd400), the identify cyan (#00b3ff), the editor magenta (#ff3df5) and problem reds.
 */
export const PROPERTY_COLOURS = ['#1f5fbf', '#f28e2b', '#7b3fb5', '#00838f', '#e7298a', '#b8e04a', '#c9b3f5', '#7fe0d6', '#ffb3c6', '#4a1a6b'] as const;

/** Properties whose outlines are this close (or closer, or overlapping) count as neighbours. */
export const NEIGHBOUR_GAP_M = 20;

/** FNV-1a 32-bit: a stable preferred colour per key. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** CIE L*a*b* of a #rrggbb colour (D65). */
export function lab(hex: string): [number, number, number] {
  const lin = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const [r, g, b] = lin;
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const fy = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const fz = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIE76 colour difference (about 2.3 is just noticeable; over 25 is clearly a different colour). */
export const deltaE = (a: string, b: string): number => {
  const [x, y] = [lab(a), lab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};

// ---------------------------------------------------------------------------------------------
// Adjacency in metres.
// ---------------------------------------------------------------------------------------------

/** A polygon's rings in metres, flat [x0, y0, x1, y1, ...] and closed, with its box. */
interface Shape {
  rings: Float64Array[];
  box: [number, number, number, number];
}

function shapeOf(geometry: Geometry | null | undefined): Shape | null {
  if (!geometry) return null;
  const polygons: Position[][][] = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const rings: Float64Array[] = [];
  for (const polygon of polygons) {
    for (const ring of polygon) {
      if (ring.length < 2) continue;
      const out = new Float64Array(ring.length * 2 + 2);
      ring.forEach((p, i) => {
        const [x, y] = toMga(p[0]!, p[1]!);
        out[i * 2] = x;
        out[i * 2 + 1] = y;
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
      });
      out[ring.length * 2] = out[0]!; // close it, whether or not the source did
      out[ring.length * 2 + 1] = out[1]!;
      rings.push(out);
    }
  }
  return rings.length ? { rings, box } : null;
}

const boxesNear = (a: readonly number[], b: readonly number[], m: number): boolean => a[0]! - m <= b[2]! && b[0]! - m <= a[2]! && a[1]! - m <= b[3]! && b[1]! - m <= a[3]!;

function pointSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

const cross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/** Shortest distance between two segments (0 where they cross). */
function segmentDistance(s: readonly number[], t: readonly number[]): number {
  const [ax, ay, bx, by] = s as [number, number, number, number];
  const [cx, cy, dx, dy] = t as [number, number, number, number];
  const d1 = cross(ax, ay, bx, by, cx, cy);
  const d2 = cross(ax, ay, bx, by, dx, dy);
  const d3 = cross(cx, cy, dx, dy, ax, ay);
  const d4 = cross(cx, cy, dx, dy, bx, by);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(pointSegment(ax, ay, cx, cy, dx, dy), pointSegment(bx, by, cx, cy, dx, dy), pointSegment(cx, cy, ax, ay, bx, by), pointSegment(dx, dy, ax, ay, bx, by));
}

/** A shape's edges that come within `m` of a box, as [x0, y0, x1, y1] with their own box. */
function edgesNear(shape: Shape, box: readonly number[], m: number): number[][] {
  const out: number[][] = [];
  for (const r of shape.rings) {
    for (let i = 0; i + 3 < r.length; i += 2) {
      const e = [r[i]!, r[i + 1]!, r[i + 2]!, r[i + 3]!];
      if (boxesNear([Math.min(e[0]!, e[2]!), Math.min(e[1]!, e[3]!), Math.max(e[0]!, e[2]!), Math.max(e[1]!, e[3]!)], box, m)) out.push(e);
    }
  }
  return out;
}

/** Even-odd point in polygon over every ring (holes count whatever their winding). */
function inside(shape: Shape, x: number, y: number): boolean {
  let hit = false;
  for (const r of shape.rings) {
    for (let i = 0; i + 3 < r.length; i += 2) {
      const [x0, y0, x1, y1] = [r[i]!, r[i + 1]!, r[i + 2]!, r[i + 3]!];
      if (y0 > y !== y1 > y && x < x0 + ((y - y0) * (x1 - x0)) / (y1 - y0)) hit = !hit;
    }
  }
  return hit;
}

function near(a: Shape, b: Shape, m: number): boolean {
  const ea = edgesNear(a, b.box, m);
  const eb = ea.length ? edgesNear(b, a.box, m) : [];
  for (const s of ea) {
    const sb = [Math.min(s[0]!, s[2]!), Math.min(s[1]!, s[3]!), Math.max(s[0]!, s[2]!), Math.max(s[1]!, s[3]!)];
    for (const t of eb) {
      if (!boxesNear(sb, [Math.min(t[0]!, t[2]!), Math.min(t[1]!, t[3]!), Math.max(t[0]!, t[2]!), Math.max(t[1]!, t[3]!)], m)) continue;
      if (segmentDistance(s, t) <= m) return true;
    }
  }
  // No edges close: still neighbours if one lies wholly inside the other.
  const r0 = a.rings[0]!;
  const q0 = b.rings[0]!;
  return inside(b, r0[0]!, r0[1]!) || inside(a, q0[0]!, q0[1]!);
}

/** For each geometry, the indices of the others whose outlines come within `gapM` metres (touching, overlapping or nearly). */
export function neighbourLists(geometries: readonly (Geometry | null | undefined)[], gapM = NEIGHBOUR_GAP_M): number[][] {
  const shapes = geometries.map(shapeOf);
  const lists: number[][] = geometries.map(() => []);
  const order = shapes.map((_, i) => i).filter((i) => shapes[i]).sort((i, j) => shapes[i]!.box[0] - shapes[j]!.box[0]);
  for (let p = 0; p < order.length; p++) {
    const i = order[p]!;
    const a = shapes[i]!;
    for (let q = p + 1; q < order.length; q++) {
      const j = order[q]!;
      const b = shapes[j]!;
      if (b.box[0] - gapM > a.box[2]) break; // sorted by west edge: nothing further east can be near
      if (!boxesNear(a.box, b.box, gapM) || !near(a, b, gapM)) continue;
      lists[i]!.push(j);
      lists[j]!.push(i);
    }
  }
  return lists;
}

// ---------------------------------------------------------------------------------------------
// Colouring.
// ---------------------------------------------------------------------------------------------

/**
 * One colour per node so that neighbours differ: largest degree first (ties by key), each node taking the colour its
 * key hashes to unless a coloured neighbour has it, otherwise the free colour farthest from its neighbours' colours.
 * Only with every colour taken around it (more neighbours than colours) does a node share, picking the least-used one.
 */
export function colourGraph(keys: readonly string[], neighbours: readonly (readonly number[])[], palette: readonly string[] = PROPERTY_COLOURS): string[] {
  const n = keys.length;
  const chosen: (number | null)[] = keys.map(() => null);
  const order = keys.map((_, i) => i).sort((i, j) => neighbours[j]!.length - neighbours[i]!.length || (keys[i]! < keys[j]! ? -1 : keys[i]! > keys[j]! ? 1 : i - j));
  const labs = palette.map(lab);
  const dist = (c: number, d: number): number => Math.hypot(labs[c]![0] - labs[d]![0], labs[c]![1] - labs[d]![1], labs[c]![2] - labs[d]![2]);
  for (const v of order) {
    const preferred = hash(keys[v]!) % palette.length;
    const used = neighbours[v]!.map((u) => chosen[u]).filter((c): c is number => c !== null);
    const counts = palette.map((_, c) => used.filter((u) => u === c).length);
    if (counts[preferred] === 0) {
      chosen[v] = preferred;
      continue;
    }
    let best = preferred;
    let bestScore = -Infinity;
    for (let step = 0; step < palette.length; step++) {
      const c = (preferred + step) % palette.length;
      const nearest = used.reduce((m, u) => (u === c ? m : Math.min(m, dist(c, u))), Infinity);
      const score = -counts[c]! * 1e6 + (Number.isFinite(nearest) ? nearest : 1e3);
      if (score > bestScore) [best, bestScore] = [c, score];
    }
    chosen[v] = best;
  }
  return Array.from({ length: n }, (_, i) => palette[chosen[i]!]!);
}

/** Colours for the AOI's land pieces, in order: neighbours (within `gapM` metres) never share one. */
export function propertyColours(items: readonly { key: string; geometry: Geometry | null | undefined }[], gapM = NEIGHBOUR_GAP_M): string[] {
  return colourGraph(
    items.map((x) => x.key),
    neighbourLists(
      items.map((x) => x.geometry),
      gapM,
    ),
  );
}
