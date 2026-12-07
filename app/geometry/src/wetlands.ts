// Wetlands (docs/aoi-model.md, "Brolga & wetlands contract"; Victorian renewable energy handbook, Brolga appendix,
// summary in docs/reference/handbook-brolga-2025.md): which wetlands an AOI checks, the four answers and their
// setbacks, the defaults when nobody has answered (modelled breeding habitat = potential breeding wetland, 300 m,
// unless under 0.10 ha; a recent breeding record suggests a breeding wetland), the 2 km home range around every
// breeding wetland (900 m) with its movement corridors, the reader for `wetlands[]` in a version file, and the
// per-wetland setbacks the `wetlands` land rule uses. Pure; proj4 only (through dwellings.ts). Distances are worked
// out in EPSG:7855. Preliminary prospecting information only, not an ecological assessment.
import { BoundaryIndex, toMga, type MultiPolygon, type Polygon, type Position } from './dwellings.ts';
import { BROLGA_REACH_M } from './rules.ts';
export type { MultiPolygon, Polygon };

export const WETLAND_ANSWERS = ['not-wetland', 'wetland', 'possible-breeding', 'breeding'] as const;
export type WetlandAnswer = (typeof WETLAND_ANSWERS)[number];

/**
 * Wetlands within this distance of the boundary are listed for checking, and Brolga records are read this far out:
 * the Brolga & wetlands section's reach, 10 km (rules.ts BROLGA_REACH_M; owner, 30 Nov 2026). Wider than the
 * handbook's assessment area, 5 km from the title boundaries (docs/reference/handbook-brolga-2025.md); was 5 km from
 * 21 Nov 2026 and 3 km before. A wetland further out than 900 m (LARGEST_SETBACK_M) cannot cut the AOI's land.
 */
export const WETLAND_SEARCH_M = BROLGA_REACH_M;
/** A possible breeding wetland this close to a breeding wetland gets the breeding setback. */
export const BREEDING_NEAR_M = 2000;
export const POSSIBLE_BREEDING_M = 300;
export const BREEDING_M = 900;
/** The largest setback an answer can give: a wetland further than this from the AOI cannot affect it. */
export const LARGEST_SETBACK_M = BREEDING_M;
/** Smaller wetlands get no Brolga buffer (handbook: potential breeding wetlands under 0.10 ha). */
export const SMALL_WETLAND_HA = 0.1;
/** A breeding record counts when it was made within this many years. */
export const RECORD_YEARS = 20;
/** A record's accuracy circle is at least this big; several wetlands in a circle this size or bigger: no suggestion. */
export const MIN_RECORD_ACCURACY_M = 500;
export const SPLIT_RECORD_ACCURACY_M = 1000;

/** Reasons offered as one-click notes when a wetland is answered "not a wetland" or "not Brolga habitat". */
export const NOT_HABITAT_REASONS = [
  'Permanently drained',
  'Hardened surface',
  'Wrongly mapped',
  'Does not hold water 120 days',
  'Saline or estuary',
  'Farm dam, no breeding record',
  'Breeding record older than 20 years',
  'Other',
] as const;

/** A Brolga breeding record from the land rules index (`brolgaBreeding`): a point with its year and accuracy. */
export interface BreedingRecord {
  id: string;
  g: { type: string; coordinates: unknown };
  a?: { year?: number; date?: string; accM?: number };
}

/** A touched wetland, stored in the version file. */
export interface WetlandRecord {
  id: string;
  /** The wetland it answers ("<old layer>:<feature>" from the land rules index); null for one drawn by hand. */
  sourceId: string | null;
  /** Only for a wetland drawn by hand. */
  geometry?: Polygon;
  answer: WetlandAnswer;
  note?: string;
  by?: string;
  at?: string;
}

/** One source shape from the land rules index (`wetlands` key): id "408:17", or "411:5:2" for a piece of 411:5. */
export interface WetlandSource {
  id: string;
  g: { type: string; coordinates: unknown };
}

export type WetlandFamily = 'modelled' | 'international' | 'national' | 'state' | 'drawn';

