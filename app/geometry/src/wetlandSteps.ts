// "How the buffers were worked out" (Brolga & wetlands section): reads the decision every wetland already went
// through in wetlands.ts and explains it. Nothing here decides a setback: the ending of a wetland is read from the
// fields `effectiveWetlands` filled in (answer, nearBreeding, setbackM), so the diagram can never disagree with the
// buffers. Also: the closest edges between two wetlands (the measuring line), which record made a breeding wetland,
// and what one wetland's setback would be if that record were discounted (worked out again with the same function).
// Pure; proj4 only (through land.ts). Preliminary prospecting information only.
import { fromMga, ruleBuffer, toMga, type MultiPolygon, type Polygon, type RuleSourceFeature } from './land.ts';
import {
  BREEDING_M,
  POSSIBLE_BREEDING_M,
  WETLAND_SEARCH_M,
  effectiveWetlands,
  type BreedingRecord,
  type EffectiveWetland,
  type WetlandRecord,
} from './wetlands.ts';

/** The five endings of the decision, in the order the questions are asked. */
export const ENDINGS = ['none', 'breeding', 'near', 'potential', 'plain'] as const;
export type Ending = (typeof ENDINGS)[number];

/** Where a wetland lands. The order of the tests is the diagram's order; the fields are the ones the buffers use. */
export function endingOf(w: Pick<EffectiveWetland, 'answer' | 'nearBreeding'>): Ending {
  if (w.answer === 'not-wetland') return 'none';
  if (w.answer === 'breeding') return 'breeding';
  if (w.nearBreeding) return 'near';
  if (w.answer === 'possible-breeding') return 'potential';
  return 'plain';
}

/** The distance an ending gives (the same as `setbackM` of every wetland that lands there). */
export function endingDistance(e: Ending, plainM: number): number {
  switch (e) {
    case 'none':
      return 0;
    case 'breeding':
    case 'near':
      return Math.max(plainM, BREEDING_M);
    case 'potential':
      return Math.max(plainM, POSSIBLE_BREEDING_M);
    case 'plain':
      return plainM;
  }
}

