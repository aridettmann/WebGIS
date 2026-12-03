// Pure wetland rules for the browser (Brolga & wetlands section): the working copy the store keeps, what an
// answer or a drawn wetland does to the records, the check queue, the headline words and the legend rows.
// No store, no map, no fetch. Preliminary prospecting information only.
import type { RuleSourceFeature } from '@webgis/geometry/land';
import { BROLGA_REACH_M, withinWords } from '@webgis/geometry/rules';
import {
  BREEDING_M,
  POSSIBLE_BREEDING_M,
  effectiveWetlands,
  WETLAND_SEARCH_M,
  wetlandRecordKey,
  type EffectiveWetland,
  type MultiPolygon,
  type Polygon,
  type WetlandAnswer,
  type WetlandRecord,
} from '@webgis/geometry/wetlands';
import type { WetlandExplain } from './explainMap';

/** Legend rows of the section that can be switched off, top to bottom (map order). */
export const WETLAND_ROWS = ['breeding', 'sightings', 'modelled', 'significance', 'setbacks', 'published', 'flocking'] as const;
export type WetlandRow = (typeof WETLAND_ROWS)[number];


/** Shapes shown in the section that never cut land by themselves. */
export interface WetlandReference {
  breeding: RuleSourceFeature[];
  sightings: RuleSourceFeature[];
  flocking: RuleSourceFeature[];
  goldenPlains: RuleSourceFeature[];
  willatook: RuleSourceFeature[];
  /** The same areas loaded from further around, for drawing only (the lists above say what is near). */
  shown?: { flocking: RuleSourceFeature[]; goldenPlains: RuleSourceFeature[]; willatook: RuleSourceFeature[] };
}

export interface WetlandView {
  aoiId: string;
  variationId: string;
  basedOn: number;
  status: 'loading' | 'ready' | 'unavailable' | 'error';
  loadMessage: string | null;
  /** Index wetlands (408-411) near the AOI. */
  sources: RuleSourceFeature[];
  reference: WetlandReference;
  records: WetlandRecord[];
  saved: WetlandRecord[];
  effective: EffectiveWetland[];
  hidden: WetlandRow[];
  selection: string[];
  card: string | null;
  /** Drawing a wetland: the corners so far. */
  drawing: number[][] | null;
  saving: boolean;
  dirty: boolean;
  /** Rules changed in this section and not saved yet (sent with the next wetland save). */
  rulesDirty: boolean;
  message: string | null;
  undoCount: number;
  camera: { bbox: [number, number, number, number] | null; center: [number, number] | null; zoom: number | null; seq: number } | null;
  /** "How the buffers were worked out" is open (explainMap.ts). */
  explain?: WetlandExplain | null;
}

export const EMPTY_REFERENCE: WetlandReference = { breeding: [], sightings: [], flocking: [], goldenPlains: [], willatook: [] };

/** Effective wetlands with the handbook defaults (breeding records from the last 20 years suggest breeding). */
export function computeWetlands(
  boundary: Polygon | MultiPolygon | null | undefined,
  sources: readonly RuleSourceFeature[],
  records: readonly WetlandRecord[],
  plainM: number,
  breedingRecords: readonly RuleSourceFeature[] = [],
): EffectiveWetland[] {
  return effectiveWetlands(boundary, sources, records, plainM, WETLAND_SEARCH_M, breedingRecords, new Date());
}

const content = (r: WetlandRecord): string => JSON.stringify([r.id, r.sourceId, r.geometry ?? null, r.answer, r.note ?? '']);

/** Whether two record lists say the same (ignoring who/when and order). */
export function sameWetlands(a: readonly WetlandRecord[], b: readonly WetlandRecord[]): boolean {
  if (a.length !== b.length) return false;
  const seen = new Set(a.map(content));
  return b.every((r) => seen.has(content(r)));
}