/** "408:17:2" -> "408:17": the wetland a piece belongs to. */
export function wetlandKey(featureId: string): string {
  const parts = featureId.split(':');
  return parts.length >= 2 ? `${parts[0]}:${parts[1]}` : featureId;
}

export function familyOf(key: string): WetlandFamily {
  if (key.startsWith('408:')) return 'modelled';
  if (key.startsWith('409:')) return 'international';
  if (key.startsWith('410:')) return 'national';
  if (key.startsWith('411:')) return 'state';
  // Queensland (land-rules-qld.sqlite, 7 Dec 2026): Ramsar sites, the Directory of Important Wetlands, and the wetlands
  // of high ecological significance and the natural palustrine and lacustrine wetlands of the Queensland wetland mapping.
  if (key.startsWith('qld-ramsar:')) return 'international';
  if (key.startsWith('qld-diwa:')) return 'national';
  if (key.startsWith('qld-hes:') || key.startsWith('qld-wet:')) return 'state';
  return 'drawn';
}

export const FAMILY_WORDS: Record<WetlandFamily, string> = {
  modelled: 'Modelled Brolga breeding wetland',
  international: 'Wetland of international significance',
  national: 'Wetland of national significance',
  state: 'Wetland of state significance',
  drawn: 'Wetland drawn by hand',
};

// ---------------------------------------------------------------------------------------------
// Reading a version file.
// ---------------------------------------------------------------------------------------------
type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPos = (p: unknown): p is number[] => Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' && Number.isFinite(p[0]) && Number.isFinite(p[1]);

function readPolygon(g: unknown): Polygon | null {
  if (!isObj(g) || g.type !== 'Polygon' || !Array.isArray(g.coordinates) || g.coordinates.length === 0) return null;
  const rings = g.coordinates as unknown[];
  if (!rings.every((r) => Array.isArray(r) && r.length >= 4 && r.every(isPos))) return null;
  return { type: 'Polygon', coordinates: rings as Position[][] };
}

/** Every readable record, in the stored form (unreadable entries and unknown answers are dropped). */
export function normaliseWetlands(raw: unknown): WetlandRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: WetlandRecord[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!isObj(r) || typeof r.id !== 'string' || seen.has(r.id)) continue;
    if (!(WETLAND_ANSWERS as readonly string[]).includes(r.answer as string)) continue;
    const sourceId = typeof r.sourceId === 'string' && r.sourceId ? r.sourceId : null;
    const geometry = sourceId === null ? readPolygon(r.geometry) : null;
    if (sourceId === null && !geometry) continue; // a hand-drawn wetland needs its outline
    const rec: WetlandRecord = { id: r.id, sourceId, answer: r.answer as WetlandAnswer };
    if (geometry) rec.geometry = geometry;
    if (typeof r.note === 'string' && r.note) rec.note = r.note;
    if (typeof r.by === 'string') rec.by = r.by;
    if (typeof r.at === 'string') rec.at = r.at;
    seen.add(r.id);
    out.push(rec);
  }
  return out;
}

/** The key a wetland is known by: its source wetland, or the record id for one drawn by hand. */
export const wetlandRecordKey = (r: Pick<WetlandRecord, 'id' | 'sourceId'>): string => r.sourceId ?? r.id;

// ---------------------------------------------------------------------------------------------
// Setbacks.
// ---------------------------------------------------------------------------------------------
/** An answer's own setback: not a wetland none; wetland (not Brolga habitat) the plain distance; 300 m; 900 m (never below the plain). */
export function answerSetback(answer: WetlandAnswer, plainM: number): number {
  switch (answer) {
    case 'not-wetland':
      return 0;
    case 'wetland':
      return plainM;
    case 'possible-breeding':
      return Math.max(plainM, POSSIBLE_BREEDING_M);
    case 'breeding':
      return Math.max(plainM, BREEDING_M);
  }
}

const m = (v: number): string => `${Math.round(v).toLocaleString('en-AU')} m`;

/** Plain words for "why can't I put a turbine here" (handbook wording). */
export function wetlandLabel(answer: WetlandAnswer, setbackM: number, nearBreeding = false): string {
  if (answer === 'breeding' || nearBreeding) return `Brolga breeding wetland buffer (${m(setbackM)})`;
  if (answer === 'possible-breeding') return `Potential Brolga breeding wetland buffer (${m(setbackM)})`;
  return setbackM > 0 ? `Wetland setback (${m(setbackM)})` : 'Wetland';
}

