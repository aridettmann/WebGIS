// The slow step of Clipper's union into a tree, done faster with exactly the same answers.
//
// After its sweep Clipper joins the edges the output rings share (JoinCommonEdges). A large forestry property with its
// gap strips has thousands of joins, and nearly every one splits a small ring off one ring of ten thousand points or
// more. For each split clipper-lib walks the whole large ring several times, and, when it builds a tree, tests every
// other ring of the output against it: joins × rings × points, minutes for one outline (10 Dec 2026).
//
// This is the same loop, decision for decision, with two things kept between splits:
//  - an index by height of the large ring's edges, corrected at each split only where the ring was cut, so that asking
//    whether a point is inside looks at a few edges instead of all. Each edge is judged by clipper-lib's own sums;
//  - the first point of every ring, so that rings nowhere near the split are passed over quickly.
// The rings, their first points and the tree come out identical, byte for byte (test/outline.test.ts compares them with
// clipper-lib's own). Written against clipper-lib 6.4.2 (the last release, 2017).
import type { Clipper } from 'clipper-lib';

/** clipper-lib's ring while it is being built: a circular linked list of points. */
export interface OutPt {
  Idx: number;
  Pt: { X: number; Y: number };
  Next: OutPt;
  Prev: OutPt;
}
interface OutRec {
  Idx: number;
  IsHole: boolean;
  FirstLeft: OutRec | null;
  Pts: OutPt | null;
  BottomPt: OutPt | null;
}
interface Join {
  OutPt1: OutPt;
  OutPt2: OutPt;
}
interface ClipperInternals {
  ReverseSolution: boolean;
  m_PolyOuts: OutRec[];
  m_Joins: Join[];
  JoinCommonEdges: () => void;
  GetOutRec: (idx: number) => OutRec;
  CreateOutRec: () => OutRec;
  OutRec1RightOfOutRec2: (a: OutRec, b: OutRec) => boolean;
  GetLowermostRec: (a: OutRec, b: OutRec) => OutRec;
  JoinPoints: (join: Join, a: OutRec, b: OutRec) => boolean;
  DupOutPt: (point: OutPt, after: boolean) => OutPt;
  Area$1: (rec: OutRec) => number;
  ReversePolyPtLinks: (points: OutPt) => void;
}

/** Edges per height band, on average (not counting edges that cross several bands). */
const EDGES_PER_BAND = 8;

/** The edges of one ring by height: "is this point inside?" as clipper-lib's PointInPolygon answers it. */
export class RingIndex {
  /** x0, y0, x1, y1 of each edge, from a point to the next one. */
  private readonly xy: number[] = [];
  private readonly alive: boolean[] = [];
  /** The edge that starts at each point. */
  private readonly edgeOf = new Map<OutPt, number>();
  private readonly bands: number[][];
  private readonly perBand: number;
  private left = Infinity;
  private right = -Infinity;
  private bottom = Infinity;
  private top = -Infinity;

  constructor(start: OutPt) {
    let count = 0;
    let op = start;
    do {
      const { X, Y } = op.Pt;
      if (X < this.left) this.left = X;
      if (X > this.right) this.right = X;
      if (Y < this.bottom) this.bottom = Y;
      if (Y > this.top) this.top = Y;
      count++;
      op = op.Next;
    } while (op !== start);
    const bands = Math.max(1, Math.ceil(count / EDGES_PER_BAND));
    this.perBand = (this.top - this.bottom + 1) / bands;
    this.bands = Array.from({ length: bands }, () => []);
    do {
      this.add(op);
      op = op.Next;
    } while (op !== start);
  }

  private band(y: number): number {
    return Math.floor((y - this.bottom) / this.perBand);
  }
  private add(op: OutPt): void {
    const id = this.alive.length;
    const y0 = op.Pt.Y;
    const y1 = op.Next.Pt.Y;
    this.alive.push(true);
    this.xy.push(op.Pt.X, y0, op.Next.Pt.X, y1);
    this.edgeOf.set(op, id);
    const to = this.band(Math.max(y0, y1));
    for (let b = this.band(Math.min(y0, y1)); b <= to; b++) this.bands[b]!.push(id);
  }

  /** The point is no longer in this ring. */
  drop(op: OutPt): void {
    const id = this.edgeOf.get(op);
    if (id === undefined) return;
    this.alive[id] = false;
    this.edgeOf.delete(op);
  }
  /** The point is in this ring and may be new, or be followed by another point than before. */
  refresh(op: OutPt): void {
    this.drop(op);
    this.add(op);
  }

