// Available land (docs/aoi-model.md, "Turbines and available land contract"): the AOI boundary minus every land
// rule that is on. Pure TypeScript (no DOM, no Node APIs) so it runs in the browser's worker and on the server.
// Input and output are lon/lat GeoJSON; every buffer, union, difference and area is worked out in EPSG:7855 on a
// 1 cm integer grid with Clipper (the same library as the layout geometry). Preliminary prospecting information.
//
// Each rule's exclusion shape = union(buffer(source shapes, the rule's distance)) ∩ boundary, kept per rule in a
// LandSession so changing one rule (or the dwellings) recomputes only that rule and the final difference.
// Source shapes are taken in id order and circles in position order, so the result depends only on the inputs,
// never on the order they arrived in. Only the parts of a source within the rule's distance of the boundary's
// box are used (exact: a buffer near the box depends only on source within that distance).
import * as ClipperModule from 'clipper-lib';
import type { IntPoint, Path, Paths, PolyNode } from 'clipper-lib';
import proj4 from 'proj4';
import { RingIndex } from './ringIndex.ts';
import { INDEXED_RULE_KEYS, LAND_RULE_KEYS, RULE_INFO, ruleDistance, ruleLabel, type IndexedRuleKey, type LandRuleKey, type RuleSettings } from './rules.ts';

const ClipperLib = ((ClipperModule as unknown as { default?: typeof ClipperModule }).default ?? ClipperModule) as typeof ClipperModule;
const { Clipper, ClipperOffset, ClipType, EndType, JoinType, PolyFillType, PolyTree, PolyType } = ClipperLib;

import { wetlandKey } from './wetlands.ts';
import { cellAt, flaggedRects, terrainMeasures, terrainWords, type TerrainGrid, type TerrainLimits, type TerrainMeasures } from './terrain.ts';
import type { ExistingSpacing } from './turbines.ts';
import { preparedRunways, surfaceFootprints, withoutChosenAirports, zoneRects, type PreparedRunway, type RunwayChoices, type TurbineSize } from './runways.ts';
export { RingIndex };

export type Position = number[];
export interface Polygon {
  type: 'Polygon';
  coordinates: Position[][];
}
export interface MultiPolygon {
  type: 'MultiPolygon';
  coordinates: Position[][][];
}

/** One source shape of an indexed rule, as GET /api/land-rules/:key sends it. */
export interface RuleSourceFeature {
  id: string;
  g: { type: string; coordinates: unknown };
  /** Extra attributes some sources keep (Brolga records: year, date, accuracy in metres). */
  a?: { year?: number; date?: string; accM?: number; [field: string]: unknown };
}

/** A house's setback circle (from the Dwellings rules: effective dwellings with radiusM > 0). */
export interface DwellingCircle {
  lon: number;
  lat: number;
  radiusM: number;
}

export interface KeepOutShape {
  id: string;
  geometry: Polygon | MultiPolygon;
}

export interface LandInput {
  boundary: Polygon | MultiPolygon | null;
  /** Normalised rule settings (normaliseRules). */
  rules: RuleSettings;
  /** Source shapes per indexed rule; a rule whose shapes have not arrived is left out (or undefined). */
  sources: Partial<Record<IndexedRuleKey, readonly RuleSourceFeature[]>>;
  dwellingCircles: readonly DwellingCircle[];
  keepOuts: readonly KeepOutShape[];
  /**
   * Per-wetland setbacks from the Brolga & wetlands section (wetlands.ts `wetlandSetbacks`), by wetland key ("408:17",
   * or a hand-drawn wetland's record id). When given, the `wetlands` rule buffers each wetland by its own distance
   * (wetlands not listed, such as "not a wetland", cut nothing) instead of one flat distance for all.
   */
  wetlandSetbacks?: Readonly<Record<string, { m: number; label: string }>>;
  /**
   * Brolga movement corridors (wetlands.ts `wetlandCorridors`): for each pair, the convex hull of the two wetlands'
   * outlines grown by `m` (900 m for a breeding wetland and a home-range member: the hull of the two 900 m buffers;
   * 0 m between two members: the hull of the two outlines). Labelled "Brolga movement corridor".
   */
  wetlandCorridors?: readonly { a: string; b: string; m: number }[];
  /**
   * Ground elevations around the AOI for the terrain rule ("Steep ground or valley", terrain.ts). Undefined = still
   * loading; null = no elevation data on this computer (the rule then cuts nothing and says so).
   */
  terrain?: TerrainGrid | null;
  /**
   * Runways with a chosen size (runways.ts, `settings.runways`) and the turbine they are checked against: part of the
   * airports rule. Each chosen runway (and airport points within 2 km of it) loses its round buffer; the land where
   * this turbine's blade tip would reach the runway's obstacle surfaces is left out instead. Missing or empty = the
   * round buffers only, exactly as before. While `terrain` is undefined (still loading) the rule waits.
   */
  runways?: { choices: RunwayChoices; turbine: TurbineSize };
  /**
   * The existing wind farms' operating and being-built turbines near the AOI, each with its spacing ellipse
   * (existingTurbines.ts `existingSpacings`), for the "Existing turbines' spacing" rule: the union of their ellipses
   * is left out. null = still being read (the rule waits); missing or [] = none (or they could not be read).
   */
  existingTurbines?: readonly ExistingSpacing[] | null;
}

export interface RuleState {
  key: LandRuleKey;
  on: boolean;
  /** The rule's distance in metres (0 for rules without one). */
  m: number;
  /** For indexed rules: whether its source shapes have been given (false = still loading or unavailable). */
  loaded: boolean;
  /** Some of its shapes come within the AOI's reach (box test: the boundary's box grown by the distance). */
  present: boolean;
  /** Land of the AOI this rule covers, ha (worked out only while the rule is on; null when off or not loaded). */
  excludedHa: number | null;
  /** Plain words, e.g. "Within 300 m of a transmission line". */
  label: string;
}

export interface ExclusionReason {
  key: LandRuleKey | 'outside';
  label: string;
}

export interface LandResult {
  boundaryHa: number;
  /** Boundary minus every rule that is on (and loaded). */
  available: MultiPolygon | null;
  availableHa: number;
  rules: RuleState[];
  /** Rules that are on but whose shapes have not been given: the land is not final yet. */
  waitingFor: LandRuleKey[];
  /** Which rules (that are on) cover a lon/lat point, in roll-up order; ["outside"] outside the AOI; [] = free land. */
  whyExcluded(lon: number, lat: number): ExclusionReason[];
  /** Whether a lon/lat point is in the available land. */
  isAvailable(lon: number, lat: number): boolean;
  /** A rule's exclusion shape within the AOI (lon/lat), or null (off, nothing, or not loaded). */
  exclusion(key: LandRuleKey): MultiPolygon | null;
  /** The Brolga movement corridors outside every wetland's own buffer (lon/lat), or null: drawn apart on the map. */
  corridors(): MultiPolygon | null;
  /** The available land for the turbine generator and problem checks (EPSG:7855 metres). */
  availableIndex(): RingIndex;
  boundaryIndex(): RingIndex;
  /**
   * The land the turbine generator may fill (EPSG:7855 metres): a point counts only when it, and the points 5 cm
   * either side of it, are in the available land, inside the boundary and in no rule's exclusion. So a placed
   * turbine never sits on an edge where the problem check could read it the other way, even after its position is
   * rounded to 7 decimals for saving. `edges` are the available land's edge lines (RingIndex.edges).
   */
  fillableLand(): { containsXY(x: number, y: number): boolean; minX: number; minY: number; maxX: number; maxY: number; edges(): Float64Array };
  /** What this update recomputed (rule keys) and how long it took, ms. */
  timing: { recomputed: string[]; ms: number };
}

// ---------------------------------------------------------------------------------------------
// Grid and projection (EPSG:7855, 1 cm).
// ---------------------------------------------------------------------------------------------
const SCALE = 100;
const ORIGIN_X = 500_000;
const ORIGIN_Y = 5_800_000;
/** Largest gap between an arc and the true circle, grid units (25 cm). */
const ARC_TOLERANCE = 0.25 * SCALE;
/** Parts and holes of output under this area are dropped (1 m²), grid units². */
const MIN_AREA = 1 * SCALE * SCALE;
const MGA55 = '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs';
const transform = proj4('EPSG:4326', MGA55);

export const toMga = (lon: number, lat: number): [number, number] => transform.forward([lon, lat]) as [number, number];
export const fromMga = (x: number, y: number): [number, number] => transform.inverse([x, y]) as [number, number];

const toGrid = (lon: number, lat: number): IntPoint => {
  const [x, y] = toMga(lon, lat);
  return { X: Math.round((x - ORIGIN_X) * SCALE), Y: Math.round((y - ORIGIN_Y) * SCALE) };
};
const gridX = (X: number): number => X / SCALE + ORIGIN_X;
const gridY = (Y: number): number => Y / SCALE + ORIGIN_Y;