// ---------------------------------------------------------------------------------------------
// Effective wetlands for an AOI.
// ---------------------------------------------------------------------------------------------
export interface EffectiveWetland {
  key: string;
  family: WetlandFamily;
  /** The wetland's outline as polygons (index pieces, or the hand-drawn shape). */
  parts: Polygon[];
  record: WetlandRecord | null;
  /**
   * The answer in force: the record's; or, when nobody has answered, `breeding` when a recent breeding record
   * suggests it, `possible-breeding` for a modelled wetland of 0.10 ha or more, else `wetland`.
   */
  answer: WetlandAnswer;
  checked: boolean;
  setbackM: number;
  /** Within 2 km of a breeding wetland (its home range): the breeding buffer, 900 m. */
  nearBreeding: boolean;
  /** The breeding wetlands whose home range holds this one. */
  homeOf: string[];
  /** Area of the outline, hectares. */
  areaHa: number;
  /** Under 0.10 ha: no Brolga buffer. */
  small: boolean;
  /** A breeding record made within 20 years lies in it (or its accuracy circle points only to it). */
  suggested: { year: number | null; recordId: string } | null;
  /** Why it has the distance it has, in words: "900 m: within 2 km of a breeding wetland". */
  basis: string;
  /** The largest possible setback (900 m) could reach the AOI: these come first when checking. */
  canAffect: boolean;
  /** [west, south, east, north]. */
  bbox: [number, number, number, number];
}

interface Prepared {
  key: string;
  family: WetlandFamily;
  parts: Polygon[];
  rings: [number, number][][]; // EPSG:7855
  box: { minX: number; minY: number; maxX: number; maxY: number };
  bbox: [number, number, number, number];
}

/** Area of rings in EPSG:7855 metres (outer rings minus holes), hectares. */
function areaHaOf(parts: Polygon[], rings: [number, number][][]): number {
  let total = 0;
  let k = 0;
  for (const p of parts)
    p.coordinates.forEach((_, i) => {
      const ring = rings[k++]!;
      let a = 0;
      for (let j = 0, l = ring.length - 1; j < ring.length; l = j++) a += (ring[l]![0] - ring[j]![0]) * (ring[l]![1] + ring[j]![1]);
      total += (i === 0 ? 1 : -1) * Math.abs(a / 2);
    });
  return total / 10_000;
}

function prepare(key: string, parts: Polygon[]): Prepared {
  const rings: [number, number][][] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const p of parts) {
    for (const ring of p.coordinates) {
      const out: [number, number][] = [];
      for (const q of ring) {
        const xy = toMga(q[0]!, q[1]!);
        out.push(xy);
        if (xy[0] < minX) minX = xy[0];
        if (xy[0] > maxX) maxX = xy[0];
        if (xy[1] < minY) minY = xy[1];
        if (xy[1] > maxY) maxY = xy[1];
        if (q[0]! < w) w = q[0]!;
        if (q[0]! > e) e = q[0]!;
        if (q[1]! < s) s = q[1]!;
        if (q[1]! > n) n = q[1]!;
      }
      rings.push(out);
    }
  }
  return { key, family: familyOf(key), parts, rings, box: { minX, minY, maxX, maxY }, bbox: [w, s, e, n] };
}

/** Whether the wetland comes within `d` metres of the boundary (or the boundary lies inside it). */
function reaches(w: Prepared, index: BoundaryIndex, d: number, boundaryPoint: [number, number] | null): boolean {
  // Quick answers from the wetland's box: its middle's distance to the boundary's edges, give or take half its
  // diagonal (10 km around a big AOI is thousands of wetlands; most are settled here without a look at each corner).
  const { minX, minY, maxX, maxY } = w.box;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const half = Math.hypot(maxX - minX, maxY - minY) / 2;
  const edge = index.edgeDistance(cx, cy, d + half);
  if (edge + half <= d) return true; // every corner is within d of an edge
  if (edge > d + half) {
    // No corner is within d of an edge: either the whole box is inside the boundary, or none of the wetland reaches.
    if (index.containsXY(cx, cy)) return true;
  } else
    for (const p of w.parts) for (const ring of p.coordinates) for (const q of ring) if (index.reaches(q[0]!, q[1]!, d)) return true;
  // The AOI lies wholly inside a large wetland: no wetland vertex is near, but the AOI is inside.
  if (boundaryPoint) {
    const [x, y] = toMga(boundaryPoint[0], boundaryPoint[1]);
    if (insideRings(w.rings, x, y)) return true;
  }
  return false;
}

