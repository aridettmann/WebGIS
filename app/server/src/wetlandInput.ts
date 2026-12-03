// Checks what the browser sends when saving wetland answers and the wetland rules (docs/aoi-model.md,
// "Brolga & wetlands contract"). Problems are answered with 422 and the offending ids, in plain English.
import { checkDrawnGeometry } from '@webgis/geometry/drawing';
import { WETLAND_ANSWERS, type WetlandAnswer, type WetlandRecord } from '@webgis/geometry/wetlands';
import { ApiError, ID_PATTERN, badRequest } from './errors.ts';

type Json = Record<string, unknown>;

export const MAX_WETLANDS = 5000;
const MAX_NOTE = 1000;
const SOURCE_ID = /^\d{3,5}:\d{1,9}$/;
const VIC = { west: 140.8, east: 150.2, south: -39.3, north: -33.8 } as const;
/** The rules this section sets. */
export const WETLAND_RULE_KEYS = ['wetlands', 'brolgaGoldenPlains', 'brolgaWillatook'] as const;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const inVic = (p: unknown): boolean =>
  Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' && p[0] >= VIC.west && p[0] <= VIC.east && p[1] >= VIC.south && p[1] <= VIC.north;

/** A hand-drawn outline's problem, or null. */
function outlineProblem(g: unknown): string | null {
  if (!isObject(g) || g.type !== 'Polygon' || !Array.isArray(g.coordinates) || g.coordinates.length === 0) return 'a wetland drawn by hand needs one polygon';
  for (const ring of g.coordinates as unknown[]) {
    if (!Array.isArray(ring) || ring.length < 4) return 'each ring needs at least four points';
    const [first, last] = [ring[0] as unknown[], ring[ring.length - 1] as unknown[]];
    if (!Array.isArray(first) || !Array.isArray(last) || first[0] !== last[0] || first[1] !== last[1]) return 'each ring must end where it starts';
    if (!ring.every(inVic)) return 'a corner is not a longitude/latitude inside Victoria';
  }
  return checkDrawnGeometry(g as { type: string; coordinates: unknown });
}

/**
 * The full list of touched wetlands: unique ids and source ids; an answer from the four; a hand-drawn wetland
 * (no source id) has its outline; notes up to 1,000 characters. 422 `bad-wetlands` with the ids otherwise.
 */
export function checkWetlands(value: unknown): WetlandRecord[] {
  if (!Array.isArray(value)) throw badRequest('“wetlands” must be a list.');
  if (value.length > MAX_WETLANDS) throw badRequest(`At most ${MAX_WETLANDS.toLocaleString('en-AU')} wetlands can be saved.`);
  const bad: { id: string; why: string }[] = [];
  const ids = new Set<string>();
  const sources = new Set<string>();
  const out: WetlandRecord[] = [];
  value.forEach((raw, i) => {
    const id = isObject(raw) && typeof raw.id === 'string' ? raw.id : `#${i + 1}`;
    if (!isObject(raw)) return bad.push({ id, why: 'it is not an object' });
    if (typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) return bad.push({ id, why: 'its id must be lowercase letters, digits and dashes' });
    if (ids.has(raw.id)) return bad.push({ id, why: 'the id is used twice' });
    ids.add(raw.id);
    if (!(WETLAND_ANSWERS as readonly string[]).includes(raw.answer as string)) return bad.push({ id, why: `its answer must be one of ${WETLAND_ANSWERS.join(', ')}` });
    const sourceId = raw.sourceId ?? null;
    if (sourceId !== null) {
      if (typeof sourceId !== 'string' || !SOURCE_ID.test(sourceId)) return bad.push({ id, why: 'its wetland id is not valid' });
      if (sources.has(sourceId)) return bad.push({ id, why: `wetland ${sourceId} has two records` });
      if (raw.geometry !== undefined) return bad.push({ id, why: 'only a wetland drawn by hand has its own outline' });
      sources.add(sourceId);
    } else {
      const why = outlineProblem(raw.geometry);
      if (why) return bad.push({ id, why });
    }
    if (raw.note !== undefined && (typeof raw.note !== 'string' || raw.note.length > MAX_NOTE)) return bad.push({ id, why: `the note must be text of ${MAX_NOTE.toLocaleString('en-AU')} characters at most` });
    const rec: WetlandRecord = { id: raw.id, sourceId: sourceId as string | null, answer: raw.answer as WetlandAnswer };
    if (sourceId === null) rec.geometry = raw.geometry as WetlandRecord['geometry'];
    if (typeof raw.note === 'string' && raw.note) rec.note = raw.note;
    out.push(rec);
  });
  if (bad.length) {
    const shown = bad
      .slice(0, 5)
      .map((b) => `${b.id}: ${b.why}`)
      .join('; ');
    throw new ApiError(422, 'bad-wetlands', `Some wetlands could not be saved (${shown}${bad.length > 5 ? '; …' : ''}). Nothing was saved.`, undefined, {
      ids: bad.map((b) => b.id),
    });
  }
  return out;
}

export const wetlandContent = (w: WetlandRecord): string => JSON.stringify([w.id, w.sourceId, w.geometry ?? null, w.answer, w.note ?? '']);