interface Box {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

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
const boxesMeet = (a: Box, b: Box): boolean => a.left <= b.right && b.left <= a.right && a.bottom <= b.top && b.bottom <= a.top;

/** Clipper's fast exact mode needs coordinates within about ±4.7e7 units; shift each operation to its middle. */
function shiftFor(groups: Paths[]): { dx: number; dy: number } {
  const b = boundsOf(groups.flat());
  if (!Number.isFinite(b.left)) return { dx: 0, dy: 0 };
  const km = SCALE * 1000;
  return { dx: Math.round((b.left + b.right) / 2 / km) * km, dy: Math.round((b.bottom + b.top) / 2 / km) * km };
}
const shift = (paths: Paths, dx: number, dy: number): Paths =>
  dx === 0 && dy === 0 ? paths : paths.map((path) => path.map((p) => ({ X: p.X + dx, Y: p.Y + dy })));

function execute(type: number, subject: Paths, clip: Paths | null, fill: number = PolyFillType.pftNonZero): Paths {
  if (subject.length === 0 && type !== ClipType.ctUnion) return [];
  const { dx, dy } = shiftFor(clip ? [subject, clip] : [subject]);
  const c = new Clipper();
  c.AddPaths(shift(subject, -dx, -dy), PolyType.ptSubject, true);
  if (clip) c.AddPaths(shift(clip, -dx, -dy), PolyType.ptClip, true);
  const out: Paths = [];
  c.Execute(type, out, fill, fill);
  return shift(out, dx, dy);
}
const union = (paths: Paths, fill: number = PolyFillType.pftNonZero): Paths => (paths.length === 0 ? [] : execute(ClipType.ctUnion, paths, null, fill));
function unionCascaded(groups: Paths[]): Paths {
  if (groups.length === 0) return [];
  if (groups.length <= 8) return union(groups.flat());
  const mid = groups.length >> 1;
  return union([...unionCascaded(groups.slice(0, mid)), ...unionCascaded(groups.slice(mid))]);
}
const intersect = (a: Paths, b: Paths): Paths => (a.length === 0 || b.length === 0 ? [] : execute(ClipType.ctIntersection, a, b));
const difference = (a: Paths, b: Paths): Paths => (a.length === 0 ? [] : b.length === 0 ? a : execute(ClipType.ctDifference, a, b));
const boxPath = (b: Box): Path => [
  { X: b.left, Y: b.bottom },
  { X: b.right, Y: b.bottom },
  { X: b.right, Y: b.top },
  { X: b.left, Y: b.top },
];

function offset(closed: Paths, open: Paths, delta: number): Paths {
  if (closed.length === 0 && open.length === 0) return [];
  const { dx, dy } = shiftFor([closed, open]);
  const co = new ClipperOffset(2, ARC_TOLERANCE);
  if (closed.length) co.AddPaths(shift(closed, -dx, -dy), JoinType.jtRound, EndType.etClosedPolygon);
  if (open.length) co.AddPaths(shift(open, -dx, -dy), JoinType.jtRound, EndType.etOpenRound);
  const out: Paths = [];
  co.Execute(out, delta);
  return shift(out, dx, dy);
}

const areaOf = (paths: Paths): number => paths.reduce((sum, p) => sum + Clipper.Area(p), 0);
const ha = (paths: Paths): number => areaOf(paths) / (SCALE * SCALE) / 10_000;

// ---------------------------------------------------------------------------------------------
// Reading lon/lat shapes onto the grid.
// ---------------------------------------------------------------------------------------------
const isPos = (p: unknown): p is number[] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** Rings of one polygon -> a valid grid area (even-odd: holes whatever their winding). */
function polygonToGrid(rings: unknown): Paths {
  if (!Array.isArray(rings)) return [];
  const grid: Paths = [];
  for (const ring of rings) {
    if (!Array.isArray(ring)) continue;
    const path = ring.filter(isPos).map((p) => toGrid(p[0]!, p[1]!));
    if (path.length >= 3) grid.push(path);
  }
  return grid.length ? union(grid, PolyFillType.pftEvenOdd) : [];
}

function polygonalToGrid(geometry: Polygon | MultiPolygon | null | undefined): Paths {
  if (!geometry || !Array.isArray(geometry.coordinates)) return [];
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  const parts = polys.map(polygonToGrid).filter((p) => p.length);
  return parts.length <= 1 ? (parts[0] ?? []) : union(parts.flat());
}

/**
 * Grid cells (250 m) within `d` of the boundary: cells its edges pass through or whose centre is inside it, grown by
 * the distance plus one cell. A source segment touching none of them cannot reach the AOI, so it is not buffered.
 * (Exact: everything within d of the boundary lies in the grown cells.)
 */
class NearMask {
  private readonly cell = 250 * SCALE;
  private readonly i0: number;
  private readonly j0: number;
  private readonly w: number;
  private readonly h: number;
  private readonly bits: Uint8Array;
  constructor(boundary: Paths, d: number) {
    const c = this.cell;
    const box = boundsOf(boundary);
    const r = Math.ceil(d / c) + 1;
    this.i0 = Math.floor(box.left / c) - r;
    this.j0 = Math.floor(box.bottom / c) - r;
    this.w = Math.floor(box.right / c) + r - this.i0 + 1;
    this.h = Math.floor(box.top / c) + r - this.j0 + 1;
    const core = new Uint8Array(this.w * this.h);
    const mark = (X: number, Y: number): void => {
      core[(Math.floor(Y / c) - this.j0) * this.w + (Math.floor(X / c) - this.i0)] = 1;
    };
    for (const path of boundary) {
      for (let i = 0; i < path.length; i++) {
        const a = path[i]!;
        const b = path[(i + 1) % path.length]!;
        // Cells along the edge (its length is split into steps shorter than half a cell).
        const steps = Math.max(1, Math.ceil(Math.hypot(b.X - a.X, b.Y - a.Y) / (c / 2)));
        for (let k = 0; k <= steps; k++) mark(a.X + ((b.X - a.X) * k) / steps, a.Y + ((b.Y - a.Y) * k) / steps);
      }
    }
    for (let j = r; j < this.h - r; j++) {
      for (let i = r; i < this.w - r; i++) {
        if (core[j * this.w + i]) continue;
        const centre = { X: Math.round((i + this.i0 + 0.5) * c), Y: Math.round((j + this.j0 + 0.5) * c) };
        let winding = 0;
        for (const path of boundary) if (Clipper.PointInPolygon(centre, path) !== 0) winding += Clipper.Area(path) > 0 ? 1 : -1;
        if (winding > 0) core[j * this.w + i] = 1;
      }
    }
    // Grow by r cells: along rows, then along columns (a square of side 2r + 1).
    const rows = new Uint8Array(core.length);
    for (let j = 0; j < this.h; j++) {
      let last = -Infinity;
      for (let i = 0; i < this.w; i++) {
        if (core[j * this.w + i]) last = i;
        if (i - last <= r) rows[j * this.w + i] = 1;
      }
      let next = Infinity;
      for (let i = this.w - 1; i >= 0; i--) {
        if (core[j * this.w + i]) next = i;
        if (next - i <= r) rows[j * this.w + i] = 1;
      }
    }
    this.bits = new Uint8Array(core.length);
    for (let i = 0; i < this.w; i++) {
      let last = -Infinity;
      for (let j = 0; j < this.h; j++) {
        if (rows[j * this.w + i]) last = j;
        if (j - last <= r) this.bits[j * this.w + i] = 1;
      }
      let next = Infinity;
      for (let j = this.h - 1; j >= 0; j--) {
        if (rows[j * this.w + i]) next = j;
        if (next - j <= r) this.bits[j * this.w + i] = 1;
      }
    }
  }
  /** Whether a box (grid units) touches a near cell. */
  touches(left: number, bottom: number, right: number, top: number): boolean {
    const c = this.cell;
    const i0 = Math.max(0, Math.floor(left / c) - this.i0);
    const i1 = Math.min(this.w - 1, Math.floor(right / c) - this.i0);
    const j0 = Math.max(0, Math.floor(bottom / c) - this.j0);
    const j1 = Math.min(this.h - 1, Math.floor(top / c) - this.j0);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (this.bits[j * this.w + i]) return true;
    return false;
  }
}

/** Runs of a line's grid vertices whose segments reach into the window (the rest cannot matter). */
function lineRuns(coords: unknown, window: Box, mask: NearMask | null = null): Paths {
  if (!Array.isArray(coords)) return [];
  const pts = coords.filter(isPos).map((p) => toGrid(p[0]!, p[1]!));
  const runs: Paths = [];
  let run: Path = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const meets =
      Math.max(a.X, b.X) >= window.left &&
      Math.min(a.X, b.X) <= window.right &&
      Math.max(a.Y, b.Y) >= window.bottom &&
      Math.min(a.Y, b.Y) <= window.top &&
      (!mask || mask.touches(Math.min(a.X, b.X), Math.min(a.Y, b.Y), Math.max(a.X, b.X), Math.max(a.Y, b.Y)));
    if (meets) {
      if (run.length === 0) run.push(a);
      run.push(b);
    } else if (run.length) {
      runs.push(run);
      run = [];
    }
  }
  if (run.length) runs.push(run);
  return runs;
}

/** Lines are thinned before buffering: no vertex moves the line by more than this (grid units, 0.5 m), so the
 * buffer's edge is within 0.5 m of the exact one. Road and watercourse lines often carry a vertex every few metres;
 * each would add a round join to the buffer, which made one buffer of a busy area take several seconds. */
const LINE_TOLERANCE = 0.5 * SCALE;

