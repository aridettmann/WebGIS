// @webgis/geometry: the one boundary builder shared by the browser preview and the server's saved result.
// Contract: docs/aoi-model.md, "Phase 2 contract". Pure TypeScript (no DOM, no Node APIs).
// Input and output are lon/lat GeoJSON (GDA2020 treated as WGS84); every area, distance and buffer is
// computed in the working projection (crs.ts): the AOI's own GDA2020 MGA zone, EPSG:7855 (zone 55) for every
// Victorian AOI. Preliminary prospecting information only.
//
// How the boundary is built (spec 02, section 7 and "Rules the geometry must always obey"):
//   boundary = clean( union( every piece, every pair bridge ) )
//   bridge(A, B) = close(A ∪ B) − close(A) − close(B) − A − B, for two DIFFERENT pieces only, where
//   close(X) = offset(offset(X, +r), −r) with round joins and r = gapJoinM / 2.
// A notch or hole of one piece lies in close(A), so it is not bridged by a pair. Since 24 Nov 2026 (owner: "these
// gaps shouldn't exist") a long thin strip through or into one property (a road reserve: ownStrips) is joined
// too, and so is the small hole left in the middle of joined roads (crossroads). Compact notches and holes, and
// anything but a road-shaped strip in a piece that is not a whole property, are kept out. A pair's bridge point is always within
// gapJoinM of both pieces, so each pair is computed only inside the overlap of their bounding boxes grown
// by gapJoinM (the inputs are cut to that window plus a further gapJoinM margin, which gives the same
// strips as the uncut pieces). Pieces and pairs are always combined in key order, so the result depends
// only on the set of pieces and the settings, never on click order.
//
// Boolean operations and offsets use Clipper (Angus Johnson's Clipper 6.4.2, `clipper-lib`): exact integer
// arithmetic, so shared property edges merge with no seams, and "strictly simple" output, so rings never
// touch themselves. The working copy of each piece is on a 1 mm grid in EPSG:7855; the source geometry
// passed in is never modified, snapped or simplified.
import * as ClipperModule from 'clipper-lib';
import type { IntPoint, Path, Paths, PolyNode } from 'clipper-lib';
import { toMga as mgaForward, fromMga as mgaInverse } from './mga.ts';
import { splitPieceKey } from './drawing.ts';
import { withQuickSweep } from './outlineSweep.ts';
import { withQuickTree } from './outlineTree.ts';

export { splitPieceKey };

// clipper-lib is CommonJS (`module.exports = ClipperLib`): bundlers expose its members on the namespace,
// Node's ES-module loader only on `default`.
const ClipperLib = ((ClipperModule as unknown as { default?: typeof ClipperModule }).default ?? ClipperModule) as typeof ClipperModule;
const { Clipper, ClipperOffset, ClipType, EndType, JoinType, PolyFillType, PolyTree, PolyType } = ClipperLib;

export const GEOMETRY_VERSION = 2;

export type Position = number[];
export interface Polygon {
  type: 'Polygon';
  coordinates: Position[][];
}
export interface MultiPolygon {
  type: 'MultiPolygon';
  coordinates: Position[][][];
}

export interface LandPiece {
  /** Stable within a layout: the pfi, or the shape id. */
  key: string;
  /** Never modified (rule 9). */
  geometry: Polygon | MultiPolygon;
  /** Set when the piece is (part of) a Vicmap property. */
  propertyPfi?: string;
  /** True only for a whole property from the land index. */
  whole: boolean;
}

export interface LayoutSettings {
  gapJoinM: number;
}

/** A piece whose own geometry was invalid and was repaired on a copy (spec rule 4). */
export interface RepairNote {
  key: string;
  /** Area of the repaired copy minus the area its rings claim (shells minus holes), m². */
  areaChangeM2: number;
}

export interface Derived {
  /** Land plus bridges, valid, no seams/slivers/holes < 1 m². */
  boundary: MultiPolygon | null;
  /** The gap-join strips on their own. */
  bridges: MultiPolygon | null;
  /** Of `boundary`, EPSG:7855. */
  areaHa: number;
  /** Distinct propertyPfi. */
  propertyCount: number;
  /** Any piece with whole === false. */
  hasOtherLand: boolean;
  /** Addition to the contract: pieces whose own geometry was invalid and was repaired on a copy. */
  repaired: RepairNote[];
}

// ---------------------------------------------------------------------------------------------
// Tunables.
// ---------------------------------------------------------------------------------------------
/** Working grid: integer units per metre (1 mm). */
const SCALE = 1000;
/** Fixed working origin in EPSG:7855 (central Victoria). */
const ORIGIN_X = 500_000;
const ORIGIN_Y = 5_800_000;
/** Fragments, holes and parts smaller than this are artefacts (rule 8), grid units². */
const MIN_AREA = 1 * SCALE * SCALE;
/** Fragments, holes and parts narrower than this everywhere are seams/slivers (rule 8), grid units. */
const MIN_WIDTH = 0.1 * SCALE;
/** Largest gap between an arc and the true circle in the gap-join offsets (5 cm), grid units. */
const ARC_TOLERANCE = 0.2 * SCALE;
/** Extra margin around each pair's window, grid units (covers the arc tolerance many times over). */
const MARGIN = 1 * SCALE;
/** Two pieces closer than this (grid units, 1 cm) count as touching. */
const TOUCH = 0.01 * SCALE;
/** Repairs that change the area by less than this are not reported, m². */
const REPORT_REPAIR_M2 = 0.01;

// ---------------------------------------------------------------------------------------------
// Projection.
// ---------------------------------------------------------------------------------------------
// The working projection (crs.ts): EPSG:7855 for Victoria, the AOI's own MGA zone elsewhere.
const toMetres = (p: Position): [number, number] => {
  return mgaForward(p[0]!, p[1]!);
};
const toGrid = (p: Position): IntPoint => {
  const [x, y] = toMetres(p);
  return { X: Math.round((x - ORIGIN_X) * SCALE), Y: Math.round((y - ORIGIN_Y) * SCALE) };
};
const gridToLonLat = (p: IntPoint): Position => {
  const [lon, lat] = mgaInverse(p.X / SCALE + ORIGIN_X, p.Y / SCALE + ORIGIN_Y);
  return [lon, lat];
};

