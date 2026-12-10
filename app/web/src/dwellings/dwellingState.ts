// Pure dwelling rules for the browser (section rethink, docs/spec/05-section-rethink.md): what an answer, an
// exception, a drag or a double-click does to the touched records, the check queue, the counts shown in the
// panel and the legend rows. No store, no map, no fetch.
import {
  DEFAULT_SETBACKS,
  canHaveSetback,
  isPossibleOther,
  mayBeHouse,
  type DwellingClass,
  boundaryIndex,
  dwellingPoints,
  effectiveDwellings,
  placePoints,
  recordKey,
  type BoundaryIndex,
  type Candidate,
  type DwellingException,
  type DwellingRecord,
  type EffectiveDwelling,
  type MultiPolygon,
  type Polygon,
  type Setbacks,
} from '@webgis/geometry/dwellings';
import { workingEpsg } from '@webgis/geometry/crs';

export type AoiSection = 'layout' | 'dwellings' | 'turbines' | 'wetlands' | 'wind' | 'grid' | 'airports' | 'birds' | 'vegetation' | 'telecom' | 'heritage' | 'planning' | 'regional' | 'landowners' | 'nextsteps' | 'topography' | 'land' | 'tracks';

/** Legend rows of the open AOI that can be switched off (the legend is the only show/hide control). */
export type DwellingRow = 'inside' | 'inside-checked' | 'nearby' | 'nearby-checked' | 'other-buildings' | 'nothing' | 'circles-inside' | 'circles-nearby';

/** "Nothing there" points are hidden until switched on in the legend. */
export const DEFAULT_DWELLING_HIDDEN: readonly DwellingRow[] = ['nothing'];

/** The four answers to "What is it?" (docs/decisions.md, 20 Nov 2026), with their keys. */
export const DWELLING_TYPES = [
  // Keys on the left-hand home row in button order (owner, 22 Nov 2026: the right hand stays on the mouse).
  { cls: 'house', key: 'A', label: 'House' },
  { cls: 'shed', key: 'S', label: 'Shed' },
  { cls: 'nothing', key: 'D', label: 'Nothing there' },
  { cls: 'other', key: 'F', label: 'Other' },
] as const;
export type DwellingType = (typeof DWELLING_TYPES)[number]['cls'];
export const TYPE_WORDS: Record<DwellingClass, string> = { unverified: 'Not checked', house: 'House', shed: 'Shed', nothing: 'Nothing there', other: 'Other building' };


/** The open AOI's dwellings: a working copy of the touched records, saved in the background. */
export interface DwellingView {
  aoiId: string;
  variationId: string;
  /** Version the working copy was loaded from or last saved as (sent as `basedOn`). */
  basedOn: number;
  status: 'loading' | 'ready' | 'unavailable' | 'error';
  /** Plain message when candidates could not be loaded. */
  loadMessage: string | null;
  candidates: Candidate[];
  records: DwellingRecord[];
  /** Records as saved in `basedOn` (rolled back to on a failed save). */
  saved: DwellingRecord[];
  setbacks: Setbacks;
  savedSetbacks: Setbacks;
  effective: EffectiveDwelling[];
  /** Legend rows switched off. */
  hidden: DwellingRow[];
  /** Points selected by a box (H or N applies to all of them). */
  selection: string[];
  /** The dwelling whose card is open. */
  card: string | null;
  saving: boolean;
  /** Unsaved changes are waiting for the background save. */
  dirty: boolean;
  /** Shown after a failed save (the change was undone) or a conflict. */
  message: string | null;
  /** A short note after a move ("Moved — Undo"), cleared after a few seconds. */
  flash?: string | null;
  /** Steps Undo can take back in this session. */
  undoCount: number;
  /** Where the map should go (an exception row); `seq` changes for each request. */
  camera: { center: [number, number]; zoom: number | null; seq: number } | null;
}

export function readSetbacks(value: Partial<Setbacks> | undefined): Setbacks {
  const pick = (k: keyof Setbacks): number => {
    const v = value?.[k];
    return typeof v === 'number' && Number.isFinite(v) ? v : DEFAULT_SETBACKS[k];
  };
  return { internalM: pick('internalM'), externalM: pick('externalM') };
}

export const sameSetbacks = (a: Setbacks, b: Setbacks): boolean => a.internalM === b.internalM && a.externalM === b.externalM;

const exceptionKey = (e: DwellingException | null | undefined): unknown => (e ? [e.use, e.m ?? null, e.reason, e.note] : null);
const content = (r: DwellingRecord): string => JSON.stringify([r.id, r.candidateId, r.lon, r.lat, r.class, exceptionKey(r.exception), r.note ?? '']);

/** Whether two record lists say the same (ignoring who/when and order). */
export function sameRecords(a: readonly DwellingRecord[], b: readonly DwellingRecord[]): boolean {
  if (a.length !== b.length) return false;
  const seen = new Set(a.map(content));
  return b.every((r) => seen.has(content(r)));
}

