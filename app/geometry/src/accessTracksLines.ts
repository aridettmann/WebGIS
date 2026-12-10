// Access tracks, step 3: the tree of cells as lines a truck can drive (accessTracks.ts has the whole method). The
// most used way through the tree is drawn first and the rest joins it. Each way is searched again in a band around
// its cells, this time knowing which way the truck is heading, so a turn costs something and a hill is climbed in
// long legs, not zigzags. The cells then become the fewest straight lines that cost no more, and the corners are
// rounded to the bend radius.
// Pure TypeScript in the working MGA zone's metres. Preliminary prospecting information only.
import { cellsAlong, nearestOnSegment, ROAD, segmentsMeet, type Ground } from './accessTracksGround.ts';
import { Heap, type BlockNet, type Entrance } from './accessTracksNetwork.ts';

export type XY = [number, number];

export interface LineSettings {
  preferredBendRadiusM: number;
  acceptableBendRadiusM: number;
  minBendRadiusM: number;
  /** Metres of track a 90 degree turn is worth. */
  turnM: number;
  flagGradientPct: number;
}

/** A place on a line where something joins it: the road, a turbine, another track. */
export interface Mark {
  m: number;
  x: number;
  y: number;
  node: number;
}

export interface Line {
  pts: XY[];
  cum: number[];
  marks: Mark[];
  /** Index of the user's locked track (kept exactly), or -1. */
  locked: number;
  /** Bends that could not be given the minimum radius. */
  tight: { x: number; y: number; radiusM: number }[];
  /** Radius of every bend of 12 degrees or more, metres. */
  bends: number[];
}

export interface Node {
  x: number;
  y: number;
  kind: 'junction' | 'entrance' | 'turbine' | 'through' | 'end';
  entrance: Entrance | null;
  /** The turbines here (indexes in the input list). */
  turbines: number[];
  /** The pass-through points here (indexes in the input list). */
  through: number[];
}

const RAD = Math.PI / 180;
const K = Math.atan(0.5) / RAD;
/** The 16 directions in degrees (the order of DIRS). */
const ANGLE = [0, 90, 180, 270].flatMap((q) => [q, q + K, q + 45, q + 90 - K]);
const turnBetween = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

export const lengths = (pts: readonly XY[]): number[] => {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  return cum;
};

/** The nearest place on a line to a point. */
export function project(line: Pick<Line, 'pts' | 'cum'>, x: number, y: number): { m: number; x: number; y: number; d: number } {
  let best = { m: 0, x: line.pts[0]![0], y: line.pts[0]![1], d: Infinity };
  for (let i = 1; i < line.pts.length; i++) {
    const [ax, ay] = line.pts[i - 1]!;
    const [bx, by] = line.pts[i]!;
    const { d2, t } = nearestOnSegment(x, y, ax, ay, bx, by);
    const d = Math.sqrt(d2);
    if (d < best.d - 1e-9) best = { m: line.cum[i - 1]! + t * (line.cum[i]! - line.cum[i - 1]!), x: ax + t * (bx - ax), y: ay + t * (by - ay), d };
  }
  return best;
}

interface Way {
  /** From the end nearer the road to the far end. */
  cells: number[];
  /** Positions in `cells` the line must pass through (turbines, pass-through points). */
  stops: number[];
  entrance: Entrance | null;
}

interface Routed {
  cells: number[];
  entrance: Entrance | null;
  cost: number;
  steep: boolean;
}

/** Half-width of the band searched around a way, in cells; and the wider one tried where the first is too steep. */
const BAND = 9;
const WIDE_BAND = 28;
/** The longest single straight, metres. */
const STRAIGHT_M = 1200;

export class LineBuilder {
  readonly lines: Line[] = [];
  readonly nodes: Node[] = [];
  /** Cells a line already joined to the road passes through -> that line. */
  private readonly owner = new Map<number, number>();
  private readonly joined = new Set<number>();
  private readonly kept: { x: number; y: number }[] = [];
  /** Nodes a line already leaves from. */
  private readonly leaving = new Set<number>();
  private readonly g: Ground;
  private readonly s: LineSettings;
  private readonly local: Int32Array;
  private readonly heap = new Heap();
  /** Cost of turning from one of the 16 directions into another. */
  private readonly turn = new Float64Array(256);

