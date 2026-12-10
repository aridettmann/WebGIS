// Access tracks, step 1: the ground as a priced grid (accessTracks.ts has the whole method). Every cell says whether a
// track may stand on it, what a metre of track costs there, and how high it is. Where a shape's edge passes through a
// cell the exact outline decides, so a narrow gate between two keep-outs is neither closed nor drawn through.
// Pure TypeScript in the working MGA zone's metres. Preliminary prospecting information only.
import * as ClipperModule from 'clipper-lib';
import type { IntPoint } from 'clipper-lib';
import { RingIndex } from './ringIndex.ts';
import type { TerrainGrid } from './terrain.ts';

const ClipperLib = ((ClipperModule as unknown as { default?: typeof ClipperModule }).default ?? ClipperModule) as typeof ClipperModule;

/** A ring or line in metres, flat [x0, y0, x1, y1, ...]. */
export type Flat = Float64Array;

export interface GroundRoad {
  line: Flat;
  /** Whether a track may join it, and whether it should look elsewhere first. */
  access: 'normal' | 'avoid' | 'none';
}
export interface GroundArea {
  label: string;
  rings: Flat[];
}
export interface GroundCosts {
  vegetationX: number;
  wetlandX: number;
  houseX: number;
  houseNearM: number;
  gapX: number;
  existingX: number;
  waterAlongX: number;
  waterCrossM: number;
  preferredGradientPct: number;
  flagGradientPct: number;
  maxGradientPct: number;
  gradeX: number;
  gradePenaltyX: number;
  gradeFlagX: number;
  gradeOverX: number;
  maxSidePct: number;
  sideX: number;
  entranceM: number;
  entranceAvoidM: number;
  roadReachM: number;
}
export interface GroundInput {
  boundary: Flat[];
  roads: GroundRoad[];
  noGo: GroundArea[];
  wetlands: Flat[][];
  vegetation: Flat[][];
  watercourses: Flat[];
  existing: Flat[];
  houses: { x: number; y: number }[];
  terrain: TerrainGrid | null;
  cellM: number;
  maxCells: number;
  crossGapM: number;
  costs: GroundCosts;
}

/** Where a track can leave a cell for the public road: the nearest point of the road, and what opening it costs. */
export interface RoadLink {
  x: number;
  y: number;
  /** Straight-line metres from the cell's centre to that point. */
  m: number;
  road: number;
}

// Cell flags.
export const ROAD = 1;
/** The outline of the AOI or of a blocked shape passes through the cell. */
export const EDGE = 2;
export const WATER = 4;
export const VEGETATION = 8;
export const WETLAND = 16;
export const EXISTING = 32;
/** Not AOI land, but a narrow strip (a road reserve, a creek frontage) between two bits of it. */
export const GAP = 64;

/** Cell kinds: 0 = a track may stand here (unless it is a road cell), 1 = outside the AOI, 2 + i = inside noGo[i]. */
export const FREE = 0;
export const OUTSIDE = 1;

/** The 16 ways from a cell to another, anticlockwise from east: 4 sides, 4 corners, 8 knight's moves. */
export const DIRS: readonly (readonly [number, number])[] = [
  [1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [-1, 2], [-1, 1], [-2, 1],
  [-1, 0], [-2, -1], [-1, -1], [-1, -2], [0, -1], [1, -2], [1, -1], [2, -1],
];

/** Every cell a line passes through, in order, each sharing a side with the one before. */
export function cellsAlong(line: ArrayLike<number>, x0: number, y0: number, step: number, visit: (c: number, r: number, segment: number) => void): void {
  for (let i = 0; i + 3 < line.length; i += 2) {
    const ax = (line[i]! - x0) / step + 0.5;
    const ay = (line[i + 1]! - y0) / step + 0.5;
    const bx = (line[i + 2]! - x0) / step + 0.5;
    const by = (line[i + 3]! - y0) / step + 0.5;
    let c = Math.floor(ax);
    let r = Math.floor(ay);
    const ec = Math.floor(bx);
    const er = Math.floor(by);
    const dx = bx - ax;
    const dy = by - ay;
    const sc = dx > 0 ? 1 : -1;
    const sr = dy > 0 ? 1 : -1;
    const tdx = dx === 0 ? Infinity : Math.abs(1 / dx);
    const tdy = dy === 0 ? Infinity : Math.abs(1 / dy);
    let tx = dx === 0 ? Infinity : (dx > 0 ? c + 1 - ax : ax - c) * tdx;
    let ty = dy === 0 ? Infinity : (dy > 0 ? r + 1 - ay : ay - r) * tdy;
    visit(c, r, i >> 1);
    for (let left = Math.abs(ec - c) + Math.abs(er - r); left > 0; left--) {
      if (tx < ty) {
        c += sc;
        tx += tdx;
      } else {
        r += sr;
        ty += tdy;
      }
      visit(c, r, i >> 1);
    }
  }
}

/** Squared distance from a point to a segment, and how far along it the nearest point is (0 to 1). */
export function nearestOnSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): { d2: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  const ex = ax + t * dx - px;
  const ey = ay + t * dy - py;
  return { d2: ex * ex + ey * ey, t };
}