/** Douglas-Peucker on a grid path (ends kept). */
function thin(path: Path, tol: number): Path {
  if (path.length <= 2) return path;
  const keep = new Uint8Array(path.length);
  keep[0] = 1;
  keep[path.length - 1] = 1;
  const stack: [number, number][] = [[0, path.length - 1]];
  const tol2 = tol * tol;
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const a = path[i]!;
    const b = path[j]!;
    const dx = b.X - a.X;
    const dy = b.Y - a.Y;
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const p = path[k]!;
      let d2: number;
      if (len2 === 0) d2 = (p.X - a.X) ** 2 + (p.Y - a.Y) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((p.X - a.X) * dx + (p.Y - a.Y) * dy) / len2));
        d2 = (a.X + t * dx - p.X) ** 2 + (a.Y + t * dy - p.Y) ** 2;
      }
      if (d2 > worst) {
        worst = d2;
        at = k;
      }
    }
    if (worst > tol2) {
      keep[at] = 1;
      stack.push([i, at], [at, j]);
    }
  }
  return path.filter((_, k) => keep[k] === 1);
}

/** Buffer of many open lines, in groups of nearby lines joined in a balanced tree (much quicker than one call). */
function bufferLines(open: Paths, d: number): Paths {
  const lines = open.map((p) => thin(p, LINE_TOLERANCE));
  if (lines.length <= 64) return offset([], lines, d);
  // Group by position (the order of each line's first point along a 2 km grid), keeping the input order otherwise.
  const cell = 2000 * SCALE;
  const keyed = lines.map((p, i) => ({ p, i, k: Math.floor(p[0]!.X / cell) * 100_000 + Math.floor(p[0]!.Y / cell) }));
  keyed.sort((a, b) => a.k - b.k || a.i - b.i);
  const groups: Paths[] = [];
  for (let g = 0; g < keyed.length; g += 64) groups.push(offset([], keyed.slice(g, g + 64).map((x) => x.p), d));
  return unionCascaded(groups);
}

/** Segments for a circle so the chord stays within ARC_TOLERANCE of the arc. */
function circleSegments(radius: number): number {
  const n = Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - ARC_TOLERANCE / radius)));
  return Math.min(1024, Math.max(32, n));
}

/** A circle around a grid point, anticlockwise (radius in grid units). Vertices sit outside the true circle by
 * at most half the tolerance on the chords' middles, so it covers the circle within 1.3 cm. */