  constructor(g: Ground, s: LineSettings) {
    this.g = g;
    this.s = s;
    this.local = new Int32Array(g.n).fill(-1);
    for (let a = 0; a < 16; a++)
      for (let b = 0; b < 16; b++) this.turn[a * 16 + b] = this.turnCost(turnBetween(ANGLE[a]!, ANGLE[b]!), g.dirM[a]!, g.dirM[b]!, 1.1);
  }

  /** Metres of track a corner is worth between straights of two lengths; more when it is too tight to drive. */
  private turnCost(deg: number, l1: number, l2: number, slack = 1): number {
    if (deg < 1) return 0;
    const radius = Math.min(l1, l2) / 2 / Math.tan(Math.min(179, deg) * 0.5 * RAD);
    const over = this.s.minBendRadiusM / (radius * slack) - 1;
    let cost = this.s.turnM * (deg / 90) + (over > 0 ? Math.min(600, 60 + 100 * over) : 0);
    // Tighter than wished for: worth a little track, in proportion to the turn.
    for (const wish of [this.s.acceptableBendRadiusM, this.s.preferredBendRadiusM]) cost += this.s.turnM * Math.min(1, deg / 45) * Math.min(1, Math.max(0, wish / (radius * slack) - 1));
    return cost;
  }

  addNode(x: number, y: number, kind: Node['kind'], entrance: Entrance | null = null): number {
    return this.nodes.push({ x, y, kind, entrance, turbines: [], through: [] }) - 1;
  }

  /** The node at a place on a line: one already there (within `near` metres along it), or a new one. */
  markAt(line: number, x: number, y: number, near: number, kind: Node['kind'] = 'junction'): Mark {
    const l = this.lines[line]!;
    const p = project(l, x, y);
    let best: Mark | null = null;
    for (const k of l.marks) if (Math.abs(k.m - p.m) <= near && (!best || Math.abs(k.m - p.m) < Math.abs(best.m - p.m))) best = k;
    if (best) return best;
    const mark = { m: p.m, x: p.x, y: p.y, node: this.addNode(p.x, p.y, kind) };
    l.marks.push(mark);
    return mark;
  }

  addLine(pts: XY[], locked: number, tight: Line['tight'] = [], bends: number[] = []): number {
    return this.lines.push({ pts, cum: lengths(pts), marks: [], locked, tight, bends }) - 1;
  }

  /** The line now leads to the road, so others may join it; so do the locked tracks that touch it. */
  join(k: number): void {
    if (this.joined.has(k)) return;
    this.joined.add(k);
    const { g } = this;
    const { pts, marks, locked } = this.lines[k]!;
    for (let i = 1; i < pts.length; i++)
      cellsAlong([...pts[i - 1]!, ...pts[i]!], g.x0, g.y0, g.step, (c, r) => {
        if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return;
        const cell = r * g.cols + c;
        if (!this.owner.has(cell)) this.owner.set(cell, k);
      });
    if (locked >= 0) this.lines.forEach((l, i) => l.locked >= 0 && l.marks.some((m) => marks.some((n) => n.node === m.node)) && this.join(i));
  }

