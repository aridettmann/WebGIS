// Dwellings (docs/aoi-model.md, "Dwellings contract"): which candidates and records count for an AOI, whether
// each is internal or external, its setback radius, and its setback circle. Pure, no DOM and no Node APIs, so
// the browser (AOI view, preview worker) and the server use the same answers. Only proj4 is needed (no Clipper),
// so the browser's main thread can load it cheaply. Distances and containment are worked out in the working MGA
// zone (crs.ts; EPSG:7855 in Victoria).
import { fromMga, toMga } from './mga.ts';

export type Position = number[];
export interface Polygon {
  type: 'Polygon';
  coordinates: Position[][];
}
export interface MultiPolygon {
  type: 'MultiPolygon';
  coordinates: Position[][][];
}

/** Candidates within this distance of the boundary count (spec 02 feature 12). */
export const DWELLING_SEARCH_M = 2000;
/** Largest setback anyone may type (contract: 0 to 20,000 m). */
export const MAX_SETBACK_M = 20_000;

/**
 * "What is it?" (docs/decisions.md, 20 Nov 2026, replaces House / Not a house): House, Shed, Nothing there, Other,
 * or not checked yet. Unchecked buildings count as houses (the setback applies). Houses take the inside / nearby
 * distance; sheds and other buildings have no setback unless they are given their own; "nothing there" never has one.
 */
export const DWELLING_CLASSES = ['unverified', 'house', 'shed', 'nothing', 'other'] as const;
export type DwellingClass = (typeof DWELLING_CLASSES)[number];
/** Types that may carry a setback exception (all but "nothing there"). */
export const canHaveSetback = (c: DwellingClass): boolean => c !== 'nothing';
/** Counted as (possible) houses in headlines: houses and unchecked buildings. */
export const mayBeHouse = (c: DwellingClass): boolean => c === 'house' || c === 'unverified';

export const EXCEPTION_USES = ['inside', 'nearby', 'own'] as const;
export const EXCEPTION_REASONS = ['agreement', 'involved', 'other'] as const;

/**
 * A different setback for one house: the inside distance, the nearby distance, or its own distance `m`,
 * with a reason (agreement with the owner, involved landowner, other) and a note.
 */
export interface DwellingException {
  use: (typeof EXCEPTION_USES)[number];
  /** Only for `own`: 0 to 20,000 m. */
  m?: number;
  reason: (typeof EXCEPTION_REASONS)[number];
  note: string;
}

/** A reference candidate (a building cluster centre from the dwelling index). Never stored in an AOI. */
export interface Candidate {
  id: string;
  lon: number;
  lat: number;
  /** 1 = "dwelling candidate", 0 = "small building cluster" in the source. */
  dwelling?: number | null;
  /**
   * Queensland v2 index only (tools/qld_gnaf.py, owner 7 Dec 2026): 'possible-other' for a building group with no
   * address near it or on its lot. Untouched, it counts as "other" (no setback) until someone says it is a house.
   * Victorian candidates have no hint, so they count exactly as before.
   */
  hint?: string | null;
}

export const POSSIBLE_OTHER = 'possible-other';

/** The class of a candidate nobody has touched: not checked (counted as a house), or "other" for a possible shed. */
export const candidateClass = (c: Pick<Candidate, 'hint'> | null | undefined): DwellingClass => (c?.hint === POSSIBLE_OTHER ? 'other' : 'unverified');

/** A possible shed nobody has looked at yet (its "other" comes from the index, not from a person). */
export const isPossibleOther = (d: { record: DwellingRecord | null; candidate: Candidate | null }): boolean => !d.record && d.candidate?.hint === POSSIBLE_OTHER;

/** Whether a person has said what a point is (a possible shed from the index is not checked). */
export const isChecked = (d: { class: DwellingClass; record: DwellingRecord | null; candidate: Candidate | null }): boolean => d.class !== 'unverified' && !isPossibleOther(d);

/** A touched dwelling, stored in the version file (checked, moved, added by hand, or with an exception). */
export interface DwellingRecord {
  id: string;
  /** The candidate it replaces; null for a dwelling added by hand. */
  candidateId: string | null;
  lon: number;
  lat: number;
  class: DwellingClass;
  /** A different setback (any type but "nothing there"). */
  exception?: DwellingException | null;
  /** A few words, for example why it is not a house. */
  note?: string;
  by?: string;
  at?: string;
}