// ---------------------------------------------------------------------------------------------
// Clipper plumbing.
// ---------------------------------------------------------------------------------------------
interface Box {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

function fail(message: string): never {
  throw new Error(message);
}

/**
 * Clipper's fast exact mode needs coordinates within ±47,453,132 units (47 km on the 1 mm grid); beyond
 * that clipper-lib switches to a slow 128-bit mode. Each operation therefore runs on a copy shifted by a
 * whole number of kilometres to the middle of its own inputs, then shifts back. The shift depends only on
 * the operation's inputs, so results stay identical between runs, sessions and click orders.
 */
function shiftFor(groups: Paths[]): { dx: number; dy: number } {
  const b = boundsOf(groups.flat());
  if (!Number.isFinite(b.left)) return { dx: 0, dy: 0 };
  const km = SCALE * 1000;
  return { dx: Math.round((b.left + b.right) / 2 / km) * km, dy: Math.round((b.bottom + b.top) / 2 / km) * km };
}
const shift = (paths: Paths, dx: number, dy: number): Paths =>
  dx === 0 && dy === 0 ? paths : paths.map((path) => path.map((p) => ({ X: p.X + dx, Y: p.Y + dy })));

/** A Clipper for one run, with the same output as a plain one but quicker on large outlines (outlineSweep.ts). */
const newClipper = () => withQuickSweep(new Clipper());

function execute(type: number, subject: Paths, clip: Paths | null, fill: number = PolyFillType.pftNonZero): Paths {
  const { dx, dy } = shiftFor(clip ? [subject, clip] : [subject]);
  const c = newClipper();
  c.AddPaths(shift(subject, -dx, -dy), PolyType.ptSubject, true);
  if (clip) c.AddPaths(shift(clip, -dx, -dy), PolyType.ptClip, true);
  const out: Paths = [];
  c.Execute(type, out, fill, fill);
  return shift(out, dx, dy);
}
const union = (paths: Paths, fill: number = PolyFillType.pftNonZero): Paths =>
  paths.length === 0 ? [] : execute(ClipType.ctUnion, paths, null, fill);
/** Union of many groups in a balanced tree, so no single Clipper run holds every edge at once. */
function unionCascaded(groups: Paths[]): Paths {
  if (groups.length === 0) return [];
  if (groups.length <= 8) return union(groups.flat());
  const mid = groups.length >> 1;
  return union([...unionCascaded(groups.slice(0, mid)), ...unionCascaded(groups.slice(mid))]);
}
const difference = (a: Paths, b: Paths): Paths => (a.length === 0 ? [] : execute(ClipType.ctDifference, a, b));
const clipToBox = (paths: Paths, b: Box): Paths =>
  paths.length === 0
    ? []
    : execute(ClipType.ctIntersection, paths, [
        [
          { X: b.left, Y: b.bottom },
          { X: b.right, Y: b.bottom },
          { X: b.right, Y: b.top },
          { X: b.left, Y: b.top },
        ],
      ]);

/**
 * Rings cut to a box in one pass each (Sutherland–Hodgman against the four sides; linear in the ring's points),
 * for the inputs of a pair's bridge: rings wholly inside are kept as they are, rings wholly outside dropped. A
 * ring that leaves and re-enters the box gets zero-width runs along the box's side; they lie on the cut box,
 * outside the window the strips are taken from, and the Clipper union that follows removes them. (Clipper's own
 * intersection was most of the time spent on large gap-join distances: one large AOI at 200 m, another at 60 m.)
 */
function fastClipToBox(paths: Paths, b: Box): Paths {
  const out: Paths = [];
  for (const path of paths) {
    if (path.length < 3) continue;
    let l = Infinity;
    let r = -Infinity;
    let lo = Infinity;
    let hi = -Infinity;
    for (const pt of path) {
      if (pt.X < l) l = pt.X;
      if (pt.X > r) r = pt.X;
      if (pt.Y < lo) lo = pt.Y;
      if (pt.Y > hi) hi = pt.Y;
    }
    if (r < b.left || l > b.right || hi < b.bottom || lo > b.top) continue;
    if (l >= b.left && r <= b.right && lo >= b.bottom && hi <= b.top) {
      out.push(path);
      continue;
    }
    let ring: Path = path;
    const sides: [(p: IntPoint) => boolean, (p: IntPoint, q: IntPoint) => IntPoint][] = [
      [(p) => p.X >= b.left, (p, q) => ({ X: b.left, Y: Math.round(p.Y + ((q.Y - p.Y) * (b.left - p.X)) / (q.X - p.X)) })],
      [(p) => p.X <= b.right, (p, q) => ({ X: b.right, Y: Math.round(p.Y + ((q.Y - p.Y) * (b.right - p.X)) / (q.X - p.X)) })],
      [(p) => p.Y >= b.bottom, (p, q) => ({ X: Math.round(p.X + ((q.X - p.X) * (b.bottom - p.Y)) / (q.Y - p.Y)), Y: b.bottom })],
      [(p) => p.Y <= b.top, (p, q) => ({ X: Math.round(p.X + ((q.X - p.X) * (b.top - p.Y)) / (q.Y - p.Y)), Y: b.top })],
    ];
    for (const [inside, cross] of sides) {
      if (ring.length === 0) break;
      const next: Path = [];
      for (let i = 0; i < ring.length; i++) {
        const cur = ring[i]!;
        const prev = ring[(i + ring.length - 1) % ring.length]!;
        const ci = inside(cur);
        const pi = inside(prev);
        if (ci) {
          if (!pi) next.push(cross(prev, cur));
          next.push(cur);
        } else if (pi) next.push(cross(prev, cur));
      }
      ring = next;
    }
    if (ring.length >= 3) out.push(ring);
  }
  return out;
}

function offset(paths: Paths, delta: number, join: number = JoinType.jtRound, miterLimit = 2): Paths {
  if (paths.length === 0) return [];
  const { dx, dy } = shiftFor([paths]);
  const co = new ClipperOffset(miterLimit, ARC_TOLERANCE);
  co.AddPaths(shift(paths, -dx, -dy), join, EndType.etClosedPolygon);
  return shift(offsetRings(co as unknown as OffsetInternals, delta), dx, dy);
}

/** The parts of clipper-lib's ClipperOffset that its Execute runs before joining up the moved edges. */
interface OffsetInternals {
  FixOrientations: () => void;
  DoOffset: (delta: number) => void;
  m_destPolys: Paths;
}
/** ClipperOffset.Execute step for step, so that its union too is run by newClipper. */
function offsetRings(co: OffsetInternals, delta: number): Paths {
  co.FixOrientations();
  co.DoOffset(delta);
  const moved = co.m_destPolys;
  const out: Paths = [];
  const c = newClipper();
  c.AddPaths(moved, PolyType.ptSubject, true);
  if (delta > 0) {
    c.Execute(ClipType.ctUnion, out, PolyFillType.pftPositive, PolyFillType.pftPositive);
    return out;
  }
  // Moved inwards: what is left is the gap between the rings and a box around them, with the box itself dropped.
  const b = boundsOf(moved);
  if (!Number.isFinite(b.left)) return [];
  const around = [
    { X: b.left - 10, Y: b.top + 10 },
    { X: b.right + 10, Y: b.top + 10 },
    { X: b.right + 10, Y: b.bottom - 10 },
    { X: b.left - 10, Y: b.bottom - 10 },
  ];
  c.AddPath(around, PolyType.ptSubject, true);
  c.ReverseSolution = true;
  c.Execute(ClipType.ctUnion, out, PolyFillType.pftNegative, PolyFillType.pftNegative);
  return out.slice(1);
}

const area = (path: Path): number => Clipper.Area(path);
const areaOf = (paths: Paths): number => paths.reduce((sum, p) => sum + area(p), 0);

function boundsOf(paths: Paths): Box {
  let left = Infinity;
  let bottom = Infinity;
  let right = -Infinity;
  let top = -Infinity;
  for (const path of paths) {
    for (const p of path) {
      if (p.X < left) left = p.X;
      if (p.X > right) right = p.X;
      if (p.Y < bottom) bottom = p.Y;
      if (p.Y > top) top = p.Y;
    }
  }
  return { left, bottom, right, top };
}
const grow = (b: Box, d: number): Box => ({ left: b.left - d, bottom: b.bottom - d, right: b.right + d, top: b.top + d });
const boxGap = (a: Box, b: Box): number => Math.max(a.left - b.right, b.left - a.right, a.bottom - b.top, b.bottom - a.top);

function perimeter(path: Path): number {
  let sum = 0;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) sum += Math.hypot(path[i]!.X - path[j]!.X, path[i]!.Y - path[j]!.Y);
  return sum;
}
/** Narrower than MIN_WIDTH everywhere. Anything that thin has area under perimeter × width / 2, so most
 * shapes are cleared by that test alone without the slower inward offset. */