  /** The tree cut into ways: the main way first, then what branches off it. */
  private ways(net: BlockNet): Way[] {
    const stopAt = new Map<number, number>();
    for (const t of net.targets) if (t.kind !== 'locked') stopAt.set(t.cells[0]!, (stopAt.get(t.cells[0]!) ?? 0) + (t.kind === 'turbine' ? 1 : 0));
    const parent = new Map<number, number>();
    const order: number[] = [];
    const roots = [...net.roots.keys()].sort((a, b) => a - b);
    for (const r of roots) {
      parent.set(r, -1);
      order.push(r);
    }
    for (let h = 0; h < order.length; h++)
      for (const j of net.adj.get(order[h]!) ?? []) if (!parent.has(j)) {
        parent.set(j, order[h]!);
        order.push(j);
      }
    // Turbines beyond each cell, and how far its farthest end is.
    const served = new Map<number, number>();
    const far = new Map<number, number>();
    const children = new Map<number, number[]>();
    for (let h = order.length - 1; h >= 0; h--) {
      const i = order[h]!;
      let n = stopAt.get(i) ?? 0;
      let m = 0;
      for (const k of children.get(i) ?? []) {
        n += served.get(k)!;
        m = Math.max(m, far.get(k)! + net.edgeCost(i, k));
      }
      served.set(i, n);
      far.set(i, m);
      const p = parent.get(i)!;
      if (p < 0) continue;
      const l = children.get(p);
      if (l) l.push(i);
      else children.set(p, [i]);
    }
    const rank = (a: number, b: number): number => served.get(b)! - served.get(a)! || far.get(b)! - far.get(a)! || a - b;
    const out: Way[] = [];
    const queue: [number, number][] = [];
    const offLock = (from: number): void => {
      const stack = [from];
      const seen = new Set(stack);
      while (stack.length) {
        const i = stack.pop()!;
        for (const k of children.get(i) ?? []) {
          if (!net.lockedEdge(i, k)) queue.push([i, k]);
          else if (!seen.has(k)) {
            seen.add(k);
            stack.push(k);
          }
        }
      }
    };
    const follow = (cells: number[], entrance: Entrance | null): void => {
      const stops: number[] = [];
      for (;;) {
        const at = cells.at(-1)!;
        if (stopAt.has(at) && (cells.length > 1 || entrance)) stops.push(cells.length - 1);
        if (net.lockOf.has(at)) {
          // A way that reaches a locked track ends there; what hangs off the locked track starts anew.
          offLock(at);
          break;
        }
        const kids = (children.get(at) ?? []).slice().sort(rank);
        if (!kids.length) break;
        for (const k of kids.slice(1)) queue.push([at, k]);
        cells.push(kids[0]!);
      }
      out.push({ cells, stops, entrance });
    };
    for (const r of roots.filter((x) => net.roots.get(x)!.kind === 'locked')) offLock(r);
    for (const r of roots.filter((x) => net.roots.get(x)!.kind !== 'locked').sort(rank)) follow([r], net.roots.get(r)!);
    while (queue.length) follow([...queue.shift()!], null);
    return out;
  }

  /** Draws every track of one piece of ground. `turbines` gives each turbine's exact place. */
  *draw(net: BlockNet, seeds: readonly Entrance[], turbines: readonly XY[]): Generator<void, void, void> {
    const at = new Map<number, number[]>();
    net.targets.forEach((t, k) => {
      if (t.kind === 'locked' || !net.adj.has(t.cells[0]!)) return;
      const l = at.get(t.cells[0]!);
      if (l) l.push(k);
      else at.set(t.cells[0]!, [k]);
    });
    const done = new Set<number>();
    for (const way of this.ways(net)) {
      const marks = [...new Set([...way.stops, way.cells.length - 1])].sort((a, b) => a - b);
      this.drawWay(net, seeds, way, marks, at, turbines, done);
      yield;
    }
    // A turbine beside a line already drawn (on a locked track, or a line that moved over it): a short stub.
    for (const [cell, list] of [...at].sort((a, b) => a[0] - b[0]))
      for (const k of list) if (!done.has(k)) {
        this.drawWay(net, seeds, { cells: [cell], stops: [0], entrance: null }, [0], new Map([[cell, [k]]]), turbines, done);
        yield;
      }
  }