export interface Setbacks {
  internalM: number;
  externalM: number;
}

export const DEFAULT_SETBACKS: Setbacks = { internalM: 1000, externalM: 1500 };

/** One point on the map: a record, or a candidate nobody has touched. */
export interface DwellingPoint {
  /** Stable while the person works: the candidate id, or the record id for a dwelling added by hand. */
  key: string;
  lon: number;
  lat: number;
  candidate: Candidate | null;
  record: DwellingRecord | null;
}

export interface EffectiveDwelling extends DwellingPoint {
  class: DwellingClass;
  exception: DwellingException | null;
  /** Inside the current boundary (rule 14). */
  internal: boolean;
  /** Setback circle radius in metres; 0 means no circle. */
  radiusM: number;
  /** Its circle reaches the boundary (inside, or within its radius of it); true when not worked out. */
  canAffect: boolean;
}

// ---------------------------------------------------------------------------------------------
// The working MGA zone (crs.ts; EPSG:7855 for Victoria), the same projection the layout geometry uses.
// ---------------------------------------------------------------------------------------------

/** lon/lat <-> metres in the working projection (crs.ts: EPSG:7855 for Victoria, the AOI's own MGA zone elsewhere). */
export { fromMga, toMga };

/** The key a point is known by on the map and in a selection. */
export const recordKey = (r: Pick<DwellingRecord, 'id' | 'candidateId'>): string => r.candidateId ?? r.id;

/**
 * Every point to consider: each record (at its current position), and each candidate that has no record.
 * Records replace their candidate, matched by `candidateId`.
 */
export function dwellingPoints(candidates: readonly Candidate[], records: readonly DwellingRecord[]): DwellingPoint[] {
  const recorded = new Map<string, DwellingRecord>();
  for (const r of records) if (r.candidateId) recorded.set(r.candidateId, r);
  const out: DwellingPoint[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    const record = recorded.get(c.id) ?? null;
    out.push(record ? { key: c.id, lon: record.lon, lat: record.lat, candidate: c, record } : { key: c.id, lon: c.lon, lat: c.lat, candidate: c, record: null });
  }
  for (const r of records) {
    const key = recordKey(r);
    if (seen.has(key)) continue; // its candidate was listed above
    seen.add(key);
    out.push({ key, lon: r.lon, lat: r.lat, candidate: null, record: r });
  }
  return out;
}

/**
 * Setback radius: "nothing there" none; an exception uses the inside distance, the nearby distance or its own;
 * otherwise a house (or an unchecked building) takes `internalM` or `externalM` by where it sits, and a shed or
 * other building has none. 0 = no circle.
 */
export function setbackRadius(
  d: { class: DwellingClass; exception?: DwellingException | null },
  internal: boolean,
  setbacks: Setbacks,
): number {
  if (d.class === 'nothing') return 0;
  const e = d.exception;
  if (e) {
    if (e.use === 'inside') return setbacks.internalM;
    if (e.use === 'nearby') return setbacks.externalM;
    if (e.use === 'own' && typeof e.m === 'number' && Number.isFinite(e.m)) return e.m;
  }
  if (d.class === 'shed' || d.class === 'other') return 0;
  return internal ? setbacks.internalM : setbacks.externalM;
}

/** The type an old "not a house" record had, by its note ("Shed", "Nothing there", anything else: other). */
export function notHouseType(note: string): 'shed' | 'nothing' | 'other' {
  const n = note.trim().toLowerCase();
  if (n === 'shed') return 'shed';
  if (n === 'nothing there') return 'nothing';
  return 'other';
}

// ---------------------------------------------------------------------------------------------
// Reading older files (contract before the section rethink): one function for the server and the browser.
// ---------------------------------------------------------------------------------------------
type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A stored exception in the current form, or null. */
function readException(v: unknown): DwellingException | null {
  if (!isObj(v)) return null;
  const use = (EXCEPTION_USES as readonly string[]).includes(str(v.use)) ? (v.use as DwellingException['use']) : null;
  if (!use) return null;
  const reason = (EXCEPTION_REASONS as readonly string[]).includes(str(v.reason)) ? (v.reason as DwellingException['reason']) : 'other';
  const out: DwellingException = { use, reason, note: str(v.note) };
  if (use === 'own') {
    if (typeof v.m !== 'number' || !Number.isFinite(v.m)) return null;
    out.m = v.m;
  }
  return out;
}

