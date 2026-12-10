// Access tracks, step 2: which tracks to build, as a tree of grid cells for one piece of ground (accessTracks.ts has
// the whole method). The tree starts at the public road; each turbine joins the nearest track already there; then the
// tree is improved: any stretch that could reach the rest more cheaply another way is moved (including the entrance),
// and junctions slide to where their three tracks meet most cheaply (a Steiner point).
// Deterministic: ties go to the lower cell number. Pure TypeScript. Preliminary prospecting information only.
import type { Ground, RoadLink } from './accessTracksGround.ts';

/** Smallest key first; equal keys by the lower number, so the order never depends on how entries arrived. */
export class Heap {
  private keys = new Float64Array(1024);
  private items = new Int32Array(1024);
  size = 0;
  clear(): void {
    this.size = 0;
  }
  push(key: number, item: number): void {
    if (this.size === this.keys.length) {
      const k = new Float64Array(this.size * 2);
      k.set(this.keys);
      this.keys = k;
      const t = new Int32Array(this.size * 2);
      t.set(this.items);
      this.items = t;
    }
    const { keys, items } = this;
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      const pk = keys[p]!;
      if (pk < key || (pk === key && items[p]! <= item)) break;
      keys[i] = pk;
      items[i] = items[p]!;
      i = p;
    }
    keys[i] = key;
    items[i] = item;
  }
  topKey = 0;
  pop(): number {
    const { keys, items } = this;
    const out = items[0]!;
    this.topKey = keys[0]!;
    const n = --this.size;
    if (n > 0) {
      const key = keys[n]!;
      const item = items[n]!;
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && (keys[c + 1]! < keys[c]! || (keys[c + 1] === keys[c] && items[c + 1]! < items[c]!))) c++;
        const ck = keys[c]!;
        if (key < ck || (key === ck && item <= items[c]!)) break;
        keys[i] = ck;
        items[i] = items[c]!;
        i = c;
      }
      keys[i] = key;
      items[i] = item;
    }
    return out;
  }
}

/** Cheapest way from a set of cells to every other (Dijkstra), reusable without clearing the whole grid. */
export class Field {
  readonly dist: Float64Array;
  readonly prev: Int32Array;
  private readonly stamp: Int32Array;
  private mark = 0;
  readonly heap = new Heap();
  constructor(n: number) {
    this.dist = new Float64Array(n);
    this.prev = new Int32Array(n);
    this.stamp = new Int32Array(n);
  }
  start(): void {
    this.mark++;
    this.heap.clear();
  }
  has(i: number): boolean {
    return this.stamp[i] === this.mark;
  }
  /** A starting cell (prev = SOURCE), or a better way to a cell. */
  offer(i: number, d: number, prev: number): boolean {
    if (this.stamp[i] === this.mark && this.dist[i]! <= d) return false;
    this.stamp[i] = this.mark;
    this.dist[i] = d;
    this.prev[i] = prev;
    this.heap.push(d, i);
    return true;
  }
  /** The next cell in order of cost, or -1. */
  next(): number {
    while (this.heap.size > 0) {
      const i = this.heap.pop();
      if (this.heap.topKey === this.dist[i]) return i;
    }
    return -1;
  }
  expand(g: Ground, i: number, limit: number, box?: CellBox): void {
    const d0 = this.dist[i]!;
    for (let d = 0; d < 16; d++) {
      const j = i + g.dirStep[d]!;
      if (this.stamp[j] === this.mark && this.dist[j]! <= d0) continue;
      if (box && !inBox(g, box, j)) continue;
      const v = d0 + g.move(i, d);
      if (v <= limit && v < Infinity) this.offer(j, v, i);
    }
  }
}
type CellBox = { c0: number; c1: number; r0: number; r1: number };
const inBox = (g: Ground, b: CellBox, i: number): boolean => {
  const c = i % g.cols;
  const r = (i - c) / g.cols;
  return c >= b.c0 && c <= b.c1 && r >= b.r0 && r <= b.r1;
};

/** `prev` of a starting cell, and of one entered from the public road. */
export const SOURCE = -2;
export const FROM_ROAD = -1;

