// Turbine packing (owner, 30 Nov 2026: "packing the turbines in the optimal layout according to the available
// land"): the most turbines the free land takes with no turbine's centre inside another's spacing ellipse.
//
// The free land of a real AOI is in many pieces and a turbine needs only its centre on free land, so the edges of the
// pieces matter more than their area and one regular grid across the AOI leaves a lot unused. So:
//
//   1. Candidate sites. The map is rescaled so the spacing ellipse is a circle of radius 1 ("ellipse units"). Sites
//      are the points of the best regular (triangular) grids, an even fine grid in rows across the wind, points along
//      the free land's own edge (30 cm inside it) and its corners, and points touching the kept turbines' ellipses.
//      Sites a kept turbine blocks are left out.
//   2. A first layout: the best regular grid, then every other site that still fits, row by row.
//   3. A search for more: a fixed number of small moves. Each puts one site into the layout, takes out what it
//      blocks, refills, and swaps one turbine for two wherever the sites only it blocks are a full spacing apart. A
//      move that leaves fewer turbines is undone (Andrade, Resende and Werneck's local search for the largest
//      independent set, 2012). The moves are drawn from a fixed seed, so the same input gives the same layout.
//   4. With a site score (terrain screening): further moves that keep the count and do not lower the total score.
//
// Pure TypeScript in EPSG:7855 metres: no DOM, no Node APIs, no imports at run time (Web Worker, server, tests).
// Preliminary prospecting information only: not wake-optimised.

export interface PackPoint {
  x: number;
  y: number;
}

export interface PackLand {
  /**
   * Whether a turbine may stand at a point. The land keeps its own margin for rounding (LandResult.fillableLand: 5 cm):
   * a site is used as soon as this says yes.
   */
  containsXY(x: number, y: number): boolean;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  /** The land's edge lines, flat [x1, y1, x2, y2, ...] in metres (RingIndex.edges), when it has them. */
  edges?(): ArrayLike<number>;
}

export interface PackInput {
  land: PackLand;
  /** Places on the land that still cannot take a turbine (inside an existing turbine's spacing). */
  blocked?: (x: number, y: number) => boolean;
  /** The spacing ellipse: half-length along the wind, half-width across, and its long axis's direction. */
  a: number;
  b: number;
  cos: number;
  sin: number;
  /** Turbines that stay where they are. */
  kept: readonly PackPoint[];
  /** Optional site score 0-1 (higher is better): only chooses between layouts with the same number of turbines. */
  siteScore?: (x: number, y: number) => number;
  /** Search moves (default SEARCH_MOVES). For tests and evidence runs; the app uses the default. */
  searchMoves?: number;
  /** The search stops with the best layout so far after this long, ms (default MAX_SEARCH_MS). */
  maxSearchMs?: number;
}

export interface PackProgress {
  /** 0 to 1. */
  fraction: number;
  message: string;
}

export interface PackResult {
  /** The new turbines only (kept ones are not repeated), in rows across the wind. */
  points: PackPoint[];
  /** Candidate sites looked at, search moves made, and whether the time limit cut the search short. */
  sites: number;
  moves: number;
  stoppedEarly: boolean;
  /** Neighbour entries kept in memory (each pair of sites too close together counts twice). */
  pairs: number;
}

/** Search moves: about 2 seconds on a typical AOI. Counted, not timed, so a layout can be repeated. */
export const SEARCH_MOVES = 20_000;
/** Extra moves that only improve the site score (when there is one). */
export const SCORE_MOVES = 5_000;
export const MAX_SEARCH_MS = 20_000;
/** The finest site grid, ellipse units (0.06 = 84 m along the wind and 32 m across for a 1,400 x 525 m ellipse). */
const FINEST_STEP = 0.06;
const COARSEST_STEP = 0.3;
/** Most site pairs kept in memory (each twice): about 32 MB. A larger AOI gets a coarser site grid. */
export const PAIR_LIMIT = 8_000_000;
/** How far inside the free land's edge an edge site is put, metres. */
const EDGE_INSET_M = 0.3;
const EPS = 1e-9;
const LIMIT2 = (1 - EPS) * (1 - EPS);
const SEED = 20261130;

function randomFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Site pairs closer than one spacing, as lists of neighbours (rescaled space; cells one spacing wide). */
class Pairs {
  readonly n: number;
  start: Int32Array = new Int32Array(1);
  adj: Int32Array = new Int32Array(0);
  private readonly cells = new Map<number, number[]>();
  private readonly U: ArrayLike<number>;
  private readonly V: ArrayLike<number>;
  constructor(U: ArrayLike<number>, V: ArrayLike<number>) {
    this.U = U;
    this.V = V;
    this.n = U.length;
    for (let i = 0; i < this.n; i++) {
      const k = Pairs.key(Math.floor(U[i]!), Math.floor(V[i]!));
      const list = this.cells.get(k);
      if (list) list.push(i);
      else this.cells.set(k, [i]);
    }
  }
  private static key(cu: number, cv: number): number {
    return (cu + 1_000_000) * 4_194_304 + (cv + 1_000_000);
  }
  /** Neighbours of sites `from` to `to` (exclusive): counted, or written when `fill` is set. Returns how many. */
  private pass(from: number, to: number, count: Int32Array, fill: boolean): number {
    const { U, V } = this;
    let total = 0;
    for (let i = from; i < to; i++) {
      const u = U[i]!;
      const v = V[i]!;
      const cu = Math.floor(u);
      const cv = Math.floor(v);
      let k = 0;
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++) {
          const list = this.cells.get(Pairs.key(cu + a, cv + b));
          if (!list) continue;
          for (let q = 0; q < list.length; q++) {
            const j = list[q]!;
            if (j === i) continue;
            const du = U[j]! - u;
            const dv = V[j]! - v;
            if (du * du + dv * dv < LIMIT2) {
              if (fill) this.adj[this.start[i]! + k] = j;
              k++;
            }
          }
        }
      count[i] = k;
      total += k;
    }
    return total;
  }
  /** Counts every site's neighbours, in slices (yields the fraction done). Returns the total. */
  *count(): Generator<number, number, void> {
    const count = new Int32Array(this.n);
    let total = 0;
    for (let i = 0; i < this.n; i += 512) {
      total += this.pass(i, Math.min(this.n, i + 512), count, false);
      yield i / Math.max(1, this.n);
    }
    this.start = new Int32Array(this.n + 1);
    let sum = 0;
    for (let i = 0; i < this.n; i++) {
      this.start[i] = sum;
      sum += count[i]!;
    }
    this.start[this.n] = sum;
    return total;
  }
  /** Writes the neighbour lists (after `count`), in slices. */
  *fill(): Generator<number, void, void> {
    this.adj = new Int32Array(this.start[this.n]!);
    const scratch = new Int32Array(this.n);
    for (let i = 0; i < this.n; i += 512) {
      this.pass(i, Math.min(this.n, i + 512), scratch, true);
      yield i / Math.max(1, this.n);
    }
  }
}

/** A layout (a set of sites with no pair among them) and the moves that change it. */
class Layout {
  private readonly start: Int32Array;
  private readonly adj: Int32Array;
  private readonly U: ArrayLike<number>;
  private readonly V: ArrayLike<number>;
  private readonly n: number;
  /** In the layout; how many layout sites block a site; the sum of their numbers (the one that does, when one). */
  readonly inside: Uint8Array;
  private readonly tight: Int32Array;
  private readonly owner: Float64Array;
  private readonly lastChange: Int32Array;
  private readonly queued: Uint8Array;
  private readonly log: number[] = [];
  private logging = false;
  size = 0;
  /** Site scores and their total over the layout (when there is a score). */
  score: Float64Array | null = null;
  scoreSum = 0;