/** How many wetlands land on each ending, and how many of those nobody has answered (defaults). */
export function countEndings(effective: readonly EffectiveWetland[]): Record<Ending, { n: number; unanswered: number; keys: string[] }> {
  const out = Object.fromEntries(ENDINGS.map((e) => [e, { n: 0, unanswered: 0, keys: [] as string[] }])) as Record<Ending, { n: number; unanswered: number; keys: string[] }>;
  for (const w of effective) {
    const c = out[endingOf(w)];
    c.n++;
    if (!w.checked) c.unanswered++;
    c.keys.push(w.key);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Distances between outlines (EPSG:7855).
// ---------------------------------------------------------------------------------------------
type XY = [number, number];
const ringsOf = (parts: readonly Polygon[]): XY[][] => parts.flatMap((p) => p.coordinates.map((ring) => ring.map((q) => toMga(q[0]!, q[1]!))));

function inside(rings: readonly XY[][], x: number, y: number): boolean {
  let hit = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!;
      const [xj, yj] = ring[j]!;
      if (yi > y !== yj > y && x < xi + ((y - yi) * (xj - xi)) / (yj - yi)) hit = !hit;
    }
  return hit;
}

/** The nearest point of a segment to p. */
function nearestOn(px: number, py: number, a: XY, b: XY): XY {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  let t = len > 0 ? ((px - a[0]) * dx + (py - a[1]) * dy) / len : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return [a[0] + t * dx, a[1] + t * dy];
}

/** Every corner of `from` against every edge of `to`: the closest pair (from, to) and its distance. */
function closestOneWay(from: readonly XY[][], to: readonly XY[][], best: { d2: number; a: XY; b: XY }, flip: boolean): void {
  for (const ring of from)
    for (const p of ring)
      for (const other of to)
        for (let i = 1; i < other.length; i++) {
          const q = nearestOn(p[0], p[1], other[i - 1]!, other[i]!);
          const d2 = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
          if (d2 < best.d2) {
            best.d2 = d2;
            best.a = flip ? q : p;
            best.b = flip ? p : q;
          }
        }
}

/** The gap between two outlines, edge to edge, with the two closest points (lon/lat); 0 when they touch or overlap. */
export function closestEdges(a: readonly Polygon[], b: readonly Polygon[]): { m: number; line: [number[], number[]] } | null {
  const ra = ringsOf(a);
  const rb = ringsOf(b);
  if (!ra.length || !rb.length) return null;
  const best = { d2: Infinity, a: [0, 0] as XY, b: [0, 0] as XY };
  closestOneWay(ra, rb, best, false);
  closestOneWay(rb, ra, best, true);
  if (!Number.isFinite(best.d2)) return null;
  const fa = ra[0]![0]!;
  const fb = rb[0]![0]!;
  const overlap = inside(rb, fa[0], fa[1]) || inside(ra, fb[0], fb[1]);
  return { m: overlap ? 0 : Math.sqrt(best.d2), line: [fromMga(best.a[0], best.a[1]), fromMga(best.b[0], best.b[1])] };
}

/** Metres from a point (lon/lat) to an outline's edge; 0 inside. */
export function pointToEdge(lon: number, lat: number, parts: readonly Polygon[]): number {
  const rings = ringsOf(parts);
  const [x, y] = toMga(lon, lat);
  if (inside(rings, x, y)) return 0;
  let best = Infinity;
  for (const ring of rings)
    for (let i = 1; i < ring.length; i++) {
      const q = nearestOn(x, y, ring[i - 1]!, ring[i]!);
      best = Math.min(best, Math.hypot(q[0] - x, q[1] - y));
    }
  return best;
}

// ---------------------------------------------------------------------------------------------
// "Why this buffer?" for one wetland.
// ---------------------------------------------------------------------------------------------
/** Everything `effectiveWetlands` was given, so the same answer can be worked out again with one record left out. */
export interface WetlandInputs {
  boundary: Polygon | MultiPolygon | null | undefined;
  sources: readonly RuleSourceFeature[];
  records: readonly WetlandRecord[];
  plainM: number;
  breedingRecords: readonly BreedingRecord[];
  now: Date;
}

export interface RecordFacts {
  id: string;
  year: number | null;
  date: string | null;
  /** The accuracy stated in the data, metres (null when not given). */
  accM: number | null;
  /** The circle the rule uses: the stated accuracy, at least 500 m. */
  circleM: number;
  lon: number;
  lat: number;
  /** 0 when the record lies inside the wetland it points to. */
  edgeM: number;
}

export interface Why {
  ending: Ending;
  /** Nobody has answered this wetland: the result is a default. */
  isDefault: boolean;
  /** The breeding wetland that decides it: itself (breeding) or the nearest breeding wetland (any other ending). */
  breeding: { key: string; answered: boolean; record: RecordFacts | null } | null;
  /** Edge to edge from this wetland to that breeding wetland (none for a breeding wetland itself). */
  gap: { m: number; line: [number[], number[]] } | null;
  /** When a record (not an answer) makes the breeding wetland: this wetland's setback with that record discounted. */
  withoutRecord: { setbackM: number; ending: Ending; stillBy: { recordId: string; year: number | null } | null } | null;
}

function recordFacts(r: BreedingRecord, parts: readonly Polygon[], minCircle: number): RecordFacts | null {
  const c = r.g?.coordinates as number[] | undefined;
  if (r.g?.type !== 'Point' || !Array.isArray(c)) return null;
  const accM = typeof r.a?.accM === 'number' ? r.a.accM : null;
  return {
    id: r.id,
    year: typeof r.a?.year === 'number' ? r.a.year : null,
    date: typeof r.a?.date === 'string' ? r.a.date : null,
    accM,
    circleM: Math.max(minCircle, accM ?? minCircle),
    lon: c[0]!,
    lat: c[1]!,
    edgeM: pointToEdge(c[0]!, c[1]!, parts),
  };
}

const samePoint = (a: BreedingRecord, b: BreedingRecord): boolean => {
  const p = a.g?.coordinates as number[] | undefined;
  const q = b.g?.coordinates as number[] | undefined;
  return Array.isArray(p) && Array.isArray(q) && p[0] === q[0] && p[1] === q[1];
};

/**
 * Why one wetland has its setback. `effective` must come from `effectiveWetlands(inputs...)`. The record behind a
 * breeding wetland is the one `suggested` names; "discounted" leaves out that record and any copy of it on the same
 * spot, and works every wetland out again with the same function.
 */
export function whyBuffer(key: string, effective: readonly EffectiveWetland[], inputs: WetlandInputs, minCircle = 500): Why | null {
  const w = effective.find((x) => x.key === key);
  if (!w) return null;
  const ending = endingOf(w);
  const byKey = new Map(effective.map((x) => [x.key, x]));
  let b: EffectiveWetland | null = null;
  let gap: Why['gap'] = null;
  if (ending === 'breeding') b = w;
  else if (ending !== 'none') {
    // The nearest breeding wetland: among the ones whose home range holds it, else among all of them.
    const candidates = (w.homeOf.length ? w.homeOf.map((k) => byKey.get(k)!) : effective.filter((x) => x.answer === 'breeding' && x.key !== w.key)).filter(Boolean);
    for (const c of candidates) {
      const g = closestEdges(w.parts, c.parts);
      if (g && (!gap || g.m < gap.m)) {
        gap = g;
        b = c;
      }
    }
  }
  let record: RecordFacts | null = null;
  let withoutRecord: Why['withoutRecord'] = null;
  if (b?.suggested) {
    const r = inputs.breedingRecords.find((x) => x.id === b!.suggested!.recordId);
    record = r ? recordFacts(r, b.parts, minCircle) : null;
    if (r && !b.checked) {
      const rest = inputs.breedingRecords.filter((x) => !samePoint(x, r));
      const all = effectiveWetlands(inputs.boundary, inputs.sources, inputs.records, inputs.plainM, WETLAND_SEARCH_M, rest, inputs.now);
      const again = all.find((x) => x.key === key);
      // Another record that still makes the same wetland a breeding one.
      const still = all.find((x) => x.key === b!.key)?.suggested ?? null;
      if (again) withoutRecord = { setbackM: again.setbackM, ending: endingOf(again), stillBy: still };
    }
  }
  return {
    ending,
    isDefault: !w.checked,
    breeding: b ? { key: b.key, answered: b.checked, record } : null,
    gap,
    withoutRecord,
  };
}

// ---------------------------------------------------------------------------------------------
// Shapes for the step-through.
// ---------------------------------------------------------------------------------------------
/** A rectangle round some outlines (with room for a buffer), used as the "area" so nothing is cut off. */
function boxAround(parts: readonly Polygon[], m: number): Polygon | null {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const p of parts)
    for (const ring of p.coordinates)
      for (const q of ring) {
        w = Math.min(w, q[0]!);
        e = Math.max(e, q[0]!);
        s = Math.min(s, q[1]!);
        n = Math.max(n, q[1]!);
      }
  if (!Number.isFinite(w)) return null;
  const dy = (m + 100) / 110_000;
  const dx = dy / Math.cos(((s + n) / 2) * (Math.PI / 180));
  return { type: 'Polygon', coordinates: [[[w - dx, s - dy], [e + dx, s - dy], [e + dx, n + dy], [w - dx, n + dy], [w - dx, s - dy]]] };
}

/** The whole buffer (not cut to the AOI) of some wetlands, by the land rules' own buffering. */
export function wetlandBuffer(wetlands: readonly Pick<EffectiveWetland, 'key' | 'parts'>[], m: number): MultiPolygon | null {
  if (!wetlands.length || !(m > 0)) return null;
  const parts = wetlands.flatMap((w) => w.parts);
  const area = boxAround(parts, m);
  if (!area) return null;
  const features: RuleSourceFeature[] = wetlands.flatMap((w) => w.parts.map((g, i) => ({ id: `${w.key}:${i}`, g })));
  return ruleBuffer(features, m, area);
}
