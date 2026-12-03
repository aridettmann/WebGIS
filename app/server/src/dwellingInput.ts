// Checks what the browser sends when saving dwellings and setbacks (docs/aoi-model.md, "Dwellings contract" as
// changed by the section rethink: house / not a house, and per-house exceptions). Problems are answered with 422
// and the ids of the offending records, in plain English.
import {
  DWELLING_CLASSES,
  EXCEPTION_REASONS,
  EXCEPTION_USES,
  MAX_SETBACK_M,
  normaliseDwellings,
  type DwellingClass,
  type DwellingException,
  type DwellingRecord,
  type Setbacks,
} from '@webgis/geometry/dwellings';
import { ApiError, ID_PATTERN, badRequest } from './errors.ts';

type Json = Record<string, unknown>;

export const MAX_DWELLINGS = 20_000;
const MAX_NOTE = 1000;
const CANDIDATE_ID = /^[A-Za-z0-9_.:-]{1,40}$/;
/** Victoria's extent (lon/lat), with a small margin. */
const VIC = { west: 140.8, east: 150.2, south: -39.3, north: -33.8 } as const;
const CLASSES = new Set<string>(DWELLING_CLASSES);

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const setbackOk = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_SETBACK_M;
const noteOk = (v: unknown): boolean => v === undefined || (typeof v === 'string' && v.length <= MAX_NOTE);

function exceptionProblem(e: unknown): string | null {
  if (!isObject(e)) return 'its different setback is not readable';
  if (!(EXCEPTION_USES as readonly string[]).includes(e.use as string)) return `its different setback must use ${EXCEPTION_USES.join(', ')}`;
  if (e.use === 'own' && !setbackOk(e.m)) return `its own distance must be 0 to ${MAX_SETBACK_M.toLocaleString('en-AU')} m`;
  if (e.use !== 'own' && e.m !== undefined) return 'only its own distance has metres';
  if (!(EXCEPTION_REASONS as readonly string[]).includes(e.reason as string)) return `its reason must be one of ${EXCEPTION_REASONS.join(', ')}`;
  if (!noteOk(e.note)) return `the note must be text of ${MAX_NOTE.toLocaleString('en-AU')} characters at most`;
  return null;
}

/** One record's problem, or null. */
function recordProblem(r: Json): string | null {
  if (r.candidateId !== null && (typeof r.candidateId !== 'string' || !CANDIDATE_ID.test(r.candidateId))) return 'its candidate id is not valid';
  for (const k of ['lon', 'lat'] as const) if (typeof r[k] !== 'number' || !Number.isFinite(r[k])) return 'its position is not a pair of numbers';
  const lon = r.lon as number;
  const lat = r.lat as number;
  if (lon < VIC.west || lon > VIC.east || lat < VIC.south || lat > VIC.north) return 'it lies outside Victoria';
  if (typeof r.class !== 'string' || !CLASSES.has(r.class)) return `its class must be one of ${DWELLING_CLASSES.join(', ')}`;
  if (r.exception !== undefined && r.exception !== null) {
    if (r.class === 'nothing') return '“nothing there” cannot have a setback';
    const why = exceptionProblem(r.exception);
    if (why) return why;
  }
  if (!noteOk(r.note)) return `the note must be text of ${MAX_NOTE.toLocaleString('en-AU')} characters at most`;
  return null;
}

/**
 * Validates the full list of touched records (current form only). Returns clean records (only contract fields;
 * `by`/`at` are set by the server). Unique ids and unique candidate ids. 422 `bad-dwellings` with `ids` otherwise.
 */
export function checkDwellings(value: unknown): DwellingRecord[] {
  if (!Array.isArray(value)) throw badRequest('“dwellings” must be a list.');
  if (value.length > MAX_DWELLINGS) throw badRequest(`At most ${MAX_DWELLINGS.toLocaleString('en-AU')} dwelling records can be saved.`);
  const bad: { id: string; why: string }[] = [];
  const ids = new Set<string>();
  const candidates = new Set<string>();
  const out: DwellingRecord[] = [];
  value.forEach((raw, i) => {
    const id = isObject(raw) && typeof raw.id === 'string' ? raw.id : `#${i + 1}`;
    if (!isObject(raw)) return bad.push({ id, why: 'it is not an object' });
    if (typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) return bad.push({ id, why: 'its id must be lowercase letters, digits and dashes' });
    if (ids.has(raw.id)) return bad.push({ id, why: 'the id is used twice' });
    ids.add(raw.id);
    const r: Json = { ...raw, candidateId: raw.candidateId ?? null };
    const why = recordProblem(r);
    if (why) return bad.push({ id, why });
    if (typeof r.candidateId === 'string') {
      if (candidates.has(r.candidateId)) return bad.push({ id, why: `candidate ${r.candidateId} has two records` });
      candidates.add(r.candidateId);
    }
    const record: DwellingRecord = {
      id: raw.id,
      candidateId: r.candidateId as string | null,
      lon: r.lon as number,
      lat: r.lat as number,
      class: r.class as DwellingClass,
    };
    if (isObject(r.exception)) {
      const e = r.exception;
      const exception: DwellingException = { use: e.use as DwellingException['use'], reason: e.reason as DwellingException['reason'], note: typeof e.note === 'string' ? e.note : '' };
      if (e.use === 'own') exception.m = e.m as number;
      record.exception = exception;
    }
    if (typeof r.note === 'string' && r.note !== '') record.note = r.note;
    out.push(record);
  });
  if (bad.length) {
    const shown = bad
      .slice(0, 5)
      .map((b) => `${b.id}: ${b.why}`)
      .join('; ');
    throw new ApiError(422, 'bad-dwellings', `Some dwellings could not be saved (${shown}${bad.length > 5 ? '; …' : ''}). Nothing was saved.`, undefined, {
      ids: bad.map((b) => b.id),
    });
  }
  return out;
}

/** Inside and nearby setbacks, each 0 to 20,000 m. 422 `bad-setbacks` otherwise. */
export function checkSetbacks(value: unknown): Setbacks {
  const wrong: string[] = [];
  if (!isObject(value)) wrong.push('setbacks');
  else for (const k of ['internalM', 'externalM'] as const) if (!setbackOk(value[k])) wrong.push(k);
  if (wrong.length) {
    throw new ApiError(422, 'bad-setbacks', `Setbacks must be numbers of metres from 0 to ${MAX_SETBACK_M.toLocaleString('en-AU')} (${wrong.join(', ')}). Nothing was saved.`, undefined, {
      ids: wrong,
    });
  }
  const v = value as Json;
  return { internalM: v.internalM as number, externalM: v.externalM as number };
}

/** A record without who/when, for "did this change?". */
const content = (r: DwellingRecord): string => {
  const e = r.exception;
  return JSON.stringify([r.id, r.candidateId ?? null, r.lon, r.lat, r.class, e ? [e.use, e.m ?? null, e.reason, e.note] : null, r.note ?? '']);
};

/**
 * Stamps changed or new records with the signed-in name and now; unchanged ones keep their earlier stamp. The
 * base list may be in an older form: it is read with the shared `normaliseDwellings` first.
 */
export function stampDwellings(records: DwellingRecord[], base: unknown, user: string, at: string): DwellingRecord[] {
  const before = new Map(normaliseDwellings(base).map((r) => [r.id, r]));
  return records.map((r) => {
    const old = before.get(r.id);
    if (old && content(old) === content(r) && typeof old.by === 'string' && typeof old.at === 'string') {
      return { ...r, by: old.by, at: old.at };
    }
    return { ...r, by: user, at };
  });
}