/** Something the tracks must reach: one cell for a turbine or a pass-through point, a row of cells for a locked track. */
export interface Target {
  kind: 'turbine' | 'through' | 'locked';
  /** Index in the input list. */
  ref: number;
  cells: number[];
  /** Locked tracks: the public road points this stretch already meets. */
  roads: { cell: number; x: number; y: number }[];
}

export interface Entrance {
  cell: number;
  x: number;
  y: number;
  road: number;
  kind: 'auto' | 'fixed' | 'locked';
  cost: number;
  /** The user's entrance it came from (index), for `fixed`. */
  ref: number;
  /** Chosen for the length of the drive, not only the length of track: later rounds leave it where it is. */
  settled?: boolean;
}

/** A stretch of track between two places where something happens (turbine, junction, entrance, locked track). */
interface Leg {
  /** From `cells[0]` to the last one; when `root`, the public road is before `cells[0]`. */
  cells: number[];
  root: Entrance | null;
  cost: number;
}

export class BlockNet {
  readonly g: Ground;
  readonly block: number;
  readonly targets: Target[];
  readonly fixed: Entrance[];
  /** Tracks so far: each cell's neighbours along a track. */
  readonly adj = new Map<number, number[]>();
  readonly roots = new Map<number, Entrance>();
  /** Cells of locked tracks -> the target that owns them. */
  readonly lockOf = new Map<number, number>();
  private readonly lockEdges = new Set<number>();
  private readonly stops = new Set<number>();
  private readonly maxEntrances: number;
  private readonly crossingM: number;
  private readonly links: readonly [number, RoadLink][];
  private seeds: Entrance[] = [];
  private readonly steps = new Map<number, number>();
  private readonly settled = new Set<string>();
  reached = false;

  constructor(g: Ground, block: number, targets: Target[], fixed: Entrance[], links: readonly [number, RoadLink][], maxEntrances: number, crossingM: number) {
    this.g = g;
    this.block = block;
    this.targets = targets;
    this.fixed = fixed;
    this.links = links;
    this.maxEntrances = maxEntrances;
    this.crossingM = crossingM;
    for (let d = 0; d < 16; d++) this.steps.set(g.dirStep[d]!, d);
    targets.forEach((t, k) => {
      if (t.kind === 'locked') for (const c of t.cells) this.lockOf.set(c, k);
      else this.stops.add(t.cells[0]!);
    });
  }

  /** Where this ground may join the road, given the entrances other pieces of ground already have (`others`). */
  openRoads(others: readonly { x: number; y: number }[]): Entrance[] {
    if (this.fixed.length) return (this.seeds = this.fixed);
    const { g } = this;
    this.settled.clear();
    const near = 1.6 * g.step;
    const out: Entrance[] = [];
    for (const [cell, link] of this.links) {
      let e: Entrance = { cell, x: link.x, y: link.y, road: link.road, kind: 'auto', cost: g.linkCost(link), ref: -1 };
      // Straight across the road from a track that is already there: one junction instead of two.
      for (const p of others) {
        if (Math.hypot(p.x - link.x, p.y - link.y) > near) continue;
        const m = Math.hypot(p.x - g.x(cell), p.y - g.y(cell));
        const cost = this.crossingM + 2 * m;
        if (cost < e.cost && g.linkClear(cell, p.x, p.y)) e = { ...e, x: p.x, y: p.y, cost };
      }
      out.push(e);
    }
    return (this.seeds = out);
  }
  get hasRoad(): boolean {
    return this.seeds.length > 0 || this.targets.some((t) => t.roads.length > 0);
  }

  private autoCount(): number {
    // Tracks leaving one place on the road (on both sides of a dead end, say) are one entrance.
    const places: Entrance[] = [];
    for (const r of this.roots.values()) if (r.kind !== 'fixed' && !places.some((p) => Math.hypot(p.x - r.x, p.y - r.y) < 2 * this.g.step)) places.push(r);
    return places.length;
  }
  private roadsOpen(): boolean {
    return this.fixed.length > 0 || this.autoCount() < this.maxEntrances;
  }