  private drawWay(net: BlockNet, seeds: readonly Entrance[], way: Way, marks: number[], at: ReadonlyMap<number, number[]>, turbines: readonly XY[], done: Set<number>): void {
    const { g } = this;
    const centre = (cell: number): XY => [g.x(cell), g.y(cell)];
    const place = (cell: number): XY => {
      for (const k of at.get(cell) ?? []) if (net.targets[k]!.kind === 'turbine') return turbines[net.targets[k]!.ref]!;
      return centre(cell);
    };
    const arriveAt = (node: number, cell: number): void => {
      const n = this.nodes[node]!;
      for (const k of at.get(cell) ?? []) {
        if (done.has(k)) continue;
        done.add(k);
        const t = net.targets[k]!;
        (t.kind === 'turbine' ? n.turbines : n.through).push(t.ref);
      }
      if (n.kind === 'junction') n.kind = n.turbines.length ? 'turbine' : n.through.length ? 'through' : 'junction';
    };

    let routed = this.route(net, seeds, way, marks, BAND);
    if (!routed || routed.steep) {
      const wide = this.route(net, seeds, way, marks, WIDE_BAND);
      if (wide && (!routed || wide.cost < routed.cost - 1)) routed = wide;
    }
    // The line it hangs on may have moved out of reach: look ever wider before giving up.
    for (let band = 3 * WIDE_BAND; !routed && band < 2 * Math.max(g.cols, g.rows); band *= 3) routed = this.route(net, seeds, way, marks, band);
    routed ??= { cells: way.cells, entrance: way.entrance, cost: Infinity, steep: true };

    // The points: the road or the junction, the cells' centres, the exact turbine places.
    const { cells, entrance } = routed;
    const stops = new Set(marks.map((m) => way.cells[m]!));
    const pts: XY[] = [];
    let startNode: number;
    let moved = false;
    if (entrance) {
      startNode = this.nodes.findIndex((n) => n.kind === 'entrance' && Math.hypot(n.x - entrance.x, n.y - entrance.y) < 1);
      if (startNode < 0) startNode = this.addNode(entrance.x, entrance.y, 'entrance', entrance);
      pts.push([entrance.x, entrance.y]);
    } else {
      const [x, y] = centre(cells[0]!);
      let line = this.owner.get(cells[0]!);
      if (line === undefined) {
        // No way was found again and the line it hung on has moved: the nearest line it can step to.
        let least = Infinity;
        this.lines.forEach((l, k) => {
          if (!this.joined.has(k)) return;
          const p = project(l, x, y);
          const d = p.d + (g.crossesRoad(x, y, p.x, p.y) ? 1e6 : 0);
          if (d < least) {
            least = d;
            line = k;
          }
        });
        moved = true;
      }
      const k = this.markAt(line!, x, y, 0.8 * g.step);
      startNode = k.node;
      pts.push([k.x, k.y]);
      // Through the cell's centre first where the way straight from the line would clip something.
      if (cells.length > 1 && g.lineCost(k.x, k.y, ...centre(cells[1]!)) === Infinity) moved = true;
    }
    const must = new Set<number>();
    const first = entrance || moved || cells.length === 1 ? 0 : 1;
    for (let i = first; i < cells.length; i++) {
      const stop = stops.has(cells[i]!);
      const p = stop ? place(cells[i]!) : centre(cells[i]!);
      if (stop) must.add(pts.length);
      pts.push(p);
    }
    if (pts.length === 2 && Math.hypot(pts[1]![0] - pts[0]![0], pts[1]![1] - pts[0]![1]) < 1) {
      arriveAt(startNode, cells.at(-1)!); // already on the line
      return;
    }
    const kept = this.straighten(pts, must, !!entrance);
    const corners = kept.map((i) => pts[i]!);
    const stay = kept.map((i) => must.has(i));
    let rounded = this.round(corners, stay);
    if (entrance?.kind === 'auto' && !this.leaving.has(startNode) && !this.kept.some((p) => Math.hypot(p.x - entrance.x, p.y - entrance.y) < 1)) {
      // Too tight a bend just inside the gate: the place on the road moves so that the track goes straight in.
      const first = rounded.tight.find((t) => corners[1] && Math.hypot(t.x - corners[1][0], t.y - corners[1][1]) < 0.01);
      const p = first && corners.length > 2 ? this.straightIn(corners[2]!, corners[1]!, entrance) : null;
      if (p) {
        const again = this.round([p, ...corners.slice(1)], stay);
        if (again.tight.length < rounded.tight.length) {
          rounded = again;
          [this.nodes[startNode]!.x, this.nodes[startNode]!.y] = p;
        }
      }
    }
    this.leaving.add(startNode);
    const { out, tight, bends } = rounded;
    const index = this.addLine(out, -1, tight, bends);
    this.join(index);
    const line = this.lines[index]!;
    line.marks.push({ m: 0, x: out[0]![0], y: out[0]![1], node: startNode });
    for (const cell of stops) {
      if (at.has(cell)) {
        const [x, y] = place(cell);
        if ((at.get(cell) ?? []).some((k) => !done.has(k))) arriveAt(this.markAt(index, x, y, 2).node, cell);
      }
      const lock = net.lockOf.get(cell);
      if (cell !== cells.at(-1) || lock === undefined) continue;
      // The far end joins a locked track.
      const other = this.lines.findIndex((l) => l.locked >= 0 && l.locked === net.targets[lock]!.ref);
      if (other < 0) continue;
      const end = out.at(-1)!;
      const k = this.markAt(other, end[0], end[1], 5);
      out[out.length - 1] = [k.x, k.y];
      line.cum = lengths(out);
      line.marks.push({ m: line.cum.at(-1)!, x: k.x, y: k.y, node: k.node });
      this.join(other);
    }
  }

