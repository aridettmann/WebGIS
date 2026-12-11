// Checks what the browser sends when saving turbines, keep-out areas and the turbine / wind / land rule settings
// (docs/aoi-model.md, "Turbines and available land contract"). Problems are answered with 422, the offending ids or
// field names, and a plain-English message.
import { inAppArea } from './area.ts';
import { checkDrawnGeometry } from '@webgis/geometry/drawing';
import { EXISTING_SIZE_DEFAULTS, EXISTING_SIZE_RANGES, LAND_RULE_KEYS, MAX_CATEGORY_CHARS, MAX_RULE_CATEGORIES, MAX_RULE_M, RULE_INFO, TERRAIN_DEFAULTS, TERRAIN_RANGES, isCategoryRule, normaliseRules, snapD, type LandRuleKey, type RuleSettings } from '@webgis/geometry/rules';
import { normaliseRose } from '@webgis/geometry/wind';
import { LAYOUT_ID, MAX_LAYOUTS, MAX_LAYOUT_NAME, cleanLayoutName, type StoredLayoutEntry, type StoredLayouts } from '@webgis/geometry/turbineLayouts';
import {
  MAX_KEEP_OUTS,
  MAX_TURBINES,
  TURBINE_LIMITS,
  WIND_SOURCES,
  type KeepOut,
  type StoredTurbine,
  type TurbineModel,
  type WindSetting,
} from '@webgis/geometry/turbines';
import { ApiError, ID_PATTERN, badRequest } from './errors.ts';

type Json = Record<string, unknown>;

const TURBINE_ID = /^[A-Za-z0-9_-]{1,20}$/;
const MAX_NOTE = 1000;
/** Victoria's extent (lon/lat), with a small margin (the same box as dwellings). */

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const inVic = (lon: unknown, lat: unknown): boolean =>
  typeof lon === 'number' && typeof lat === 'number' && Number.isFinite(lon) && Number.isFinite(lat) && inAppArea(lon, lat);
const within = (v: unknown, [lo, hi]: readonly [number, number]): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const okCategories = (v: unknown): boolean =>
  Array.isArray(v) && v.length <= MAX_RULE_CATEGORIES && v.every((c) => typeof c === 'string' && c.length > 0 && c.length <= MAX_CATEGORY_CHARS);

function refuse(code: string, what: string, bad: { id: string; why: string }[]): never {
  const shown = bad
    .slice(0, 5)
    .map((b) => `${b.id}: ${b.why}`)
    .join('; ');
  throw new ApiError(422, code, `Some ${what} could not be saved (${shown}${bad.length > 5 ? '; …' : ''}). Nothing was saved.`, undefined, {
    ids: bad.map((b) => b.id),
  });
}

/** Reads a list of turbines; list-level faults throw 400, entry faults are returned with their ids. */
function readTurbineList(value: unknown): { out: StoredTurbine[]; bad: { id: string; why: string }[] } {
  if (!Array.isArray(value)) throw badRequest('“turbines” must be a list.');
  if (value.length > MAX_TURBINES) throw badRequest(`At most ${MAX_TURBINES.toLocaleString('en-AU')} turbines can be saved.`);
  const bad: { id: string; why: string }[] = [];
  const ids = new Set<string>();
  const out: StoredTurbine[] = [];
  value.forEach((raw, i) => {
    const id = isObject(raw) && typeof raw.id === 'string' ? raw.id : `#${i + 1}`;
    if (!isObject(raw)) return bad.push({ id, why: 'it is not an object' });
    if (typeof raw.id !== 'string' || !TURBINE_ID.test(raw.id)) return bad.push({ id, why: 'its id must be 1 to 20 letters, digits, dashes or underscores' });
    if (ids.has(raw.id)) return bad.push({ id, why: 'the id is used twice' });
    ids.add(raw.id);
    if (!inVic(raw.lon, raw.lat)) return bad.push({ id, why: 'its position is not a longitude/latitude inside Victoria' });
    if (raw.kept !== undefined && typeof raw.kept !== 'boolean') return bad.push({ id, why: '“kept” must be true or false' });
    out.push({ id: raw.id, lon: raw.lon as number, lat: raw.lat as number, kept: raw.kept === true });
  });
  return { out, bad };
}

/** The full list of turbines (current form). Unique ids; positions inside Victoria. 422 `bad-turbines` otherwise. */
export function checkTurbines(value: unknown): StoredTurbine[] {
  const { out, bad } = readTurbineList(value);
  if (bad.length) refuse('bad-turbines', 'turbines', bad);
  return out;
}