  /** Whether the point is in the ring's box as it was when indexed (splits only make a ring smaller). */
  boxHolds(x: number, y: number): boolean {
    return x >= this.left && x <= this.right && y >= this.bottom && y <= this.top;
  }

  /** 1 inside, 0 outside, -1 on an edge. */
  where(x: number, y: number): number {
    if (!this.boxHolds(x, y)) return 0;
    let inside = 0;
    for (const id of this.bands[this.band(y)]!) {
      if (!this.alive[id]) continue;
      const at = id * 4;
      const e = edgeAt(this.xy[at]!, this.xy[at + 1]!, this.xy[at + 2]!, this.xy[at + 3]!, x, y);
      if (e < 0) return -1;
      inside ^= e;
    }
    return inside;
  }
}

/** One edge against a point: -1 when the point is on it, 1 when a line from the point to the right crosses it, else 0. */
function edgeAt(x0: number, y0: number, x1: number, y1: number, x: number, y: number): number {
  if (y1 === y && (x1 === x || (y0 === y && (x1 > x) === (x0 < x)))) return -1;
  if ((y0 < y) === (y1 < y)) return 0;
  if (x0 >= x) {
    if (x1 > x) return 1;
  } else if (x1 <= x) return 0;
  const d = (x0 - x) * (y1 - y) - (x1 - x) * (y0 - y);
  return d === 0 ? -1 : (d > 0) === (y1 > y0) ? 1 : 0;
}

/** The same for a ring that is not indexed (a short one), by walking it. */
function whereWalking(ring: OutPt, x: number, y: number): number {
  let inside = 0;
  let op = ring;
  do {
    const next = op.Next;
    const e = edgeAt(op.Pt.X, op.Pt.Y, next.Pt.X, next.Pt.Y, x, y);
    if (e < 0) return -1;
    inside ^= e;
    op = next;
  } while (op !== ring);
  return inside;
}

/** Which of two rings has fewer points, found without walking all of the longer one. */
function firstIsShorter(a: OutPt, b: OutPt): boolean {
  let p = a.Next;
  let q = b.Next;
  while (p !== a && q !== b) {
    p = p.Next;
    q = q.Next;
  }
  return p === a;
}

/** The ring's nearest container that still exists (merged rings point to the one they went into). */
const liveFirstLeft = (rec: OutRec): OutRec | null => {
  let left = rec.FirstLeft;
  while (left !== null && left.Pts === null) left = left.FirstLeft;
  return left;
};

/** Makes a new Clipper join common edges the quick way in its union into a PolyTree. Returns the same object. */
export function withQuickTree<T extends Clipper>(clipper: T): T {
  const c = clipper as unknown as ClipperInternals;
  c.JoinCommonEdges = () => joinCommonEdges(c);
  return clipper;
}