/** Where two segments meet, as the fraction along the first; null when they do not. */
export function segmentsMeet(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number | null {
  const rx = bx - ax;
  const ry = by - ay;
  const sx = dx - cx;
  const sy = dy - cy;
  const d = rx * sy - ry * sx;
  if (d === 0) return null;
  const t = ((cx - ax) * sy - (cy - ay) * sx) / d;
  const u = ((cx - ax) * ry - (cy - ay) * rx) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

/** The AOI with strips up to `gapM` wide between its parts filled (grown by half, then shrunk back), as rings. */
function closeGaps(rings: readonly Flat[], gapM: number, ox: number, oy: number): Flat[] {
  const { Clipper, ClipperOffset, ClipType, EndType, JoinType, PolyFillType, PolyType } = ClipperLib;
  const S = 100; // centimetres
  const paths = rings.map((r) => {
    const p: IntPoint[] = [];
    for (let i = 0; i < r.length; i += 2) p.push({ X: Math.round((r[i]! - ox) * S), Y: Math.round((r[i + 1]! - oy) * S) });
    return p;
  });
  const clean = Clipper.SimplifyPolygons(paths, PolyFillType.pftEvenOdd);
  const offset = (from: IntPoint[][], by: number): IntPoint[][] => {
    const co = new ClipperOffset(2, 0.5 * S);
    co.AddPaths(from, JoinType.jtRound, EndType.etClosedPolygon);
    const out: IntPoint[][] = [];
    co.Execute(out, by);
    return out;
  };
  const closed = offset(offset(clean, (gapM / 2) * S), -(gapM / 2) * S);
  const c = new Clipper();
  c.AddPaths(clean, PolyType.ptSubject, true);
  c.AddPaths(closed, PolyType.ptClip, true);
  const out: IntPoint[][] = [];
  c.Execute(ClipType.ctUnion, out, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  return out.map((p) => {
    const f = new Float64Array(p.length * 2);
    p.forEach((q, i) => {
      f[2 * i] = q.X / S + ox;
      f[2 * i + 1] = q.Y / S + oy;
    });
    return f;
  });
}

const closedRing = (r: Flat): Flat => {
  const n = r.length;
  if (n < 4 || (r[0] === r[n - 2] && r[1] === r[n - 1])) return r;
  const out = new Float64Array(n + 2);
  out.set(r);
  out[n] = r[0]!;
  out[n + 1] = r[1]!;
  return out;
};

/** Points checked in each 0.4 of a cell of a straight line beside an outline. */
const EDGE_CHECKS = 6;

export class Ground {
  readonly x0: number;
  readonly y0: number;
  readonly step: number;
  readonly cols: number;
  readonly rows: number;
  readonly n: number;
  readonly kind: Uint16Array;
  readonly flags: Uint8Array;
  /** Cost of a metre of track, before gradients (1 = open, level ground). */
  readonly mult: Float32Array;
  /** Ground height (lightly smoothed), or null when there is no elevation at all. */
  readonly z: Float32Array | null;
  private readonly gx: Float32Array | null;
  private readonly gy: Float32Array | null;
  /** Which separate piece of reachable ground a cell belongs to (-1: none). */
  readonly block: Int32Array;
  blocks = 0;
  readonly links = new Map<number, RoadLink>();
  readonly costs: GroundCosts;
  readonly labels: string[];
  readonly aoi: RingIndex;
  /** Length of each of the 16 moves, metres, and the index steps. */
  readonly dirM: Float64Array;
  readonly dirStep: Int32Array;
  readonly via1: Int32Array;
  readonly via2: Int32Array;
  /** The public roads, and which of their segments pass through a cell: [road, segment, road, segment, ...]. */
  readonly roads: GroundRoad[];
  readonly roadCells = new Map<number, number[]>();
  readonly waterLines: Flat[];
  readonly waterCells = new Map<number, number[]>();
  /** Pieces of ground that touch a public road, though only one no track may join (a freeway). */
  readonly closedRoadBlocks = new Set<number>();
  readonly land: RingIndex;
  private readonly areas: RingIndex[];
  /** For cells an outline passes through: the blocked shapes that may cover part of the cell. */
  private readonly edgeAreas = new Map<number, number[]>();
  /** Prices of moves already worked out (0 = not yet), 8 of the 16 directions a cell: a move costs the same both ways. */
  private readonly prices: Float32Array;

  constructor(input: GroundInput) {
    const C = input.costs;
    this.costs = C;
    this.roads = input.roads;
    this.waterLines = input.watercourses;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of input.boundary)
      for (let i = 0; i < r.length; i += 2) {
        minX = Math.min(minX, r[i]!);
        maxX = Math.max(maxX, r[i]!);
        minY = Math.min(minY, r[i + 1]!);
        maxY = Math.max(maxY, r[i + 1]!);
      }
    let step = input.cellM;
    const margin = 5;
    const size = (s: number): [number, number] => [Math.ceil((maxX - minX) / s) + 2 * margin + 1, Math.ceil((maxY - minY) / s) + 2 * margin + 1];
    while (size(step)[0] * size(step)[1] > input.maxCells) step += 5;
    this.step = step;
    this.x0 = (Math.floor(minX / step) - margin) * step;
    this.y0 = (Math.floor(minY / step) - margin) * step;
    this.cols = size(step)[0] + 1;
    this.rows = size(step)[1] + 1;
    const n = (this.n = this.cols * this.rows);
    const { x0, y0, cols, rows } = this;
    this.dirM = Float64Array.from(DIRS, ([c, r]) => Math.hypot(c, r) * step);
    this.dirStep = Int32Array.from(DIRS, ([c, r]) => r * cols + c);
    // The two cells a move passes between or through (corner moves: the two beside; knight's moves: the two under it).
    this.via1 = Int32Array.from(DIRS, ([c, r]) => (c === 0 || r === 0 ? 0 : Math.abs(c) === 2 ? Math.sign(c) : Math.abs(r) === 2 ? Math.sign(r) * cols : c));
    this.via2 = Int32Array.from(DIRS, ([c, r]) => (c === 0 || r === 0 ? 0 : Math.abs(c) === 2 || Math.abs(r) === 2 ? Math.sign(c) + Math.sign(r) * cols : r * cols));
    this.kind = new Uint16Array(n).fill(OUTSIDE);
    this.flags = new Uint8Array(n);
    this.mult = new Float32Array(n).fill(1);
    this.block = new Int32Array(n).fill(-1);
    this.prices = new Float32Array(n * 8);
    const { kind, flags, mult } = this;

    // Land: the AOI plus narrow strips between its parts.
    this.aoi = new RingIndex(input.boundary);
    const landRings = input.crossGapM > 0 ? closeGaps(input.boundary, input.crossGapM, x0, y0) : input.boundary;
    this.land = new RingIndex(landRings);
    this.fill(landRings, (i) => (kind[i] = FREE));
    const inAoi = new Uint8Array(n);
    this.fill(input.boundary, (i) => (inAoi[i] = 1));
    for (let i = 0; i < n; i++) if (kind[i] === FREE && !inAoi[i]) flags[i]! |= GAP;
    for (const r of landRings) this.trace(closedRing(r), (i) => (flags[i]! |= EDGE));

    // Blocked shapes.
    this.labels = input.noGo.map((a) => a.label);
    this.areas = input.noGo.map((a) => new RingIndex(a.rings));
    const listed = (i: number, a: number): void => {
      const list = this.edgeAreas.get(i);
      if (!list) this.edgeAreas.set(i, [a]);
      else if (!list.includes(a)) list.push(a);
    };
    input.noGo.forEach((area, a) => {
      for (const r of area.rings)
        this.trace(closedRing(r), (i) => {
          flags[i]! |= EDGE;
          listed(i, a);
        });
    });
    input.noGo.forEach((area, a) =>
      this.fill(area.rings, (i) => {
        if (kind[i] === FREE) kind[i] = Math.min(65535, 2 + a);
        if (flags[i]! & EDGE) listed(i, a);
      }),
    );

    // Prices.
    for (const rings of input.wetlands) this.fill(rings, (i) => (flags[i]! |= WETLAND));
    // A wetland smaller than a cell still counts where its outline passes.
    for (const rings of input.wetlands) for (const r of rings) this.trace(closedRing(r), (i) => (flags[i]! |= WETLAND));
    for (const rings of input.vegetation) this.fill(rings, (i) => (flags[i]! |= VEGETATION));
    input.watercourses.forEach((line, w) =>
      this.trace(line, (i, seg) => {
        flags[i]! |= WATER;
        const list = this.waterCells.get(i);
        if (list) list.push(w, seg);
        else this.waterCells.set(i, [w, seg]);
      }),
    );
    // A public road is often in the list of existing tracks too: following it inside the fence would not be cheap.
    if (input.existing.length) {
      const road = new Uint8Array(n);
      for (const r of input.roads) this.trace(r.line, (i) => (road[i] = 1));
      const near = (i: number): boolean => {
        const c = i % this.cols;
        for (let dr = -1; dr <= 1; dr++)
          for (let dc = -1; dc <= 1; dc++) if (c + dc >= 0 && c + dc < this.cols && road[i + dr * this.cols + dc] === 1) return true;
        return false;
      };
      for (const line of input.existing) this.trace(line, (i) => !near(i) && (flags[i]! |= EXISTING));
    }
    for (let i = 0; i < n; i++) {
      const f = flags[i]!;
      if (f === 0 || kind[i] !== FREE) continue;
      if (f & EXISTING) {
        mult[i] = C.existingX;
        continue;
      }
      let m = 1;
      if (f & VEGETATION) m += C.vegetationX;
      if (f & WETLAND) m += C.wetlandX;
      if (f & GAP) m += C.gapX;
      if (f & WATER) m += C.waterAlongX;
      if (f & EDGE) m += 0.5; // keeps a little clear of fences and of shapes it must not touch
      mult[i] = m;
    }
    if (C.houseX > 0 && C.houseNearM > 0) {
      const near = new Float32Array(n);
      const R = C.houseNearM;
      for (const h of input.houses) {
        const c0 = Math.max(0, Math.ceil((h.x - R - x0) / step));
        const c1 = Math.min(cols - 1, Math.floor((h.x + R - x0) / step));
        const r0 = Math.max(0, Math.ceil((h.y - R - y0) / step));
        const r1 = Math.min(rows - 1, Math.floor((h.y + R - y0) / step));
        for (let r = r0; r <= r1; r++)
          for (let c = c0; c <= c1; c++) {
            const v = 1 - Math.hypot(x0 + c * step - h.x, y0 + r * step - h.y) / R;
            const i = r * cols + c;
            if (v > near[i]!) near[i] = v;
          }
      }
      for (let i = 0; i < n; i++) if (near[i]! > 0) mult[i] = mult[i]! + C.houseX * near[i]!;
    }

    // Public roads are lines between pieces of ground: a track joins one, it never runs along or slips across it.
    input.roads.forEach((road, w) =>
      this.trace(road.line, (i, seg) => {
        flags[i]! |= ROAD;
        const list = this.roadCells.get(i);
        if (list) list.push(w, seg);
        else this.roadCells.set(i, [w, seg]);
      }),
    );

    // Heights.
    this.z = input.terrain ? this.heights(input.terrain) : null;
    if (this.z) {
      const z = this.z;
      this.gx = new Float32Array(n);
      this.gy = new Float32Array(n);
      for (let r = 1; r < rows - 1; r++)
        for (let c = 1; c < cols - 1; c++) {
          const i = r * cols + c;
          this.gx[i] = ((z[i + 1]! - z[i - 1]!) / (2 * step)) * 100;
          this.gy[i] = ((z[i + cols]! - z[i - cols]!) / (2 * step)) * 100;
        }
    } else {
      this.gx = null;
      this.gy = null;
    }

    this.label();
    this.findLinks();
  }

  x(i: number): number {
    return this.x0 + (i % this.cols) * this.step;
  }
  y(i: number): number {
    return this.y0 + Math.floor(i / this.cols) * this.step;
  }
  cell(x: number, y: number): number {
    const c = Math.round((x - this.x0) / this.step);
    const r = Math.round((y - this.y0) / this.step);
    return c < 0 || r < 0 || c >= this.cols || r >= this.rows ? -1 : r * this.cols + c;
  }
  passable(i: number): boolean {
    return this.kind[i] === FREE && (this.flags[i]! & ROAD) === 0;
  }

  /** Cells whose centre lies inside the rings (even-odd). */
  private fill(rings: readonly Flat[], set: (i: number) => void): void {
    const { x0, y0, step, cols, rows } = this;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const r of rings)
      for (let i = 1; i < r.length; i += 2) {
        if (r[i]! < minY) minY = r[i]!;
        if (r[i]! > maxY) maxY = r[i]!;
      }
    const r0 = Math.max(0, Math.ceil((minY - y0) / step));
    const r1 = Math.min(rows - 1, Math.floor((maxY - y0) / step));
    if (!(r1 >= r0)) return;
    const cuts: number[][] = Array.from({ length: r1 - r0 + 1 }, () => []);
    for (const ring of rings) {
      const k = ring.length / 2;
      for (let i = 0; i < k; i++) {
        const j = (i + 1) % k;
        const ay = ring[2 * i + 1]!;
        const by = ring[2 * j + 1]!;
        if (ay === by) continue;
        const ax = ring[2 * i]!;
        const bx = ring[2 * j]!;
        const lo = Math.max(r0, Math.ceil((Math.min(ay, by) - y0) / step));
        const hi = Math.min(r1, Math.floor((Math.max(ay, by) - y0) / step));
        for (let r = lo; r <= hi; r++) {
          const y = y0 + r * step;
          if (ay > y !== by > y) cuts[r - r0]!.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
        }
      }
    }
    for (let r = r0; r <= r1; r++) {
      const list = cuts[r - r0]!.sort((a, b) => a - b);
      for (let k = 0; k + 1 < list.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((list[k]! - x0) / step));
        const c1 = Math.min(cols - 1, Math.floor((list[k + 1]! - x0) / step));
        for (let c = c0; c <= c1; c++) set(r * cols + c);
      }
    }
  }

  /** Cells a line passes through. */
  trace(line: ArrayLike<number>, set: (i: number, segment: number) => void): void {
    const { cols, rows } = this;
    // Skip far-away segments quickly: roads are read for a box wider than the grid.
    const x1 = this.x0 + cols * this.step;
    const y1 = this.y0 + rows * this.step;
    for (let i = 0; i + 3 < line.length; i += 2) {
      const ax = line[i]!;
      const ay = line[i + 1]!;
      const bx = line[i + 2]!;
      const by = line[i + 3]!;
      if (Math.max(ax, bx) < this.x0 || Math.min(ax, bx) > x1 || Math.max(ay, by) < this.y0 || Math.min(ay, by) > y1) continue;
      cellsAlong([ax, ay, bx, by], this.x0, this.y0, this.step, (c, r) => {
        if (c >= 0 && r >= 0 && c < cols && r < rows) set(r * cols + c, i >> 1);
      });
    }
  }

  private heights(t: TerrainGrid): Float32Array | null {
    const raw = new Float32Array(this.n);
    let any = false;
    for (let r = 0; r < this.rows; r++)
      for (let c = 0; c < this.cols; c++) {
        const u = (this.x0 + c * this.step - t.x0) / t.step;
        const v = (this.y0 + r * this.step - t.y0) / t.step;
        const c0 = Math.floor(u);
        const r0 = Math.floor(v);
        let z = NaN;
        if (c0 >= 0 && r0 >= 0 && c0 < t.cols && r0 < t.rows) {
          const c1 = Math.min(t.cols - 1, c0 + 1);
          const r1 = Math.min(t.rows - 1, r0 + 1);
          const fu = u - c0;
          const fv = v - r0;
          z = (t.z[r0 * t.cols + c0]! * (1 - fu) + t.z[r0 * t.cols + c1]! * fu) * (1 - fv) + (t.z[r1 * t.cols + c0]! * (1 - fu) + t.z[r1 * t.cols + c1]! * fu) * fv;
        }
        raw[r * this.cols + c] = z;
        if (z === z) any = true;
      }
    if (!any) return null;
    // A light smoothing (1-2-1 each way): the source has about 30 m detail, and a track's cut and fill evens out bumps.
    const out = new Float32Array(raw);
    const w = [1, 2, 1];
    for (let r = 1; r < this.rows - 1; r++)
      for (let c = 1; c < this.cols - 1; c++) {
        let sum = 0;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) sum += w[a + 1]! * w[b + 1]! * raw[(r + a) * this.cols + c + b]!;
        if (sum === sum) out[r * this.cols + c] = sum / 16;
      }
    return out;
  }

  /** Ground height at a point (between cell centres), NaN without elevations. */
  heightAt(x: number, y: number): number {
    const z = this.z;
    if (!z) return NaN;
    const u = (x - this.x0) / this.step;
    const v = (y - this.y0) / this.step;
    const c = Math.floor(u);
    const r = Math.floor(v);
    if (c < 0 || r < 0 || c >= this.cols - 1 || r >= this.rows - 1) return NaN;
    const fu = u - c;
    const fv = v - r;
    const i = r * this.cols + c;
    return (z[i]! * (1 - fu) + z[i + 1]! * fu) * (1 - fv) + (z[i + this.cols]! * (1 - fu) + z[i + this.cols + 1]! * fu) * fv;
  }

  /** Whether a track may not pass a point: outside the land, or inside a blocked shape (exact at the edges). */
  blockedAt(x: number, y: number): boolean {
    const i = this.cell(x, y);
    if (i < 0) return true;
    if (!(this.flags[i]! & EDGE)) return this.kind[i] !== FREE;
    if (!this.land.containsXY(x, y)) return true;
    const list = this.edgeAreas.get(i);
    if (list) for (const a of list) if (this.areas[a]!.containsXY(x, y)) return true;
    return false;
  }
  /** The blocked shape at a point, in words; null when there is none. */
  blockedBy(x: number, y: number): string | null {
    const i = this.cell(x, y);
    const list = i < 0 ? [] : [...(this.edgeAreas.get(i) ?? []), ...(this.kind[i]! >= 2 ? [this.kind[i]! - 2] : [])];
    for (const a of list) if (this.areas[a]!.containsXY(x, y)) return this.labels[a]!;
    return null;
  }

  /** Whether a short straight line crosses a public road (exact). */
  crossesRoad(ax: number, ay: number, bx: number, by: number): boolean {
    let hit = false;
    cellsAlong([ax, ay, bx, by], this.x0, this.y0, this.step, (c, r) => {
      if (hit || c < 0 || r < 0 || c >= this.cols || r >= this.rows) return;
      const list = this.roadCells.get(r * this.cols + c);
      if (!list) return;
      for (let k = 0; k < list.length && !hit; k += 2) {
        const l = this.roads[list[k]!]!.line;
        const s = 2 * list[k + 1]!;
        if (segmentsMeet(ax, ay, bx, by, l[s]!, l[s + 1]!, l[s + 2]!, l[s + 3]!) !== null) hit = true;
      }
    });
    return hit;
  }

  /** Whether a track may go from a cell to its neighbour in direction `d` (both cells known to be passable or not). */
  canMove(i: number, d: number): boolean {
    const j = i + this.dirStep[d]!;
    if (!this.passable(j)) return false;
    let edge = (this.flags[i]! | this.flags[j]!) & EDGE;
    if (d & 1) {
      const a = i + this.via1[d]!;
      const b = i + this.via2[d]!;
      if (!this.passable(a) || !this.passable(b)) return false;
      edge |= (this.flags[a]! | this.flags[b]!) & EDGE;
    } else if (d & 2) {
      const a = i + this.via1[d]!;
      const b = i + this.via2[d]!;
      // Road cells share sides, so a corner move cannot slip through a road; it can clip one, which is harmless.
      if (!this.passable(a) && !this.passable(b)) return false;
      edge |= (this.flags[a]! | this.flags[b]!) & EDGE;
    }
    if (!edge) return true;
    const ax = this.x(i);
    const ay = this.y(i);
    const bx = this.x(j);
    const by = this.y(j);
    for (let k = 1; k <= 7; k++) if (this.blockedAt(ax + ((bx - ax) * k) / 8, ay + ((by - ay) * k) / 8)) return false;
    return true;
  }

  /** Cost of the move from a passable cell in direction `d`, or Infinity when a track may not make it. */
  move(i: number, d: number): number {
    const p = d < 8 ? i * 8 + d : (i + this.dirStep[d]!) * 8 + d - 8;
    let v = this.prices[p]!;
    if (v === 0) this.prices[p] = v = this.canMove(i, d) ? this.moveCost(i, d) : Infinity;
    return v;
  }

  /** Extra cost per metre of climbing (percent along the track) and of cutting across a slope (percent across it). */
  slopeCost(alongPct: number, acrossPct: number): number {
    const C = this.costs;
    // Aimed a little under the limit, so the finished line, measured on its own, is not just over it.
    const g = alongPct / 0.95;
    const { preferredGradientPct: P, flagGradientPct: F, maxGradientPct: M } = C;
    const s = acrossPct / C.maxSidePct;
    // Over the limit: never forbidden (the ground may leave no choice), but dear enough that going round is preferred.
    let climb = C.gradeX * Math.min(1, g / P) ** 2;
    if (g > P) climb += C.gradePenaltyX * Math.min(1, (g - P) / Math.max(1e-6, F - P));
    if (g > F) climb += C.gradeFlagX * (0.2 + 0.8 * Math.min(1, (g - F) / Math.max(1e-6, M - F)));
    if (g > M) climb += C.gradeOverX * (0.1 + (g / M - 1) + (g / M - 1) ** 2);
    const side = s <= 1 ? C.sideX * s * s : C.sideX * (1 + 3 * (s - 1));
    return climb + side;
  }

  /** Cost of the move from a cell in direction `d` (canMove already true). The same both ways. */
  moveCost(i: number, d: number): number {
    const j = i + this.dirStep[d]!;
    const len = this.dirM[d]!;
    const { mult, flags } = this;
    let m = mult[i]! + mult[j]!;
    const wi = flags[i]! & WATER;
    const wj = flags[j]! & WATER;
    let extra = wi !== wj ? this.costs.waterCrossM / 2 : 0;
    if (d & 1) {
      const a = i + this.via1[d]!;
      const b = i + this.via2[d]!;
      m = (m + mult[a]! + mult[b]!) / 4;
      if (!wi && !wj && (flags[a]! | flags[b]!) & WATER) extra = this.costs.waterCrossM;
    } else m /= 2;
    if (this.z) {
      const along = (Math.abs(this.z[j]! - this.z[i]!) / len) * 100;
      const [c, r] = DIRS[d]!;
      const k = this.step / len;
      const across = Math.abs((this.gx![i]! + this.gx![j]!) * r * k - (this.gy![i]! + this.gy![j]!) * c * k) / 2;
      const s = this.slopeCost(along, across);
      if (s === s) m += s;
    }
    return len * m + extra;
  }

  /** Cost of a straight line of any length (same prices as the moves), or Infinity where a track may not go. */
  lineCost(ax: number, ay: number, bx: number, by: number): number {
    const len = Math.hypot(bx - ax, by - ay);
    if (len === 0) return 0;
    const parts = Math.max(1, Math.round(len / (this.step * 0.4)));
    let sum = 0;
    let water = -1;
    let extra = 0;
    for (let k = 0; k <= parts; k++) {
      const t = k / parts;
      const x = ax + (bx - ax) * t;
      const y = ay + (by - ay) * t;
      const i = this.cell(x, y);
      if (i < 0) return Infinity;
      const f = this.flags[i]!;
      if (f & EDGE) {
        // Beside an outline: every couple of metres, so that no corner is cut.
        for (let h = 0; h < (k < parts ? EDGE_CHECKS : 1); h++) if (this.blockedAt(x + ((bx - ax) * h) / parts / EDGE_CHECKS, y + ((by - ay) * h) / parts / EDGE_CHECKS)) return Infinity;
      } else if (this.kind[i] !== FREE) return Infinity;
      if (f & ROAD && k < parts && this.crossesRoad(x, y, ax + ((bx - ax) * (k + 1)) / parts, ay + ((by - ay) * (k + 1)) / parts)) return Infinity;
      const w = f & WATER ? 1 : 0;
      if (water >= 0 && w !== water) extra += this.costs.waterCrossM / 2;
      water = w;
      sum += this.mult[i]! * (k === 0 || k === parts ? 0.5 : 1);
    }
    let cost = (sum / parts) * len + extra;
    if (this.z) {
      const pieces = Math.max(1, Math.round(len / (1.6 * this.step)));
      const ux = (bx - ax) / len;
      const uy = (by - ay) / len;
      let z0 = this.heightAt(ax, ay);
      for (let k = 1; k <= pieces; k++) {
        const x = ax + ((bx - ax) * k) / pieces;
        const y = ay + ((by - ay) * k) / pieces;
        const z1 = this.heightAt(x, y);
        const i = this.cell(ax + ((bx - ax) * (k - 0.5)) / pieces, ay + ((by - ay) * (k - 0.5)) / pieces);
        const s = this.slopeCost((Math.abs(z1 - z0) * pieces * 100) / len, Math.abs(this.gx![i]! * uy - this.gy![i]! * ux));
        if (s === s) cost += (s * len) / pieces;
        z0 = z1;
      }
    }
    return cost;
  }

  /** Numbers the separate pieces of ground (nothing but public roads, blocked shapes or other land between them). */
  private label(): void {
    const { block, n } = this;
    const queue = new Int32Array(n);
    for (let s = 0; s < n; s++) {
      if (block[s] !== -1 || !this.passable(s)) continue;
      const id = this.blocks++;
      let head = 0;
      let tail = 0;
      queue[tail++] = s;
      block[s] = id;
      while (head < tail) {
        const i = queue[head++]!;
        for (let d = 0; d < 16; d += 2) {
          const j = i + this.dirStep[d]!;
          if (block[j] === -1 && this.canMove(i, d)) {
            block[j] = id;
            queue[tail++] = j;
          }
        }
      }
    }
  }

  /** The cells from which a track can step straight onto a public road. */
  private findLinks(): void {
    const { step, cols, rows, x0, y0 } = this;
    const reach = Math.max(this.costs.roadReachM, 2.2 * step);
    this.roads.forEach((road, w) => {
      const l = road.line;
      for (let s = 0; s + 3 < l.length; s += 2) {
        const ax = l[s]!;
        const ay = l[s + 1]!;
        const bx = l[s + 2]!;
        const by = l[s + 3]!;
        const c0 = Math.max(0, Math.ceil((Math.min(ax, bx) - reach - x0) / step));
        const c1 = Math.min(cols - 1, Math.floor((Math.max(ax, bx) + reach - x0) / step));
        const r0 = Math.max(0, Math.ceil((Math.min(ay, by) - reach - y0) / step));
        const r1 = Math.min(rows - 1, Math.floor((Math.max(ay, by) + reach - y0) / step));
        for (let r = r0; r <= r1; r++)
          for (let c = c0; c <= c1; c++) {
            const i = r * cols + c;
            if (this.block[i]! < 0) continue;
            const x = x0 + c * step;
            const y = y0 + r * step;
            const { d2, t } = nearestOnSegment(x, y, ax, ay, bx, by);
            const m = Math.sqrt(d2);
            if (m > reach) continue;
            if (road.access === 'none') {
              this.closedRoadBlocks.add(this.block[i]!);
              continue;
            }
            const old = this.links.get(i);
            if (old && old.m <= m) continue;
            this.links.set(i, { x: ax + t * (bx - ax), y: ay + t * (by - ay), m, road: w });
          }
      }
    });
    for (const [i, link] of this.links) if (!this.linkClear(i, link.x, link.y)) this.links.delete(i);
  }

  /** Whether the straight step from a cell to a road point crosses no other road and no blocked shape. */
  linkClear(i: number, x: number, y: number): boolean {
    const ax = this.x(i);
    const ay = this.y(i);
    for (let k = 1; k < 8; k++) {
      const px = ax + ((x - ax) * k) / 8;
      const py = ay + ((y - ay) * k) / 8;
      if (this.blockedBy(px, py) !== null) return false;
    }
    return !this.crossesRoad(ax, ay, ax + (x - ax) * 0.95, ay + (y - ay) * 0.95);
  }

  /** What joining the public road from a cell costs, in metres of track. */
  linkCost(link: RoadLink): number {
    return this.costs.entranceM + (this.roads[link.road]?.access === 'avoid' ? this.costs.entranceAvoidM : 0) + link.m * 2;
  }
}
