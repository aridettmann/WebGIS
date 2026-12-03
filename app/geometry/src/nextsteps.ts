// Next steps (docs/spec/05-section-rethink.md "Next steps (with notes)", spec 04 feature 17): the AOI's notes box
// and the owner's checklist, stored in each version file as `notes` and `nextSteps`. Readers keep only what is
// valid; nothing here knows about the screens. Preliminary prospecting information only.

export interface NextStep {
  id: string;
  text: string;
  detail: string;
  done: boolean;
  by?: string;
  at?: string;
}

export const MAX_NOTES = 50_000;
export const MAX_STEPS = 300;
export const MAX_STEP_TEXT = 300;
export const MAX_STEP_DETAIL = 5000;
export const STEP_ID = /^ns-[a-z0-9]{4,24}$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The checklist in its stored form: valid ids, no repeats, text trimmed, at most MAX_STEPS. */
export function normaliseNextSteps(raw: unknown): NextStep[] {
  if (!Array.isArray(raw)) return [];
  const out: NextStep[] = [];
  const seen = new Set<string>();
  for (const v of raw) {
    if (!isObj(v) || typeof v.id !== 'string' || !STEP_ID.test(v.id) || seen.has(v.id)) continue;
    const text = String(v.text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_STEP_TEXT);
    if (!text) continue;
    seen.add(v.id);
    const step: NextStep = { id: v.id, text, detail: String(v.detail ?? '').slice(0, MAX_STEP_DETAIL), done: v.done === true };
    if (typeof v.by === 'string') step.by = v.by;
    if (typeof v.at === 'string') step.at = v.at;
    out.push(step);
    if (out.length >= MAX_STEPS) break;
  }
  return out;
}

export const normaliseNotes = (raw: unknown): string => (typeof raw === 'string' ? raw.slice(0, MAX_NOTES) : '');


/** "Still open in this AOI": one line per thing left to do, with its count and the section that does it. */
export interface OpenItem {
  key: string;
  text: string;
  section: string;
}

export interface OpenCounts {
  housesUnchecked?: number;
  wetlandsUnchecked?: number;
  breedingToConfirm?: number;
  turbineProblems?: number;
  noTurbinesButLand?: boolean;
  windDefault?: boolean;
  titlesToGet?: number;
  ownerUnknown?: number;
  ownersNoContact?: number;
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-AU')} ${n === 1 ? one : many}`;

/** The lines to show (zero counts and unknowns left out), in the order the sections come. */
export function openItems(c: OpenCounts): OpenItem[] {
  const out: OpenItem[] = [];
  if (c.housesUnchecked) out.push({ key: 'houses', text: `${plural(c.housesUnchecked, 'house')} not checked yet`, section: 'dwellings' });
  if (c.wetlandsUnchecked) out.push({ key: 'wetlands', text: `${plural(c.wetlandsUnchecked, 'wetland')} not checked yet`, section: 'wetlands' });
  if (c.breedingToConfirm) out.push({ key: 'breeding', text: `${plural(c.breedingToConfirm, 'suggested breeding wetland')} to confirm`, section: 'wetlands' });
  if (c.windDefault) out.push({ key: 'wind', text: 'Wind direction is still the default', section: 'wind' });
  if (c.noTurbinesButLand) out.push({ key: 'no-turbines', text: 'No turbines yet (there is free land)', section: 'turbines' });
  if (c.turbineProblems) out.push({ key: 'turbine-problems', text: `${plural(c.turbineProblems, 'turbine problem')}`, section: 'turbines' });
  if (c.titlesToGet) out.push({ key: 'titles', text: `${plural(c.titlesToGet, 'title')} to get`, section: 'landowners' });
  if (c.ownerUnknown) out.push({ key: 'owners', text: `${plural(c.ownerUnknown, 'property', 'properties')} with the owner unknown`, section: 'landowners' });
  if (c.ownersNoContact) out.push({ key: 'contacts', text: `${plural(c.ownersNoContact, 'owner')} with no contact recorded`, section: 'landowners' });
  return out;
}