function isThin(path: Path, absArea: number): boolean {
  if (absArea > (perimeter(path) * MIN_WIDTH) / 2) return false;
  const p = area(path) > 0 ? path : [...path].reverse();
  return offset([p], -MIN_WIDTH / 2, JoinType.jtMiter).length === 0;
}
function isArtefact(path: Path): boolean {
  const a = Math.abs(area(path));
  return a < MIN_AREA || isThin(path, a);
}

// ---------------------------------------------------------------------------------------------
// Input checks and the working copy of a piece.
// ---------------------------------------------------------------------------------------------
function checkPosition(p: unknown): asserts p is Position {
  if (!Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) fail('A coordinate is not a pair of numbers.');
  if (Math.abs(p[0] as number) > 180 || Math.abs(p[1] as number) > 90) fail('A coordinate is not longitude/latitude.');
}

/** Polygons (as lists of rings) of a GeoJSON Polygon or MultiPolygon, checked. */
function polygonRings(geometry: Polygon | MultiPolygon): Position[][][] {
  if (!geometry || typeof geometry !== 'object') fail('A land piece has no geometry.');
  const polys =
    geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : fail('A land piece must be a Polygon or MultiPolygon.');
  if (!Array.isArray(polys)) fail('A land piece has no coordinates.');
  for (const rings of polys) {
    if (!Array.isArray(rings) || rings.length === 0) fail('A polygon has no rings.');
    for (const ring of rings) {
      if (!Array.isArray(ring)) fail('A polygon ring is not a list of coordinates.');
      ring.forEach(checkPosition);
    }
  }
  return polys;
}

interface Prepared {
  fingerprint: string;
  piece: LandPiece;
  /** Working copy on the grid: valid, outer rings positive, holes negative. */
  paths: Paths;
  bounds: Box;
  repair: RepairNote | null;
  /** The whole piece grown by the gap-join radius r, and closed by it; made on first use (wholeGrown). */
  grown?: { r: number; dilated: Paths; closed: Paths };
}

const fingerprintOf = (piece: LandPiece): string => JSON.stringify([piece.geometry, piece.propertyPfi ?? null, piece.whole]);

function prepare(piece: LandPiece, fingerprint = fingerprintOf(piece)): Prepared {
  if (!piece || typeof piece.key !== 'string' || piece.key === '') fail('A land piece has no key.');
  const parts: Paths[] = [];
  let claimed = 0; // what the rings claim (shells minus holes) on the same grid, so a valid piece matches exactly
  for (const rings of polygonRings(piece.geometry)) {
    const grid = rings.map((ring) => ring.map(toGrid));
    grid.forEach((ring, i) => (claimed += i === 0 ? Math.abs(area(ring)) : -Math.abs(area(ring))));
    // Even-odd fill: holes are holes whatever their winding, and a self-crossing ring keeps both lobes.
    parts.push(union(grid, PolyFillType.pftEvenOdd));
  }
  // Parts of a multipolygon may overlap or share edges; their union is the land the piece claims.
  const paths = parts.length === 1 ? parts[0]! : union(parts.flat());
  const areaChangeM2 = (areaOf(paths) - claimed) / (SCALE * SCALE);
  const repair = Math.abs(areaChangeM2) >= REPORT_REPAIR_M2 ? { key: piece.key, areaChangeM2: Math.round(areaChangeM2 * 100) / 100 } : null;
  return { fingerprint, piece, paths, bounds: boundsOf(paths), repair };
}

// ---------------------------------------------------------------------------------------------
// Bridges.
// ---------------------------------------------------------------------------------------------
function wholeGrown(p: Prepared, r: number): { dilated: Paths; closed: Paths } {
  if (p.grown?.r !== r) {
    const dilated = offset(p.paths, r);
    p.grown = { r, dilated, closed: offset(dilated, -r) };
  }
  return p.grown!;
}

/** Squared distance from a point to a segment. */
function pointToSegment2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
}

/** Whether no edge of one set of rings comes within d of an edge of the other. */
function edgesApart(a: Paths, b: Paths, d: number): boolean {
  type Segment = { ax: number; ay: number; bx: number; by: number; left: number; right: number; bottom: number; top: number };
  const segments = (paths: Paths, near: Box): Segment[] => {
    const out: Segment[] = [];
    for (const path of paths) {
      for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
        const [ax, ay, bx, by] = [path[j]!.X, path[j]!.Y, path[i]!.X, path[i]!.Y];
        const s = { ax, ay, bx, by, left: Math.min(ax, bx), right: Math.max(ax, bx), bottom: Math.min(ay, by), top: Math.max(ay, by) };
        if (boxGap(s, near) <= 0) out.push(s);
      }
    }
    return out;
  };
  const sa = segments(a, grow(boundsOf(b), d));
  const sb = segments(b, grow(boundsOf(a), d)).sort((p, q) => p.left - q.left);
  if (sa.length === 0 || sb.length === 0) return true;
  const widest = sb.reduce((w, s) => Math.max(w, s.right - s.left), 0);
  const side = (s: Segment, x: number, y: number): number => Math.sign((s.bx - s.ax) * (y - s.ay) - (s.by - s.ay) * (x - s.ax));
  for (const p of sa) {
    let lo = 0;
    let hi = sb.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sb[mid]!.left < p.left - d - widest) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < sb.length && sb[i]!.left <= p.right + d; i++) {
      const q = sb[i]!;
      if (boxGap(p, q) > d) continue;
      if (
        pointToSegment2(p.ax, p.ay, q.ax, q.ay, q.bx, q.by) <= d * d ||
        pointToSegment2(p.bx, p.by, q.ax, q.ay, q.bx, q.by) <= d * d ||
        pointToSegment2(q.ax, q.ay, p.ax, p.ay, p.bx, p.by) <= d * d ||
        pointToSegment2(q.bx, q.by, p.ax, p.ay, p.bx, p.by) <= d * d ||
        (side(p, q.ax, q.ay) !== side(p, q.bx, q.by) && side(q, p.ax, p.ay) !== side(q, p.bx, p.by))
      ) {
        return false;
      }
    }
  }
  return true;
}
/** Rings that together enclose less than this cannot hold a fragment that size (outer rings positive, holes negative). */
const enclosesLessThan = (paths: Paths, limit: number): boolean => paths.reduce((sum, p) => sum + Math.max(0, area(p)), 0) < limit;

/**
 * A piece grown by r and closed (grown by r then shrunk by r), as needed inside `cut` only. Closing at a point
 * depends only on the piece within 2r of it, so only the piece's part within cut + 2r (+ margin) is grown: the
 * same answer inside `cut`, for a fraction of the work on large properties. (Measured 21 Nov 2026, CPU time,
 * interleaved runs: two large AOI outlines 43-50% faster at 60 m and 17-28% at 200 m than growing each
 * whole piece once and cutting it; areas unchanged to 0.0001 ha.)
 */
function grownIn(p: Prepared, r: number, cut: Box): { dilated: Paths; closed: Paths } {
  const reach = grow(cut, 2 * r + MARGIN);
  const b = p.bounds;
  if (b.left >= reach.left && b.right <= reach.right && b.bottom >= reach.bottom && b.top <= reach.top) {
    // All of the piece counts, so this is the very growing its own strips are made from: done once for all its pairs.
    const { dilated, closed } = wholeGrown(p, r);
    return { dilated: fastClipToBox(dilated, cut), closed: fastClipToBox(closed, cut) };
  }
  const dilated = offset(fastClipToBox(p.paths, reach), r);
  return { dilated: fastClipToBox(dilated, cut), closed: fastClipToBox(offset(dilated, -r), cut) };
}