  constructor(pairs: Pairs, U: ArrayLike<number>, V: ArrayLike<number>) {
    this.start = pairs.start;
    this.adj = pairs.adj;
    this.U = U;
    this.V = V;
    this.n = pairs.n;
    this.inside = new Uint8Array(this.n);
    this.tight = new Int32Array(this.n);
    this.owner = new Float64Array(this.n);
    this.lastChange = new Int32Array(this.n);
    this.queued = new Uint8Array(this.n);
  }
  private apply(v: number, d: 1 | -1): void {
    const { start, adj, tight, owner } = this;
    this.inside[v] = d === 1 ? 1 : 0;
    this.size += d;
    if (this.score) this.scoreSum += d * this.score[v]!;
    for (let k = start[v]!; k < start[v + 1]!; k++) {
      const w = adj[k]!;
      tight[w]! += d;
      owner[w]! += d * v;
    }
  }
  private put(v: number): void {
    this.apply(v, 1);
    if (this.logging) this.log.push(v);
  }
  private take(v: number): void {
    this.apply(v, -1);
    if (this.logging) this.log.push(~v);
  }
  private undo(): void {
    while (this.log.length) {
      const op = this.log.pop()!;
      if (op >= 0) this.apply(op, -1);
      else this.apply(~op, 1);
    }
  }
  private queue(list: number[], v: number): void {
    if (this.queued[v]) return;
    this.queued[v] = 1;
    list.push(v);
  }
  /** Puts in every site of `order` that still fits, in that order. */
  fill(order: ArrayLike<number>): void {
    for (let i = 0; i < order.length; i++) {
      const v = order[i]!;
      if (!this.inside[v] && this.tight[v] === 0) this.put(v);
    }
  }
  sites(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.n; i++) if (this.inside[i]) out.push(i);
    return out;
  }
  /**
   * Swaps one turbine for two, for the layout sites in `list` and whatever each swap frees, until none is left. A
   * turbine can be swapped when two of the sites only it blocks are a full spacing apart; the farthest two of them
   * (found on their convex hull) decide.
   */
  swapOneForTwo(list: number[]): void {
    const { start, adj, U, V, inside, tight } = this;
    const only: number[] = [];
    const hull: number[] = [];
    const cross = (o: number, p: number, q: number): number => (U[p]! - U[o]!) * (V[q]! - V[o]!) - (V[p]! - V[o]!) * (U[q]! - U[o]!);
    while (list.length) {
      const v = list.pop()!;
      this.queued[v] = 0;
      if (!inside[v]) continue;
      only.length = 0;
      for (let k = start[v]!; k < start[v + 1]!; k++) {
        const w = adj[k]!;
        if (!inside[w] && tight[w] === 1) only.push(w);
      }
      if (only.length < 2) continue;
      only.sort((p, q) => U[p]! - U[q]! || V[p]! - V[q]! || p - q);
      hull.length = 0;
      for (let i = 0; i < only.length; i++) {
        while (hull.length >= 2 && cross(hull[hull.length - 2]!, hull[hull.length - 1]!, only[i]!) <= 0) hull.pop();
        hull.push(only[i]!);
      }
      const lower = hull.length + 1;
      for (let i = only.length - 2; i >= 0; i--) {
        while (hull.length >= lower && cross(hull[hull.length - 2]!, hull[hull.length - 1]!, only[i]!) <= 0) hull.pop();
        hull.push(only[i]!);
      }
      hull.pop();
      let first = -1;
      let second = -1;
      let far = LIMIT2;
      for (let i = 0; i < hull.length; i++)
        for (let j = i + 1; j < hull.length; j++) {
          const du = U[hull[i]!]! - U[hull[j]!]!;
          const dv = V[hull[i]!]! - V[hull[j]!]!;
          const d = du * du + dv * dv;
          if (d >= far) {
            far = d;
            first = hull[i]!;
            second = hull[j]!;
          }
        }
      if (first < 0) continue;
      this.take(v);
      this.put(first);
      this.put(second);
      this.queue(list, first);
      this.queue(list, second);
      this.refill(v, 0, list);
    }
  }
  /** Sites near `v` (just taken out): those now free go in; the turbines that alone block one are queued for a swap. */
  private refill(v: number, offset: number, list: number[]): void {
    const { start, adj, inside, tight, owner } = this;
    const s0 = start[v]!;
    const len = start[v + 1]! - s0;
    for (let q = 0; q < len; q++) {
      const w = adj[s0 + ((q + offset) % len)]!;
      if (inside[w]) continue;
      if (tight[w] === 0) {
        this.put(w);
        this.queue(list, w);
      } else if (tight[w] === 1) this.queue(list, owner[w]!);
    }
    if (!inside[v] && tight[v] === 0) {
      this.put(v);
      this.queue(list, v);
    }
  }
  /**
   * One move: the site that has been left alone longest of four drawn at random goes in, what it blocks comes out,
   * the land around is refilled and swaps are tried. Undone when it leaves fewer turbines or, with `byScore`, the same
   * number at a lower total site score.
   */
  move(random: () => number, turn: number, byScore: boolean): void {
    const { start, adj, inside } = this;
    let x = -1;
    for (let t = 0; t < 4; t++) {
      const c = Math.floor(random() * this.n);
      if (inside[c]) continue;
      if (x < 0 || this.lastChange[c]! < this.lastChange[x]!) x = c;
    }
    if (x < 0) return;
    const before = this.size;
    const scoreBefore = this.scoreSum;
    this.logging = true;
    this.log.length = 0;
    const out: number[] = [];
    for (let k = start[x]!; k < start[x + 1]!; k++) if (inside[adj[k]!]) out.push(adj[k]!);
    for (const r of out) this.take(r);
    this.put(x);
    const list: number[] = [];
    this.queue(list, x);
    for (const r of out) {
      const len = start[r + 1]! - start[r]!;
      this.refill(r, len ? Math.floor(random() * len) : 0, list);
    }
    this.swapOneForTwo(list);
    if (this.size < before || (byScore && this.size === before && this.scoreSum < scoreBefore)) this.undo();
    else {
      for (const op of this.log) this.lastChange[op >= 0 ? op : ~op] = turn;
      this.log.length = 0;
    }
    this.logging = false;
  }
}