  private edge(a: number, b: number): void {
    const la = this.adj.get(a);
    if (!la) this.adj.set(a, [b]);
    else if (!la.includes(b)) la.push(b);
    const lb = this.adj.get(b);
    if (!lb) this.adj.set(b, [a]);
    else if (!lb.includes(a)) lb.push(a);
  }
  private cut(a: number, b: number): void {
    for (const [p, q] of [[a, b], [b, a]] as const) {
      const l = this.adj.get(p);
      if (l) l.splice(l.indexOf(q), 1);
    }
  }
  private node(i: number): void {
    if (!this.adj.has(i)) this.adj.set(i, []);
  }
  private path(cells: readonly number[]): void {
    this.node(cells[0]!);
    for (let k = 1; k < cells.length; k++) this.edge(cells[k - 1]!, cells[k]!);
  }
  edgeCost(a: number, b: number): number {
    if (this.lockedEdge(a, b)) return 0;
    const d = this.steps.get(b - a);
    return d === undefined ? 0 : this.g.moveCost(a, d);
  }
  lockedEdge(a: number, b: number): boolean {
    return this.lockEdges.has(Math.min(a, b) * 2 ** 24 + Math.max(a, b));
  }
  get cost(): number {
    let sum = 0;
    for (const [a, list] of this.adj) for (const b of list) if (a < b) sum += this.edgeCost(a, b);
    for (const r of this.roots.values()) sum += r.cost;
    return sum;
  }

  /** The first tree: from the road, each turbine in turn joins the nearest track already there. */
  *grow(f: Field): Generator<void, void, void> {
    const { g } = this;
    const waiting = new Map<number, Set<number>>();
    this.targets.forEach((t, k) => {
      for (const c of t.cells) {
        const s = waiting.get(c);
        if (s) s.add(k);
        else waiting.set(c, new Set([k]));
      }
    });
    const left = new Set(this.targets.keys());
    f.start();
    const join = (k: number): void => {
      left.delete(k);
      const t = this.targets[k]!;
      for (const c of t.cells) {
        this.node(c);
        waiting.get(c)?.delete(k);
        f.offer(c, 0, SOURCE);
      }
      for (let i = 1; i < t.cells.length; i++) {
        const a = t.cells[i - 1]!;
        const b = t.cells[i]!;
        this.edge(a, b);
        this.lockEdges.add(Math.min(a, b) * 2 ** 24 + Math.max(a, b));
      }
      for (const r of t.roads) this.roots.set(r.cell, { cell: r.cell, x: r.x, y: r.y, road: -1, kind: 'locked', cost: 0, ref: k });
    };
    // Locked tracks that already meet the road come first: they are there anyway.
    this.targets.forEach((t, k) => {
      if (t.kind === 'locked' && t.roads.length) join(k);
    });
    const seed = (): void => {
      if (this.roadsOpen()) for (const s of this.seeds) f.offer(s.cell, s.cost, FROM_ROAD);
    };
    const byCell = new Map(this.seeds.map((s) => [s.cell, s]));
    seed();
    // Pass-through points before turbines, so the turbines build on the way through them.
    for (const first of [true, false]) {
      const wanted = (k: number): boolean => !first || this.targets[k]!.kind === 'through';
      let pops = 0;
      let need = [...left].filter(wanted).length;
      while (need > 0) {
        const i = f.next();
        if (i < 0) break;
        if (++pops % 20000 === 0) yield;
        const at0 = waiting.get(i);
        const here = at0?.size ? [...at0].filter(wanted).sort((a, b) => a - b) : [];
        if (!here.length) {
          f.expand(g, i, Infinity);
          continue;
        }
        const cells = [i];
        let at = i;
        while (f.prev[at]! >= 0) cells.push((at = f.prev[at]!));
        const root = f.prev[at] === FROM_ROAD ? byCell.get(at)! : null;
        this.path(cells);
        if (root) this.roots.set(at, root);
        this.reached = true;
        const full = root && root.kind === 'auto' && !this.roadsOpen();
        if (full) {
          // No more entrances: forget what was measured from the road.
          f.start();
          for (const c of this.adj.keys()) f.offer(c, 0, SOURCE);
        } else for (const c of cells) f.offer(c, 0, SOURCE);
        for (const k of here) join(k);
        need = [...left].filter(wanted).length;
        yield;
      }
      if (first && [...left].length) {
        f.start();
        for (const c of this.adj.keys()) f.offer(c, 0, SOURCE);
        seed();
      }
    }
    if (left.size === 0) this.reached = true;
  }

  private isKey(i: number): boolean {
    return this.adj.get(i)!.length + (this.roots.has(i) ? 1 : 0) !== 2 || this.stops.has(i) || this.lockOf.has(i);
  }

