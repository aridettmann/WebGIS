// Clipper's sweep with quicker queues and exactly the same answers.
//
// At every height the sweep stops at, clipper-lib works out where each active edge is, checks that they are still in
// order (making a new point object for each pair), and works out where each edge is again. Nearly always nothing
// crosses and only an edge or two ends there. Here the places are worked out once, the order is checked on the way, and
// edges that neither cross nor end are passed over.
//
// clipper-lib also keeps its two queues (the heights the sweep line stops at, and the local minima of the input) as linked
// lists searched from the front for every insertion, which takes a good part of the time on outlines of tens of
// thousands of points. Here the first is a heap and the second is sorted once. The sweep sees the same values in the
// same order, so its output is identical, byte for byte. Written against clipper-lib 6.4.2 (the last release, 2017).
import * as ClipperModule from 'clipper-lib';
import type { Clipper } from 'clipper-lib';

// CommonJS: bundlers expose its members on the namespace, Node only on `default` (as in index.ts).
const ClipperLib = ((ClipperModule as unknown as { default?: typeof ClipperModule }).default ?? ClipperModule) as typeof ClipperModule;
const round = (ClipperLib.Clipper as unknown as { Round: (a: number) => number }).Round;
const slopesEqual = (ClipperLib as unknown as { ClipperBase: { SlopesEqual5: (a: XY, b: XY, c: XY, d: XY, wide: boolean) => boolean } })
  .ClipperBase.SlopesEqual5;

interface LocalMinima {
  Y: number;
  Next: LocalMinima | null;
}
interface XY {
  X: number;
  Y: number;
}
interface Edge {
  Bot: XY;
  Curr: XY;
  Top: XY;
  Dx: number;
  OutIdx: number;
  WindDelta: number;
  NextInLML: Edge | null;
  NextInAEL: Edge | null;
  PrevInAEL: Edge | null;
  NextInSEL: Edge | null;
  PrevInSEL: Edge | null;
}
interface ClipperInternals {
  m_ActiveEdges: Edge | null;
  m_SortedEdges: Edge | null;
  m_IntersectList: { Edge1: Edge; Edge2: Edge; Pt: XY }[];
  m_Maxima: unknown;
  m_UseFullRange: boolean;
  IntersectPoint: (a: Edge, b: Edge, out: XY) => void;
  SwapPositionsInSEL: (a: Edge, b: Edge) => void;
  GetMaximaPairEx: (e: Edge) => Edge | null;
  DoMaxima: (e: Edge) => void;
  UpdateEdgeIntoAEL: (e: Edge) => Edge;
  AddOutPt: (e: Edge, at: XY) => object;
  AddEdgeToSEL: (e: Edge) => void;
  AddJoin: (a: object, b: object, at: XY) => void;
  ProcessHorizontals: () => void;
  ProcessEdgesAtTopOfScanbeam: (topY: number) => void;
  BuildIntersectList: (topY: number) => void;
  m_MinimaList: LocalMinima | null;
  InsertLocalMinima: (minimum: LocalMinima) => void;
  InsertScanbeam: (y: number) => void;
  PopScanbeam: (out: { v: number }) => boolean;
  Reset: () => void;
}

/** Heights to stop at, highest value first; one waiting twice is given once. */
export class Scanbeams {
  private readonly heap: number[] = [];

  clear(): void {
    this.heap.length = 0;
  }

  insert(y: number): void {
    const heap = this.heap;
    let i = heap.length;
    while (i > 0) {
      const up = (i - 1) >> 1;
      const above = heap[up]!;
      if (above === y) return; // already waiting
      if (above > y) break;
      i = up;
    }
    // Only now is anything moved, so a repeat found on the way leaves the heap alone.
    let at = heap.length;
    heap.push(y);
    while (at > i) {
      const up = (at - 1) >> 1;
      heap[at] = heap[up]!;
      at = up;
    }
    heap[i] = y;
  }

  private removeTop(): void {
    const heap = this.heap;
    const y = heap.pop()!;
    const n = heap.length;
    if (n === 0) return;
    let i = 0;
    for (;;) {
      let down = 2 * i + 1;
      if (down >= n) break;
      if (down + 1 < n && heap[down + 1]! > heap[down]!) down++;
      if (heap[down]! <= y) break;
      heap[i] = heap[down]!;
      i = down;
    }
    heap[i] = y;
  }

  pop(): number | undefined {
    const top = this.heap[0];
    if (top === undefined) return undefined;
    do this.removeTop();
    while (this.heap[0] === top); // repeats not met while inserting
    return top;
  }
}