  /** The way again, in a band of cells around it, with turns priced. Searched from the far end towards the road. */
  private route(net: BlockNet, seeds: readonly Entrance[], way: Way, marks: readonly number[], band: number): Routed | null {
    const { g, local, heap, turn, owner } = this;
    const stops = marks.map((m) => way.cells[m]!);
    if (stops.length === 1 && owner.has(stops[0]!) && !way.entrance) return { cells: [stops[0]!], entrance: null, cost: 0, steep: false };
    // One stage between each stop and the next; the last one looks for the road or a finished line.
    // States: cell in the band * 16 + heading. `prev`: the state before, -2 = the stage's free start, -3 - h = its
    // start having arrived there heading h.
    const stages: { cells: number[]; prev: Int32Array; goal: number }[] = [];
    let entry: Float64Array | null = null;
    let bestState = -1;
    let bestRoad: Entrance | null = null;
    let best = Infinity;
    for (let k = stops.length - 1; k >= 0; k--) {
      const start = stops[k]!;
      const last = k === 0;
      const goal = last ? -1 : stops[k - 1]!;
      const list: number[] = [];
      for (let m = last ? 0 : marks[k - 1]!; m <= marks[k]!; m++) {
        const i = way.cells[m]!;
        const c = i % g.cols;
        const r = (i - c) / g.cols;
        for (let rr = Math.max(0, r - band); rr <= Math.min(g.rows - 1, r + band); rr++)
          for (let cc = Math.max(0, c - band); cc <= Math.min(g.cols - 1, c + band); cc++) {
            const j = rr * g.cols + cc;
            if (local[j] === -1 && g.block[j] === net.block) {
              local[j] = list.length;
              list.push(j);
            }
          }
      }
      const size = list.length;
      const dist = new Float64Array(size * 16).fill(Infinity);
      const prev = new Int32Array(size * 16).fill(-1);
      const price = new Float32Array(size * 16).fill(-1);
      const step = (i: number, li: number, d: number): number => {
        const p = li * 16 + d;
        let v = price[p]!;
        if (v < 0) price[p] = v = g.move(i, d);
        return v;
      };
      const roads = new Map<number, Entrance>();
      if (last && way.entrance) {
        const c = way.cells[0]!;
        for (const e of way.entrance.kind === 'fixed' ? [] : seeds)
          if (local[e.cell]! >= 0 && Math.hypot(g.x(e.cell) - g.x(c), g.y(e.cell) - g.y(c)) <= 0.7 * band * g.step) roads.set(e.cell, e);
        if (!roads.has(c)) roads.set(c, way.entrance);
      }
      heap.clear();
      best = Infinity;
      bestState = -1;
      bestRoad = null;
      const tryRoad = (i: number, state: number, d: number, h: number): void => {
        const e = roads.get(i);
        if (!e) return;
        const ex = e.x - g.x(i);
        const ey = e.y - g.y(i);
        const deg = h < 0 || Math.hypot(ex, ey) < 1 ? 0 : turnBetween((Math.atan2(ey, ex) / RAD + 360) % 360, ANGLE[h]!);
        const v = d + e.cost + (this.s.turnM * deg) / 45;
        if (v < best) {
          best = v;
          bestState = state;
          bestRoad = e;
        }
      };
      const ls = local[start]!;
      if (last) {
        if (!entry) tryRoad(start, -2, 0, -1);
        else
          for (let h = 0; h < 16; h++) {
            if (entry[h] === Infinity) continue;
            tryRoad(start, -3 - h, entry[h]!, h);
            // The line already passes this turbine: nothing more to build.
            if (!way.entrance && owner.has(start) && entry[h]! < best) {
              best = entry[h]!;
              bestState = -3 - h;
            }
          }
      }
      for (let d = 0; d < 16; d++) {
        const j = start + g.dirStep[d]!;
        const lj = local[j]!;
        if (!(lj >= 0)) continue;
        const c = step(start, ls, d);
        if (c === Infinity) continue;
        let base = 0;
        let via = -2;
        if (entry) {
          base = Infinity;
          for (let h = 0; h < 16; h++) {
            const v = entry[h]! + turn[h * 16 + d]!;
            if (v < base) {
              base = v;
              via = -3 - h;
            }
          }
          if (base === Infinity) continue;
        }
        const s = lj * 16 + d;
        dist[s] = base + c;
        prev[s] = via;
        heap.push(dist[s]!, s);
      }
      const arrived = new Float64Array(16).fill(Infinity);
      while (heap.size > 0) {
        const s = heap.pop();
        const ds = heap.topKey;
        if (ds !== dist[s]) continue;
        // Other headings into a stop are worth keeping for a while: the next stage may turn less from them.
        if (ds >= best + (last ? 0 : 400)) break;
        const h = s & 15;
        const li = s >> 4;
        const i = list[li]!;
        if (i === goal) {
          arrived[h] = ds;
          if (ds < best) best = ds;
          continue;
        }
        if (owner.has(i) && !(last && way.entrance)) {
          // Finished lines are where the last stage ends, and are not crossed before that.
          if (last && ds < best) {
            const v = ds + this.joinCost(owner.get(i)!, i, ANGLE[h]!);
            if (v < best) {
              best = v;
              bestState = s;
            }
          }
          continue;
        }
        if (last) tryRoad(i, s, ds, h);
        for (let o = -4; o <= 4; o++) {
          const d = (h + o + 16) & 15;
          const j = i + g.dirStep[d]!;
          const lj = local[j]!;
          if (!(lj >= 0)) continue;
          const c = step(i, li, d);
          if (c === Infinity) continue;
          const v = ds + c + turn[h * 16 + d]!;
          const t = lj * 16 + d;
          if (v < dist[t]!) {
            dist[t] = v;
            prev[t] = s;
            heap.push(v, t);
          }
        }
      }
      const lg = last ? -1 : local[goal]!;
      for (const j of list) local[j] = -1;
      if (best === Infinity) return null;
      stages.push({ cells: list, prev, goal: lg });
      entry = arrived;
    }
    if (bestState === -1) return null;
    // Back from the road to the far end, stage by stage.
    const cells: number[] = [];
    let state = bestState;
    for (let k = stages.length - 1; k >= 0; k--) {
      const st = stages[k]!;
      while (state >= 0) {
        cells.push(st.cells[state >> 4]!);
        state = st.prev[state]!;
      }
      if (k === 0) cells.push(stops.at(-1)!);
      else state = stages[k - 1]!.goal * 16 + (-3 - state);
    }
    let steep = false;
    const z = g.z;
    if (z)
      for (let i = 1; i < cells.length && !steep; i++) {
        const a = cells[i - 1]!;
        const b = cells[i]!;
        const len = Math.hypot(g.x(b) - g.x(a), g.y(b) - g.y(a));
        steep = (Math.abs(z[b]! - z[a]!) / len) * 100 > this.s.flagGradientPct * 1.1;
      }
    return { cells, entrance: bestRoad, cost: best, steep };
  }