export function newWetlandId(): string {
  const bytes = new Uint8Array(5);
  globalThis.crypto.getRandomValues(bytes);
  return `wl-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** One answer for one or several wetlands (a record is made for an untouched one). */
export function answerWetlands(records: readonly WetlandRecord[], keys: readonly string[], answer: WetlandAnswer, makeId = newWetlandId): WetlandRecord[] {
  let out = [...records];
  for (const key of keys) {
    const i = out.findIndex((r) => wetlandRecordKey(r) === key);
    if (i >= 0) out[i] = { ...out[i]!, answer };
    else out = [...out, { id: makeId(), sourceId: key, answer }];
  }
  return out;
}

/** A few words on a wetland (a record is made for an untouched one, answered "wetland"). */
export function noteWetland(records: readonly WetlandRecord[], key: string, note: string, makeId = newWetlandId): WetlandRecord[] {
  const text = note.trim().slice(0, 1000);
  const i = records.findIndex((r) => wetlandRecordKey(r) === key);
  const base = i >= 0 ? records[i]! : { id: makeId(), sourceId: key, answer: 'wetland' as WetlandAnswer };
  const next: WetlandRecord = { ...base };
  if (text) next.note = text;
  else delete next.note;
  return i >= 0 ? records.map((r, j) => (j === i ? next : r)) : [...records, next];
}

/** A wetland drawn by hand: checked as a wetland until answered otherwise. */
export function addDrawnWetland(records: readonly WetlandRecord[], geometry: Polygon, id = newWetlandId()): { records: WetlandRecord[]; key: string } {
  return { records: [...records, { id, sourceId: null, geometry, answer: 'wetland' }], key: id };
}

export const removeDrawnWetland = (records: readonly WetlandRecord[], key: string): WetlandRecord[] => records.filter((r) => !(r.sourceId === null && r.id === key));



export interface WetlandCounts {
  near: number;
  notChecked: number;
  breedingRecords: number;
  sightings: number;
  /** Unanswered wetlands that a recent breeding record suggests are breeding wetlands. */
  suggested?: number;
}

/** Records within 10 km of the AOI (the index box is the boundary's box plus 10 km; close enough for a headline). */
function distinctPoints(features: readonly RuleSourceFeature[]): number {
  const seen = new Set<string>();
  for (const f of features) {
    const c = f.g?.coordinates as number[] | undefined;
    if (Array.isArray(c)) seen.add(`${c[0]},${c[1]}`);
  }
  return seen.size;
}

export function countWetlands(view: Pick<WetlandView, 'effective' | 'reference'>): WetlandCounts {
  return {
    near: view.effective.length,
    notChecked: view.effective.filter((w) => !w.checked).length,
    breedingRecords: distinctPoints(view.reference.breeding),
    sightings: distinctPoints(view.reference.sightings),
    suggested: view.effective.filter((w) => w.suggested && !w.checked).length,
  };
}

const n = (v: number): string => v.toLocaleString('en-AU');
const plural = (v: number, one: string, many: string): string => `${n(v)} ${v === 1 ? one : many}`;

/** "12 wetlands within 10 km · 9 not checked yet · 2 Brolga breeding records within 10 km" (zero parts left out). */
export function wetlandHeadline(c: WetlandCounts): string {
  const within = withinWords(BROLGA_REACH_M);
  const parts = [plural(c.near, `wetland ${within}`, `wetlands ${within}`)];
  if (c.near > 0) parts.push(c.notChecked ? `${n(c.notChecked)} not checked yet` : 'all checked');
  if (c.breedingRecords) parts.push(`${plural(c.breedingRecords, 'Brolga breeding record', 'Brolga breeding records')} ${within}`);
  if (c.sightings) parts.push(`${plural(c.sightings, 'Brolga sighting', 'Brolga sightings')} ${within}`);
  if (c.suggested) parts.push(plural(c.suggested, 'suggested breeding wetland', 'suggested breeding wetlands'));
  return parts.join(' · ');
}

/** The four answers, in the order of the keys 1-4, with what each does. */
export function answerChoices(plainM: number): { answer: WetlandAnswer; key: string; label: string; m: number }[] {
  return [
    { answer: 'not-wetland', key: '1', label: 'Not a wetland', m: 0 },
    { answer: 'wetland', key: '2', label: 'Wetland, not Brolga habitat', m: plainM },
    { answer: 'possible-breeding', key: '3', label: 'Potential Brolga breeding wetland', m: Math.max(plainM, POSSIBLE_BREEDING_M) },
    { answer: 'breeding', key: '4', label: 'Brolga breeding wetland', m: Math.max(plainM, BREEDING_M) },
  ];
}

/** "no setback" for 0 m, else "300 m". */
export const answerDistance = (m: number): string => (m > 0 ? `${m.toLocaleString('en-AU')} m` : 'no setback');

export const ANSWER_WORDS: Record<WetlandAnswer, string> = {
  'not-wetland': 'Not a wetland',
  wetland: 'Wetland, not Brolga habitat',
  'possible-breeding': 'Potential Brolga breeding wetland',
  breeding: 'Brolga breeding wetland',
};

/** Rough metres from a point to a polygon ring set (0 inside), local flat projection (fine within a few km). */
function metresTo(lon: number, lat: number, rings: readonly number[][][]): number {
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
  const ky = 110_574;
  let inside = false;
  let best = Infinity;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!;
      const [xj, yj] = ring[j]!;
      if (yi! > lat !== yj! > lat && lon < ((xj! - xi!) * (lat - yi!)) / (yj! - yi!) + xi!) inside = !inside;
      const ax = (xj! - lon) * kx;
      const ay = (yj! - lat) * ky;
      const bx = (xi! - lon) * kx;
      const by = (yi! - lat) * ky;
      const dx = bx - ax;
      const dy = by - ay;
      const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  return inside ? 0 : best;
}

/** The wetland whose setback band holds a point (the nearest wetland within its own setback), or null. */
export function wetlandBandAt(effective: readonly EffectiveWetland[], lon: number, lat: number): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const w of effective) {
    if (w.answer === 'not-wetland' || w.setbackM <= 0) continue;
    const pad = w.setbackM / 90_000;
    if (lon < w.bbox[0] - pad * 1.4 || lon > w.bbox[2] + pad * 1.4 || lat < w.bbox[1] - pad || lat > w.bbox[3] + pad) continue;
    for (const part of w.parts) {
      const d = metresTo(lon, lat, part.coordinates as number[][][]);
      if (d <= w.setbackM && d < bestD) {
        bestD = d;
        best = w.key;
      }
    }
  }
  return best;
}