/**
 * One record in the current form, whatever version of the app wrote it:
 * `house`, `shed`, `nothing`, `other`, `unverified` as they are; `not-house` (Nov 2026 form) by its note: "Shed" ->
 * shed, "Nothing there" -> nothing (the note was only the label, so it is dropped), anything else -> other (note kept);
 * old app: `residential` -> house (custom with an own setback -> own-distance exception, reason other); `shed` ->
 * shed; `not-exist` -> nothing; `other` with an own setback above 0 -> other with that own distance (0 or none: no
 * setback). Returns null for something that is not a record at all.
 */
export function normaliseRecord(raw: unknown): DwellingRecord | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.lon !== 'number' || typeof raw.lat !== 'number') return null;
  const base: DwellingRecord = {
    id: raw.id,
    candidateId: typeof raw.candidateId === 'string' ? raw.candidateId : null,
    lon: raw.lon,
    lat: raw.lat,
    class: 'unverified',
  };
  let note = str(raw.note);
  const own = typeof raw.setbackM === 'number' && Number.isFinite(raw.setbackM) ? raw.setbackM : null;
  const ownException = (m: number): DwellingException => ({ use: 'own', m, reason: 'other', note: '' });
  switch (raw.class) {
    case 'unverified':
      break;
    case 'house':
    case 'shed':
    case 'nothing':
      base.class = raw.class;
      base.exception = readException(raw.exception);
      break;
    case 'other':
      base.class = 'other';
      base.exception = own !== null ? (own > 0 ? ownException(own) : null) : readException(raw.exception);
      break;
    case 'not-house': {
      base.class = notHouseType(note);
      if (base.class !== 'other') note = '';
      break;
    }
    case 'residential':
      base.class = 'house';
      if (raw.custom === true && own !== null) base.exception = ownException(own);
      break;
    case 'not-exist':
      base.class = 'nothing';
      break;
    default:
      return null;
  }
  if (!canHaveSetback(base.class) || !base.exception) delete base.exception;
  if (note) base.note = note;
  if (typeof raw.by === 'string') base.by = raw.by;
  if (typeof raw.at === 'string') base.at = raw.at;
  return base;
}

/** Every readable record of a stored list, in the current form (unreadable entries are dropped). */
export function normaliseDwellings(raw: unknown): DwellingRecord[] {
  return Array.isArray(raw) ? raw.flatMap((r) => normaliseRecord(r) ?? []) : [];
}

// ---------------------------------------------------------------------------------------------
// Merging dwelling checks made by two people (docs/dev/coworker-setup.md, "The shared store"): a save sends only
// what this person changed, per dwelling, and it is applied on top of whatever is saved by then.
// ---------------------------------------------------------------------------------------------

/** What a record says, without who/when. */
export function dwellingContent(r: DwellingRecord): string {
  const e = r.exception;
  return JSON.stringify([r.id, r.candidateId ?? null, r.lon, r.lat, r.class, e ? [e.use, e.m ?? null, e.reason, e.note ?? ''] : null, r.note ?? '']);
}

/** One person's changes: records new or changed, and records taken away (as they were before). */
export interface DwellingDelta {
  changed: DwellingRecord[];
  removed: DwellingRecord[];
}

/** The changes from `before` to `after`, per dwelling (a candidate, or a record added by hand). */
export function dwellingDelta(before: readonly DwellingRecord[], after: readonly DwellingRecord[]): DwellingDelta {
  const was = new Map(before.map((r) => [recordKey(r), r]));
  const now = new Set(after.map(recordKey));
  return {
    changed: after.filter((r) => {
      const old = was.get(recordKey(r));
      return !old || dwellingContent(old) !== dwellingContent(r);
    }),
    removed: before.filter((r) => !now.has(recordKey(r))),
  };
}

export const emptyDelta = (d: DwellingDelta): boolean => d.changed.length === 0 && d.removed.length === 0;

/**
 * Applies changes on top of `records`. A changed dwelling replaces whatever is there for it (the latest change to
 * one dwelling wins); a removal only happens if nobody else changed that dwelling meanwhile. Other dwellings are
 * untouched. Order is kept; new records go at the end.
 */