function circlePath(c: IntPoint, radius: number): Path {
  const n = circleSegments(radius);
  const r = radius / Math.cos(Math.PI / n); // circumscribed: the chords touch the true circle
  const out: Path = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    out.push({ X: Math.round(c.X + r * Math.cos(a)), Y: Math.round(c.Y + r * Math.sin(a)) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Output.
// ---------------------------------------------------------------------------------------------
/** Union as polygons (shell then holes), parts and holes under 1 m² dropped, in a stable order. */
function polygonsOf(paths: Paths): Path[][] {
  if (paths.length === 0) return [];
  const { dx, dy } = shiftFor([paths]);
  const c = new Clipper();
  c.AddPaths(shift(paths, -dx, -dy), PolyType.ptSubject, true);
  const tree = new PolyTree();
  c.Execute(ClipType.ctUnion, tree, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  const back = (path: Path): Path => shift([path], dx, dy)[0]!;
  const out: Path[][] = [];
  const visit = (node: PolyNode): void => {
    const shell = node.Contour();
    if (Math.abs(Clipper.Area(shell)) >= MIN_AREA) {
      const rings = [back(shell)];
      for (const hole of node.Childs()) if (Math.abs(Clipper.Area(hole.Contour())) >= MIN_AREA) rings.push(back(hole.Contour()));
      out.push(rings);
    }
    for (const hole of node.Childs()) for (const island of hole.Childs()) visit(island);
  };
  for (const node of tree.Childs()) visit(node);
  const corner = (p: Path[]): Box => boundsOf([p[0]!]);
  return out.sort((p, q) => corner(p).left - corner(q).left || corner(p).bottom - corner(q).bottom);
}

/**
 * Shapes for the map are cleaned of what no turbine can use and what the map cannot draw: hairline slits and cracks
 * (the AOI outline's, a road between two properties) narrower than this are closed, and for free land spikes and
 * slivers narrower than this are removed. Left in, the map's triangulation drew them as stray overlapping triangles
 * (owner, 24 Nov 2026). Only the drawing changes: areas, `isAvailable` and turbine placement use the exact shape (m).
 */
export const DRAW_CLEAN_M = 2;

function miterOffset(paths: Paths, delta: number): Paths {
  if (paths.length === 0) return [];
  const { dx, dy } = shiftFor([paths]);
  const co = new ClipperOffset(2, ARC_TOLERANCE);
  co.AddPaths(shift(paths, -dx, -dy), JoinType.jtMiter, EndType.etClosedPolygon);
  const out: Paths = [];
  co.Execute(out, delta);
  return shift(out, dx, dy);
}

/**
 * The shape as drawn: zero-width spikes and back-and-forth edges dropped, slits under DRAW_CLEAN_M closed and, with
 * `open` (free land only, so excluded land is never hidden), parts and arms under DRAW_CLEAN_M wide removed.
 * Square (mitred) corners, so ordinary corners keep their place.
 */
function forDrawing(paths: Paths, open: boolean): Paths {
  if (paths.length === 0) return paths;
  const r = Math.round((DRAW_CLEAN_M / 2) * SCALE);
  let out = union(Clipper.CleanPolygons(paths, 0.05 * SCALE));
  if (open) out = miterOffset(miterOffset(out, -r), r);
  return miterOffset(miterOffset(out, r), -r);
}

const round7 = (v: number): number => Math.round(v * 1e7) / 1e7;

function toMultiPolygon(polygons: Path[][]): MultiPolygon | null {
  if (polygons.length === 0) return null;
  return {
    type: 'MultiPolygon',
    coordinates: polygons.map((rings) =>
      rings.map((ring, i) => {
        const ordered = Clipper.Area(ring) > 0 === (i === 0) ? ring : [...ring].reverse();
        const coords: number[][] = [];
        for (const p of ordered) {
          const [lon, lat] = fromMga(gridX(p.X), gridY(p.Y));
          const at = [round7(lon), round7(lat)];
          const last = coords[coords.length - 1];
          // Points that round to the same place are written once (no zero-length edges).
          if (!last || last[0] !== at[0] || last[1] !== at[1]) coords.push(at);
        }
        const first = coords[0]!;
        const end = coords[coords.length - 1]!;
        if (coords.length > 1 && end[0] === first[0] && end[1] === first[1]) coords.pop();
        coords.push([...first]);
        return coords;
      }),
    ),
  };
}

function ringIndexOf(paths: Paths): RingIndex {
  return new RingIndex(
    paths.map((path) => {
      const flat = new Float64Array(path.length * 2);
      path.forEach((p, i) => {
        flat[2 * i] = gridX(p.X);
        flat[2 * i + 1] = gridY(p.Y);
      });
      return flat;
    }),
  );
}

// ---------------------------------------------------------------------------------------------
// Fingerprints (cheap, deterministic).
// ---------------------------------------------------------------------------------------------
function fnv(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return `${h1.toString(36)}.${h2.toString(36)}.${text.length}`;
}

// ---------------------------------------------------------------------------------------------
// One rule's exclusion within the AOI.
// ---------------------------------------------------------------------------------------------
interface Prepared {
  paths: Paths;
  box: Box;
  fp: string;
}

interface RuleCache {
  fp: string;
  /** Exclusion within the AOI (grid). */
  paths: Paths;
  present: boolean;
  excludedHa: number;
  index: RingIndex | null;
  geometry: MultiPolygon | null | undefined;
  /** Houses only: circle centres and radii (metres) for the label. */
  circles?: { x: number; y: number; r: number }[];
  /** Wetlands with their own setbacks: each distance's shape and label, largest distance first. */
  wetlandGroups?: { label: string; m: number; paths: Paths; index: RingIndex | null }[];
  /** Terrain rule: the grid, its measures and the limits, for the words at a point. */
  terrain?: { grid: TerrainGrid; m: TerrainMeasures; limits: TerrainLimits };
  /** Airports rule with chosen runways: where the turbine reaches a runway's surfaces (for the words at a point). */
  runwayZone?: { paths: Paths; index: RingIndex | null };
  /** Existing turbines' spacing: each ellipse (metres) and its wind farm, for the words at a point. */
  existing?: { x: number; y: number; a: number; b: number; cos: number; sin: number; project: string }[];
}

/** Measures per grid (a grid object is never changed once made). */
const measuresOf = new WeakMap<TerrainGrid, TerrainMeasures>();
const terrainMeasuresCached = (g: TerrainGrid): TerrainMeasures => {
  let m = measuresOf.get(g);
  if (!m) measuresOf.set(g, (m = terrainMeasures(g)));
  return m;
};

/** Steep or valley cells of the grid as one shape, within the AOI. */
function terrainExclusion(grid: TerrainGrid, limits: TerrainLimits, boundary: Prepared): { paths: Paths; present: boolean; terrain: NonNullable<RuleCache['terrain']> } {
  const m = terrainMeasuresCached(grid);
  const rects: Paths = [];
  for (const [x0, y0, x1, y1] of flaggedRects(grid, m, limits)) {
    const l = Math.round((x0 - ORIGIN_X) * SCALE);
    const r = Math.round((x1 - ORIGIN_X) * SCALE);
    const b = Math.round((y0 - ORIGIN_Y) * SCALE);
    const t = Math.round((y1 - ORIGIN_Y) * SCALE);
    if (!boxesMeet({ left: l, right: r, bottom: b, top: t }, boundary.box)) continue;
    rects.push([{ X: l, Y: b }, { X: r, Y: b }, { X: r, Y: t }, { X: l, Y: t }]);
  }
  const paths = rects.length ? intersect(union(rects), boundary.paths) : [];
  return { paths, present: true, terrain: { grid, m, limits } };
}

/** Airports with chosen runways: the round buffers left, plus where the turbine would reach a runway's surfaces. */
function airportExclusion(features: readonly RuleSourceFeature[], m: number, runways: NonNullable<LandInput['runways']>, terrain: TerrainGrid | null, boundary: Prepared): { paths: Paths; present: boolean; zone: Paths } {
  const round = indexedExclusion(withoutChosenAirports(features, runways.choices), m, boundary);
  const b = boundary.box;
  const box: [number, number, number, number] = [gridX(b.left), gridY(b.bottom), gridX(b.right), gridY(b.top)];
  const rects: Paths = zoneRects(preparedRunways(runways.choices), runways.turbine, terrain, box).map(([x0, y0, x1, y1]) => {
    const l = Math.round((x0 - ORIGIN_X) * SCALE);
    const r = Math.round((x1 - ORIGIN_X) * SCALE);
    const bt = Math.round((y0 - ORIGIN_Y) * SCALE);
    const t = Math.round((y1 - ORIGIN_Y) * SCALE);
    return [{ X: l, Y: bt }, { X: r, Y: bt }, { X: r, Y: t }, { X: l, Y: t }];
  });
  const zone = rects.length ? intersect(union(rects), boundary.paths) : [];
  return { paths: zone.length ? union([...round.paths, ...zone]) : round.paths, present: round.present || zone.length > 0, zone };
}

/** Surfaces whose outline a red edge may follow (the strip and the steep sides are left as cells). */
const SMOOTH_KINDS = new Set(['approach', 'take-off', 'level', 'cone']);

/** Does the segment a-b pass through the box [x0, y0, x1, y1]? (Liang-Barsky) */
function segmentMeetsBox(a: [number, number], b: [number, number], box: [number, number, number, number]): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - box[0]], [dx, box[2] - a[0]], [-dy, a[1] - box[1]], [dy, box[3] - a[1]]] as const) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/**
 * Where the turbine would reach the runways' surfaces, as one shape for the map (owner, 26 Nov 2026: "make this a
 * smooth line"). Worked out cell by cell as before (zoneRects); a row of red cells next to the outline of the surface
 * that made it red is grown by half a cell and cut along that outline, so where the red edge is the surface's edge it
 * follows the dashed line; edges set by the ground keep their cells. Drawing only: the land rule uses the cells.
 */
export function runwayZoneShape(
  runways: readonly PreparedRunway[],
  turbine: TurbineSize,
  grid: TerrainGrid | null | undefined,
  box: [number, number, number, number],
  opts: { stepM?: number } = {},
): MultiPolygon | null {
  const reasons: string[] = [];
  const rects = zoneRects(runways, turbine, grid, box, { ...opts, reasons });
  if (!rects.length) return null;
  const step = grid?.step ?? opts.stepM ?? 25;
  const toPath = ([x0, y0, x1, y1]: [number, number, number, number]): Path => {
    const l = Math.round((x0 - ORIGIN_X) * SCALE);
    const r = Math.round((x1 - ORIGIN_X) * SCALE);
    const bt = Math.round((y0 - ORIGIN_Y) * SCALE);
    const t = Math.round((y1 - ORIGIN_Y) * SCALE);
    return [{ X: l, Y: bt }, { X: r, Y: bt }, { X: r, Y: t }, { X: l, Y: t }];
  };
  const foot = new Map<string, { edges: [[number, number], [number, number]][]; paths: Paths }>();
  const footOf = (why: string): { edges: [[number, number], [number, number]][]; paths: Paths } | null => {
    const [i, kind] = why.split('|');
    const rw = runways[Number(i)];
    if (!rw || !kind || !SMOOTH_KINDS.has(kind)) return null;
    let f = foot.get(why);
    if (!f) {
      const rings = surfaceFootprints(rw).filter((o) => o.kind === kind).map((o) => o.ring);
      const edges: [[number, number], [number, number]][] = [];
      for (const ring of rings) for (let k = 1; k < ring.length; k++) edges.push([ring[k - 1]!, ring[k]!]);
      f = { edges, paths: union(rings.map((ring) => ring.map(([x, y]) => ({ X: Math.round((x - ORIGIN_X) * SCALE), Y: Math.round((y - ORIGIN_Y) * SCALE) })))) };
      foot.set(why, f);
    }
    return f;
  };
  const plain: Paths = [];
  const grown = new Map<string, Paths>();
  rects.forEach((rect, i) => {
    const why = reasons[i] ?? '';
    const f = footOf(why);
    // Next to that surface's outline (within a cell and a half): grown, to be cut along it.
    const near: [number, number, number, number] = [rect[0] - step * 1.5, rect[1] - step * 1.5, rect[2] + step * 1.5, rect[3] + step * 1.5];
    if (f && f.edges.some(([a, b]) => segmentMeetsBox(a, b, near))) {
      const g = step / 2 + 0.5;
      grown.set(why, [...(grown.get(why) ?? []), toPath([rect[0] - g, rect[1] - g, rect[2] + g, rect[3] + g])]);
    } else plain.push(toPath(rect));
  });
  const parts: Paths[] = [union(plain)];
  for (const [why, paths] of grown) parts.push(intersect(union(paths), footOf(why)!.paths));
  return toMultiPolygon(polygonsOf(union(parts.flat())));
}

const hasRunways = (input: LandInput): boolean => !!input.runways && Object.keys(input.runways.choices).length > 0;

function sortedById<T extends { id: string }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Buffer of an indexed rule's source shapes by m metres, within the AOI. */
function indexedExclusion(features: readonly RuleSourceFeature[], m: number, boundary: Prepared): { paths: Paths; present: boolean } {
  const { shape, present } = indexedShape(features, m, boundary);
  return { paths: intersect(shape, boundary.paths), present };
}

/**
 * The whole buffer of an indexed rule's shapes near the AOI (not cut to the AOI; also circles that stop short of it), in lon/lat: what the map draws
 * for the rule (the Airports section's buffer), the same shapes `deriveLand` keeps turbines out of.
 */
export function ruleBuffer(features: readonly RuleSourceFeature[], m: number, boundary: Polygon | MultiPolygon | null | undefined): MultiPolygon | null {
  const paths = polygonalToGrid(boundary);
  if (!paths.length || !(m > 0)) return null;
  const { shape } = indexedShape(features, m, { paths, box: boundsOf(paths), fp: '' }, false);
  return toMultiPolygon(polygonsOf(shape));
}

/**
 * The AOI and everything within `m` metres of it (lon/lat): the area a section sums "within 5 km" over. Arcs are
 * kept within m / 2000 of the true circle (2.5 m at 5 km), which is far cheaper than the land's 25 cm on a
 * many-cornered boundary and changes a 5 km area by well under 0.1 %. Null without a boundary.
 */
export function aroundArea(boundary: Polygon | MultiPolygon | null | undefined, m: number): MultiPolygon | null {
  const paths = polygonalToGrid(boundary);
  if (!paths.length) return null;
  if (!(m > 0)) return toMultiPolygon(polygonsOf(paths));
  const { dx, dy } = shiftFor([paths]);
  const co = new ClipperOffset(2, Math.max(ARC_TOLERANCE, (m * SCALE) / 2000));
  co.AddPaths(shift(paths, -dx, -dy), JoinType.jtRound, EndType.etClosedPolygon);
  const out: Paths = [];
  co.Execute(out, Math.round(m * SCALE));
  return toMultiPolygon(polygonsOf(union(shift(out, dx, dy))));
}

function indexedShape(features: readonly RuleSourceFeature[], m: number, boundary: Prepared, reachingOnly = true): { shape: Paths; present: boolean } {
  const d = Math.round(m * SCALE);
  const reach = grow(boundary.box, d + SCALE);
  const closed: Paths[] = [];
  const open: Paths = [];
  const circles: Paths = [];
  let present = false;
  const clipBox = boxPath(grow(reach, d + SCALE));
  const mask = reachingOnly && boundary.paths.length ? new NearMask(boundary.paths, d + SCALE) : null;
  for (const f of sortedById(features)) {
    const g = f.g;
    if (!g || typeof g !== 'object') continue;
    const add = (type: string, coords: unknown): void => {
      if (type === 'Point') {
        if (!isPos(coords)) return;
        const c = toGrid(coords[0]!, coords[1]!);
        if (c.X < reach.left - d || c.X > reach.right + d || c.Y < reach.bottom - d || c.Y > reach.top + d) return;
        if (mask && !mask.touches(c.X, c.Y, c.X, c.Y)) return;
        present = true;
        if (d > 0) circles.push(circlePath(c, d));
      } else if (type === 'LineString') {
        const runs = lineRuns(coords, reach, mask);
        if (runs.length) present = true;
        if (d > 0) open.push(...runs);
      } else if (type === 'Polygon') {
        const grid = polygonToGrid(coords);
        if (grid.length === 0 || !boxesMeet(boundsOf(grid), reach)) return;
        present = true;
        closed.push(intersect(grid, [clipBox]));
      } else if (type === 'MultiPoint' || type === 'MultiLineString' || type === 'MultiPolygon') {
        if (Array.isArray(coords)) for (const part of coords) add(type.slice(5), part);
      }
    };
    add(g.type, g.coordinates);
  }
  const polygons = unionCascaded(closed.filter((p) => p.length));
  let shape: Paths;
  if (d > 0) {
    const grownShape = union([...offset(polygons, [], d), ...bufferLines(open, d)]);
    shape = circles.length ? union([...grownShape, ...unionCascaded(circles.map((c) => [c]))]) : grownShape;
  } else {
    shape = polygons; // points and lines need a distance above 0 m; areas are used as drawn
  }
  return { shape, present };
}

/** Wetlands buffered each by its own setback (keys from `wetlandKey`), within the AOI, grouped by label. */
/** Convex hull (Andrew's monotone chain) of grid points, counter-clockwise, as one Clipper path. */
export function convexHull(points: readonly IntPoint[]): Path {
  const pts = [...points].sort((a, b) => a.X - b.X || a.Y - b.Y);
  if (pts.length < 3) return pts.map((p) => ({ X: p.X, Y: p.Y }));
  const cross = (o: IntPoint, a: IntPoint, b: IntPoint): number => (a.X - o.X) * (b.Y - o.Y) - (a.Y - o.Y) * (b.X - o.X);
  const lower: IntPoint[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: IntPoint[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)].map((p) => ({ X: p.X, Y: p.Y }));
}

export const CORRIDOR_LABEL = 'Brolga movement corridor';

/** Grown wetland pieces by feature, distance and shape (kept across land updates; bounded). */
const grownPieces = new Map<string, Paths>();
function grownPiece(f: RuleSourceFeature, d: number, polys: Paths[]): Paths {
  const id = `${f.id}|${d}|${fnv(JSON.stringify(f.g))}`;
  let got = grownPieces.get(id);
  if (!got) {
    if (grownPieces.size > 20_000) grownPieces.clear();
    got = union(offset(unionCascaded(polys), [], d));
    grownPieces.set(id, got);
  }
  return got;
}

function wetlandExclusion(
  features: readonly RuleSourceFeature[],
  setbacks: Readonly<Record<string, { m: number; label: string }>>,
  boundary: Prepared,
  corridors: readonly { a: string; b: string; m: number }[] = [],
): { paths: Paths; present: boolean; groups: { label: string; m: number; paths: Paths; index: null }[] } {
  const byLabel = new Map<string, { m: number; polys: Paths[] }>();
  // Every wetland's outline in grid units (for the corridors' hulls, also wetlands whose own buffer is far away).
  const outlines = new Map<string, Paths[]>();
  let present = false;
  for (const f of sortedById(features)) {
    const s = setbacks[wetlandKey(f.id)];
    if (!s || !f.g) continue;
    const polys: Paths[] = [];
    const add = (type: string, coords: unknown): void => {
      if (type === 'Polygon') {
        const grid = polygonToGrid(coords);
        if (grid.length) polys.push(grid);
      } else if (type === 'MultiPolygon' && Array.isArray(coords)) coords.forEach((c) => add('Polygon', c));
    };
    add(f.g.type, f.g.coordinates);
    const own = outlines.get(wetlandKey(f.id)) ?? [];
    own.push(...polys);
    outlines.set(wetlandKey(f.id), own);
    const d = Math.round(s.m * SCALE);
    const reach = grow(boundary.box, d + SCALE);
    const near = polys.filter((p) => boxesMeet(boundsOf(p), reach));
    if (!near.length) continue;
    present = true;
    const g = byLabel.get(s.label) ?? { m: s.m, polys: [] };
    // Each wetland piece is grown once per distance and kept: an answer then only regrows what changed.
    g.polys.push(d > 0 ? grownPiece(f, d, near) : unionCascaded(near));
    byLabel.set(s.label, g);
  }
  const groups = [...byLabel.entries()]
    .map(([label, g]) => ({ label, m: g.m, paths: intersect(unionCascaded(g.polys), boundary.paths), index: null }))
    .sort((a, b) => b.m - a.m || (a.label < b.label ? -1 : 1));
  // Corridors: listed after every buffer, so "why" names a corridor only where no buffer covers the point.
  // Growing a union of hulls once equals growing each hull (a Minkowski sum distributes over a union), so the
  // hulls are grouped by distance and each group is grown in one go: far cheaper than one offset per pair.
  const byM = new Map<number, Path[]>();
  for (const c of [...corridors].sort((x, y) => (x.a + x.b < y.a + y.b ? -1 : 1))) {
    const pa = outlines.get(c.a);
    const pb = outlines.get(c.b);
    if (!pa?.length || !pb?.length) continue;
    const pts: IntPoint[] = [];
    for (const polys of [pa, pb]) for (const p of polys) for (const pt of p[0] ?? []) pts.push(pt);
    const hull = convexHull(pts);
    if (hull.length < 3) continue;
    const d = Math.round(c.m * SCALE);
    const near = grow(boundary.box, d + SCALE);
    if (!boxesMeet(boundsOf([hull]), near)) continue;
    byM.set(d, [...(byM.get(d) ?? []), hull]);
  }
  const hulls: Paths[] = [];
  for (const [d, list] of [...byM.entries()].sort((x, y) => x[0] - y[0])) {
    const merged = union(list);
    hulls.push(d > 0 ? union(offset(merged, [], d)) : merged);
  }
  if (hulls.length) {
    present = true;
    groups.push({ label: CORRIDOR_LABEL, m: 0, paths: intersect(unionCascaded(hulls), boundary.paths), index: null });
  }
  return { paths: unionCascaded(groups.map((g) => g.paths).filter((p) => p.length)), present, groups };
}

function circlesExclusion(circles: readonly DwellingCircle[], boundary: Prepared): { paths: Paths; present: boolean; centres: { x: number; y: number; r: number }[] } {
  const sorted = [...circles].filter((c) => Number.isFinite(c.lon) && Number.isFinite(c.lat) && c.radiusM > 0).sort((a, b) => a.lon - b.lon || a.lat - b.lat || a.radiusM - b.radiusM);
  const paths: Paths[] = [];
  const centres: { x: number; y: number; r: number }[] = [];
  for (const c of sorted) {
    const g = toGrid(c.lon, c.lat);
    const r = Math.round(c.radiusM * SCALE);
    if (!boxesMeet({ left: g.X - r, right: g.X + r, bottom: g.Y - r, top: g.Y + r }, boundary.box)) continue;
    paths.push([circlePath(g, r)]);
    centres.push({ x: gridX(g.X), y: gridY(g.Y), r: c.radiusM });
  }
  const shape = intersect(unionCascaded(paths), boundary.paths);
  return { paths: shape, present: centres.length > 0, centres };
}

function keepOutExclusion(keepOuts: readonly KeepOutShape[], boundary: Prepared): { paths: Paths; present: boolean } {
  const parts = sortedById(keepOuts).map((k) => polygonalToGrid(k.geometry)).filter((p) => p.length && boxesMeet(boundsOf(p), boundary.box));
  return { paths: intersect(unionCascaded(parts), boundary.paths), present: parts.length > 0 };
}

/** Vertices per existing turbine's ellipse (circumscribed: the polygon covers the true ellipse). */
const ELLIPSE_SEGMENTS = 128;

/** Existing turbines in a stable order (by id, then position); anything that is not a list counts as none. */
const sortedExisting = (list: readonly ExistingSpacing[] | null | undefined): ExistingSpacing[] =>
  (Array.isArray(list) ? [...list] : []).filter((t) => Number.isFinite(t.lon) && Number.isFinite(t.lat) && t.alongM > 0 && t.acrossM > 0).sort((p, q) => (p.id < q.id ? -1 : p.id > q.id ? 1 : p.lon - q.lon || p.lat - q.lat));

/** An ellipse's box on the grid (its half-extents along x and y). */
function ellipseBox(c: IntPoint, t: ExistingSpacing): Box {
  const angle = (t.angleDeg * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const hx = Math.hypot(t.alongM * cos, t.acrossM * sin) * SCALE * 1.001 + 2;
  const hy = Math.hypot(t.alongM * sin, t.acrossM * cos) * SCALE * 1.001 + 2;
  return { left: c.X - hx, right: c.X + hx, bottom: c.Y - hy, top: c.Y + hy };
}

/**
 * The existing turbines' spacing ellipses within the AOI: each centre's ellipse (the one drawn on the map, long axis
 * along the AOI's wind) as a polygon circumscribing it, so every point inside a true ellipse is left out.
 */
function existingExclusion(list: readonly ExistingSpacing[], boundary: Prepared): { paths: Paths; present: boolean; existing: NonNullable<RuleCache['existing']> } {
  const parts: Paths[] = [];
  const existing: NonNullable<RuleCache['existing']> = [];
  const k = 1 / Math.cos(Math.PI / ELLIPSE_SEGMENTS);
  for (const t of sortedExisting(list)) {
    const c = toGrid(t.lon, t.lat);
    if (!boxesMeet(ellipseBox(c, t), boundary.box)) continue;
    const angle = (t.angleDeg * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const a = t.alongM * SCALE * k;
    const b = t.acrossM * SCALE * k;
    const path: Path = [];
    for (let i = 0; i < ELLIPSE_SEGMENTS; i++) {
      const th = (2 * Math.PI * i) / ELLIPSE_SEGMENTS;
      const u = a * Math.cos(th);
      const v = b * Math.sin(th);
      path.push({ X: Math.round(c.X + cos * u - sin * v), Y: Math.round(c.Y + sin * u + cos * v) });
    }
    parts.push([path]);
    existing.push({ x: gridX(c.X), y: gridY(c.Y), a: t.alongM, b: t.acrossM, cos, sin, project: t.project });
  }
  const paths = intersect(unionCascaded(parts), boundary.paths);
  return { paths, present: paths.length > 0, existing };
}

/** Gaps inside the site up to this wide (a road between its own properties) are not the edge of the site. */
export const EDGE_GAP_M = 50;
/** Fillings smaller than this are the rounded inside corners of the outline, not gaps: the corner stays an edge (m2). */
const EDGE_CORNER_M2 = 400;

/** The site with its internal gaps filled: narrow strips between its parts, and hairline specks. */
function siteOf(boundary: Paths): Paths {
  const r = Math.round((EDGE_GAP_M / 2) * SCALE);
  const limit = EDGE_CORNER_M2 * SCALE * SCALE;
  // Clipper gives holes a negative area: the specks go first, then what closing fills.
  const solid = boundary.filter((p) => Clipper.Area(p) > 0 || Clipper.Area(p) < -limit);
  const filled = difference(offset(offset(solid, [], r), [], -r), solid);
  const gaps = polygonsOf(filled).filter((rings) => areaOf(rings) > limit).flat();
  return gaps.length ? unionCascaded([solid, offset(gaps, [], 2)]) : solid;
}

/**
 * The strip just inside the edge of the site: its outer edge and the edges of real holes. Land between its own
 * properties is not an edge, nor is a gap of up to 50 m between its parts, whatever gap joining the AOI uses.
 */
function edgeExclusion(m: number, boundary: Prepared): { paths: Paths; present: boolean } {
  const present = boundary.paths.length > 0;
  if (!present || !(m > 0)) return { paths: [], present };
  return { paths: difference(boundary.paths, offset(siteOf(boundary.paths), [], -Math.round(m * SCALE))), present };
}

// ---------------------------------------------------------------------------------------------
// The session.
// ---------------------------------------------------------------------------------------------
const EMPTY_INDEX = new RingIndex([]);

/**
 * Keeps each rule's exclusion between updates: `update` recomputes only the rules whose inputs (boundary, distance,
 * on/off, source shapes, circles, keep-outs) changed, then the final difference. Same answers as `deriveLand`.
 */
export class LandSession {
  private boundary: Prepared | null = null;
  private readonly cache = new Map<LandRuleKey, RuleCache>();
  private available: { fp: string; paths: Paths; index: RingIndex | null; geometry: MultiPolygon | null | undefined } | null = null;

  update(input: LandInput): LandResult {
    const t0 = Date.now();
    const recomputed: string[] = [];
    const bfp = fnv(JSON.stringify(input.boundary ?? null));
    if (!this.boundary || this.boundary.fp !== bfp) {
      const paths = polygonalToGrid(input.boundary);
      this.boundary = { paths, box: boundsOf(paths), fp: bfp };
      recomputed.push('boundary');
    }
    const boundary = this.boundary;
    const boundaryGeometry = boundary.paths;
    const states: RuleState[] = [];
    const waitingFor: LandRuleKey[] = [];
    const onKeys: LandRuleKey[] = [];

    for (const key of LAND_RULE_KEYS) {
      const setting = input.rules[key] ?? { on: RULE_INFO[key].defaultOn };
      const m = ruleDistance(input.rules, key);
      const info = RULE_INFO[key];
      let loaded = true;
      let fp: string;
      if (info.from === 'index') {
        const src = input.sources[key as IndexedRuleKey];
        loaded = Array.isArray(src);
        fp = loaded ? fnv(JSON.stringify(sortedById(src!))) : 'none';
        if (key === 'wetlands' && input.wetlandSetbacks) {
          const ks = Object.keys(input.wetlandSetbacks).sort();
          fp += `|${fnv(JSON.stringify(ks.map((k) => [k, input.wetlandSetbacks![k]])))}|${fnv(JSON.stringify(input.wetlandCorridors ?? []))}`;
        }
        if (key === 'airports' && hasRunways(input)) {
          // Chosen runways need the ground elevations (null = none on this computer: taken level with each runway).
          if (input.terrain === undefined) loaded = false;
          const r = input.runways!;
          fp += `|rw:${fnv(JSON.stringify(Object.keys(r.choices).sort().map((k) => [k, r.choices[k]])))}|${r.turbine.hubM}|${r.turbine.rotorM}|${input.terrain?.id ?? 'flat'}`;
        }
      } else if (key === 'dwellings') {
        fp = fnv(JSON.stringify(input.dwellingCircles));
      } else if (key === 'edge') {
        fp = 'edge';
      } else if (key === 'existingTurbines') {
        loaded = input.existingTurbines !== null;
        fp = loaded ? fnv(JSON.stringify(sortedExisting(input.existingTurbines ?? []).map((t) => [t.id, t.lon, t.lat, t.alongM, t.acrossM, t.angleDeg, t.project]))) : 'none';
      } else if (key === 'terrain') {
        loaded = input.terrain !== undefined;
        fp = input.terrain ? `${input.terrain.id}|${setting.slopePct ?? 20}|${setting.valleyM ?? 10}` : 'none';
      } else {
        fp = fnv(JSON.stringify(sortedById(input.keepOuts)));
      }
      const full = `${bfp}|${m}|${fp}`;
      let cached = this.cache.get(key);
      // Off rules are worked out only far enough to say whether they are present (cheap box tests).
      if (loaded && setting.on && (!cached || cached.fp !== full)) {
        let result: { paths: Paths; present: boolean; centres?: { x: number; y: number; r: number }[]; groups?: RuleCache['wetlandGroups']; terrain?: RuleCache['terrain']; zone?: Paths; existing?: RuleCache['existing'] };
        if (key === 'dwellings') result = circlesExclusion(input.dwellingCircles, boundary);
        else if (key === 'terrain') result = input.terrain ? terrainExclusion(input.terrain, { slopePct: setting.slopePct ?? 20, valleyM: setting.valleyM ?? 10 }, boundary) : { paths: [], present: false };
        else if (key === 'edge') result = edgeExclusion(m, boundary);
        else if (key === 'keepOuts') result = keepOutExclusion(input.keepOuts, boundary);
        else if (key === 'existingTurbines') result = existingExclusion(input.existingTurbines ?? [], boundary);
        else if (key === 'airports' && hasRunways(input)) result = airportExclusion(input.sources.airports!, m, input.runways!, input.terrain ?? null, boundary);
        else if (key === 'wetlands' && input.wetlandSetbacks) result = wetlandExclusion(input.sources.wetlands!, input.wetlandSetbacks, boundary, input.wetlandCorridors ?? []);
        else result = indexedExclusion(input.sources[key as IndexedRuleKey]!, m, boundary);
        cached = {
          fp: full,
          paths: result.paths,
          present: result.present,
          excludedHa: ha(result.paths),
          index: null,
          geometry: undefined,
          ...(result.centres ? { circles: result.centres } : {}),
          ...(result.groups ? { wetlandGroups: result.groups } : {}),
          ...(result.terrain ? { terrain: result.terrain } : {}),
          ...(result.zone?.length ? { runwayZone: { paths: result.zone, index: null } } : {}),
          ...(result.existing ? { existing: result.existing } : {}),
        };
        this.cache.set(key, cached);
        recomputed.push(key);
      }
      const fresh = cached && cached.fp === full ? cached : null;
      const present = fresh ? fresh.present : loaded ? presentByBox(key, input, m, boundary) : false;
      if (setting.on && !loaded) waitingFor.push(key);
      if (setting.on && fresh) onKeys.push(key);
      states.push({ key, on: setting.on, m, loaded, present, excludedHa: setting.on && fresh ? fresh.excludedHa : null, label: key === 'terrain' && input.terrain === null ? 'Steep ground or valley (no ground elevations on this computer)' : ruleLabel(key, m) });
    }

    const afp = `${bfp}|${onKeys.map((k) => `${k}:${this.cache.get(k)!.fp}`).join('|')}`;
    if (!this.available || this.available.fp !== afp) {
      const cut = unionCascaded(onKeys.map((k) => this.cache.get(k)!.paths).filter((p) => p.length));
      const paths = polygonsOf(difference(boundaryGeometry, cut)).flat();
      this.available = { fp: afp, paths, index: null, geometry: undefined };
      recomputed.push('available');
    }
    const available = this.available;
    const cache = this.cache;
    const onSet = new Set(onKeys);
    const boundaryIndex = lazy(() => (boundaryGeometry.length ? ringIndexOf(boundaryGeometry) : EMPTY_INDEX));
    const availableIndex = (): RingIndex => (available.index ??= available.paths.length ? ringIndexOf(available.paths) : EMPTY_INDEX);
    const ruleIndex = (key: LandRuleKey): RingIndex => {
      const c = cache.get(key)!;
      return (c.index ??= c.paths.length ? ringIndexOf(c.paths) : EMPTY_INDEX);
    };
    const availableGeometry = (): MultiPolygon | null => (available.geometry === undefined ? (available.geometry = toMultiPolygon(polygonsOf(forDrawing(available.paths, true)))) : available.geometry);

    return {
      boundaryHa: ha(boundaryGeometry),
      get available() {
        return availableGeometry();
      },
      availableHa: ha(available.paths),
      rules: states,
      waitingFor,
      whyExcluded(lon: number, lat: number): ExclusionReason[] {
        const [x, y] = toMga(lon, lat);
        if (!boundaryIndex().containsXY(x, y)) return [{ key: 'outside', label: ruleLabel('outside') }];
        const out: ExclusionReason[] = [];
        for (const key of LAND_RULE_KEYS) {
          if (!onSet.has(key) || !ruleIndex(key).containsXY(x, y)) continue;
          let m = states.find((s) => s.key === key)!.m;
          const groups = cache.get(key)!.wetlandGroups;
          if (groups) {
            // Wetlands with their own setbacks: the largest setback that covers the point names it.
            const hit = groups.find((g) => g.paths.length && (g.index ??= ringIndexOf(g.paths)).containsXY(x, y));
            out.push({ key, label: hit?.label ?? ruleLabel(key, m) });
            continue;
          }
          const rz = cache.get(key)!.runwayZone;
          if (rz && (rz.index ??= ringIndexOf(rz.paths)).containsXY(x, y)) {
            out.push({ key, label: 'Turbine would reach a runway’s obstacle surfaces' });
            continue;
          }
          const ex = cache.get(key)!.existing;
          if (ex) {
            // The existing turbine whose ellipse the point is deepest inside names its wind farm.
            let best = Infinity;
            let project = '';
            for (const c of ex) {
              const dx = x - c.x;
              const dy = y - c.y;
              const depth = Math.hypot((c.cos * dx + c.sin * dy) / c.a, (-c.sin * dx + c.cos * dy) / c.b);
              if (depth < best) {
                best = depth;
                project = c.project;
              }
            }
            out.push({ key, label: project ? `${ruleLabel(key)} at ${project}` : ruleLabel(key) });
            continue;
          }
          const tc = cache.get(key)!.terrain;
          if (tc) {
            // The ground under the point in words: "On a 24% slope; the limit is 20%".
            const i = cellAt(tc.grid, x, y);
            out.push({ key, label: i < 0 ? ruleLabel(key) : terrainWords(tc.m.slope[i]!, tc.m.tpi[i]!, tc.limits) });
            continue;
          }
          if (key === 'dwellings') {
            // The house whose circle the point is deepest inside.
            let best = Infinity;
            for (const c of cache.get(key)!.circles ?? []) {
              const depth = Math.hypot(x - c.x, y - c.y) / c.r;
              if (depth < best) {
                best = depth;
                m = c.r;
              }
            }
          }
          out.push({ key, label: ruleLabel(key, m) });
        }
        return out;
      },
      isAvailable(lon: number, lat: number): boolean {
        const [x, y] = toMga(lon, lat);
        return availableIndex().containsXY(x, y);
      },
      exclusion(key: LandRuleKey): MultiPolygon | null {
        if (!onSet.has(key)) return null;
        const c = cache.get(key)!;
        if (c.geometry === undefined) c.geometry = toMultiPolygon(polygonsOf(forDrawing(c.paths, false)));
        return c.geometry;
      },
      corridors(): MultiPolygon | null {
        if (!onSet.has('wetlands')) return null;
        const groups = cache.get('wetlands')?.wetlandGroups ?? [];
        const corridor = groups.find((g) => g.label === CORRIDOR_LABEL);
        if (!corridor?.paths.length) return null;
        const buffers = unionCascaded(groups.filter((g) => g !== corridor && g.paths.length).map((g) => g.paths));
        return toMultiPolygon(polygonsOf(forDrawing(difference(corridor.paths, buffers), false)));
      },
      availableIndex,
      fillableLand() {
        const avail = availableIndex();
        const inside = boundaryIndex();
        const rules = onKeys.map((k) => ruleIndex(k));
        const ok = (x: number, y: number): boolean => avail.containsXY(x, y) && inside.containsXY(x, y) && !rules.some((r) => r.containsXY(x, y));
        const E = 0.05;
        return {
          containsXY: (x: number, y: number) => ok(x, y) && ok(x + E, y) && ok(x - E, y) && ok(x, y + E) && ok(x, y - E),
          minX: avail.minX,
          minY: avail.minY,
          maxX: avail.maxX,
          maxY: avail.maxY,
          // The available land's edge lines: the generator also tries sites right along them (turbinePacking.ts).
          edges: () => avail.edges(),
        };
      },
      boundaryIndex,
      timing: { recomputed, ms: Date.now() - t0 },
    };
  }
}

function lazy<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

/** Whether an off rule's shapes come within the AOI's reach (box tests only). */
function presentByBox(key: LandRuleKey, input: LandInput, m: number, boundary: Prepared): boolean {
  if (!Number.isFinite(boundary.box.left)) return false;
  const reach = grow(boundary.box, Math.round(m * SCALE));
  const meets = (paths: Paths): boolean => paths.length > 0 && boxesMeet(boundsOf(paths), reach);
  if (key === 'dwellings') {
    return input.dwellingCircles.some((c) => {
      const g = toGrid(c.lon, c.lat);
      const r = Math.round(c.radiusM * SCALE);
      return c.radiusM > 0 && boxesMeet({ left: g.X - r, right: g.X + r, bottom: g.Y - r, top: g.Y + r }, boundary.box);
    });
  }
  if (key === 'keepOuts') return input.keepOuts.some((k) => meets(polygonalToGrid(k.geometry)));
  if (key === 'edge') return true;
  if (key === 'terrain') return false; // listed only while it is on
  if (key === 'existingTurbines') return sortedExisting(input.existingTurbines ?? []).some((t) => boxesMeet(ellipseBox(toGrid(t.lon, t.lat), t), boundary.box));
  for (const f of input.sources[key as IndexedRuleKey] ?? []) {
    const pts: Path = [];
    const walk = (c: unknown): void => {
      if (isPos(c)) pts.push(toGrid(c[0]!, c[1]!));
      else if (Array.isArray(c)) c.forEach(walk);
    };
    walk(f.g?.coordinates);
    if (meets([pts])) return true;
  }
  return false;
}

/** Available land in one call (server checks, tests, one-off uses). */
export function deriveLand(input: LandInput): LandResult {
  return new LandSession().update(input);
}

/**
 * A shape the index keeps in pieces (cut at its cell lines) joined back into one, for drawing: no lines along the cuts.
 * Closed by 0.2 m so the rounding along a cut leaves no hairline.
 */
export function joinPieces(pieces: readonly (Polygon | MultiPolygon)[]): MultiPolygon | null {
  const paths = unionCascaded(pieces.map((g) => polygonalToGrid(g)));
  const half = Math.round(0.1 * SCALE);
  const closed = offset(offset(paths, [], half), [], -half);
  return toMultiPolygon(polygonsOf(closed.length ? closed : paths));
}

/** The box (lon/lat, w s e n) to ask the land rules index for, for one rule: the boundary's box grown by the
 * rule's distance plus a margin. Null without a boundary. */
export function ruleSourceBox(boundary: Polygon | MultiPolygon | null | undefined, m: number): [number, number, number, number] | null {
  const paths = polygonalToGrid(boundary);
  if (paths.length === 0) return null;
  const b = grow(boundsOf(paths), Math.round((m + 100) * SCALE));
  const corners = [
    fromMga(gridX(b.left), gridY(b.bottom)),
    fromMga(gridX(b.right), gridY(b.bottom)),
    fromMga(gridX(b.right), gridY(b.top)),
    fromMga(gridX(b.left), gridY(b.top)),
  ];
  const lons = corners.map((c) => c[0]);
  const lats = corners.map((c) => c[1]);
  const r = (v: number, up: boolean): number => (up ? Math.ceil(v * 1e4) : Math.floor(v * 1e4)) / 1e4;
  return [r(Math.min(...lons), false), r(Math.min(...lats), false), r(Math.max(...lons), true), r(Math.max(...lats), true)];
}

export { INDEXED_RULE_KEYS, LAND_RULE_KEYS };
export { wetlandKey };

// ---------------------------------------------------------------------------------------------
// Areas of reference shapes inside the AOI (the reference sections' answers in words).
// ---------------------------------------------------------------------------------------------
/**
 * Hectares of the AOI covered by each group of shapes (each group's shapes united first, so overlaps count once),
 * worked out in EPSG:7855 like the land. Shapes whose box misses the AOI's box are skipped. Groups with no land in
 * the AOI are left out.
 */
export function insideHaByGroup(boundary: Polygon | MultiPolygon | null | undefined, groups: ReadonlyMap<string, readonly (Polygon | MultiPolygon)[]>): Map<string, number> {
  const out = new Map<string, number>();
  const b = polygonalToGrid(boundary);
  if (b.length === 0) return out;
  const box = boundsOf(b);
  for (const [name, shapes] of groups) {
    const parts: Part[] = [];
    for (const g of shapes) {
      const p = polygonalToGrid(g);
      if (!p.length) continue;
      const pb = boundsOf(p);
      if (boxesMeet(pb, box)) parts.push({ p, box: pb, n: pointsIn(p) });
    }
    if (!parts.length) continue;
    const inside = haInside(parts, b, box, false) / (SCALE * SCALE) / 10_000;
    if (inside > 0) out.set(name, inside);
  }
  return out;
}

interface Part {
  p: Paths;
  box: Box;
  /** Points in it (a split is made while a piece is big). */
  n: number;
}
const pointsIn = (p: Paths): number => p.reduce((k, path) => k + path.length, 0);
const boxArea = (b: Box): number => (b.right - b.left) * (b.top - b.bottom);
const inBox = (inner: Box, outer: Box): boolean => inner.left >= outer.left && inner.right <= outer.right && inner.bottom >= outer.bottom && inner.top <= outer.top;

/**
 * Hectares of `area` covered by the parts together (overlaps once), worked out by halving the box until each half
 * has few, small pieces: each piece is united only with its neighbours and cut only by its own part of the area.
 * The same hectares as uniting everything and cutting once, without one huge union: Clipper's cost grows with the
 * square of the pieces in one operation (5 km of native vegetation around a big AOI, 30 Nov 2026: 10,000 patches,
 * one of them 108,000 points, took 23-47 s that way).
 */
function haInside(parts: readonly Part[], area: Paths, node: Box, full: boolean, depth = 0): number {
  if (!parts.length || (!full && !area.length)) return 0;
  const points = parts.reduce((k, x) => k + x.n, 0);
  const small = node.right - node.left < 100 * SCALE && node.top - node.bottom < 100 * SCALE;
  if ((parts.length <= 24 && points <= 20_000) || depth >= 24 || small) {
    const united = unionCascaded(parts.map((x) => x.p));
    return areaOf(full ? united : intersect(united, area));
  }
  const wide = node.right - node.left >= node.top - node.bottom;
  const mid = wide ? Math.round((node.left + node.right) / 2) : Math.round((node.bottom + node.top) / 2);
  let total = 0;
  for (const half of wide ? [{ ...node, right: mid }, { ...node, left: mid }] : [{ ...node, top: mid }, { ...node, bottom: mid }]) {
    const clip = [boxPath(half)];
    const here: Part[] = [];
    for (const x of parts) {
      if (!boxesMeet(x.box, half)) continue;
      if (inBox(x.box, half)) here.push(x);
      else {
        const p = intersect(x.p, clip);
        if (p.length) here.push({ p, box: boundsOf(p), n: pointsIn(p) });
      }
    }
    if (!here.length) continue;
    let part = area;
    let isFull = full;
    if (!full) {
      part = intersect(area, clip);
      isFull = Math.abs(areaOf(part) - boxArea(half)) < SCALE * SCALE;
    }
    total += haInside(here, part, half, isFull, depth + 1);
  }
  return total;
}

type XY = readonly [number, number];

/** A shape's rings as plain [x, y] lists (lon/lat as stored). */
function ringsOf(g: Polygon | MultiPolygon): XY[][] {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  const out: XY[][] = [];
  for (const poly of polys) for (const ring of poly) if (Array.isArray(ring) && ring.length >= 3) out.push(ring.filter(isPos).map((p) => [p[0]!, p[1]!] as const));
  return out;
}

/** Point-in-shape tests (even-odd, so holes count) against a big outline: its edges sorted into horizontal bands. */
function bandedInside(rings: readonly (readonly XY[])[]): { box: [number, number, number, number]; inside: (x: number, y: number) => boolean } {
  let [l, b, r, t] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of rings)
    for (const [x, y] of ring) {
      if (x < l) l = x;
      if (x > r) r = x;
      if (y < b) b = y;
      if (y > t) t = y;
    }
  const BANDS = Math.max(1, Math.min(1024, rings.reduce((n, ring) => n + ring.length, 0) >> 3));
  const h = (t - b) / BANDS || 1;
  const bands: number[][] = Array.from({ length: BANDS }, () => []);
  const ex: number[] = [];
  for (const ring of rings)
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!;
      const q = ring[(i + 1) % ring.length]!;
      if (p[1] === q[1]) continue;
      const k = ex.length;
      ex.push(p[0], p[1], q[0], q[1]);
      const b0 = Math.max(0, Math.floor((Math.min(p[1], q[1]) - b) / h));
      const b1 = Math.min(BANDS - 1, Math.floor((Math.max(p[1], q[1]) - b) / h));
      for (let bnd = b0; bnd <= b1; bnd++) bands[bnd]!.push(k);
    }
  return {
    box: [l, b, r, t],
    inside: (x, y) => {
      if (x < l || x > r || y < b || y > t) return false;
      const list = bands[Math.min(BANDS - 1, Math.floor((y - b) / h))]!;
      let inside = false;
      for (const k of list) {
        const y1 = ex[k + 1]!;
        const y2 = ex[k + 3]!;
        if (y1 > y !== y2 > y) {
          const x1 = ex[k]!;
          if (x < x1 + ((y - y1) * (ex[k + 2]! - x1)) / (y2 - y1)) inside = !inside;
        }
      }
      return inside;
    },
  };
}

/**
 * How much of each shape lies inside an area (0-1), and the shape's hectares (worked out only for shapes with some
 * inside: the rest are 0). For a property's parcels (owner, 26 Nov 2026: cutting every parcel out of a big forest
 * property held the server for 40 s): read from points spread over each shape, more for shapes partly inside.
 * Shares are taken in lon/lat, which over a parcel is as good as metres for a share.
 */
export function shareInside(area: Polygon | MultiPolygon, shapes: readonly (Polygon | MultiPolygon)[]): { share: number; wholeHa: number }[] {
  const a = bandedInside(ringsOf(area));
  const [al, ab, ar, at] = a.box;
  return shapes.map((g) => {
    const rings = ringsOf(g);
    if (!rings.length) return { share: 0, wholeHa: 0 };
    const s = bandedInside(rings);
    const [l, b, r, t] = s.box;
    if (l > ar || r < al || b > at || t < ab) return { share: 0, wholeHa: 0 };
    const sample = (N: number): number | null => {
      let n = 0;
      let hits = 0;
      for (let i = 0; i < N; i++)
        for (let j = 0; j < N; j++) {
          const x = l + ((i + 0.5) / N) * (r - l);
          const y = b + ((j + 0.5) / N) * (t - b);
          if (!s.inside(x, y)) continue;
          n++;
          if (a.inside(x, y)) hits++;
        }
      return n >= 5 ? hits / n : null;
    };
    let share = sample(7);
    if (share === null || (share > 0.1 && share < 0.9)) share = sample(40) ?? 0;
    return { share, wholeHa: share > 0 ? ha(polygonalToGrid(g)) : 0 };
  });
}

/** The features whose distance takes land inside the AOI (with m = 0: areas that overlap it). */
export function reachingFeatures<T extends RuleSourceFeature>(features: readonly T[], m: number, boundary: Polygon | MultiPolygon | null | undefined): T[] {
  const paths = polygonalToGrid(boundary);
  if (!paths.length) return [];
  const prepared: Prepared = { paths, box: boundsOf(paths), fp: '' };
  return features.filter((f) => {
    const { shape, present } = indexedShape([f], m, prepared, false);
    return present && areaOf(intersect(shape, paths)) >= MIN_AREA;
  });
}

/** Each shape's part inside an area, with its hectares (null: none, or under 1 m2). One answer per shape, in order. */
export function clipToArea(shapes: readonly (Polygon | MultiPolygon)[], area: Polygon | MultiPolygon): ({ shape: MultiPolygon; ha: number } | null)[] {
  const inside = polygonalToGrid(area);
  const box = boundsOf(inside);
  return shapes.map((g) => {
    const paths = polygonalToGrid(g);
    if (!paths.length || !boxesMeet(boundsOf(paths), box)) return null;
    const cut = polygonsOf(intersect(paths, inside));
    const shape = toMultiPolygon(cut);
    return shape ? { shape, ha: ha(cut.flat()) } : null;
  });
}

// ---------------------------------------------------------------------------------------------
// Owner group outlines (Landowners, spec 04 features 2-3): display only, saved geometry is never changed.
// ---------------------------------------------------------------------------------------------
/**
 * One outline for a group of properties: their union with gaps up to `gapM` bridged (closed by growing and shrinking
 * by half the gap), no internal seams; genuinely separate pieces stay separate. Also a label point inside the largest
 * piece, as far from its edges as a coarse search finds, and that clearance in metres (to size the name to fit).
 */
export function groupOutline(shapes: readonly (Polygon | MultiPolygon)[], gapM = 50): { outline: MultiPolygon | null; label: [number, number] | null; clearM: number } {
  const paths = union(shapes.flatMap((g) => polygonalToGrid(g)));
  if (!paths.length) return { outline: null, label: null, clearM: 0 };
  const half = Math.round((gapM / 2) * SCALE);
  const closed = half > 0 ? offset(offset(paths, [], half), [], -half) : paths;
  const polys = polygonsOf(closed.length ? closed : paths);
  const outline = toMultiPolygon(polys);
  // The label: in the largest piece, the sampled point farthest from every edge.
  let best: Path[] | null = null;
  let bestArea = -1;
  for (const p of polys) {
    const a = Math.abs(Clipper.Area(p[0]!));
    if (a > bestArea) {
      bestArea = a;
      best = p;
    }
  }
  if (!best) return { outline, label: null, clearM: 0 };
  const index = ringIndexOf(best);
  const b = boundsOf([best[0]!]);
  const segs: [number, number, number, number][] = [];
  for (const ring of best) for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const c = ring[(i + 1) % ring.length]!;
    segs.push([gridX(a.X), gridY(a.Y), gridX(c.X), gridY(c.Y)]);
  }
  const clearance = (x: number, y: number): number => {
    let d = Infinity;
    for (const [ax, ay, bx, by] of segs) {
      const vx = bx - ax;
      const vy = by - ay;
      const len = vx * vx + vy * vy;
      const t = len ? Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / len)) : 0;
      d = Math.min(d, Math.hypot(x - (ax + t * vx), y - (ay + t * vy)));
    }
    return d;
  };
  let bx = NaN;
  let by = NaN;
  let bd = -1;
  const N = 24;
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= N; j++) {
      const x = gridX(b.left + ((b.right - b.left) * (i + 0.5)) / (N + 1));
      const y = gridY(b.bottom + ((b.top - b.bottom) * (j + 0.5)) / (N + 1));
      if (!index.containsXY(x, y)) continue;
      const d = clearance(x, y);
      if (d > bd) {
        bd = d;
        bx = x;
        by = y;
      }
    }
  if (bd < 0) return { outline, label: null, clearM: 0 };
  return { outline, label: fromMga(bx, by), clearM: bd };
}