/** Gap-join strips between two different pieces (given in key order), as grid paths. */
function bridgeBetween(a: Prepared, b: Prepared, gapJoinM: number): Paths {
  const g = gapJoinM * SCALE;
  if (g <= 0 || a.paths.length === 0 || b.paths.length === 0 || boxGap(a.bounds, b.bounds) > g) return [];
  const r = g / 2;
  // Every bridge point is within g of both pieces, so the strips lie inside this window.
  const window: Box = {
    left: Math.max(a.bounds.left, b.bounds.left) - g - MARGIN,
    bottom: Math.max(a.bounds.bottom, b.bounds.bottom) - g - MARGIN,
    right: Math.min(a.bounds.right, b.bounds.right) + g + MARGIN,
    top: Math.min(a.bounds.top, b.bounds.top) + g + MARGIN,
  };
  // close() at a point depends only on input within g of it, so cutting the inputs to the window grown
  // by g (plus margin) leaves the strips inside the window exactly as they are with the whole pieces.
  // Dilation distributes over union, so each piece is grown (and closed) on its own, only near this pair.
  const cut = grow(window, g + MARGIN);
  const ca = fastClipToBox(a.paths, cut);
  const cb = fastClipToBox(b.paths, cut);
  if (ca.length === 0 || cb.length === 0) return [];
  // Pieces whose parts inside the cut box are further apart than the gap have no bridge (boxes overlapping
  // is not enough for large irregular properties).
  if (boxGap(boundsOf(ca), boundsOf(cb)) > g) return [];
  // Nor do pieces whose edges all stay further apart than the gap: grown by r they do not meet, so together they close
  // just as they do on their own. (Most pairs whose boxes are near.)
  if (edgesApart(ca, cb, g + MARGIN)) return [];
  const ga = grownIn(a, r, cut);
  const gb = grownIn(b, r, cut);
  const both = offset(union([...ga.dilated, ...gb.dilated]), -r);
  const own = union([...ca, ...cb, ...ga.closed, ...gb.closed]);
  const raw = clipToBox(difference(both, own), window);
  if (enclosesLessThan(raw, MIN_AREA / 2)) return []; // rounding slivers only
  const strips = cleanPolygons(raw);
  if (strips.length === 0) return [];
  // Where the two pieces touch, closing also rounds off the inside corners they form (a fillet up to r
  // from the corner). That is a corner of real land, not a gap (rule 6), so a fragment lying wholly
  // within r of where the pieces touch is dropped. A real gap that starts at a touch point reaches
  // further and is kept whole.
  const touch = execute(ClipType.ctIntersection, offset(ca, TOUCH, JoinType.jtMiter), offset(cb, TOUCH, JoinType.jtMiter));
  if (touch.length === 0) return strips.flat();
  const near = offset(touch, r + MARGIN);
  return strips.filter((fragment) => areaOf(difference(fragment, near)) >= MIN_AREA).flat();
}

/** Own strips: at least this big, at least this many times longer than wide, and mostly edged by the property. */
const STRIP_MIN_AREA = 200 * SCALE * SCALE;
const STRIP_MIN_ASPECT = 4;
const STRIP_MAX_OPEN = 0.2;
/** In a piece that is not a whole property land may have been left out on purpose: only road-shaped strips are joined. */
const ROAD_MAX_WIDTH_M = 30;
const ROAD_MIN_ASPECT = 10;
/** A hole this big or smaller, no wider than the gap, between joined pieces is a crossroads leftover. */
const CROSSROADS_AREA = 1000 * SCALE * SCALE;
/** Slivers left where rounded strip ends meet: filled whatever is around them. */
const SPECK_AREA = 100 * SCALE * SCALE;
const SPECK_WIDTH = 3 * SCALE;

const edgeLength = (paths: Paths): number => {
  let sum = 0;
  for (const p of paths) for (let i = 0; i < p.length; i++) sum += Math.hypot(p[i]!.X - p[(i + 1) % p.length]!.X, p[i]!.Y - p[(i + 1) % p.length]!.Y);
  return sum;
};

/** Width (grid units) of a shape and how many times longer than wide it is, as the rectangle with its area and perimeter. */
function stripShape(rings: Paths): { width: number; aspect: number } {
  const a = areaOf(rings);
  const half = edgeLength(rings) / 2;
  const root = half * half - 4 * a;
  if (a <= 0) return { width: 0, aspect: 1 };
  if (root <= 0) return { width: Math.sqrt(a), aspect: 1 };
  const width = (half - Math.sqrt(root)) / 2;
  return { width, aspect: width > 0 ? a / (width * width) : 1 };
}

/**
 * Long thin gaps up to gapJoinM wide through, or into, one property (road reserves). A rounded inside corner of the
 * property is not one: most of its edge is open land, not the property's own edge. In a piece that is not a whole
 * property (some parcels of one, a cut, a drawn shape) only road-shaped strips count, so land left out stays out.
 */
function ownStrips(p: Prepared, gapJoinM: number): Paths {
  const r = (gapJoinM * SCALE) / 2;
  if (r <= 0 || p.paths.length === 0) return [];
  const whole = p.piece.whole === true;
  const gaps = difference(wholeGrown(p, r).closed, p.paths);
  if (enclosesLessThan(gaps, STRIP_MIN_AREA / 2)) return []; // nothing as big as a strip
  const out: Paths = [];
  for (const rings of cleanPolygons(gaps)) {
    const { width, aspect } = stripShape(rings);
    if (areaOf(rings) < STRIP_MIN_AREA || aspect < (whole ? STRIP_MIN_ASPECT : ROAD_MIN_ASPECT)) continue;
    if (!whole && width > ROAD_MAX_WIDTH_M * SCALE) continue;
    const near = fastClipToBox(p.paths, grow(boundsOf(rings), 2 * r + MARGIN));
    const alone = edgeLength(rings);
    // Grown by 2 mm so the shared edge merges whatever the rounding; the 2 mm does not matter to the lengths.
    const shared = (edgeLength(union(near)) + alone - edgeLength(union([...near, ...offset(rings, 2, JoinType.jtMiter)]))) / 2;
    if ((alone - shared) / alone <= STRIP_MAX_OPEN) out.push(...rings);
  }
  return out;
}