  private walk(from: number, to: number): { cells: number[]; toRoad: boolean } {
    const cells = [from, to];
    let prev = from;
    let at = to;
    while (!this.isKey(at)) {
      if (this.roots.has(at)) return { cells, toRoad: true };
      const [a, b] = this.adj.get(at)!;
      const next = a === prev ? b! : a!;
      cells.push(next);
      prev = at;
      at = next;
    }
    return { cells, toRoad: false };
  }

  private costOf(cells: readonly number[]): number {
    let c = 0;
    for (let k = 1; k < cells.length; k++) c += this.edgeCost(cells[k - 1]!, cells[k]!);
    return c;
  }

  private legs(): Leg[] {
    const out: Leg[] = [];
    for (const [cell, root] of this.roots) {
      if (root.kind === 'locked') continue;
      const cells = this.isKey(cell) ? [cell] : this.walk(cell, this.adj.get(cell)![0]!).cells;
      out.push({ cells, root, cost: root.cost + this.costOf(cells) });
    }
    for (const a of this.adj.keys()) {
      if (!this.isKey(a)) continue;
      for (const b of this.adj.get(a)!) {
        if (this.lockedEdge(a, b)) continue;
        const w = this.walk(a, b);
        if (w.toRoad) continue;
        const z = w.cells.at(-1)!;
        if (a > z || (a === z && b > w.cells.at(-2)!)) continue;
        out.push({ cells: w.cells, root: null, cost: this.costOf(w.cells) });
      }
    }
    return out.sort((p, q) => q.cost - p.cost || p.cells[0]! - q.cells[0]! || p.cells.at(-1)! - q.cells.at(-1)!);
  }

  private remove(leg: Leg): void {
    const { cells } = leg;
    for (let k = 1; k < cells.length; k++) this.cut(cells[k - 1]!, cells[k]!);
    for (let k = leg.root ? 0 : 1; k < cells.length - 1; k++) this.adj.delete(cells[k]!);
    if (leg.root) this.roots.delete(cells[0]!);
  }
  private restore(leg: Leg): void {
    this.path(leg.cells);
    if (leg.root) this.roots.set(leg.cells[0]!, leg.root);
  }

  /** Still as it was when listed (an earlier change may have given it a junction or taken it away). */
  private intact(leg: Leg): boolean {
    const { cells } = leg;
    if (leg.root && this.roots.get(cells[0]!) !== leg.root) return false;
    for (let k = 0; k < cells.length; k++) {
      const l = this.adj.get(cells[k]!);
      if (!l) return false;
      if (k > 0 && !l.includes(cells[k - 1]!)) return false;
      const end = k === cells.length - 1 || (k === 0 && !leg.root);
      if (!end && this.isKey(cells[k]!)) return false;
      if (end && !this.isKey(cells[k]!)) return false;
    }
    return true;
  }

  /** The cells joined to one (not through the public road), and whether any of them has an entrance. */
  private side(from: number): { cells: Set<number>; road: boolean } {
    const cells = new Set([from]);
    const stack = [from];
    let road = false;
    while (stack.length) {
      const i = stack.pop()!;
      if (this.roots.has(i)) road = true;
      for (const j of this.adj.get(i)!) if (!cells.has(j)) {
        cells.add(j);
        stack.push(j);
      }
    }
    return { cells, road };
  }