export function applyDwellingDelta(records: readonly DwellingRecord[], delta: DwellingDelta): DwellingRecord[] {
  const out = new Map(records.map((r) => [recordKey(r), r]));
  for (const r of delta.removed) {
    const now = out.get(recordKey(r));
    if (now && dwellingContent(now) === dwellingContent(r)) out.delete(recordKey(r));
  }
  for (const r of delta.changed) out.set(recordKey(r), r);
  return [...out.values()];
}

// ---------------------------------------------------------------------------------------------
// Boundary index: containment and "within distance" in EPSG:7855, fast enough for every preview update.
// ---------------------------------------------------------------------------------------------
const BAND_M = 250;
const CELL_M = 500;

/** The current boundary in metres, with a strip index for containment and a grid for distances. */
export class BoundaryIndex {
  private readonly edges: Float64Array;
  private readonly minX: number;
  private readonly minY: number;
  private readonly maxX: number;
  private readonly maxY: number;
  private readonly bands = new Map<number, number[]>();
  private readonly cells = new Map<number, number[]>();
  /** The cells that hold edges, with their grid position (for long distances: see edgeWithin). */
  private cellList: { i: number; j: number; edges: number[] }[] | null = null;
  readonly edgeCount: number;

  constructor(boundary: Polygon | MultiPolygon) {
    const polygons = boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates;
    const coords: number[] = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const rings of polygons) {
      for (const ring of rings) {
        let prev: [number, number] | null = null;
        for (const p of ring) {
          const q = toMga(p[0]!, p[1]!);
          if (q[0] < minX) minX = q[0];
          if (q[0] > maxX) maxX = q[0];
          if (q[1] < minY) minY = q[1];
          if (q[1] > maxY) maxY = q[1];
          if (prev && (prev[0] !== q[0] || prev[1] !== q[1])) coords.push(prev[0], prev[1], q[0], q[1]);
          prev = q;
        }
        // Close the ring if the input did not repeat its first point.
        const first = ring[0];
        if (prev && first) {
          const f = toMga(first[0]!, first[1]!);
          if (f[0] !== prev[0] || f[1] !== prev[1]) coords.push(prev[0], prev[1], f[0], f[1]);
        }
      }
    }
    this.edges = Float64Array.from(coords);
    this.edgeCount = coords.length / 4;
    this.minX = minX;
    this.minY = minY;
    this.maxX = maxX;
    this.maxY = maxY;
    for (let e = 0; e < this.edgeCount; e++) {
      const x1 = this.edges[4 * e]!;
      const y1 = this.edges[4 * e + 1]!;
      const x2 = this.edges[4 * e + 2]!;
      const y2 = this.edges[4 * e + 3]!;
      const b0 = Math.floor((Math.min(y1, y2) - minY) / BAND_M);
      const b1 = Math.floor((Math.max(y1, y2) - minY) / BAND_M);
      for (let b = b0; b <= b1; b++) push(this.bands, b, e);
      const gx0 = Math.floor((Math.min(x1, x2) - minX) / CELL_M);
      const gx1 = Math.floor((Math.max(x1, x2) - minX) / CELL_M);
      const gy0 = Math.floor((Math.min(y1, y2) - minY) / CELL_M);
      const gy1 = Math.floor((Math.max(y1, y2) - minY) / CELL_M);
      for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) push(this.cells, cellKey(gx, gy), e);
    }
  }

  /** Inside the boundary (holes excluded), point in metres. Even-odd over every ring. */
  containsXY(x: number, y: number): boolean {
    if (x < this.minX || x > this.maxX || y < this.minY || y > this.maxY) return false;
    const list = this.bands.get(Math.floor((y - this.minY) / BAND_M));
    if (!list) return false;
    let inside = false;
    const E = this.edges;
    for (const e of list) {
      const y1 = E[4 * e + 1]!;
      const y2 = E[4 * e + 3]!;
      if (y1 > y !== y2 > y) {
        const x1 = E[4 * e]!;
        const x2 = E[4 * e + 2]!;
        if (x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) inside = !inside;
      }
    }
    return inside;
  }

  /** Whether some edge lies within `d` metres of the point (point in metres). */
  private edgeWithin(x: number, y: number, d: number): boolean {
    if (x < this.minX - d || x > this.maxX + d || y < this.minY - d || y > this.maxY + d) return false;
    const cx = Math.floor((x - this.minX) / CELL_M);
    const cy = Math.floor((y - this.minY) / CELL_M);
    const reach = Math.ceil(d / CELL_M);
    const d2 = d * d;
    const E = this.edges;
    // A long distance (Brolga's 10 km: 41 x 41 cells around every wetland corner) looks only at the cells that hold
    // edges and are within reach, when they are fewer than the cells in the square around the point. Same answer.
    this.cellList ??= [...this.cells].map(([key, edges]) => ({ i: Math.floor(key / 1_000_000) - 4096, j: (key % 1_000_000) - 4096, edges }));
    if ((2 * reach + 1) ** 2 > this.cellList.length) {
      for (const c of this.cellList) {
        const x0 = this.minX + c.i * CELL_M;
        const y0 = this.minY + c.j * CELL_M;
        const dx = Math.max(x0 - x, 0, x - x0 - CELL_M);
        const dy = Math.max(y0 - y, 0, y - y0 - CELL_M);
        if (dx * dx + dy * dy > d2) continue;
        for (const e of c.edges) if (segmentDistance2(x, y, E[4 * e]!, E[4 * e + 1]!, E[4 * e + 2]!, E[4 * e + 3]!) <= d2) return true;
      }
      return false;
    }
    for (let i = cx - reach; i <= cx + reach; i++) {
      for (let j = cy - reach; j <= cy + reach; j++) {
        const list = this.cells.get(cellKey(i, j));
        if (!list) continue;
        for (const e of list) {
          if (segmentDistance2(x, y, E[4 * e]!, E[4 * e + 1]!, E[4 * e + 2]!, E[4 * e + 3]!) <= d2) return true;
        }
      }
    }
    return false;
  }

  /** Metres from a point (metres) to the nearest edge when that is at most `limit`, else Infinity. */
  edgeDistance(x: number, y: number, limit: number): number {
    if (x < this.minX - limit || x > this.maxX + limit || y < this.minY - limit || y > this.maxY + limit) return Infinity;
    const E = this.edges;
    let best = limit * limit;
    let found = false;
    const scan = (edges: readonly number[]): void => {
      for (const e of edges) {
        const d2 = segmentDistance2(x, y, E[4 * e]!, E[4 * e + 1]!, E[4 * e + 2]!, E[4 * e + 3]!);
        if (d2 <= best) {
          best = d2;
          found = true;
        }
      }
    };
    const reach = Math.ceil(limit / CELL_M);
    this.cellList ??= [...this.cells].map(([key, edges]) => ({ i: Math.floor(key / 1_000_000) - 4096, j: (key % 1_000_000) - 4096, edges }));
    if ((2 * reach + 1) ** 2 > this.cellList.length) {
      for (const c of this.cellList) {
        const x0 = this.minX + c.i * CELL_M;
        const y0 = this.minY + c.j * CELL_M;
        const dx = Math.max(x0 - x, 0, x - x0 - CELL_M);
        const dy = Math.max(y0 - y, 0, y - y0 - CELL_M);
        if (dx * dx + dy * dy <= best) scan(c.edges);
      }
    } else {
      const cx = Math.floor((x - this.minX) / CELL_M);
      const cy = Math.floor((y - this.minY) / CELL_M);
      for (let i = cx - reach; i <= cx + reach; i++) for (let j = cy - reach; j <= cy + reach; j++) scan(this.cells.get(cellKey(i, j)) ?? []);
    }
    return found ? Math.sqrt(best) : Infinity;
  }

  /** Whether a lon/lat point is inside the boundary or within `d` metres of it. */
  reaches(lon: number, lat: number, d: number): boolean {
    const [x, y] = toMga(lon, lat);
    return this.containsXY(x, y) || (d > 0 && this.edgeWithin(x, y, d));
  }

  /** Where a lon/lat point sits: inside, and within `searchM` of the boundary (inside counts as within). */
  place(lon: number, lat: number, searchM: number): { internal: boolean; near: boolean } {
    const [x, y] = toMga(lon, lat);
    const internal = this.containsXY(x, y);
    return { internal, near: internal || this.edgeWithin(x, y, searchM) };
  }
}