function joinCommonEdges(c: ClipperInternals): void {
  if (c.m_Joins.length === 0) return;

  // Which ring a point belongs to. clipper-lib writes the ring's number on each of its points and rewrites them all for
  // the new ring of a split. Here only the shorter of the two is rewritten, and `owner` says whose each number is.
  const owner: OutRec[] = [];
  const mergedInto: number[] = c.m_PolyOuts.map((_, i) => {
    const rec = c.GetOutRec(i);
    owner[rec.Idx] = rec;
    return rec.Idx;
  });
  const numberOf = (op: OutPt): number => {
    let n = op.Idx;
    while (mergedInto[n] !== n) n = mergedInto[n]!;
    return n;
  };

  // The rings that exist, with their first points (reading those through the rings is slow).
  const rings: OutRec[] = [];
  const firstX: number[] = [];
  const firstY: number[] = [];
  // The large ring in which a ring's place is settled: its first point is clearly inside it, and it is that ring's
  // child, or clearly outside it. Splitting a piece off the large ring shares its edges out between the two, and only
  // edges level with the cut are changed. So the place stays as it is, with no test, unless the first point is in the
  // piece's box or level with the cut.
  const settledIn: (RingIndex | null)[] = [];
  const settledInside: boolean[] = [];
  const placeOf = new Map<OutRec, number>();
  const note = (rec: OutRec): void => {
    let at = placeOf.get(rec);
    if (at === undefined) {
      at = rings.length;
      placeOf.set(rec, at);
      rings.push(rec);
    }
    firstX[at] = rec.Pts!.Pt.X;
    firstY[at] = rec.Pts!.Pt.Y;
    settledIn[at] = null;
    settledInside[at] = false;
  };
  const unnote = (rec: OutRec): void => {
    const at = placeOf.get(rec)!;
    placeOf.delete(rec);
    const last = rings.pop()!;
    const x = firstX.pop()!;
    const y = firstY.pop()!;
    const settled = settledIn.pop()!;
    const inside = settledInside.pop()!;
    if (last === rec) return;
    rings[at] = last;
    firstX[at] = x;
    firstY[at] = y;
    settledIn[at] = settled;
    settledInside[at] = inside;
    placeOf.set(last, at);
  };
  for (const rec of c.m_PolyOuts) if (rec.Pts !== null) note(rec);

  const indexes = new Map<OutRec, RingIndex>();
  const indexOf = (rec: OutRec): RingIndex => {
    let index = indexes.get(rec);
    if (!index) indexes.set(rec, (index = new RingIndex(rec.Pts!)));
    return index;
  };

  /** clipper-lib's Poly2ContainsPoly1: judged at the first point of `ring` not on the other; all on it counts as in. */
  const contains = (where: (x: number, y: number) => number, ring: OutRec): boolean => {
    let op = ring.Pts!;
    do {
      const found = where(op.Pt.X, op.Pt.Y);
      if (found >= 0) return found > 0;
      op = op.Next;
    } while (op !== ring.Pts);
    return true;
  };

  /** FixupFirstLefts1: rings inside `old` that are now inside the ring split off it. */
  const passOn = (old: OutRec, fresh: OutRec, large: RingIndex): void => {
    const index = indexOf(fresh);
    for (let i = 0; i < rings.length; i++) {
      if (settledIn[i] === large || !index.boxHolds(firstX[i]!, firstY[i]!)) continue;
      const rec = rings[i]!;
      if (liveFirstLeft(rec) !== old || !contains((x, y) => index.where(x, y), rec)) continue;
      rec.FirstLeft = fresh;
      settledIn[i] = null;
    }
  };
  /** FixupFirstLefts2: a ring was split into one inside the other; rings beside or inside it may now be in either. */
  const rearrange = (inner: OutRec, outer: OutRec, large: RingIndex): void => {
    const around = outer.FirstLeft;
    const inInner = indexOf(inner);
    const inOuter = indexOf(outer);
    const whereInner = (x: number, y: number): number => inInner.where(x, y);
    const whereOuter = (x: number, y: number): number => inOuter.where(x, y);
    for (let i = 0; i < rings.length; i++) {
      if (settledIn[i] === large) continue;
      const rec = rings[i]!;
      if (rec === outer || rec === inner) continue;
      const direct = rec.FirstLeft === inner || rec.FirstLeft === outer;
      const nearInner = inInner.boxHolds(firstX[i]!, firstY[i]!);
      if (!direct) {
        if (!nearInner && !inOuter.boxHolds(firstX[i]!, firstY[i]!)) continue; // in neither: nothing changes
        const left = liveFirstLeft(rec);
        if (left !== around && left !== inner && left !== outer) continue;
      }
      settledIn[i] = null;
      if (nearInner && contains(whereInner, rec)) {
        rec.FirstLeft = inner;
        continue;
      }
      const first = inOuter.where(firstX[i]!, firstY[i]!);
      if (first > 0 || (first < 0 && contains(whereOuter, rec))) rec.FirstLeft = outer;
      else if (direct) rec.FirstLeft = around;
      if (first >= 0) {
        settledIn[i] = inOuter;
        settledInside[i] = first > 0;
      }
    }
  };
  /** The piece was split off the indexed ring, which `large` now stands for. */
  const afterCut = (index: RingIndex, piece: OutPt, large: OutRec): void => {
    let left = Infinity;
    let right = -Infinity;
    let bottom = Infinity;
    let top = -Infinity;
    let op = piece;
    do {
      const { X, Y } = op.Pt;
      if (X < left) left = X;
      if (X > right) right = X;
      if (Y < bottom) bottom = Y;
      if (Y > top) top = Y;
      op = op.Next;
    } while (op !== piece);
    const level = touched[0]!.Pt.Y;
    const all = touched.some((t) => t.Pt.Y !== level);
    for (let i = 0; i < rings.length; i++) {
      if (settledIn[i] !== index) continue;
      const x = firstX[i]!;
      const y = firstY[i]!;
      if (all || y === level || (x >= left && x <= right && y >= bottom && y <= top)) settledIn[i] = null;
      else if (settledInside[i]) rings[i]!.FirstLeft = large;
    }
  };
  const orient = (rec: OutRec): void => {
    if ((rec.IsHole !== c.ReverseSolution) === (c.Area$1(rec) > 0)) {
      c.ReversePolyPtLinks(rec.Pts!);
      indexes.delete(rec); // its edges now start at their other ends
    }
  };

  // JoinPoints changes a ring's links only at points it copies, at the copies and at their neighbours.
  const touched: OutPt[] = [];
  const copy = c.DupOutPt;
  c.DupOutPt = (point, after) => {
    const made = copy.call(c, point, after);
    touched.push(point, made);
    return made;
  };

  for (const join of c.m_Joins) {
    const n1 = numberOf(join.OutPt1);
    const n2 = numberOf(join.OutPt2);
    const rec1 = owner[n1]!;
    const rec2 = owner[n2]!;
    if (rec1.Pts === null || rec2.Pts === null) continue;

    // The ring with the right hole state, found before the rings are changed.
    let state = rec1;
    if (rec1 !== rec2) {
      if (c.OutRec1RightOfOutRec2(rec1, rec2)) state = rec2;
      else if (!c.OutRec1RightOfOutRec2(rec2, rec1)) state = c.GetLowermostRec(rec1, rec2);
    }
    touched.length = 0;
    if (!c.JoinPoints(join, rec1, rec2)) continue;

    if (rec1 !== rec2) {
      // Two rings became one. (clipper-lib then looks for rings whose container is rec2, but as rec2 has no points any
      // more none is ever found: FixupFirstLefts3 changes nothing.)
      rec2.Pts = null;
      rec2.BottomPt = null;
      rec1.IsHole = state.IsHole;
      if (state === rec2) rec1.FirstLeft = rec2.FirstLeft;
      rec2.FirstLeft = rec1;
      mergedInto[n2] = n1;
      unnote(rec2);
      note(rec1);
      indexes.delete(rec1);
      indexes.delete(rec2);
      continue;
    }

    // One ring became two.
    rec1.Pts = join.OutPt1;
    rec1.BottomPt = null;
    const fresh = c.CreateOutRec();
    fresh.Pts = join.OutPt2;
    const index = indexes.get(rec1);
    const [small, large] = firstIsShorter(rec1.Pts, fresh.Pts) ? [rec1, fresh] : [fresh, rec1];
    mergedInto[fresh.Idx] = fresh.Idx;
    owner[fresh.Idx] = small;
    owner[n1] = large;
    let op = small.Pts!;
    do {
      op.Idx = fresh.Idx;
      index?.drop(op);
      op = op.Next;
    } while (op !== small.Pts);
    if (index) {
      for (const t of touched) for (const p of [t.Prev, t, t.Next]) if (p.Idx !== fresh.Idx) index.refresh(p);
      indexes.delete(rec1);
      indexes.set(large, index);
      afterCut(index, small.Pts!, large);
    }
    note(rec1);
    note(fresh);

    const largeIndex = indexOf(large);
    const whereSmall = (x: number, y: number): number => whereWalking(small.Pts!, x, y);
    const whereLarge = (x: number, y: number): number => largeIndex.where(x, y);
    const [where1, whereFresh] = small === rec1 ? [whereSmall, whereLarge] : [whereLarge, whereSmall];
    if (contains(where1, fresh)) {
      fresh.IsHole = !rec1.IsHole;
      fresh.FirstLeft = rec1;
      rearrange(fresh, rec1, largeIndex);
      orient(fresh);
    } else if (contains(whereFresh, rec1)) {
      fresh.IsHole = rec1.IsHole;
      rec1.IsHole = !fresh.IsHole;
      fresh.FirstLeft = rec1.FirstLeft;
      rec1.FirstLeft = fresh;
      rearrange(rec1, fresh, largeIndex);
      orient(rec1);
    } else {
      fresh.IsHole = rec1.IsHole;
      fresh.FirstLeft = rec1.FirstLeft;
      passOn(rec1, fresh, largeIndex);
    }
  }
}