  /** What joining a finished line costs, by the turn on to it towards the road: doubling back is dear. */
  private joinCost(index: number, cell: number, heading: number): number {
    const l = this.lines[index]!;
    if (l.locked >= 0) return 0; // which way the road lies along it is not known here
    const { m } = project(l, this.g.x(cell), this.g.y(cell));
    let k = 1;
    while (k < l.pts.length - 1 && l.cum[k]! < m - 1) k++;
    const [ax, ay] = l.pts[k]!;
    const [bx, by] = l.pts[k - 1]!; // lines are drawn outwards from the road
    const deg = turnBetween((Math.atan2(by - ay, bx - ax) / RAD + 360) % 360, heading);
    return this.s.turnM * (deg / 90) + Math.max(0, deg - 90) * (this.s.turnM / 9);
  }

  /** The fewest, cheapest straight lines along the points: indexes of the points kept. */
  private straighten(pts: readonly XY[], must: ReadonlySet<number>, fromRoad: boolean): number[] {
    const { g } = this;
    const n = pts.length;
    if (n <= 2) return pts.map((_, i) => i);
    const most = Math.max(12, Math.round(STRAIGHT_M / g.step));
    // Straight lines out of each point: what they cost, their direction and length.
    const cost: Float64Array[] = [];
    const dir: Float64Array[] = [];
    const len: Float64Array[] = [];
    for (let i = 0; i < n - 1; i++) {
      let reach = Math.min(most, n - 1 - i);
      for (let k = 1; k < reach; k++) if (must.has(i + k)) reach = k;
      // The step onto the public road stays as it is: straight in, by the shortest way.
      const road = fromRoad && i === 0;
      if (road) reach = 1;
      const c = new Float64Array(reach + 1).fill(Infinity);
      const a = new Float64Array(reach + 1);
      const l = new Float64Array(reach + 1);
      const [ax, ay] = pts[i]!;
      for (let k = 1; k <= reach; k++) {
        const [bx, by] = pts[i + k]!;
        l[k] = Math.hypot(bx - ax, by - ay);
        a[k] = (Math.atan2(by - ay, bx - ax) / RAD + 360) % 360;
        c[k] = road ? l[k]! * 2 : g.lineCost(ax, ay, bx, by);
        if (k === 1 && c[k] === Infinity) c[k] = l[k]! * 50; // the searched cells are always allowed
      }
      cost.push(c);
      dir.push(a);
      len.push(l);
    }
    // best[j][k]: cheapest way to point j whose last line came from point j - k.
    const best = Array.from({ length: n }, () => new Float64Array(most + 1).fill(Infinity));
    const back = Array.from({ length: n }, () => new Int32Array(most + 1));
    for (let k = 1; k < cost[0]!.length; k++) best[k]![k] = cost[0]![k]!;
    for (let j = 1; j < n - 1; j++) {
      const into = best[j]!;
      const c2 = cost[j]!;
      for (let k = 1; k <= Math.min(most, j); k++) {
        const base = into[k]!;
        if (base === Infinity) continue;
        const a1 = dir[j - k]![k]!;
        // A line's end shares nothing with another corner, so its whole length can go into the bend.
        const l1 = len[j - k]![k]! * (j === k ? 2 : 1);
        for (let q = 1; q < c2.length; q++) {
          if (c2[q] === Infinity) continue;
          const v = base + c2[q]! + this.turnCost(turnBetween(a1, dir[j]![q]!), l1, len[j]![q]! * (j + q === n - 1 ? 2 : 1)) + 1;
          if (v < best[j + q]![q]!) {
            best[j + q]![q] = v;
            back[j + q]![q] = k;
          }
        }
      }
    }
    let k = 1;
    for (let q = 2; q <= most; q++) if (best[n - 1]![q]! < best[n - 1]![k]!) k = q;
    const kept = [n - 1];
    for (let j = n - 1; j > 0; ) {
      const b = back[j]![k]!;
      j -= k;
      kept.push(j);
      k = b;
    }
    return kept.reverse();
  }