function push(map: Map<number, number[]>, key: number, value: number): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Grid cells can lie a little left of / below the boundary's box (negative), so offset them. */
const cellKey = (i: number, j: number): number => (i + 4096) * 1_000_000 + (j + 4096);

function segmentDistance2(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = x1 + t * dx - px;
  const qy = y1 + t * dy - py;
  return qx * qx + qy * qy;
}

/** An index for a boundary, or null when there is none (then nothing is internal or near). */
export function boundaryIndex(boundary: Polygon | MultiPolygon | null | undefined): BoundaryIndex | null {
  if (!boundary || !Array.isArray(boundary.coordinates) || boundary.coordinates.length === 0) return null;
  return new BoundaryIndex(boundary);
}

/** Placement of each point, in the same order: bit 1 = internal, bit 2 = within the search distance. */
export function placePoints(index: BoundaryIndex | null, points: readonly { lon: number; lat: number }[], searchM = DWELLING_SEARCH_M): Uint8Array {
  const out = new Uint8Array(points.length);
  if (!index) return out;
  points.forEach((p, i) => {
    const where = index.place(p.lon, p.lat, searchM);
    out[i] = (where.internal ? 1 : 0) | (where.near ? 2 : 0);
  });
  return out;
}

/**
 * The dwellings that count (within the search distance), with class, internal/external and radius. With the
 * boundary `index`, `canAffect` says whether each circle reaches the boundary; without it, it is left true.
 */