function insideRings(rings: [number, number][][], x: number, y: number): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!;
      const [xj, yj] = ring[j]!;
      if (yi > y !== yj > y && x < xi + ((y - yi) * (xj - xi)) / (yj - yi)) inside = !inside;
    }
  }
  return inside;
}

function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len > 0 ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + t * dx - px;
  const qy = ay + t * dy - py;
  return qx * qx + qy * qy;
}

/** Whether two wetlands are within `d` metres of each other (outlines, or one inside the other). */
export function withinOf(a: Prepared, b: Prepared, d: number): boolean {
  const gap = Math.max(a.box.minX - b.box.maxX, b.box.minX - a.box.maxX, a.box.minY - b.box.maxY, b.box.minY - a.box.maxY);
  if (gap > d) return false;
  const d2 = d * d;
  const near = (p: Prepared, q: Prepared): boolean => {
    for (const ring of p.rings) {
      for (const [x, y] of ring) {
        if (x < q.box.minX - d || x > q.box.maxX + d || y < q.box.minY - d || y > q.box.maxY + d) continue;
        for (const other of q.rings) for (let i = 1; i < other.length; i++) if (segDist2(x, y, other[i - 1]![0], other[i - 1]![1], other[i]![0], other[i]![1]) <= d2) return true;
      }
    }
    return false;
  };
  if (near(a, b) || near(b, a)) return true;
  const fa = a.rings[0]?.[0];
  const fb = b.rings[0]?.[0];
  return (!!fa && insideRings(b.rings, fa[0], fa[1])) || (!!fb && insideRings(a.rings, fb[0], fb[1]));
}

function polygonsOf(g: WetlandSource['g']): Polygon[] {
  if (!g || typeof g !== 'object') return [];
  if (g.type === 'Polygon') {
    const p = readPolygon(g);
    return p ? [p] : [];
  }
  if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) return (g.coordinates as unknown[]).flatMap((c) => polygonsOf({ type: 'Polygon', coordinates: c }));
  return [];
}

/**
 * The wetlands an AOI checks: index wetlands within the search distance of the boundary, with a record replacing
 * nothing but adding its answer (matched by `sourceId`), plus hand-drawn wetlands within the search distance.
 * Setbacks follow the answers, including the 2 km rule. The result does not depend on the order of the inputs.
 */