  /** Places on the road that must stay where they are (shared by two pieces of ground). */
  keepPlaces(list: readonly { x: number; y: number }[]): void {
    this.kept.push(...list);
  }

  /** Where the straight from `a` through `b` meets the entrance's road, when a track may go there. */
  private straightIn(a: XY, b: XY, entrance: Entrance): XY | null {
    const { g } = this;
    const l = g.roads[entrance.road]?.line;
    if (!l) return null;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const reach = 3 * g.costs.roadReachM;
    const end: XY = [b[0] + ((b[0] - a[0]) / d) * reach, b[1] + ((b[1] - a[1]) / d) * reach];
    let t = Infinity;
    for (let s = 0; s + 3 < l.length; s += 2) {
      const v = segmentsMeet(b[0], b[1], end[0], end[1], l[s]!, l[s + 1]!, l[s + 2]!, l[s + 3]!);
      if (v !== null && v < t) t = v;
    }
    if (t === Infinity) return null;
    const p: XY = [b[0] + (end[0] - b[0]) * t, b[1] + (end[1] - b[1]) * t];
    const m = reach * t;
    let outside = 0;
    for (let k = 1; k < m; k++) {
      const x = b[0] + ((p[0] - b[0]) * k) / m;
      const y = b[1] + ((p[1] - b[1]) * k) / m;
      if (g.blockedBy(x, y) !== null) return null;
      if (!g.land.containsXY(x, y)) outside++;
    }
    if (outside > 1.2 * g.costs.roadReachM || m < 5) return null;
    return g.crossesRoad(b[0], b[1], b[0] + (p[0] - b[0]) * 0.97, b[1] + (p[1] - b[1]) * 0.97) ? null : p;
  }