/** The full list of keep-out areas: one simple polygon each (as drawn areas are checked). 422 `bad-keep-outs`. */
export function checkKeepOuts(value: unknown): KeepOut[] {
  if (!Array.isArray(value)) throw badRequest('“keepOuts” must be a list.');
  if (value.length > MAX_KEEP_OUTS) throw badRequest(`At most ${MAX_KEEP_OUTS} keep-out areas can be saved.`);
  const bad: { id: string; why: string }[] = [];
  const ids = new Set<string>();
  const out: KeepOut[] = [];
  value.forEach((raw, i) => {
    const id = isObject(raw) && typeof raw.id === 'string' ? raw.id : `#${i + 1}`;
    if (!isObject(raw)) return bad.push({ id, why: 'it is not an object' });
    if (typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) return bad.push({ id, why: 'its id must be lowercase letters, digits and dashes' });
    if (ids.has(raw.id)) return bad.push({ id, why: 'the id is used twice' });
    ids.add(raw.id);
    const g = raw.geometry;
    if (!isObject(g) || g.type !== 'Polygon' || !Array.isArray(g.coordinates)) return bad.push({ id, why: 'it must be one polygon' });
    if (g.coordinates.length === 0) return bad.push({ id, why: 'it has no outline' });
    for (const ring of g.coordinates as unknown[]) {
      if (!Array.isArray(ring) || ring.length < 4) return bad.push({ id, why: 'each ring needs at least four points' });
      const [first, last] = [ring[0] as unknown[], ring[ring.length - 1] as unknown[]];
      if (!Array.isArray(first) || !Array.isArray(last) || first[0] !== last[0] || first[1] !== last[1]) return bad.push({ id, why: 'each ring must end where it starts' });
      if (ring.some((p) => !Array.isArray(p) || !inVic(p[0], p[1]))) return bad.push({ id, why: 'a corner is not a longitude/latitude inside Victoria' });
    }
    const problem = checkDrawnGeometry(g as { type: string; coordinates: unknown });
    if (problem) return bad.push({ id, why: problem });
    if (raw.note !== undefined && (typeof raw.note !== 'string' || raw.note.length > MAX_NOTE)) return bad.push({ id, why: `the note must be text of ${MAX_NOTE.toLocaleString('en-AU')} characters at most` });
    out.push({ id: raw.id, geometry: g as unknown as KeepOut['geometry'], note: typeof raw.note === 'string' ? raw.note : '' });
  });
  if (bad.length) refuse('bad-keep-outs', 'keep-out areas', bad);
  return out;
}

/** A turbine model (`settings.turbine`, or a layout's `turbine`); the wrong field names are added to `wrong` (prefixed). */
function checkModel(t: unknown, prefix: string, wrong: string[]): TurbineModel | null {
  if (!isObject(t)) {
    wrong.push(prefix);
    return null;
  }
  const before = wrong.length;
  if (typeof t.model !== 'string' || !t.model.trim() || t.model.length > 80) wrong.push(`${prefix}.model`);
  for (const k of ['ratingMw', 'rotorM', 'hubM', 'minM'] as const) if (!within(t[k], TURBINE_LIMITS[k])) wrong.push(`${prefix}.${k}`);
  if (t.guideSpacing !== undefined && typeof t.guideSpacing !== 'boolean') wrong.push(`${prefix}.guideSpacing`);
  let spacing: TurbineModel['spacing'] = null;
  if (t.spacing !== null && t.spacing !== undefined) {
    const s = t.spacing;
    if (!isObject(s) || !within(s.alongM, TURBINE_LIMITS.spacingM) || !within(s.acrossM, TURBINE_LIMITS.spacingM)) wrong.push(`${prefix}.spacing`);
    else if ((s.acrossM as number) < (t.minM as number) || (s.alongM as number) < (s.acrossM as number)) wrong.push(`${prefix}.spacing (across at least the minimum, along at least across)`);
    else spacing = { alongM: s.alongM as number, acrossM: s.acrossM as number };
  }
  if (wrong.length > before) return null;
  return { model: (t.model as string).trim(), ratingMw: t.ratingMw as number, rotorM: t.rotorM as number, hubM: t.hubM as number, spacing, minM: t.minM as number, ...(t.guideSpacing === true ? { guideSpacing: true as const } : {}) };
}