/**
 * Whether a place can be ruled out without asking the land: cells of the land's box with none of its edge lines
 * within a cell of them, and whose centre is off the land, hold no land at all. Null when the land gives no edges.
 */
function landMask(land: PackLand): ((x: number, y: number) => boolean) | null {
  const edges = land.edges?.();
  if (!edges || edges.length < 4) return null;
  const width = land.maxX - land.minX;
  const height = land.maxY - land.minY;
  let cell = 250;
  while ((width / cell + 3) * (height / cell + 3) > 4_000_000) cell *= 2;
  const cols = Math.ceil(width / cell) + 3;
  const rows = Math.ceil(height / cell) + 3;
  const x0 = land.minX - cell;
  const y0 = land.minY - cell;
  /** 0 not looked at yet, 1 may hold land, 2 holds none. */
  const state = new Uint8Array(cols * rows);
  for (let e = 0; e + 3 < edges.length; e += 4) {
    const x1 = edges[e]!;
    const y1 = edges[e + 1]!;
    const dx = edges[e + 2]! - x1;
    const dy = edges[e + 3]! - y1;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (cell / 2)));
    for (let s = 0; s <= steps; s++) {
      const cx = Math.floor((x1 + (dx * s) / steps - x0) / cell);
      const cy = Math.floor((y1 + (dy * s) / steps - y0) / cell);
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++) {
          const c = cx + i;
          const r = cy + j;
          if (c >= 0 && r >= 0 && c < cols && r < rows) state[r * cols + c] = 1;
        }
    }
  }
  return (x: number, y: number): boolean => {
    const c = Math.floor((x - x0) / cell);
    const r = Math.floor((y - y0) / cell);
    if (c < 0 || r < 0 || c >= cols || r >= rows) return false;
    const i = r * cols + c;
    if (state[i] === 0) state[i] = land.containsXY(x0 + (c + 0.5) * cell, y0 + (r + 0.5) * cell) ? 1 : 2;
    return state[i] === 1;
  };
}