  /** Rounds the corners: as wide a bend as the straights allow, never into blocked ground. */
  private round(pts: readonly XY[], stop: readonly boolean[]): { out: XY[]; tight: Line['tight']; bends: number[] } {
    const { g } = this;
    const R = this.s.minBendRadiusM;
    const out: XY[] = [pts[0]!];
    const tight: Line['tight'] = [];
    const bends: number[] = [];
    const n = pts.length;
    for (let i = 1; i < n - 1; i++) {
      const [x, y] = pts[i]!;
      const [px, py] = pts[i - 1]!;
      const [qx, qy] = pts[i + 1]!;
      const l1 = Math.hypot(x - px, y - py);
      const l2 = Math.hypot(qx - x, qy - y);
      const ux = (x - px) / l1;
      const uy = (y - py) / l1;
      const vx = (qx - x) / l2;
      const vy = (qy - y) / l2;
      const deg = Math.min(175, Math.acos(Math.max(-1, Math.min(1, ux * vx + uy * vy))) / RAD);
      if (!(deg >= 1)) {
        out.push([x, y]);
        continue;
      }
      const half = (deg / 2) * RAD;
      const room = Math.min(i === 1 ? l1 : l1 / 2, i === n - 2 ? l2 : l2 / 2) * 0.999;
      let radius = Math.min(room / Math.tan(half), Math.max(4 * R, 2 * this.s.preferredBendRadiusM));
      // Past a turbine the track stays by its pad: at most 15 m from the tower, unless the bend needs more.
      if (stop[i]) radius = Math.min(radius, Math.max(this.s.acceptableBendRadiusM, 15 / (1 / Math.cos(half) - 1)));
      let arc: XY[] = [];
      for (let attempt = 0; attempt < 8; attempt++) {
        arc = bend(x, y, ux, uy, vx, vy, deg, radius);
        const ok = arc.every(([ax, ay], k) => {
          if (g.blockedAt(ax, ay)) return false;
          if (k === 0) return true;
          // The chords between the arc's points too: on a wide bend they are long enough to cut a corner.
          const [fx, fy] = arc[k - 1]!;
          const parts = Math.ceil(Math.hypot(ax - fx, ay - fy) / 2.5);
          for (let h = 1; h < parts; h++) if (g.blockedAt(fx + ((ax - fx) * h) / parts, fy + ((ay - fy) * h) / parts)) return false;
          const c = g.cell(ax, ay);
          return c < 0 || !(g.flags[c]! & ROAD) || !g.crossesRoad(arc[k - 1]![0], arc[k - 1]![1], ax, ay);
        });
        if (ok) break;
        radius *= 0.7;
        if (attempt === 7) arc = [[x, y]]; // no room for any bend: the bare corner, flagged
      }
      if (g.z && deg > 30 && arc.length > 1) {
        // On a slope a wide bend can climb straight up it for a long way: the radius that costs least, of those wished for.
        const [first, last] = [arc[0]!, arc.at(-1)!];
        const cost = (path: readonly XY[], rad: number): number => {
          let sum = 0;
          for (const wish of [R, this.s.acceptableBendRadiusM, this.s.preferredBendRadiusM]) sum += this.s.turnM * Math.max(0, wish / rad - 1);
          const all = [first, ...path, last];
          for (let k = 1; k < all.length; k++) sum += g.lineCost(...all[k - 1]!, ...all[k]!);
          return sum;
        };
        let least = cost(arc, radius);
        for (const rad of [this.s.preferredBendRadiusM, this.s.acceptableBendRadiusM, R]) {
          if (rad >= radius) continue;
          const path = bend(x, y, ux, uy, vx, vy, deg, rad);
          const v = cost(path, rad);
          if (v < least) [least, arc, radius] = [v, path, rad];
        }
      }
      out.push(...arc);
      if (deg > 12) bends.push(radius);
      if (radius < R * 0.95 && deg > 12) tight.push({ x, y, radiusM: radius });
    }
    out.push(pts[n - 1]!);
    return { out, tight, bends };
  }
}

/** Points along the arc that rounds a corner (u: direction in, v: direction out, unit vectors). */
function bend(x: number, y: number, ux: number, uy: number, vx: number, vy: number, deg: number, radius: number): XY[] {
  const t = radius * Math.tan((deg / 2) * RAD);
  const side = ux * vy - uy * vx >= 0 ? 1 : -1;
  const ax = x - ux * t;
  const ay = y - uy * t;
  const cx = ax - uy * radius * side;
  const cy = ay + ux * radius * side;
  const steps = Math.max(1, Math.ceil(deg / 6));
  const out: XY[] = [];
  for (let k = 0; k <= steps; k++) {
    const a = ((deg * k) / steps) * RAD * side;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    out.push([cx + (ax - cx) * cos - (ay - cy) * sin, cy + (ax - cx) * sin + (ay - cy) * cos]);
  }
  return out;
}