/** Gives a new Clipper the quicker queues, for one run. Returns the same object. */
export function withQuickSweep<T extends Clipper>(clipper: T): T {
  const c = clipper as unknown as ClipperInternals;
  const beams = new Scanbeams();
  const minima: LocalMinima[] = [];
  const reset = c.Reset;
  c.InsertLocalMinima = (minimum) => void minima.push(minimum);
  c.InsertScanbeam = (y) => beams.insert(y);
  c.PopScanbeam = (out) => {
    const y = beams.pop();
    out.v = y ?? 0;
    return y !== undefined;
  };
  c.BuildIntersectList = (topY) => findCrossings(c, topY);
  c.ProcessEdgesAtTopOfScanbeam = (topY) => endEdges(c, topY);
  c.Reset = () => {
    // clipper-lib's order: highest first, and of equal ones the last inserted first.
    minima.reverse().sort((a, b) => b.Y - a.Y);
    for (let i = 0; i < minima.length; i++) minima[i]!.Next = minima[i + 1] ?? null;
    c.m_MinimaList = minima[0] ?? null;
    beams.clear();
    reset.call(c);
  };
  return clipper;
}

const horizontal = (e: Edge): boolean => e.Bot.Y === e.Top.Y;

/** BuildIntersectList: where each active edge is at the next height, and the neighbours that change places before it. */
function findCrossings(c: ClipperInternals, topY: number): void {
  if (c.m_ActiveEdges === null) return;
  let last: Edge | null = null;
  let inOrder = true;
  for (let e: Edge | null = c.m_ActiveEdges; e !== null; e = e.NextInAEL) {
    const x = e.Top.Y === topY ? e.Top.X : e.Bot.X + round(e.Dx * (topY - e.Bot.Y));
    if (last !== null && last.Curr.X > x) inOrder = false;
    e.Curr.X = x;
    e.PrevInSEL = e.PrevInAEL;
    e.NextInSEL = e.NextInAEL;
    last = e;
  }
  if (inOrder) {
    if (last!.PrevInSEL !== null) last!.PrevInSEL.NextInSEL = null; // as clipper-lib's one pass leaves it
    c.m_SortedEdges = null;
    return;
  }
  c.m_SortedEdges = c.m_ActiveEdges;
  for (let changed = true; changed && c.m_SortedEdges !== null; ) {
    changed = false;
    let e: Edge = c.m_SortedEdges;
    while (e.NextInSEL !== null) {
      const next: Edge = e.NextInSEL;
      if (e.Curr.X <= next.Curr.X) {
        e = next;
        continue;
      }
      let at = { X: 0, Y: 0 };
      c.IntersectPoint(e, next, at);
      if (at.Y < topY) at = { X: e.Curr.X, Y: topY };
      c.m_IntersectList.push({ Edge1: e, Edge2: next, Pt: at });
      c.SwapPositionsInSEL(e, next);
      changed = true;
    }
    if (e.PrevInSEL === null) break;
    e.PrevInSEL.NextInSEL = null;
  }
  c.m_SortedEdges = null;
}

/** ProcessEdgesAtTopOfScanbeam, for a Clipper that is not "strictly simple". findCrossings has set every Curr.X. */
function endEdges(c: ClipperInternals, topY: number): void {
  let e = c.m_ActiveEdges;
  while (e !== null) {
    if (e.Top.Y !== topY) {
      e.Curr.Y = topY;
      e = e.NextInAEL;
      continue;
    }
    // 1. Tops, except those that end in a horizontal edge.
    if (e.NextInLML === null) {
      const pair = c.GetMaximaPairEx(e);
      if (pair === null || !horizontal(pair)) {
        const before: Edge | null = e.PrevInAEL;
        c.DoMaxima(e);
        e = before === null ? c.m_ActiveEdges : before.NextInAEL;
        continue;
      }
    }
    // 2. Horizontal edges that start here.
    if (e.NextInLML !== null && horizontal(e.NextInLML)) {
      e = c.UpdateEdgeIntoAEL(e);
      if (e.OutIdx >= 0) c.AddOutPt(e, e.Bot);
      c.AddEdgeToSEL(e);
    } else e.Curr.Y = topY;
    e = e.NextInAEL;
  }
  c.ProcessHorizontals();
  c.m_Maxima = null;
  // 3. Edges that carry on in another direction; output rings that share the next edge are joined later.
  for (e = c.m_ActiveEdges; e !== null; e = e.NextInAEL) {
    if (e.Top.Y !== topY || e.NextInLML === null) continue;
    const point = e.OutIdx >= 0 ? c.AddOutPt(e, e.Top) : null;
    e = c.UpdateEdgeIntoAEL(e);
    if (point === null || e.WindDelta === 0) continue;
    const here = e;
    const shares = (o: Edge | null): o is Edge =>
      o !== null &&
      o.Curr.X === here.Bot.X &&
      o.Curr.Y === here.Bot.Y &&
      o.OutIdx >= 0 &&
      o.Curr.Y === o.Top.Y &&
      slopesEqual(here.Curr, here.Top, o.Curr, o.Top, c.m_UseFullRange) &&
      o.WindDelta !== 0;
    const beside: Edge | null = shares(e.PrevInAEL) ? e.PrevInAEL : shares(e.NextInAEL) ? e.NextInAEL : null;
    if (beside) c.AddJoin(point, c.AddOutPt(beside, e.Bot), e.Top);
  }
}