  /**
   * One round of improvement. Returns the metres of cost saved. `fields` are three reusable searches.
   */
  *improve(fields: readonly [Field, Field, Field]): Generator<void, number, void> {
    const { g } = this;
    let saved = 0;
    const f = fields[0];
    for (const leg of this.legs()) {
      if (leg.cost < 2 * g.step || leg.root?.settled || !this.intact(leg)) continue;
      // Found to be the best way in an earlier round: not searched again.
      const name = `${leg.cells[0]},${leg.cells.at(-1)}:${Math.round(leg.cost)}`;
      if (this.settled.has(name)) continue;
      this.remove(leg);
      const last = leg.cells.at(-1)!;
      let s = this.side(last);
      if (!leg.root && s.road) s = this.side(leg.cells[0]!);
      // Searched from whichever side is smaller; the road belongs to the far side.
      const limit = leg.cost - 1;
      const seeds = new Map<number, Entrance>();
      if (this.roadsOpen()) for (const e of this.seeds) if (e.cost < limit) seeds.set(e.cell, e);
      const near = s.cells.size <= this.adj.size / 2;
      f.start();
      if (near) for (const c of s.cells) f.offer(c, 0, SOURCE);
      else {
        for (const c of this.adj.keys()) if (!s.cells.has(c)) f.offer(c, 0, SOURCE);
        for (const e of seeds.values()) f.offer(e.cell, e.cost, FROM_ROAD);
      }
      let best = limit;
      let at = -1;
      let root: Entrance | null = null;
      for (;;) {
        const i = f.next();
        if (i < 0 || f.dist[i]! >= best) break;
        if (this.adj.has(i) && s.cells.has(i) !== near) {
          best = f.dist[i]!;
          at = i;
          root = null;
          break;
        }
        const e = near ? seeds.get(i) : undefined;
        if (e && f.dist[i]! + e.cost < best) {
          best = f.dist[i]! + e.cost;
          at = i;
          root = e;
        }
        f.expand(g, i, best);
      }
      if (at < 0) {
        this.restore(leg);
        this.settled.add(name);
      } else {
        const cells = [at];
        let p = at;
        while (f.prev[p]! >= 0) cells.push((p = f.prev[p]!));
        this.path(cells);
        if (f.prev[p] === FROM_ROAD) this.roots.set(p, seeds.get(p)!);
        if (root) this.roots.set(at, root);
        saved += leg.cost - best;
      }
      yield;
    }
    for (const v of [...this.adj.keys()].sort((a, b) => a - b)) {
      if (this.adj.get(v)?.length !== 3 || this.roots.has(v) || this.stops.has(v) || this.lockOf.has(v)) continue;
      saved += this.slide(v, fields);
      yield;
    }
    return saved;
  }

  /**
   * Entrances for the drive as well as the track: `haul` is what a metre driven to one turbine is worth in metres of
   * track. Moves the entrance when another place makes the drives shorter for little more track, and opens a second
   * one (up to the most allowed) where that saves enough driving.
   */
  placeEntrances(f: Field, haul: number): void {
    if (this.fixed.length || !this.seeds.length || haul <= 0) return;
    const { g } = this;
    const turbines = new Map<number, number>();
    for (const t of this.targets) if (t.kind === 'turbine') turbines.set(t.cells[0]!, (turbines.get(t.cells[0]!) ?? 0) + 1);
    const metres = (a: number, b: number): number => Math.hypot(g.x(a) - g.x(b), g.y(a) - g.y(b));
    // The cheapest way from the road to every cell.
    f.start();
    for (const e of this.seeds) f.offer(e.cell, e.cost, FROM_ROAD);
    for (let i = f.next(); i >= 0; i = f.next()) f.expand(g, i, Infinity);
    const byCell = new Map(this.seeds.map((e) => [e.cell, e]));
    /** Sum of the drives from each cell of a part of the tree to all its turbines. */
    const drives = (from: number): Map<number, number> => {
      const order = [from];
      const parent = new Map([[from, -1]]);
      for (let h = 0; h < order.length; h++)
        for (const j of this.adj.get(order[h]!)!) if (!parent.has(j)) {
          parent.set(j, order[h]!);
          order.push(j);
        }
      const count = new Map<number, number>();
      const below = new Map<number, number>();
      let all = 0;
      for (let h = order.length - 1; h >= 0; h--) {
        const i = order[h]!;
        const n = (count.get(i) ?? 0) + (turbines.get(i) ?? 0);
        count.set(i, n);
        all += turbines.get(i) ?? 0;
        const p = parent.get(i)!;
        if (p < 0) continue;
        count.set(p, (count.get(p) ?? 0) + n);
        below.set(p, (below.get(p) ?? 0) + (below.get(i) ?? 0) + n * metres(i, p));
      }
      const out = new Map([[from, below.get(from) ?? 0]]);
      for (const i of order.slice(1)) {
        const p = parent.get(i)!;
        out.set(i, out.get(p)! + (all - 2 * count.get(i)!) * metres(i, p));
      }
      return out;
    };
    for (let round = 0; round < 6; round++) {
      const canAdd = this.autoCount() < this.maxEntrances;
      // How far each turbine's drive is today.
      const today = new Map<number, number>();
      const stack: number[] = [];
      for (const r of this.roots.values()) {
        today.set(r.cell, 0);
        stack.push(r.cell);
      }
      while (stack.length) {
        const i = stack.pop()!;
        for (const j of this.adj.get(i)!) if (!today.has(j)) {
          today.set(j, today.get(i)! + metres(i, j));
          stack.push(j);
        }
      }
      const plans: { leg: Leg; at: number; gain: number }[] = [];
      for (const leg of this.legs()) {
        if (leg.root ? leg.root.kind !== 'auto' : !canAdd) continue;
        this.remove(leg);
        let s = this.side(leg.cells.at(-1)!);
        if (!leg.root && s.road) s = this.side(leg.cells[0]!);
        const start = s.cells.values().next().value!;
        let now = leg.cost;
        for (const [c, n] of turbines) if (s.cells.has(c)) now += haul * n * today.get(c)!;
        let best = now * 0.98 - 50;
        let at = -1;
        for (const [c, d] of drives(start)) {
          if (!f.has(c)) continue;
          const v = f.dist[c]! + haul * d;
          if (v < best) {
            best = v;
            at = c;
          }
        }
        this.restore(leg);
        if (at >= 0) plans.push({ leg, at, gain: now - best });
      }
      plans.sort((a, b) => b.gain - a.gain || a.at - b.at);
      const made = plans.slice(0, 12).some((plan) => {
        const cells = [plan.at];
        let c = plan.at;
        while (f.prev[c]! >= 0) cells.push((c = f.prev[c]!));
        this.remove(plan.leg);
        if (cells.slice(1).some((i) => this.adj.has(i))) {
          this.restore(plan.leg);
          return false;
        }
        this.path(cells);
        this.roots.set(c, byCell.get(c)!);
        return true;
      });
      if (!made) break;
    }
    for (const [c, r] of this.roots) if (r.kind === 'auto') this.roots.set(c, { ...r, settled: true });
  }