export interface CheckedTurbineSettings {
  turbine?: TurbineModel;
  wind?: WindSetting;
  /** Sent rules laid over the base version's (normalised), so always complete. */
  rules?: RuleSettings;
}

/**
 * `settings: { turbine?, wind?, rules? }` from a turbine save. Each part sent must be complete and valid (rules may
 * name only the rules that change). 422 `bad-settings` with the field names otherwise.
 */
export function checkTurbineSettings(value: unknown, baseRules: unknown): CheckedTurbineSettings {
  if (value === undefined || value === null) return {};
  if (!isObject(value)) throw badRequest('“settings” must be an object.');
  const wrong: string[] = [];
  const out: CheckedTurbineSettings = {};
  for (const key of Object.keys(value)) if (!['turbine', 'wind', 'rules'].includes(key)) wrong.push(key);
  if (value.turbine !== undefined) {
    const model = checkModel(value.turbine, 'turbine', wrong);
    if (model) out.turbine = model;
  }
  if (value.wind !== undefined) {
    const w = value.wind;
    if (!isObject(w) || !within(w.fromDeg, [0, 360]) || !(WIND_SOURCES as readonly string[]).includes(w.source as string)) wrong.push('wind');
    else if (w.rose !== undefined && w.rose !== null && !normaliseRose(w.rose)) wrong.push('wind.rose');
    else {
      out.wind = { fromDeg: (w.fromDeg as number) % 360, source: w.source as WindSetting['source'] };
      const rose = w.rose ? normaliseRose(w.rose) : null;
      if (rose) out.wind.rose = rose;
    }
  }
  if (value.rules !== undefined) {
    const r = value.rules;
    if (!isObject(r)) wrong.push('rules');
    else {
      const rules = normaliseRules(baseRules);
      for (const [key, setting] of Object.entries(r)) {
        if (!(LAND_RULE_KEYS as readonly string[]).includes(key)) {
          wrong.push(`rules.${key}`);
          continue;
        }
        const info = RULE_INFO[key as LandRuleKey];
        if (!isObject(setting) || typeof setting.on !== 'boolean') wrong.push(`rules.${key}`);
        else if (info.hasDistance && !within(setting.m, [0, MAX_RULE_M])) wrong.push(`rules.${key}.m`);
        else if (!info.hasDistance && setting.m !== undefined) wrong.push(`rules.${key}.m`);
        else if (setting.categories !== undefined && (!isCategoryRule(key) || !okCategories(setting.categories))) wrong.push(`rules.${key}.categories`);
        else if (key !== 'terrain' && (setting.slopePct !== undefined || setting.valleyM !== undefined)) wrong.push(`rules.${key}`);
        else if (key === 'terrain' && setting.slopePct !== undefined && !within(setting.slopePct, TERRAIN_RANGES.slopePct)) wrong.push('rules.terrain.slopePct');
        else if (key === 'terrain' && setting.valleyM !== undefined && !within(setting.valleyM, TERRAIN_RANGES.valleyM)) wrong.push('rules.terrain.valleyM');
        else if (key !== 'existingTurbines' && (setting.alongD !== undefined || setting.acrossD !== undefined || setting.building !== undefined)) wrong.push(`rules.${key}`);
        else if (key === 'existingTurbines' && setting.alongD !== undefined && !within(setting.alongD, EXISTING_SIZE_RANGES.alongD)) wrong.push('rules.existingTurbines.alongD');
        else if (key === 'existingTurbines' && setting.acrossD !== undefined && !within(setting.acrossD, EXISTING_SIZE_RANGES.acrossD)) wrong.push('rules.existingTurbines.acrossD');
        else if (key === 'existingTurbines' && setting.building !== undefined && typeof setting.building !== 'boolean') wrong.push('rules.existingTurbines.building');
        else {
          rules[key as LandRuleKey] = info.hasDistance ? { on: setting.on, m: setting.m as number } : { on: setting.on };
          if (Array.isArray(setting.categories)) rules[key as LandRuleKey].categories = [...new Set(setting.categories as string[])];
          if (key === 'terrain') {
            rules.terrain.slopePct = (setting.slopePct as number | undefined) ?? TERRAIN_DEFAULTS.slopePct;
            rules.terrain.valleyM = (setting.valleyM as number | undefined) ?? TERRAIN_DEFAULTS.valleyM;
          }
          if (key === 'existingTurbines') {
            // Ellipse size in rotor diameters (to the nearest 0.5) and whether turbines being built count.
            rules.existingTurbines.alongD = setting.alongD !== undefined ? snapD(setting.alongD as number) : EXISTING_SIZE_DEFAULTS.alongD;
            rules.existingTurbines.acrossD = setting.acrossD !== undefined ? snapD(setting.acrossD as number) : EXISTING_SIZE_DEFAULTS.acrossD;
            rules.existingTurbines.building = (setting.building as boolean | undefined) ?? EXISTING_SIZE_DEFAULTS.building;
          }
        }
      }
      out.rules = rules;
    }
  }
  if (wrong.length) {
    throw new ApiError(422, 'bad-settings', `These settings could not be saved: ${wrong.join(', ')}. Nothing was saved.`, undefined, { ids: wrong });
  }
  return out;
}