export function effectiveWetlands(
  boundary: Polygon | MultiPolygon | null | undefined,
  sources: readonly WetlandSource[],
  records: readonly WetlandRecord[],
  plainM: number,
  searchM = WETLAND_SEARCH_M,
  breedingRecords: readonly BreedingRecord[] = [],
  now: Date = new Date(),
): EffectiveWetland[] {
  if (!boundary || !Array.isArray(boundary.coordinates) || boundary.coordinates.length === 0) return [];
  const index = new BoundaryIndex(boundary);
  const firstRing = boundary.type === 'Polygon' ? boundary.coordinates[0] : boundary.coordinates[0]?.[0];
  const boundaryPoint = firstRing?.[0] ? ([firstRing[0][0]!, firstRing[0][1]!] as [number, number]) : null;

  // Pieces grouped by wetland, in id order (so the result is the same whatever order the shapes came in).
  const pieces = new Map<string, Polygon[]>();
  for (const f of [...sources].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const key = wetlandKey(f.id);
    const list = pieces.get(key) ?? [];
    list.push(...polygonsOf(f.g));
    pieces.set(key, list);
  }
  const byKey = new Map<string, WetlandRecord>();
  for (const r of records) byKey.set(wetlandRecordKey(r), r);
  for (const r of records) if (r.sourceId === null && r.geometry) pieces.set(r.id, [r.geometry]);

  const prepared: Prepared[] = [];
  for (const key of [...pieces.keys()].sort()) {
    const parts = pieces.get(key)!;
    if (!parts.length) continue;
    const w = prepare(key, parts);
    if (reaches(w, index, searchM, boundaryPoint)) prepared.push(w);
  }
  const area = new Map(prepared.map((w) => [w.key, areaHaOf(w.parts, w.rings)]));
  const suggested = suggestFromRecords(prepared, breedingRecords, now);
  const answerOf = (w: Prepared): WetlandAnswer => {
    const r = byKey.get(w.key);
    if (r) return r.answer;
    if (suggested.has(w.key)) return 'breeding';
    return w.family === 'modelled' && area.get(w.key)! >= SMALL_WETLAND_HA ? 'possible-breeding' : 'wetland';
  };
  const breeding = prepared.filter((w) => answerOf(w) === 'breeding');
  return prepared.map((w) => {
    const record = byKey.get(w.key) ?? null;
    const answer = answerOf(w);
    const areaHa = area.get(w.key)!;
    const small = areaHa < SMALL_WETLAND_HA;
    // The home range: every wetland (not "not a wetland", not under 0.10 ha) within 2 km of a breeding wetland.
    const homeOf = answer === 'not-wetland' || small ? [] : breeding.filter((b) => b.key !== w.key && withinOf(w, b, BREEDING_NEAR_M)).map((b) => b.key);
    const nearBreeding = answer !== 'breeding' && homeOf.length > 0;
    const setbackM = nearBreeding ? Math.max(plainM, BREEDING_M) : answerSetback(answer, plainM);
    const sug = suggested.get(w.key) ?? null;
    return {
      key: w.key,
      family: w.family,
      parts: w.parts,
      record,
      answer,
      checked: record !== null,
      setbackM,
      nearBreeding,
      homeOf,
      areaHa,
      small,
      suggested: sug,
      basis: basisWords(answer, record !== null, nearBreeding, small, w.family, sug, setbackM),
      canAffect: reaches(w, index, LARGEST_SETBACK_M, boundaryPoint),
      bbox: w.bbox,
    };
  });
}

/** Why a wetland has the distance it has, in words. */
function basisWords(answer: WetlandAnswer, checked: boolean, near: boolean, small: boolean, family: WetlandFamily, sug: EffectiveWetland['suggested'], setbackM: number): string {
  if (answer === 'not-wetland') return 'No setback: not a wetland';
  if (answer === 'breeding') return checked ? `${m(setbackM)}: Brolga breeding wetland` : `${m(setbackM)}: breeding suggested by a record${sug?.year ? ` (${sug.year})` : ''}`;
  if (near) return `${m(setbackM)}: within 2 km of a breeding wetland`;
  if (answer === 'possible-breeding') return checked ? `${m(setbackM)}: potential Brolga breeding wetland` : `${m(setbackM)}: modelled potential breeding wetland`;
  if (small && family === 'modelled') return `No Brolga buffer: under 0.10 ha${setbackM > 0 ? ` (plain wetland setback ${m(setbackM)})` : ''}`;
  return setbackM > 0 ? `${m(setbackM)}: plain wetland setback, not Brolga habitat` : 'Plain wetland setback: 0 m';
}

/**
 * Wetlands a recent breeding record points to (handbook, low-accuracy records): a record made within 20 years that
 * lies inside a wetland belongs to it (the smallest, when wetlands overlap); otherwise its accuracy circle (at least
 * 500 m) decides: exactly one wetland in it -> that one; several in a circle under 1 km -> the nearest; several in a
 * circle of 1 km or more, or none -> no suggestion. A record without a year is not used.
 */