// ---------------------------------------------------------------------------------------------
// Placement: the boundary index is built once per boundary object; placing ~1,000 points takes a few ms.
// ---------------------------------------------------------------------------------------------
// The index is in the working MGA zone, so it is kept per zone: a Queensland AOI's index built while the page was
// still in zone 55 (before the AOI's own zone was set) placed every house wrongly (none found; 7 Dec 2026).
const indexes = new WeakMap<object, { epsg: number; index: BoundaryIndex | null }>();

export function indexFor(boundary: Polygon | MultiPolygon | null | undefined): BoundaryIndex | null {
  if (!boundary) return null;
  const epsg = workingEpsg();
  const hit = indexes.get(boundary);
  if (hit && hit.epsg === epsg) return hit.index;
  const index = boundaryIndex(boundary);
  indexes.set(boundary, { epsg, index });
  return index;
}

export function computeEffective(
  boundary: Polygon | MultiPolygon | null | undefined,
  candidates: readonly Candidate[],
  records: readonly DwellingRecord[],
  setbacks: Setbacks,
): EffectiveDwelling[] {
  const points = dwellingPoints(candidates, records);
  const index = indexFor(boundary);
  return effectiveDwellings(points, placePoints(index, points), setbacks, index);
}

// ---------------------------------------------------------------------------------------------
// Edits. `byKey` is the effective dwellings by key (what the person sees and selects).
// ---------------------------------------------------------------------------------------------
export function newRecordId(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  return `dw-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

type ByKey = ReadonlyMap<string, EffectiveDwelling>;

/** Replaces or adds the record for `key`, starting from the candidate when it has none yet. */
function upsert(records: DwellingRecord[], byKey: ByKey, key: string, change: (r: DwellingRecord) => DwellingRecord, makeId: () => string): DwellingRecord[] {
  const i = records.findIndex((r) => recordKey(r) === key);
  if (i >= 0) {
    const next = records.slice();
    next[i] = change(records[i]!);
    return next;
  }
  const d = byKey.get(key);
  if (!d) return records;
  const fresh: DwellingRecord = { id: makeId(), candidateId: d.candidate?.id ?? null, lon: d.lon, lat: d.lat, class: 'unverified' };
  return [...records, change(fresh)];
}

const tidy = (r: DwellingRecord): DwellingRecord => {
  const out = { ...r };
  if (!canHaveSetback(out.class) || !out.exception) delete out.exception;
  if (!out.note) delete out.note;
  return out;
};

/** H, S, N or O on one or several points. The own setback stays, except for "nothing there". */
export function answer(records: DwellingRecord[], byKey: ByKey, keys: readonly string[], cls: DwellingType, makeId = newRecordId): DwellingRecord[] {
  let out = records;
  for (const key of keys) out = upsert(out, byKey, key, (r) => tidy({ ...r, class: cls }), makeId);
  return out;
}

/** A few words on a point (for example why it is not a house). */
export function setNote(records: DwellingRecord[], byKey: ByKey, key: string, note: string, makeId = newRecordId): DwellingRecord[] {
  return upsert(records, byKey, key, (r) => tidy({ ...r, note: note.trim().slice(0, 1000) }), makeId);
}

/**
 * A different setback for one building; `null` = back to the default. An unchecked building becomes a checked house
 * (somebody looked at it); a shed or other building keeps its type; "nothing there" cannot have one.
 */
export function setException(records: DwellingRecord[], byKey: ByKey, key: string, exception: DwellingException | null, makeId = newRecordId): DwellingRecord[] {
  return upsert(
    records,
    byKey,
    key,
    (r) => (exception ? (r.class === 'nothing' ? r : tidy({ ...r, class: r.class === 'unverified' ? 'house' : r.class, exception })) : tidy({ ...r, exception: null })),
    makeId,
  );
}

/**
 * The setback box on the card: a number makes it the building's own distance at once (reason and note kept, the
 * reason "Other" when new); an empty box clears it (back to the default: none for a shed or other building).
 */
export function setOwnDistance(records: DwellingRecord[], byKey: ByKey, key: string, m: number | null, current: DwellingException | null, makeId = newRecordId): DwellingRecord[] {
  if (m === null) return setException(records, byKey, key, null, makeId);
  const reason = current?.reason ?? 'other';
  return setException(records, byKey, key, { use: 'own', m: Math.round(m), reason, note: current?.note ?? '' }, makeId);
}

/** How the distance in force came about, in words: "nearby default", "own distance", "inside distance", "none". */
export function setbackBasis(d: Pick<EffectiveDwelling, 'class' | 'exception' | 'internal' | 'radiusM'>): string {
  if (d.class === 'nothing') return 'none';
  const e = d.exception;
  if (e?.use === 'own') return 'own distance';
  if (e?.use === 'inside') return 'inside distance';
  if (e?.use === 'nearby') return 'nearby distance';
  if (d.class === 'shed' || d.class === 'other') return 'none by default';
  return d.internal ? 'inside default' : 'nearby default';
}

/** Drag a point: it moves and keeps its answer; one not checked yet becomes a checked house (owner, 24 Nov 2026). */
export function moveTo(records: DwellingRecord[], byKey: ByKey, key: string, lon: number, lat: number, makeId = newRecordId): DwellingRecord[] {
  return upsert(records, byKey, key, (r) => ({ ...r, lon: round7(lon), lat: round7(lat), class: r.class === 'unverified' ? 'house' : r.class }), makeId);
}

/** Double-click: a house added by hand (it counts as a checked house). */
export function addByHand(records: DwellingRecord[], lon: number, lat: number, id = newRecordId()): { records: DwellingRecord[]; key: string } {
  const record: DwellingRecord = { id, candidateId: null, lon: round7(lon), lat: round7(lat), class: 'house' };
  return { records: [...records, record], key: id };
}

/** Removes a point that was added by hand (other buildings cannot be removed, only answered). */
export function removeByHand(records: DwellingRecord[], key: string): DwellingRecord[] {
  return records.filter((r) => !(r.candidateId === null && r.id === key));
}

const round7 = (v: number): number => Math.round(v * 1e7) / 1e7;

// ---------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------
// Counts and words for the panel.
// ---------------------------------------------------------------------------------------------
export interface DwellingCounts {
  /** Houses inside the AOI (checked or not). */
  inside: number;
  /** Houses nearby (within 2 km). */
  nearby: number;
  /** Nearby houses whose circle reaches the AOI. */
  nearbyAffect: number;
  notChecked: number;
  /** Sheds, other buildings and "nothing there" (listed in the legend, not the headline). */
  notHouse: number;
  exceptions: number;
  /** Of `notHouse`: Queensland possible sheds from the index (no address near them or on their lot), not checked. */
  possibleOther: number;
}

export function countDwellings(effective: readonly EffectiveDwelling[]): DwellingCounts {
  const c: DwellingCounts = { inside: 0, nearby: 0, nearbyAffect: 0, notChecked: 0, notHouse: 0, exceptions: 0, possibleOther: 0 };
  for (const d of effective) {
    if (!mayBeHouse(d.class)) {
      c.notHouse++;
      if (isPossibleOther(d)) c.possibleOther++;
      if (d.exception) c.exceptions++;
      continue;
    }
    if (d.internal) c.inside++;
    else {
      c.nearby++;
      if (d.canAffect) c.nearbyAffect++;
    }
    if (d.class === 'unverified') c.notChecked++;
    if (d.exception) c.exceptions++;
  }
  return c;
}

export const REASON_WORDS: Record<DwellingException['reason'], string> = {
  agreement: 'Agreement with owner',
  involved: 'Involved landowner',
  other: 'Other',
};

/** "600 m (own)", "1,000 m (inside distance)", "1,500 m (nearby distance)". */
export function exceptionDistance(e: DwellingException, setbacks: Setbacks): string {
  const n = (v: number): string => `${v.toLocaleString('en-AU')} m`;
  if (e.use === 'inside') return `${n(setbacks.internalM)} (inside distance)`;
  if (e.use === 'nearby') return `${n(setbacks.externalM)} (nearby distance)`;
  return `${n(e.m ?? 0)} (own distance)`;
}

/** What a dwelling is, in words: "House, checked by ari on 20 Nov", "Not checked yet", "Not a house — Shed". */
export function describeDwelling(d: EffectiveDwelling, me: string | null): string {
  const r = d.record;
  const who = r?.by ?? me;
  const when = r?.at ? new Date(r.at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : null;
  const stamp = who ? `, checked by ${who}${when ? ` on ${when}` : ''}` : '';
  if (d.class === 'unverified') return r ? 'Not checked yet (moved by hand)' : 'Not checked yet';
  // Queensland: a building group with no address near it or on its lot (tools/qld_gnaf.py, owner 7 Dec 2026).
  if (isPossibleOther(d)) return 'Possible shed or other (no address near it or on its lot): not checked yet. Say “House” if it is one.';
  if (d.class === 'house') return `House${r?.candidateId === null ? ' added by hand' : ''}${stamp}`;
  return `${TYPE_WORDS[d.class]}${r?.candidateId === null ? ', added by hand' : ''}${stamp}`;
}

/** The legend category of a point: inside / nearby, checked or not; sheds and other buildings; nothing there. */
export function pointRow(d: EffectiveDwelling): DwellingRow {
  if (d.class === 'nothing') return 'nothing';
  if (d.class === 'shed' || d.class === 'other') return 'other-buildings';
  const checked = d.class === 'house';
  return d.internal ? (checked ? 'inside-checked' : 'inside') : checked ? 'nearby-checked' : 'nearby';
}

/** What the map shows for dwellings: the points, the circles, and the legend rows switched off. */
export interface DwellingDisplay {
  points: boolean;
  circles: boolean;
  hidden: readonly DwellingRow[];
}

const NO_ROWS: readonly DwellingRow[] = [];
export const NO_DISPLAY: DwellingDisplay = { points: false, circles: false, hidden: NO_ROWS };

/** AOI view: Dwellings shows points and circles; Layout and Turbines show points only; several can be on. */
export function viewDisplay(sections: readonly AoiSection[], hidden: readonly DwellingRow[]): DwellingDisplay {
  const dwellings = sections.includes('dwellings');
  return { points: dwellings || sections.includes('layout') || sections.includes('turbines') || sections.includes('tracks'), circles: dwellings, hidden };
}