/** Small holes of the joined outline that no piece has as a hole or notch of its own: the middle of joined roads. */
function crossroads(polygons: Path[][], sorted: Prepared[], gapJoinM: number): Paths {
  const r = (gapJoinM * SCALE) / 2;
  const out: Paths = [];
  for (const rings of polygons) {
    for (const hole of rings.slice(1)) {
      const solid = area(hole) > 0 ? hole : [...hole].reverse();
      if (area(solid) > CROSSROADS_AREA || offset([solid], -r).length > 0) continue;
      const box = boundsOf([solid]);
      const speck = area(solid) < SPECK_AREA && stripShape([solid]).width < SPECK_WIDTH; // filled whatever is around it
      const around = grow(box, MARGIN);
      const beside = speck ? [] : sorted.filter((p) => p.paths.length && boxGap(p.bounds, around) <= 0);
      // One piece's own hole or notch (closing that piece alone would fill most of it) stays.
      const own = beside.some((p) => {
        const near = fastClipToBox(p.paths, grow(box, 2 * r + MARGIN));
        return areaOf(difference([solid], offset(offset(near, r), -r))) < area(solid) * 0.2;
      });
      if (!own) out.push(...offset([solid], 2, JoinType.jtMiter));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Output.
// ---------------------------------------------------------------------------------------------
/** A vertex this close to another edge (grid units) is threaded onto it (the 1 mm "hot pixel"). */
const HOT = 1.5;
const CELL = 50 * SCALE;

/**
 * Rounding Clipper's intersection points to the 1 mm grid can push a vertex a fraction of a millimetre
 * across a neighbouring edge, which OGC/JTS reports as a self-intersection even though nothing visible is
 * wrong. As in snap rounding, every edge that passes within HOT of another vertex is bent through that
 * vertex (moving the edge by at most 1.5 mm), so near-crossings become touches at a shared vertex; the
 * touches are then separated by splitLoops (spec rule 4).
 */
function threadNearVertices(rings: Path[]): Path[] {
  let current = rings;
  for (let pass = 0; pass < 4; pass++) {
    // Every edge's ends as plain numbers, ring after ring: edge e runs from point e to the next one of its ring.
    const ends: number[] = [];
    const cells = new Map<number, number[]>();
    for (const ring of current) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        const e = ends.length / 4;
        ends.push(a.X, a.Y, b.X, b.Y);
        const x0 = Math.floor((Math.min(a.X, b.X) - HOT) / CELL);
        const x1 = Math.floor((Math.max(a.X, b.X) + HOT) / CELL);
        const y0 = Math.floor((Math.min(a.Y, b.Y) - HOT) / CELL);
        const y1 = Math.floor((Math.max(a.Y, b.Y) + HOT) / CELL);
        for (let cx = x0; cx <= x1; cx++) {
          for (let cy = y0; cy <= y1; cy++) {
            const key = cx * 1_000_003 + cy;
            const list = cells.get(key);
            if (list) list.push(e);
            else cells.set(key, [e]);
          }
        }
      }
    }
    const inserts = new Map<number, { t: number; p: IntPoint }[]>();
    for (const ring of current) {
      for (const v of ring) {
        const { X, Y } = v;
        for (const e of cells.get(Math.floor(X / CELL) * 1_000_003 + Math.floor(Y / CELL)) ?? []) {
          const ax = ends[e * 4]!;
          const bx = ends[e * 4 + 2]!;
          // Further than HOT outside the edge's box is further than HOT from the edge (most of a cell's edges).
          if (ax < bx ? X < ax - HOT || X > bx + HOT : X < bx - HOT || X > ax + HOT) continue;
          const ay = ends[e * 4 + 1]!;
          const by = ends[e * 4 + 3]!;
          if (ay < by ? Y < ay - HOT || Y > by + HOT : Y < by - HOT || Y > ay + HOT) continue;
          if ((X === ax && Y === ay) || (X === bx && Y === by)) continue;
          const dx = bx - ax;
          const dy = by - ay;
          const len2 = dx * dx + dy * dy;
          if (len2 === 0) continue;
          const t = ((X - ax) * dx + (Y - ay) * dy) / len2;
          if (t <= 0 || t >= 1) continue;
          const dist = Math.abs((X - ax) * dy - (Y - ay) * dx) / Math.sqrt(len2);
          if (dist > HOT) continue;
          const list = inserts.get(e) ?? [];
          if (!list.some((q) => q.p.X === X && q.p.Y === Y)) list.push({ t, p: v });
          inserts.set(e, list);
        }
      }
    }
    if (inserts.size === 0) return current;
    let e = 0;
    current = current.map((ring) => {
      const out: Path = [];
      ring.forEach((a) => {
        out.push(a);
        const extra = inserts.get(e++);
        if (extra) out.push(...extra.sort((x, y) => x.t - y.t).map((x) => x.p));
      });
      return out;
    });
  }
  return current;
}

/** Splits a ring wherever it passes through the same vertex twice (defence for OGC validity, rule 4). */
function splitLoops(path: Path): Path[] {
  const seen = new Map<string, number>();
  for (let j = 0; j < path.length; j++) {
    const key = `${path[j]!.X},${path[j]!.Y}`;
    const i = seen.get(key);
    if (i !== undefined) return [...splitLoops(path.slice(i, j)), ...splitLoops([...path.slice(0, i), ...path.slice(j)])];
    seen.set(key, j);
  }
  return path.length >= 3 ? [path] : [];
}

/** Whether `ring` lies inside `shell`, judged at its first vertex that is not on the shell's edge. */
function insideShell(ring: Path, shell: Path): boolean {
  for (const p of ring) {
    const where = Clipper.PointInPolygon(p, shell); // 1 inside, 0 outside, -1 on the edge
    if (where !== -1) return where === 1;
  }
  return false;
}

/** One polygon of the union tree as valid polygons, without artefact parts or holes (rules 4 and 8). */
function polygonsFrom(shell: Path, holes: Path[]): Path[][] {
  const loops = [shell, ...holes].flatMap(splitLoops);
  // Outer rings come back with positive area, holes negative.
  const shells = loops.filter((l) => area(l) > 0 && !isArtefact(l));
  const holeLoops = loops.filter((l) => area(l) < 0 && !isArtefact(l)); // an artefact hole is filled
  if (shells.length <= 1) return shells.map((s) => [s, ...holeLoops]);
  const out = shells.map((s) => [s]);
  for (const hole of holeLoops) {
    const owners = shells.map((s, i) => ({ i, a: area(s) })).filter(({ i }) => insideShell(hole, shells[i]!));
    owners.sort((x, y) => x.a - y.a);
    if (owners[0]) out[owners[0].i]!.push(hole);
  }
  return out;
}

/** Union as a tree: one list of rings (shell first, then holes) per polygon, islands as polygons. */
function unionTree(paths: Paths): Path[][] {
  const { dx, dy } = shiftFor([paths]);
  const c = withQuickTree(newClipper()); // the same tree, far sooner on rings that split often (outlineTree.ts)
  c.AddPaths(shift(paths, -dx, -dy), PolyType.ptSubject, true);
  const tree = new PolyTree();
  c.Execute(ClipType.ctUnion, tree, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  const back = (path: Path): Path => shift([path], dx, dy)[0]!;
  const groups: Path[][] = [];
  const visitOuter = (node: PolyNode): void => {
    const rings = [back(node.Contour())];
    for (const hole of node.Childs()) {
      rings.push(back(hole.Contour()));
      // Islands inside a hole are polygons of their own. (Inside an artefact hole, which is filled,
      // any island is smaller still, so it is an artefact too and is dropped.)
      for (const island of hole.Childs()) visitOuter(island);
    }
    groups.push(rings);
  };
  for (const node of tree.Childs()) visitOuter(node);
  return groups;
}

function regroup(groups: Path[][], flat: Path[]): Path[][] {
  let k = 0;
  return groups.map((g) => {
    const rings = flat.slice(k, k + g.length);
    k += g.length;
    return rings;
  });
}

/** Polygons from a union tree, valid, without artefact parts or holes (rules 4 and 8). */
function cleanPolygons(paths: Paths): Path[][] {
  const out: Path[][] = [];
  let input = paths;
  let groups: Path[][] = [];
  // Union, then thread near-vertices; if anything had to be threaded, union the threaded rings again, until
  // no vertex lies within HOT of another edge (normally the first or second round).
  for (let round = 0; round < 4 && input.length; round++) {
    groups = unionTree(input);
    const rings = groups.flat();
    const threaded = threadNearVertices(rings);
    if (threaded === rings) break;
    input = threaded;
    if (round === 3) groups = regroup(groups, threaded);
  }
  for (const g of groups) out.push(...polygonsFrom(g[0]!, g.slice(1)));
  // Stable order (by lowest-left corner) so equal sets always print the same.
  const corner = (p: Path[]): Box => boundsOf([p[0]!]);
  return out.sort((p, q) => corner(p).left - corner(q).left || corner(p).bottom - corner(q).bottom);
}

function toMultiPolygon(polygons: Path[][]): MultiPolygon | null {
  if (polygons.length === 0) return null;
  return {
    type: 'MultiPolygon',
    coordinates: polygons.map((rings) =>
      rings.map((ring, i) => {
        // GeoJSON (RFC 7946): outer rings anticlockwise, holes clockwise, first point repeated last.
        const ordered = area(ring) > 0 === (i === 0) ? ring : [...ring].reverse();
        const coords = ordered.map(gridToLonLat);
        coords.push([...coords[0]!]);
        return coords;
      }),
    ),
  };
}

/** Shoelace area of a ring of [x, y] pairs, absolute. */
function ringArea(points: [number, number][]): number {
  let sum = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    sum += (points[j]![0] + points[i]![0]) * (points[j]![1] - points[i]![1]);
  }
  return Math.abs(sum) / 2;
}

/** Area in hectares of a lon/lat Polygon or MultiPolygon, measured in the working MGA zone (EPSG:7855 in Victoria). */
export function areaHa(geometry: Polygon | MultiPolygon): number {
  let m2 = 0;
  for (const rings of polygonRings(geometry)) {
    rings.forEach((ring, i) => {
      const a = ringArea(
        ring.map((p) => {
          const [x, y] = toMetres(p);
          return [x - ORIGIN_X, y - ORIGIN_Y];
        }),
      );
      m2 += i === 0 ? a : -a;
    });
  }
  return m2 / 10_000;
}

function checkSettings(settings: LayoutSettings): number {
  const g = settings?.gapJoinM;
  if (typeof g !== 'number' || !Number.isFinite(g) || g < 0 || g > 1000) fail('gapJoinM must be a number of metres from 0 to 1000.');
  return g;
}

function checkKeys(pieces: LandPiece[]): void {
  if (!Array.isArray(pieces)) fail('pieces must be a list.');
  const seen = new Set<string>();
  for (const p of pieces) {
    if (!p || typeof p.key !== 'string' || p.key === '') fail('A land piece has no key.');
    if (seen.has(p.key)) fail(`Two land pieces share the key "${p.key}".`);
    seen.add(p.key);
  }
}

const byKey = (a: Prepared, b: Prepared): number => (a.piece.key < b.piece.key ? -1 : a.piece.key > b.piece.key ? 1 : 0);

/** Land is unioned per 4 km tile (by each piece's lower-left corner), and tile unions are kept, so a click
 * re-unions only its own tile before the tiles are merged. */
const TILE = 4000 * SCALE;
type TileCache = Map<number, { members: Prepared[]; union: Paths }>;

function landUnion(sorted: Prepared[], cache: TileCache): Paths {
  const byTile = new Map<number, Prepared[]>();
  for (const p of sorted) {
    if (p.paths.length === 0) continue;
    const key = Math.floor(p.bounds.left / TILE) * 1_000_003 + Math.floor(p.bounds.bottom / TILE);
    const list = byTile.get(key);
    if (list) list.push(p);
    else byTile.set(key, [p]);
  }
  const results: Paths[] = [];
  for (const key of [...byTile.keys()].sort((a, b) => a - b)) {
    const members = byTile.get(key)!;
    const hit = cache.get(key);
    if (hit && hit.members.length === members.length && hit.members.every((m, i) => m === members[i])) {
      results.push(hit.union);
      continue;
    }
    const merged = unionCascaded(members.map((p) => p.paths));
    cache.set(key, { members, union: merged });
    results.push(merged);
  }
  for (const key of cache.keys()) if (!byTile.has(key)) cache.delete(key);
  return unionCascaded(results);
}

function assemble(
  prepared: Prepared[],
  stripsFor: (a: Prepared, b: Prepared) => Paths,
  gapJoinM: number,
  tiles: TileCache = new Map(),
  ownFor: (p: Prepared) => Paths = (p) => ownStrips(p, gapJoinM),
): Derived {
  const sorted = [...prepared].sort(byKey);
  const strips: Paths = [];
  if (gapJoinM > 0) {
    const g = gapJoinM * SCALE;
    for (let i = 0; i < sorted.length; i++) {
      strips.push(...ownFor(sorted[i]!));
      for (let j = i + 1; j < sorted.length; j++) {
        if (boxGap(sorted[i]!.bounds, sorted[j]!.bounds) <= g) strips.push(...stripsFor(sorted[i]!, sorted[j]!));
      }
    }
  }
  const land = landUnion(sorted, tiles);
  let boundaryPolygons = cleanPolygons(strips.length ? [...land, ...strips] : land);
  if (strips.length) {
    const middles = crossroads(boundaryPolygons, sorted, gapJoinM);
    if (middles.length) {
      strips.push(...middles);
      boundaryPolygons = cleanPolygons([...land, ...strips]);
    }
  }
  const bridgePolygons = strips.length ? cleanPolygons(difference(union(strips), land)) : [];
  const boundary = toMultiPolygon(boundaryPolygons);
  const pfis = new Set(sorted.map((p) => p.piece.propertyPfi).filter((x): x is string => typeof x === 'string' && x !== ''));
  return {
    boundary,
    bridges: toMultiPolygon(bridgePolygons),
    // Exact area of the grid polygons the output is made from; areaHa(boundary) on the saved lon/lat
    // file gives the same figure to well under 0.01 m² (rule 3), which the tests check.
    areaHa: areaOf(boundaryPolygons.flat()) / (SCALE * SCALE) / 10_000,
    propertyCount: pfis.size,
    hasOtherLand: sorted.some((p) => p.piece.whole !== true),
    repaired: sorted.map((p) => p.repair).filter((r): r is RepairNote => r !== null),
  };
}

/** The boundary, bridges and counts for a set of land pieces. Order of `pieces` does not matter. */
export function deriveLayout(pieces: LandPiece[], settings: LayoutSettings): Derived {
  const gapJoinM = checkSettings(settings);
  checkKeys(pieces);
  return assemble(
    pieces.map((p) => prepare(p)),
    (a, b) => bridgeBetween(a, b, gapJoinM),
    gapJoinM,
  );
}

/** Same answers as deriveLayout, but keeps per-piece and per-pair work so one click costs little. */
export class LayoutSession {
  private readonly gapJoinM: number;
  private readonly current = new Map<string, Prepared>();
  /** Every prepared piece seen in this session, current or not (so undo and re-adding are cheap). */
  private readonly preparedCache = new Map<string, Prepared>();
  private readonly pairCache = new Map<string, { a: Prepared; b: Prepared; strips: Paths }>();
  private readonly tiles: TileCache = new Map();
  private readonly ownCache = new Map<string, { p: Prepared; strips: Paths }>();

  constructor(settings: LayoutSettings) {
    this.gapJoinM = checkSettings(settings);
  }

  private prepared(piece: LandPiece): Prepared {
    const fingerprint = fingerprintOf(piece);
    const cached = this.preparedCache.get(piece.key);
    if (cached && cached.fingerprint === fingerprint) {
      cached.piece = piece;
      return cached;
    }
    const fresh = prepare(piece, fingerprint);
    this.preparedCache.set(piece.key, fresh);
    return fresh;
  }

  private strips = (a: Prepared, b: Prepared): Paths => {
    const key = `${a.piece.key}\u0000${b.piece.key}`; // a, b arrive in key order
    const hit = this.pairCache.get(key);
    // Reused only while both pieces are the exact working copies the strips were computed from.
    if (hit && hit.a === a && hit.b === b) return hit.strips;
    const strips = bridgeBetween(a, b, this.gapJoinM);
    this.pairCache.set(key, { a, b, strips });
    return strips;
  };

  private own = (p: Prepared): Paths => {
    const hit = this.ownCache.get(p.piece.key);
    if (hit && hit.p === p) return hit.strips;
    const strips = ownStrips(p, this.gapJoinM);
    this.ownCache.set(p.piece.key, { p, strips });
    return strips;
  };

  private derive(): Derived {
    return assemble([...this.current.values()], this.strips, this.gapJoinM, this.tiles, this.own);
  }

  /** Replaces the whole set of pieces. */
  set(pieces: LandPiece[]): Derived {
    checkKeys(pieces);
    const next = pieces.map((p) => this.prepared(p));
    this.current.clear();
    for (const p of next) this.current.set(p.piece.key, p);
    return this.derive();
  }

  /** Adds a piece, or replaces the piece with the same key. */
  add(piece: LandPiece): Derived {
    checkKeys([piece]);
    this.current.set(piece.key, this.prepared(piece));
    return this.derive();
  }

  /** Removes the piece with this key (no change if it is not there). */
  remove(key: string): Derived {
    this.current.delete(key);
    return this.derive();
  }
}

// ---------------------------------------------------------------------------------------------
// Split property (spec 02, feature 6).
// ---------------------------------------------------------------------------------------------
// A cut line is a polyline drawn across a property; both of its ends must lie outside the property.
// The property is cut along the line exactly: every point of the property lies on the line's left or
// right side, and the two sides together are the property (to the 1 mm working grid). For a point not
// on the line, its side is the side of the line's nearest point (with the usual angle rule where the
// nearest point is a corner of the line); that rule also places any part of the property the line does
// not touch (for example a separate part of a multi-part property). The source geometry is never changed.
//
// The kept side is stored as a point inside it (`keep`): on reload the property is cut again and the
// side of the line that point lies on is kept, so the result does not depend on line direction, click
// position or the order of parts in the property's geometry.

export type SplitProblem = 'short-line' | 'line-crosses-itself' | 'ends-inside' | 'misses' | 'one-side' | 'keep-on-line';

/** A split that cannot be made, with a plain message the editor shows as it is. */
export class SplitError extends Error {
  readonly problem: SplitProblem;
  constructor(problem: SplitProblem, message: string) {
    super(message);
    this.problem = problem;
  }
}

export interface SplitSide {
  geometry: MultiPolygon;
  areaHa: number;
  /** A point well inside this side (lon/lat): stored as `keep` when this side is chosen. */
  point: Position;
}

export interface SplitResult {
  left: SplitSide;
  right: SplitSide;
  /** The property's own area on the same working grid, so left + right can be compared with it. */
  propertyHa: number;
}

/** The stored form of a split piece (docs/aoi-model.md, "Land pieces"). */
export interface SplitSpec {
  pfi: string;
  line: Position[];
  keep: Position;
}

/** Half-width of the cutting strip, grid units (5 mm). The strip only separates the two sides; its
 * land is given back to them, so no area is lost. */
const CUT = 5;

type XY = [number, number];

function lineToGrid(line: Position[]): Path {
  if (!Array.isArray(line)) throw new SplitError('short-line', 'The cut line has no points.');
  const out: Path = [];
  for (const p of line) {
    checkPosition(p);
    const g = toGrid(p);
    const last = out[out.length - 1];
    if (!last || last.X !== g.X || last.Y !== g.Y) out.push(g);
  }
  if (out.length < 2) throw new SplitError('short-line', 'Click at least two points to draw the cut line.');
  return out;
}

const cross = (ax: number, ay: number, bx: number, by: number): number => ax * by - ay * bx;

function gridSelfCrosses(path: Path): boolean {
  const o = (a: IntPoint, b: IntPoint, c: IntPoint): number => Math.sign(cross(b.X - a.X, b.Y - a.Y, c.X - a.X, c.Y - a.Y));
  const on = (a: IntPoint, b: IntPoint, p: IntPoint): boolean =>
    Math.min(a.X, b.X) <= p.X && p.X <= Math.max(a.X, b.X) && Math.min(a.Y, b.Y) <= p.Y && p.Y <= Math.max(a.Y, b.Y);
  for (let i = 0; i + 1 < path.length; i++) {
    for (let j = i + 1; j + 1 < path.length; j++) {
      const [a, b, c, d] = [path[i]!, path[i + 1]!, path[j]!, path[j + 1]!];
      if (j === i + 1) {
        // Neighbours share b; they fail only when the second runs back along the first.
        if (o(a, b, d) === 0 && (on(b, a, d) || on(b, d, a))) return true;
        continue;
      }
      const o1 = o(a, b, c);
      const o2 = o(a, b, d);
      const o3 = o(c, d, a);
      const o4 = o(c, d, b);
      if (o1 !== o2 && o3 !== o4) return true;
      if ((o1 === 0 && on(a, b, c)) || (o2 === 0 && on(a, b, d)) || (o3 === 0 && on(c, d, a)) || (o4 === 0 && on(c, d, b))) return true;
    }
  }
  return false;
}

/** Squared distance from p to the line, and the side (+1 left, −1 right, 0 on the line) of its nearest point. */
function nearest(line: Path, px: number, py: number): { d2: number; side: number } {
  let best = Infinity;
  let side = 0;
  const last = line.length - 1;
  for (let i = 0; i < last; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const dx = b.X - a.X;
    const dy = b.Y - a.Y;
    const len2 = dx * dx + dy * dy;
    let t = ((px - a.X) * dx + (py - a.Y) * dy) / len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = a.X + t * dx;
    const qy = a.Y + t * dy;
    const d2 = (px - qx) ** 2 + (py - qy) ** 2;
    if (d2 >= best) continue;
    best = d2;
    if ((t === 0 && i > 0) || (t === 1 && i + 1 < last)) {
      // Nearest to a corner of the line: use the corner's pseudo-normal (sum of both segments' left normals).
      const v = t === 0 ? a : b;
      const p0 = t === 0 ? line[i - 1]! : a;
      const p2 = t === 0 ? b : line[i + 2]!;
      const l1 = Math.hypot(v.X - p0.X, v.Y - p0.Y);
      const l2 = Math.hypot(p2.X - v.X, p2.Y - v.Y);
      const nx = -(v.Y - p0.Y) / l1 - (p2.Y - v.Y) / l2;
      const ny = (v.X - p0.X) / l1 + (p2.X - v.X) / l2;
      side = Math.sign(nx * (px - v.X) + ny * (py - v.Y));
    } else {
      side = Math.sign(cross(dx, dy, px - a.X, py - a.Y));
    }
  }
  return { d2: best, side };
}

/** A point well inside a polygon (shell first, then holes): the middle of the widest span across it. */
function interiorPoint(rings: Path[]): XY | null {
  const b = boundsOf([rings[0]!]);
  let best: XY | null = null;
  let width = -1;
  for (const f of [0.5, 0.25, 0.75, 0.125, 0.375, 0.625, 0.875]) {
    // Half-integer heights never meet a vertex (vertices are whole grid units).
    const y = Math.floor(b.bottom + (b.top - b.bottom) * f) + 0.5;
    const xs: number[] = [];
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const p = ring[i]!;
        const q = ring[j]!;
        if (p.Y > y !== q.Y > y) xs.push(p.X + ((y - p.Y) * (q.X - p.X)) / (q.Y - p.Y));
      }
    }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      if (xs[k + 1]! - xs[k]! > width) {
        width = xs[k + 1]! - xs[k]!;
        best = [(xs[k]! + xs[k + 1]!) / 2, y];
      }
    }
  }
  return best;
}