export function effectiveDwellings(
  points: readonly DwellingPoint[],
  placement: Uint8Array,
  setbacks: Setbacks,
  index: BoundaryIndex | null = null,
): EffectiveDwelling[] {
  const out: EffectiveDwelling[] = [];
  points.forEach((p, i) => {
    const bits = placement[i] ?? 0;
    if (!(bits & 2)) return;
    const internal = (bits & 1) === 1;
    const r = p.record;
    const cls = r?.class ?? candidateClass(p.candidate);
    const d = { class: cls, exception: r && canHaveSetback(cls) ? (r.exception ?? null) : null };
    const radiusM = setbackRadius(d, internal, setbacks);
    const canAffect = internal || !index ? true : radiusM > 0 && index.reaches(p.lon, p.lat, radiusM);
    out.push({ ...p, ...d, internal, radiusM, canAffect });
  });
  return out;
}

/** All of the above in one call (server checks, tests, one-off uses). */
export function deriveDwellings(
  boundary: Polygon | MultiPolygon | null | undefined,
  candidates: readonly Candidate[],
  records: readonly DwellingRecord[],
  setbacks: Setbacks,
  searchM = DWELLING_SEARCH_M,
): EffectiveDwelling[] {
  const points = dwellingPoints(candidates, records);
  const index = boundaryIndex(boundary);
  return effectiveDwellings(points, placePoints(index, points, searchM), setbacks, index);
}

// ---------------------------------------------------------------------------------------------
// Setback circles (rule 15): a true circle in EPSG:7855, smooth at every zoom.
// ---------------------------------------------------------------------------------------------
/** Largest gap between the true circle and its chord, in metres (well under a screen pixel at zoom 18). */
const SAGITTA_M = 0.25;

/** Segments for a radius: at least 64, more for large circles so no edge shows. */
export function circleSegments(radiusM: number): number {
  if (!(radiusM > 0)) return 64;
  const n = Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - SAGITTA_M / radiusM)));
  return Math.min(512, Math.max(64, n));
}

/** A closed, anticlockwise lon/lat ring of a circle of `radiusM` metres around the point. */
export function circleRing(lon: number, lat: number, radiusM: number, segments = circleSegments(radiusM)): Position[] {
  const [cx, cy] = toMga(lon, lat);
  const ring: Position[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (2 * Math.PI * i) / segments;
    const [x, y] = fromMga(cx + radiusM * Math.cos(a), cy + radiusM * Math.sin(a));
    ring.push([round7(x), round7(y)]);
  }
  ring.push([...ring[0]!]);
  return ring;
}

/** 7 decimals of a degree is about 1 cm: smaller map data, no visible change. */
const round7 = (v: number): number => Math.round(v * 1e7) / 1e7;

/** Distance in metres between two lon/lat points, measured in the working MGA zone (EPSG:7855 in Victoria). */
export function distanceM(a: { lon: number; lat: number }, b: { lon: number; lat: number }): number {
  const [ax, ay] = toMga(a.lon, a.lat);
  const [bx, by] = toMga(b.lon, b.lat);
  return Math.hypot(ax - bx, ay - by);
}