/** Stamps new or changed entries with the signed-in name and now; unchanged ones keep their earlier stamp. */
export function stampEntries<T extends { id: string; by?: string; at?: string }>(items: T[], base: unknown, content: (item: T) => string, read: (raw: unknown) => T[], user: string, at: string): T[] {
  const before = new Map(read(base).map((x) => [x.id, x]));
  return items.map((item) => {
    const old = before.get(item.id);
    if (old && content(old) === content(item) && typeof old.by === 'string' && typeof old.at === 'string') return { ...item, by: old.by, at: old.at };
    return { ...item, by: user, at };
  });
}

export const turbineContent = (t: StoredTurbine): string => JSON.stringify([t.id, t.lon, t.lat, t.kept]);
export const keepOutContent = (k: KeepOut): string => JSON.stringify([k.id, k.geometry, k.note]);

/**
 * `layouts` of a turbine save (named turbine layouts, owner 30 Nov 2026): `{ active, list: [{ id, name, turbines?,
 * turbine? }] }`, 1 to 12 layouts, ids lowercase letters, digits and dashes, names 1-40 characters and different from
 * each other (ignoring case). The active entry's turbines and model are the save's own `turbines` and
 * `settings.turbine`, so only its id and name are kept; every other entry needs its turbines (checked as above) and
 * a complete turbine model. 422 `bad-layouts` with the offending ids otherwise.
 */
export function checkLayouts(value: unknown): StoredLayouts {
  if (!isObject(value) || typeof value.active !== 'string' || !Array.isArray(value.list)) throw badRequest('“layouts” must be { active, list }.');
  if (value.list.length < 1 || value.list.length > MAX_LAYOUTS) throw badRequest(`Between 1 and ${MAX_LAYOUTS} turbine layouts can be saved.`);
  const active = value.active;
  const bad: { id: string; why: string }[] = [];
  const ids = new Set<string>();
  const names: string[] = [];
  const list: StoredLayoutEntry[] = [];
  value.list.forEach((raw, i) => {
    const id = isObject(raw) && typeof raw.id === 'string' ? raw.id : `#${i + 1}`;
    if (!isObject(raw)) return bad.push({ id, why: 'it is not an object' });
    if (typeof raw.id !== 'string' || !LAYOUT_ID.test(raw.id)) return bad.push({ id, why: 'its id must be lowercase letters, digits and dashes (at most 40)' });
    if (ids.has(raw.id)) return bad.push({ id, why: 'the id is used twice' });
    ids.add(raw.id);
    const name = cleanLayoutName(raw.name);
    if (!name || (raw.name as string).trim().length > MAX_LAYOUT_NAME) return bad.push({ id, why: `its name must be 1 to ${MAX_LAYOUT_NAME} characters` });
    if (names.some((n) => n.toLocaleLowerCase('en-AU') === name.toLocaleLowerCase('en-AU'))) return bad.push({ id, why: `the name “${name}” is used twice` });
    names.push(name);
    if (raw.id === active) return list.push({ id: raw.id, name });
    let turbines: StoredTurbine[];
    try {
      const read = readTurbineList(raw.turbines);
      if (read.bad.length) return bad.push({ id, why: `turbine ${read.bad[0]!.id}: ${read.bad[0]!.why}` });
      turbines = read.out;
    } catch (error) {
      return bad.push({ id, why: (error as Error).message });
    }
    const wrong: string[] = [];
    const turbine = checkModel(raw.turbine, 'turbine', wrong);
    if (!turbine) return bad.push({ id, why: `its turbine model (${wrong.join(', ')})` });
    list.push({ id: raw.id, name, turbines, turbine });
  });
  if (!ids.has(active)) bad.push({ id: active, why: 'the active layout is not in the list' });
  if (bad.length) refuse('bad-layouts', 'turbine layouts', bad);
  return { active, list };
}