/** Whether a grid point is inside the land (outer rings positive, holes negative); null when on an edge. */
function insideLand(paths: Paths, p: IntPoint): boolean | null {
  let winding = 0;
  for (const path of paths) {
    const where = Clipper.PointInPolygon(p, path);
    if (where === -1) return null;
    if (where === 1) winding += area(path) > 0 ? 1 : -1;
  }
  return winding > 0;
}

/** The left half of the cutting strip: thin quads along each segment, plus wedges at the line's corners. */
function leftCover(line: Path, width: number): Paths {
  const quads: Paths = [];
  const normal = (a: IntPoint, b: IntPoint): XY => {
    const len = Math.hypot(b.X - a.X, b.Y - a.Y);
    return [(-(b.Y - a.Y) / len) * width, ((b.X - a.X) / len) * width];
  };
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const [nx, ny] = normal(a, b);
    quads.push([a, b, { X: Math.round(b.X + nx), Y: Math.round(b.Y + ny) }, { X: Math.round(a.X + nx), Y: Math.round(a.Y + ny) }]);
    if (i > 0) {
      const [px, py] = normal(line[i - 1]!, a);
      quads.push([a, { X: Math.round(a.X + px), Y: Math.round(a.Y + py) }, { X: Math.round(a.X + nx), Y: Math.round(a.Y + ny) }]);
    }
  }
  // Each quad on its own (either winding), then together.
  return union(quads.map((q) => (area(q) < 0 ? [...q].reverse() : q)));
}