  /**
   * Gives up entrances that serve only a few turbines where another way costs at most `extraM` more: joining the
   * tracks already on this piece of ground, or going straight across the road from a place another piece already has
   * (`others`). Returns how many were given up.
   */
  mergeSmall(f: Field, others: readonly { x: number; y: number }[], fewerThan: number, extraM: number): number {
    if (this.fixed.length || extraM <= 0) return 0;
    const { g } = this;
    const meets = (e: { x: number; y: number }): boolean => others.some((p) => Math.hypot(p.x - e.x, p.y - e.y) < 1);
    const shared = new Map<number, Entrance>();
    for (const e of this.seeds) if (meets(e)) shared.set(e.cell, e);
    const turbines = new Map<number, number>();
    for (const t of this.targets) if (t.kind === 'turbine') turbines.set(t.cells[0]!, (turbines.get(t.cells[0]!) ?? 0) + 1);
    const small: { root: Entrance; n: number }[] = [];
    for (const root of this.roots.values()) {
      if (root.kind !== 'auto' || meets(root)) continue;
      const { cells } = this.side(root.cell);
      let n = 0;
      for (const [c, k] of turbines) if (cells.has(c)) n += k;
      if (n < fewerThan && ![...this.roots.keys()].some((c) => c !== root.cell && cells.has(c))) small.push({ root, n });
    }
    small.sort((a, b) => a.n - b.n || a.root.cell - b.root.cell);
    let gone = 0;
    for (const { root } of small) {
      // An earlier one may have joined this one's tracks, which then serve enough turbines.
      let n = 0;
      const whole = this.side(root.cell).cells;
      for (const [c, k] of turbines) if (whole.has(c)) n += k;
      const leg = this.legs().find((l) => l.root === root);
      if (!leg || n >= fewerThan) continue;
      this.remove(leg);
      const mine = this.side(leg.cells.at(-1)!).cells;
      f.start();
      for (const c of mine) f.offer(c, 0, SOURCE);
      let best = leg.cost + extraM;
      let at = -1;
      let to: Entrance | null = null;
      for (;;) {
        const i = f.next();
        if (i < 0 || f.dist[i]! >= best) break;
        if (this.adj.has(i) && !mine.has(i)) {
          best = f.dist[i]!;
          at = i;
          to = null;
          break;
        }
        const e = shared.get(i);
        if (e && f.dist[i]! + e.cost < best) {
          best = f.dist[i]! + e.cost;
          at = i;
          to = e;
        }
        f.expand(g, i, best);
      }
      if (at < 0) {
        this.restore(leg);
        continue;
      }
      const cells = [at];
      let p = at;
      while (f.prev[p]! >= 0) cells.push((p = f.prev[p]!));
      this.path(cells);
      if (to) this.roots.set(at, { ...to, settled: true });
      gone++;
    }
    return gone;
  }