/**
 * The packing as steps: yields progress at checkpoints (often enough for a cancel to get through) and returns the
 * new turbines. Deterministic unless the time limit stops the search (`stoppedEarly`).
 */
export function* packSteps(input: PackInput): Generator<PackProgress, PackResult, void> {
  const { land, a, b, cos, sin } = input;
  const searchMoves = Math.max(0, Math.floor(input.searchMoves ?? SEARCH_MOVES));
  const maxSearchMs = input.maxSearchMs ?? MAX_SEARCH_MS;
  const none: PackResult = { points: [], sites: 0, moves: 0, stoppedEarly: false, pairs: 0 };
  if (!(land.maxX > land.minX && land.maxY > land.minY) || !(a > 0) || !(b > 0)) return none;
  yield { fraction: 0, message: 'Finding places for turbines' };

  // The rescaled space: u along the wind and v across it, in ellipse units, from the middle of the land's box.
  const ox = (land.minX + land.maxX) / 2;
  const oy = (land.minY + land.maxY) / 2;
  const toU = (x: number, y: number): number => (cos * (x - ox) + sin * (y - oy)) / a;
  const toV = (x: number, y: number): number => (-sin * (x - ox) + cos * (y - oy)) / b;
  const toX = (u: number, v: number): number => ox + cos * u * a - sin * v * b;
  const toY = (u: number, v: number): number => oy + sin * u * a + cos * v * b;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [x, y] of [
    [land.minX, land.minY],
    [land.minX, land.maxY],
    [land.maxX, land.minY],
    [land.maxX, land.maxY],
  ] as const) {
    minU = Math.min(minU, toU(x, y));
    maxU = Math.max(maxU, toU(x, y));
    minV = Math.min(minV, toV(x, y));
    maxV = Math.max(maxV, toV(x, y));
  }

  // Kept turbines block every site inside their ellipse.
  const keptU = input.kept.map((p) => toU(p.x, p.y));
  const keptV = input.kept.map((p) => toV(p.x, p.y));
  const keptCells = new Map<string, number[]>();
  keptU.forEach((u, i) => {
    const k = `${Math.floor(u)},${Math.floor(keptV[i]!)}`;
    const list = keptCells.get(k);
    if (list) list.push(i);
    else keptCells.set(k, [i]);
  });
  const clearOfKept = (u: number, v: number): boolean => {
    if (!keptU.length) return true;
    const cu = Math.floor(u);
    const cv = Math.floor(v);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const list = keptCells.get(`${cu + i},${cv + j}`);
        if (!list) continue;
        for (const k of list) {
          const du = keptU[k]! - u;
          const dv = keptV[k]! - v;
          if (du * du + dv * dv < LIMIT2) return false;
        }
      }
    return true;
  };
  const mask = landMask(land);
  const blocked = input.blocked;
  /** Whether a turbine may stand at a place (rescaled): on the land, in no existing or kept turbine's spacing. */
  const fits = (u: number, v: number): boolean => {
    if (!(u >= minU - EPS && u <= maxU + EPS && v >= minV - EPS && v <= maxV + EPS)) return false;
    const x = toX(u, v);
    const y = toY(u, v);
    if (mask && !mask(x, y)) return false;
    return land.containsXY(x, y) && !(blocked && blocked(x, y)) && clearOfKept(u, v);
  };
  let sinceYield = 0;
  const due = (every: number): boolean => {
    if (++sinceYield < every) return false;
    sinceYield = 0;
    return true;
  };

  // 1a. Regular grids: 6 rotations x 9 shifts of the triangular grid whose neighbours are exactly one spacing apart.
  const grids: { u: number[]; v: number[] }[] = [];
  for (let angle = 0; angle < 60; angle += 10) {
    const rad = (angle * Math.PI) / 180;
    const fu = Math.cos(rad);
    const fv = Math.sin(rad);
    const su = Math.cos(rad + Math.PI / 3);
    const sv = Math.sin(rad + Math.PI / 3);
    const det = fu * sv - su * fv;
    let i0 = Infinity;
    let i1 = -Infinity;
    let j0 = Infinity;
    let j1 = -Infinity;
    for (const [u, v] of [
      [minU, minV],
      [minU, maxV],
      [maxU, minV],
      [maxU, maxV],
    ] as const) {
      const ci = (u * sv - v * su) / det;
      const cj = (-u * fv + v * fu) / det;
      i0 = Math.min(i0, ci);
      i1 = Math.max(i1, ci);
      j0 = Math.min(j0, cj);
      j1 = Math.max(j1, cj);
    }
    i0 = Math.floor(i0) - 2;
    i1 = Math.ceil(i1) + 2;
    j0 = Math.floor(j0) - 2;
    j1 = Math.ceil(j1) + 2;
    for (let s1 = 0; s1 < 3; s1++)
      for (let s2 = 0; s2 < 3; s2++) {
        const grid = { u: [] as number[], v: [] as number[] };
        for (let i = i0; i <= i1; i++)
          for (let j = j0; j <= j1; j++) {
            const u = (i + s1 / 3) * fu + (j + s2 / 3) * su;
            const v = (i + s1 / 3) * fv + (j + s2 / 3) * sv;
            if (fits(u, v)) {
              grid.u.push(u);
              grid.v.push(v);
            }
            if (due(4000)) yield { fraction: 0.02, message: 'Finding places for turbines' };
          }
        grids.push(grid);
      }
  }
  grids.sort((p, q) => q.u.length - p.u.length); // stable: the first tried wins a tie

  // How fine the even grid of sites can be: the land's area from a coarse count, then as fine as memory allows.
  let coarse = 0;
  const pilot = FINEST_STEP * 3;
  for (let v = minV + pilot / 2; v <= maxV; v += pilot)
    for (let u = minU + pilot / 2; u <= maxU; u += pilot) {
      if (fits(u, v)) coarse++;
      if (due(4000)) yield { fraction: 0.04, message: 'Finding places for turbines' };
    }
  const edges = land.edges?.() ?? null;
  let edgeLength = 0;
  if (edges) for (let e = 0; e + 3 < edges.length; e += 4) edgeLength += Math.hypot(toU(edges[e + 2]!, edges[e + 3]!) - toU(edges[e]!, edges[e + 1]!), toV(edges[e + 2]!, edges[e + 3]!) - toV(edges[e]!, edges[e + 1]!));
  const area = coarse * pilot * pilot;
  let step = FINEST_STEP;
  // Pairs are about 0.7 x sites x (pi / step^2); sites are area / step^2 plus about half the edge length / step.
  const estimate = (h: number): number => 0.7 * (area / (h * h) + (0.5 * edgeLength) / h) * (Math.PI / (h * h));
  while (step < COARSEST_STEP && estimate(step) > 0.85 * PAIR_LIMIT) step *= 1.04;

  let U: number[] = [];
  let V: number[] = [];
  let firstGrid: number[] = [];
  let pairs = new Pairs([], []);
  for (let attempt = 0; ; attempt++) {
    U = [];
    V = [];
    firstGrid = [];
    const seen = new Set<string>();
    const add = (u: number, v: number): number => {
      const k = `${Math.round(u * 1e5)},${Math.round(v * 1e5)}`;
      if (seen.has(k)) return -1;
      seen.add(k);
      U.push(u);
      V.push(v);
      return U.length - 1;
    };
    // The best four regular grids (each a layout by itself; the best one is where the first layout starts).
    grids.slice(0, 4).forEach((grid, rank) => {
      for (let i = 0; i < grid.u.length; i++) {
        const id = add(grid.u[i]!, grid.v[i]!);
        if (rank === 0 && id >= 0) firstGrid.push(id);
      }
    });
    // 1b. The even grid, in rows across the wind (from half a step inside the box: no row along a straight box edge).
    for (let v = minV + step / 2; v <= maxV; v += step)
      for (let u = minU + step / 2; u <= maxU; u += step) {
        if (fits(u, v)) add(u, v);
        if (due(4000)) yield { fraction: 0.05 + 0.1 * Math.min(1, (v - minV) / Math.max(EPS, maxV - minV)), message: 'Finding places for turbines' };
      }
    // 1c. The free land's own edge: a turbine may stand right on it. Corners first, then a point every step along
    // each edge line, each 30 cm to the land's side; at most one edge site per half step each way.
    if (edges) {
      const taken = new Set<string>();
      const half = step / 2;
      const addEdge = (x: number, y: number): void => {
        const u = toU(x, y);
        const v = toV(x, y);
        const k = `${Math.floor(u / half)},${Math.floor(v / half)}`;
        if (taken.has(k) || !fits(u, v)) return;
        taken.add(k);
        add(u, v);
      };
      const count = Math.floor(edges.length / 4);
      for (let e = 0; e < count; e++) {
        // A corner: where this line ends and the next one starts, turning by more than 20 degrees.
        const n = (e + 1) % count;
        const ex = edges[4 * e + 2]!;
        const ey = edges[4 * e + 3]!;
        if (edges[4 * n] === ex && edges[4 * n + 1] === ey) {
          const ax = ex - edges[4 * e]!;
          const ay = ey - edges[4 * e + 1]!;
          const bx = edges[4 * n + 2]! - ex;
          const by = edges[4 * n + 3]! - ey;
          const al = Math.hypot(ax, ay);
          const bl = Math.hypot(bx, by);
          if (al > 0 && bl > 0 && (ax * bx + ay * by) / (al * bl) < 0.94) {
            // Along the line that halves the corner, either way (one of them is the land's side).
            const hx = bx / bl - ax / al;
            const hy = by / bl - ay / al;
            const hl = Math.hypot(hx, hy);
            if (hl > 0) {
              const reach = EDGE_INSET_M * 1.5;
              addEdge(ex + (hx / hl) * reach, ey + (hy / hl) * reach);
              addEdge(ex - (hx / hl) * reach, ey - (hy / hl) * reach);
            }
          }
        }
        if (due(2000)) yield { fraction: 0.16, message: 'Finding places for turbines' };
      }
      let carry = 0;
      for (let e = 0; e < count; e++) {
        const x1 = edges[4 * e]!;
        const y1 = edges[4 * e + 1]!;
        const dx = edges[4 * e + 2]! - x1;
        const dy = edges[4 * e + 3]! - y1;
        const metres = Math.hypot(dx, dy);
        if (!(metres > 0)) continue;
        const length = Math.hypot(toU(x1 + dx, y1 + dy) - toU(x1, y1), toV(x1 + dx, y1 + dy) - toV(x1, y1));
        const nx = (-dy / metres) * EDGE_INSET_M;
        const ny = (dx / metres) * EDGE_INSET_M;
        let t = carry;
        for (; t <= length; t += step) {
          const f = length > 0 ? t / length : 0;
          addEdge(x1 + dx * f + nx, y1 + dy * f + ny);
          addEdge(x1 + dx * f - nx, y1 + dy * f - ny);
        }
        carry = t - length;
        if (due(1000)) yield { fraction: 0.17 + (0.08 * e) / count, message: 'Finding places for turbines' };
      }
    }
    // 1d. Sites touching a kept turbine's ellipse (exactly one spacing from it), every 10 degrees.
    for (let k = 0; k < keptU.length; k++)
      for (let d = 0; d < 360; d += 10) {
        const rad = (d * Math.PI) / 180;
        const u = keptU[k]! + Math.cos(rad);
        const v = keptV[k]! + Math.sin(rad);
        if (fits(u, v)) add(u, v);
      }
    if (U.length === 0) return none;

    // Which sites are too close to stand together. Too many pairs for memory: a coarser grid of sites, and again.
    pairs = new Pairs(U, V);
    const counting = pairs.count();
    let total = 0;
    for (;;) {
      const next = counting.next();
      if (next.done) {
        total = next.value;
        break;
      }
      yield { fraction: 0.25 + 0.05 * next.value, message: 'Working out which places are too close together' };
    }
    if (total <= PAIR_LIMIT || step >= COARSEST_STEP || attempt >= 3) break;
    step *= Math.max(1.08, Math.pow(total / (0.85 * PAIR_LIMIT), 0.3));
  }
  for (const f of pairs.fill()) yield { fraction: 0.3 + 0.05 * f, message: 'Working out which places are too close together' };

  // 2. The first layout: the best regular grid, then every site that still fits, row by row across the wind.
  yield { fraction: 0.35, message: 'Placing turbines' };
  const layout = new Layout(pairs, U, V);
  layout.fill(firstGrid);
  const n = U.length;
  const rows = Array.from({ length: n }, (_, i) => i).sort((p, q) => V[p]! - V[q]! || U[p]! - U[q]! || p - q);
  layout.fill(rows);
  layout.swapOneForTwo(layout.sites().reverse());

  // 3. The search: a fixed number of moves (fewer on very small land), stopped only by the time limit.
  const random = randomFrom(SEED);
  const moves = Math.min(searchMoves, 50 * n);
  const scoreMoves = input.siteScore ? Math.min(SCORE_MOVES, Math.ceil(moves / 4)) : 0;
  const started = Date.now();
  let made = 0;
  let stoppedEarly = false;
  const keptCount = input.kept.length;
  for (let turn = 1; turn <= moves; turn++) {
    layout.move(random, turn, false);
    made++;
    if (turn % 128 === 0) {
      if (Date.now() - started > maxSearchMs) {
        stoppedEarly = true;
        break;
      }
      yield { fraction: 0.35 + (0.6 * turn) / Math.max(1, moves + scoreMoves), message: `Looking for room for more turbines (${(layout.size + keptCount).toLocaleString('en-AU')} so far)` };
    }
  }
  // 4. With a site score: more moves, kept only when the count holds and the total score does not fall.
  if (input.siteScore && !stoppedEarly) {
    const score = new Float64Array(n);
    for (let i = 0; i < n; i++) score[i] = Math.min(1, Math.max(0, input.siteScore(toX(U[i]!, V[i]!), toY(U[i]!, V[i]!)) || 0));
    layout.score = score;
    layout.scoreSum = layout.sites().reduce((s, i) => s + score[i]!, 0);
    for (let turn = 1; turn <= scoreMoves; turn++) {
      layout.move(random, moves + turn, true);
      made++;
      if (turn % 128 === 0) {
        if (Date.now() - started > maxSearchMs) {
          stoppedEarly = true;
          break;
        }
        yield { fraction: 0.35 + (0.6 * (moves + turn)) / Math.max(1, moves + scoreMoves), message: 'Moving turbines to the better sites' };
      }
    }
  }
  const chosen = layout.sites().sort((p, q) => V[p]! - V[q]! || U[p]! - U[q]! || p - q);
  return { points: chosen.map((i) => ({ x: toX(U[i]!, V[i]!), y: toY(U[i]!, V[i]!) })), sites: n, moves: made, stoppedEarly, pairs: pairs.adj.length };
}