export function suggestFromRecords(
  wetlands: readonly Pick<Prepared, 'key' | 'rings' | 'box'>[],
  records: readonly BreedingRecord[],
  now: Date,
): Map<string, { year: number | null; recordId: string }> {
  const out = new Map<string, { year: number | null; recordId: string }>();
  const since = now.getUTCFullYear() - RECORD_YEARS;
  for (const r of [...records].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const year = r.a?.year;
    if (typeof year !== 'number' || year < since) continue;
    const c = r.g?.coordinates as number[] | undefined;
    if (r.g?.type !== 'Point' || !Array.isArray(c)) continue;
    const [x, y] = toMga(c[0]!, c[1]!);
    let key: string | null = null;
    const inside = wetlands.filter((w) => x >= w.box.minX && x <= w.box.maxX && y >= w.box.minY && y <= w.box.maxY && insideRings(w.rings, x, y));
    if (inside.length) key = inside.map((w) => ({ w, a: (w.box.maxX - w.box.minX) * (w.box.maxY - w.box.minY) })).sort((p, q) => p.a - q.a)[0]!.w.key;
    else {
      const radius = Math.max(MIN_RECORD_ACCURACY_M, r.a?.accM ?? MIN_RECORD_ACCURACY_M);
      const near: { key: string; d: number }[] = [];
      for (const w of wetlands) {
        if (x < w.box.minX - radius || x > w.box.maxX + radius || y < w.box.minY - radius || y > w.box.maxY + radius) continue;
        let best = Infinity;
        for (const ring of w.rings) for (let i = 1; i < ring.length; i++) best = Math.min(best, segDist2(x, y, ring[i - 1]![0], ring[i - 1]![1], ring[i]![0], ring[i]![1]));
        const d = Math.sqrt(best);
        if (d <= radius) near.push({ key: w.key, d });
      }
      if (near.length === 1) key = near[0]!.key;
      else if (near.length > 1 && radius < SPLIT_RECORD_ACCURACY_M) key = near.sort((p, q) => p.d - q.d || (p.key < q.key ? -1 : 1))[0]!.key;
    }
    if (!key) continue;
    const had = out.get(key);
    if (!had || (had.year ?? 0) < year) out.set(key, { year, recordId: r.id });
  }
  return out;
}

/**
 * Movement corridors (handbook: "between all wetlands within 2 km of the Breeding Wetland ... straight lines from the
 * widest extent of each wetland"; our reading): for each breeding wetland B and each member W of its home range,
 * the convex hull of their two 900 m buffers (m = 900); for each pair of other members, the convex hull of their
 * two outlines (m = 0). Pairs are listed once (the larger m wins).
 */
export function wetlandCorridors(effective: readonly EffectiveWetland[]): { a: string; b: string; m: number }[] {
  const groups = new Map<string, string[]>();
  for (const w of effective) for (const b of w.homeOf) groups.set(b, [...(groups.get(b) ?? []), w.key]);
  const pairs = new Map<string, { a: string; b: string; m: number }>();
  const add = (x: string, y: string, mm: number): void => {
    const [a, b] = x < y ? [x, y] : [y, x];
    const id = `${a}|${b}`;
    const had = pairs.get(id);
    if (!had || had.m < mm) pairs.set(id, { a, b, m: mm });
  };
  for (const [b, members] of [...groups.entries()].sort()) {
    const sorted = [...members].sort();
    for (const w of sorted) add(b, w, BREEDING_M);
    for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) add(sorted[i]!, sorted[j]!, 0);
  }
  return [...pairs.values()].sort((p, q) => (p.a + p.b < q.a + q.b ? -1 : 1));
}

/** What the `wetlands` land rule needs: each wetland's setback and label (not-a-wetland ones are left out). */
export interface WetlandSetback {
  m: number;
  label: string;
}

export function wetlandSetbacks(effective: readonly EffectiveWetland[]): Record<string, WetlandSetback> {
  const out: Record<string, WetlandSetback> = {};
  for (const w of effective) {
    if (w.answer === 'not-wetland') continue;
    out[w.key] = { m: w.setbackM, label: wetlandLabel(w.answer, w.setbackM, w.nearBreeding) };
  }
  return out;
}

/** Hand-drawn wetlands as land-rule shapes (index-like ids are their record ids). */
export const drawnWetlandSources = (records: readonly WetlandRecord[]): WetlandSource[] =>
  records.filter((r) => r.sourceId === null && r.geometry).map((r) => ({ id: r.id, g: r.geometry! }));