  /** Moves a three-way junction to where its three tracks meet most cheaply. */
  private slide(v: number, fields: readonly [Field, Field, Field]): number {
    const { g } = this;
    const legs: Leg[] = this.adj.get(v)!.map((b) => {
      const w = this.walk(v, b);
      const cells = w.cells.reverse(); // ends at v
      const root = w.toRoad ? this.roots.get(cells[0]!)! : null;
      return { cells, root, cost: this.costOf(cells) + (root?.cost ?? 0) };
    });
    const total = legs.reduce((s, l) => s + l.cost, 0);
    const name = `${legs.map((l) => l.cells[0]!).sort((a, b) => a - b).join()}:${Math.round(total)}`;
    if (this.settled.has(name) || legs.some((l) => l.root?.settled || (!l.root && l.cells[0] === v))) return 0;
    this.settled.add(name);
    let c0 = Infinity;
    let c1 = -Infinity;
    let r0 = Infinity;
    let r1 = -Infinity;
    for (const l of legs)
      for (const i of l.cells) {
        const c = i % g.cols;
        const r = (i - c) / g.cols;
        c0 = Math.min(c0, c);
        c1 = Math.max(c1, c);
        r0 = Math.min(r0, r);
        r1 = Math.max(r1, r);
      }
    // Very long legs are left to the first stage: the search area grows with their square.
    const pad = 12;
    if ((c1 - c0 + 2 * pad) * (r1 - r0 + 2 * pad) > 90_000) return 0;
    const box: CellBox = { c0: c0 - pad, c1: c1 + pad, r0: r0 - pad, r1: r1 + pad };
    for (const l of legs) this.remove(l);
    this.adj.delete(v);
    const sides: (Set<number> | null)[] = legs.map((l) => {
      if (l.root) return null;
      const s = this.side(l.cells[0]!);
      return s.road ? null : s.cells;
    });
    const others = (i: number): boolean => sides.some((s) => s?.has(i));
    const seeds = new Map<number, Entrance>();
    if (this.roadsOpen()) for (const e of this.seeds) if (inBox(g, box, e.cell)) seeds.set(e.cell, e);
    // Each search stops where the other two could no longer pay: no meeting place is nearer to them both than they
    // are to each other.
    const limits = [total, total, total];
    const apart = (k: number): number => {
      let m = Infinity;
      const f = fields[0];
      const s = sides[k];
      if (s) {
        for (const c of s) if (f.has(c)) m = Math.min(m, f.dist[c]!);
      } else {
        for (const c of this.adj.keys()) if (f.has(c) && !others(c)) m = Math.min(m, f.dist[c]!);
        for (const e of seeds.values()) if (f.has(e.cell)) m = Math.min(m, f.dist[e.cell]! + e.cost);
      }
      return m;
    };
    sides.forEach((s, k) => {
      if (k === 1) {
        limits[1] = total - Math.min(total, apart(2));
        limits[2] = total - Math.min(total, apart(1));
      }
      const limit = limits[k]!;
      const f = fields[k]!;
      f.start();
      if (s) {
        for (const c of s) if (inBox(g, box, c)) f.offer(c, 0, SOURCE);
      } else {
        for (const c of this.adj.keys()) if (inBox(g, box, c) && !others(c)) f.offer(c, 0, SOURCE);
        for (const e of seeds.values()) f.offer(e.cell, e.cost, FROM_ROAD);
      }
      for (let i = f.next(); i >= 0; i = f.next()) f.expand(g, i, limit, box);
    });
    let best = total - 1;
    let at = -1;
    const [p, q, r] = fields;
    for (let row = box.r0; row <= box.r1; row++)
      for (let col = box.c0; col <= box.c1; col++) {
        const i = row * g.cols + col;
        if (!p.has(i) || !q.has(i) || !r.has(i)) continue;
        const sum = p.dist[i]! + q.dist[i]! + r.dist[i]!;
        if (sum < best) {
          best = sum;
          at = i;
        }
      }
    if (at >= 0) {
      const used = new Set<number>([at]);
      let ok = true;
      const ways = fields.map((f) => {
        const cells = [at];
        let c = at;
        while (f.prev[c]! >= 0) {
          cells.push((c = f.prev[c]!));
          if (used.has(c) || (f.prev[c]! >= 0 && this.adj.has(c))) ok = false;
          used.add(c);
        }
        return { cells, root: f.prev[c] === FROM_ROAD ? seeds.get(c)! : null };
      });
      // Two new entrances at once would be wrong, as would a way that runs over another.
      if (ok && ways.filter((w) => w.root).length <= 1) {
        for (const w of ways) {
          this.path(w.cells);
          if (w.root) this.roots.set(w.cells.at(-1)!, w.root);
        }
        return total - best;
      }
    }
    this.node(v);
    for (const l of legs) this.restore(l);
    return 0;
  }