interface GridSplit {
  left: Path[][];
  right: Path[][];
  line: Path;
  propertyArea: number;
}

function splitOnGrid(geometry: Polygon | MultiPolygon, linePositions: Position[]): GridSplit {
  const land = prepare({ key: 'split', geometry, whole: true }).paths;
  if (land.length === 0) throw new SplitError('misses', 'This property has no area to split.');
  const line = lineToGrid(linePositions);
  if (gridSelfCrosses(line)) {
    throw new SplitError('line-crosses-itself', 'The cut line crosses over itself. Draw it again as one line that does not cross itself.');
  }
  const outside = (p: IntPoint): boolean => insideLand(land, p) === false;
  if (!outside(line[0]!) || !outside(line[line.length - 1]!)) {
    throw new SplitError('ends-inside', 'Start and finish the cut line outside the property, so it goes right across it.');
  }
  const strip = (() => {
    const { dx, dy } = shiftFor([[line]]);
    const co = new ClipperOffset(2, ARC_TOLERANCE);
    co.AddPath(shift([line], -dx, -dy)[0]!, JoinType.jtMiter, EndType.etOpenButt);
    const out: Paths = [];
    co.Execute(out, CUT);
    return shift(out, dx, dy);
  })();
  const pieces = difference(land, strip);
  if (Math.abs(areaOf(pieces) - areaOf(land)) < 0.5) throw new SplitError('misses', 'The cut line does not cross this property.');

  const near2 = (3 * CUT) ** 2;
  const left: Path[] = [];
  const right: Path[] = [];
  for (const rings of unionTree(pieces)) {
    // A piece beside the line takes the side of the line it touches; one that touches both sides wraps
    // around an end of the line (the line stops inside a hole of the property, for example).
    let sides = 0; // bit 1: left, bit 2: right
    for (const ring of rings) {
      for (const p of ring) {
        const n = nearest(line, p.X, p.Y);
        if (n.d2 <= near2 && n.side !== 0) sides |= n.side > 0 ? 1 : 2;
      }
    }
    if (sides === 3) {
      throw new SplitError('ends-inside', 'The cut line must go right across the property, starting and finishing outside it.');
    }
    if (sides === 0) {
      const inner = interiorPoint(rings);
      const n = inner ? nearest(line, inner[0], inner[1]) : { side: 0 };
      sides = n.side >= 0 ? 1 : 2;
    }
    (sides === 1 ? left : right).push(...rings);
  }
  if (left.length === 0 || right.length === 0) {
    throw new SplitError('one-side', 'The cut line does not divide this property into two parts. Draw it right across the property.');
  }
  // Give the strip's land back: its left half to the left side, the rest to the right side.
  const leftStrip = execute(ClipType.ctIntersection, execute(ClipType.ctIntersection, land, strip), leftCover(line, CUT * 2));
  const leftLand = union([...left, ...leftStrip]);
  const rightLand = difference(land, leftLand);
  return { left: cleanPolygons(leftLand), right: cleanPolygons(rightLand), line, propertyArea: areaOf(land) };
}