  /**
   * A pass-through point that ended up as a dead end: the track to the turbines beyond is taken through it instead,
   * where that adds least.
   */
  passThrough(f: Field): void {
    const { g } = this;
    for (const t of this.targets) {
      if (t.kind !== 'through') continue;
      const p = t.cells[0]!;
      const ends = (): number => (this.adj.get(p)?.length ?? 0) + (this.roots.has(p) ? 1 : 0);
      if (ends() !== 1) continue;
      // Take its own stub away first.
      let stub: Leg | null = null;
      if (this.adj.get(p)!.length) {
        const w = this.walk(p, this.adj.get(p)![0]!);
        const root = w.toRoad ? this.roots.get(w.cells.at(-1)!)! : null;
        if (root) continue; // the only way in comes through it and nothing else does
        stub = { cells: w.cells.slice().reverse(), root: null, cost: this.costOf(w.cells) };
        this.remove(stub);
      }
      f.start();
      f.offer(p, 0, SOURCE);
      for (let i = f.next(); i >= 0; i = f.next()) f.expand(g, i, Infinity);
      const trace = (to: number): number[] => {
        const cells = [to];
        let c = to;
        while (f.prev[c]! >= 0) cells.push((c = f.prev[c]!));
        return cells;
      };
      const plans: { leg: Leg; a: number; b: number; root: Entrance | null; add: number }[] = [];
      for (const leg of this.legs()) {
        this.remove(leg);
        let s = this.side(leg.cells.at(-1)!);
        if (!leg.root && s.road) s = this.side(leg.cells[0]!);
        let a = -1;
        for (const c of s.cells) if (f.has(c) && (a < 0 || f.dist[c]! < f.dist[a]!)) a = c;
        let b = -1;
        let db = Infinity;
        let root: Entrance | null = null;
        for (const c of this.adj.keys()) if (c !== p && !s.cells.has(c) && f.has(c) && f.dist[c]! < db) {
          b = c;
          db = f.dist[c]!;
        }
        if (this.roadsOpen()) for (const e of this.seeds) if (f.has(e.cell) && f.dist[e.cell]! + e.cost < db) {
          b = e.cell;
          db = f.dist[e.cell]! + e.cost;
          root = e;
        }
        this.restore(leg);
        if (a < 0 || b < 0) continue;
        plans.push({ leg, a, b, root, add: f.dist[a]! + db - leg.cost });
      }
      plans.sort((p1, p2) => p1.add - p2.add || p1.a - p2.a);
      let done = false;
      for (const plan of plans.slice(0, 40)) {
        this.remove(plan.leg);
        const one = trace(plan.a);
        const two = trace(plan.b);
        const seen = new Set(one);
        // Both ways leaving the point along the same cells would only be a longer stub; running over other tracks, a loop.
        const clean = two.filter((c) => seen.has(c)).length === 1 && [one, two].every((w) => w.slice(1, -1).every((c) => !this.adj.has(c)));
        if (clean) {
          this.path(one);
          this.path(two);
          if (plan.root) this.roots.set(plan.b, plan.root);
          done = true;
          break;
        }
        this.restore(plan.leg);
      }
      if (!done && stub) this.restore(stub);
    }
  }
}