function sideOf(polygons: Path[][]): SplitSide {
  const largest = [...polygons].sort((a, b) => areaOf(b) - areaOf(a))[0]!;
  const inner = interiorPoint(largest)!;
  const [lon, lat] = mgaInverse(inner[0] / SCALE + ORIGIN_X, inner[1] / SCALE + ORIGIN_Y);
  return {
    geometry: toMultiPolygon(polygons)!,
    areaHa: areaOf(polygons.flat()) / (SCALE * SCALE) / 10_000,
    point: [lon, lat],
  };
}

/**
 * Cuts a property along a line into its left and right sides (seen along the line's direction).
 * Throws SplitError with a plain message when the line cannot split the property.
 */
export function splitProperty(geometry: Polygon | MultiPolygon, line: Position[]): SplitResult {
  const s = splitOnGrid(geometry, line);
  if (s.left.length === 0 || s.right.length === 0) {
    throw new SplitError('one-side', 'The cut line leaves almost nothing on one side. Draw it right across the property.');
  }
  return { left: sideOf(s.left), right: sideOf(s.right), propertyHa: s.propertyArea / (SCALE * SCALE) / 10_000 };
}

/** The kept side of a split: the side of the line that `keep` lies on. */
export function splitKeptSide(geometry: Polygon | MultiPolygon, line: Position[], keep: Position): MultiPolygon {
  checkPosition(keep);
  const s = splitOnGrid(geometry, line);
  const k = toGrid(keep);
  const side = nearest(s.line, k.X, k.Y).side;
  if (side === 0) throw new SplitError('keep-on-line', 'The side to keep could not be told apart from the cut line.');
  const kept = side > 0 ? s.left : s.right;
  if (kept.length === 0) throw new SplitError('one-side', 'The side to keep has no land left.');
  return toMultiPolygon(kept)!;
}

/** A stored split piece as land for deriveLayout / LayoutSession (the same in the browser and on the server). */
export function splitLandPiece(property: Polygon | MultiPolygon, spec: SplitSpec): LandPiece {
  return {
    key: splitPieceKey(spec.pfi, spec.line, spec.keep),
    geometry: splitKeptSide(property, spec.line, spec.keep),
    propertyPfi: spec.pfi,
    whole: false,
  };
}
