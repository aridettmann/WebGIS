// Pure turbine rules for the browser (section rethink, docs/spec/05-section-rethink.md "Turbines"): the working copy
// the store keeps, the headline numbers, the rules roll-up, and what each edit does to the turbines, keep-out areas
// and settings. No store, no map, no fetch. Preliminary prospecting information only.
import { ruleDataHere } from '../state/states';
import type { EffectiveDwelling } from '@webgis/geometry/dwellings';
import type { DwellingCircle, LandInput, RuleSourceFeature } from '@webgis/geometry/land';
import { CATEGORY_RULE_KEYS, EXISTING_SIZE_RANGES, LAND_RULE_KEYS, RULE_INFO, TERRAIN_DEFAULTS, existingSize, isCategoryRule, snapD, metres, ruleKeepsOut, type IndexedRuleKey, type LandRuleKey, type RuleInfo, type RuleSettings } from '@webgis/geometry/rules';
import {
  capacityMw,
  nextTurbineIds,
  normaliseKeepOuts,
  normaliseTurbineSettings,
  normaliseTurbines,
  type KeepOut,
  type Polygon,
  type StoredTurbine,
  type TurbineModel,
  type TurbineProblem,
  type TurbineSettings,
  type WindSetting,
} from '@webgis/geometry/turbines';
import { readLayouts, storeLayouts, type TurbineLayouts } from '@webgis/geometry/turbineLayouts';
import type { LandSummary } from './turbineProtocol';
import type { ExistingTurbines } from './existingTurbines';
import type { ProjectView } from './shownLayout';

export interface LandState {
  /** loading: rule shapes still arriving; updating: being worked out; unavailable: no index / no worker. */
  status: 'loading' | 'updating' | 'ready' | 'unavailable' | 'error';
  message: string | null;
  /** The last result (kept while a newer one is worked out, so the map does not flicker). */
  summary: LandSummary | null;
}

/** The open AOI's turbines: a working copy saved in the background. */
export interface TurbineView {
  aoiId: string;
  variationId: string;
  /** Version the working copy was loaded from or last saved as (sent as `basedOn`). */
  basedOn: number;
  settings: TurbineSettings;
  turbines: StoredTurbine[];
  keepOuts: KeepOut[];
  /**
   * The variation's named layouts (owner, 30 Nov 2026) and which is active. The active layout's turbines and model
   * are `turbines` and `settings.turbine` above (its entry here may be out of date: read it with `currentLayouts`).
   */
  layouts: TurbineLayouts;
  /** As saved in `basedOn` (rolled back to on a failed save). */
  saved: { settings: TurbineSettings; turbines: StoredTurbine[]; keepOuts: KeepOut[]; layouts: TurbineLayouts };
  land: LandState;
  problems: TurbineProblem[];
  /** Generation running: how far, in words. */
  generation: { fraction: number; message: string } | null;
  saving: boolean;
  dirty: boolean;
  /** Label of the next save ("Generate layout", "Edit turbines", "Land rules", "Turbine model"). */
  pendingLabel: string | null;
  /** Shown after a failed save (the change was undone), a conflict, or a failed generation. */
  message: string | null;
  undoCount: number;
  /** Operating and being-built turbines near the AOI (existingTurbineLoader.ts): drawn with the ellipses, and the "Existing turbines' spacing" rule. */
  existing?: ExistingTurbines;
  /** The real ACCIONA project this AOI is linked to, with its read-only RenewMap layout (shownLayout.ts); never saved. */
  project?: ProjectView;
}

export interface VersionLike {
  version: number;
  settings?: unknown;
  turbines?: unknown;
  keepOuts?: unknown;
  turbineLayouts?: unknown;
}

/** A fresh working copy for a version. */
export function viewFromVersion(aoiId: string, variationId: string, version: VersionLike, previous: TurbineView | null = null): TurbineView {
  // In a state without Victoria's rule data (Queensland) the Victoria-only rules are off (@webgis/geometry/rules),
  // except those the state has its own data for.
  const settings = normaliseTurbineSettings(version.settings, ruleDataHere());
  const turbines = normaliseTurbines(version.turbines);
  const keepOuts = normaliseKeepOuts(version.keepOuts);
  const layouts = readLayouts(version);
  const keep = previous && previous.aoiId === aoiId && previous.variationId === variationId ? previous : null;
  return {
    aoiId,
    variationId,
    basedOn: version.version,
    settings,
    turbines,
    keepOuts,
    layouts,
    saved: { settings, turbines, keepOuts, layouts },
    land: keep?.land ?? { status: 'loading', message: null, summary: null },
    problems: [],
    generation: null,
    saving: false,
    dirty: false,
    pendingLabel: null,
    message: keep?.message ?? null,
    undoCount: keep?.undoCount ?? 0,
    ...(keep?.existing ? { existing: keep.existing } : {}),
    ...(keep?.project ? { project: keep.project } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// What the panel shows.
// ---------------------------------------------------------------------------------------------
export interface Headline {
  turbines: number;
  mw: number;
  /** Turbines with at least one problem. */
  problems: number;
  /** "42 turbines · 260 MW · 3 problems". */
  text: string;
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-AU')} ${n === 1 ? one : many}`;

export function headline(view: Pick<TurbineView, 'turbines' | 'problems' | 'settings'>): Headline {
  const n = view.turbines.length;
  const mw = capacityMw(n, view.settings.turbine);
  const problems = problemTurbines(view.problems).size;
  // Whole megawatts once the total is large ("1,156 MW"); one decimal for small totals ("13.6 MW").
  const mwText = `${mw.toLocaleString('en-AU', { maximumFractionDigits: mw >= 100 ? 0 : 1 })} MW`;
  return { turbines: n, mw, problems, text: `${plural(n, 'turbine')} · ${mwText} · ${plural(problems, 'problem')}` };
}

/** "Turbine: 6.2 MW · 162 m rotor · 150 m hub". */
export const machineLine = (m: TurbineModel): string => `Turbine: ${m.ratingMw.toLocaleString('en-AU')} MW · ${metres(m.rotorM)} rotor · ${metres(m.hubM)} hub`;

/** Problems by turbine id, in the order found. */
export function problemTurbines(problems: readonly TurbineProblem[]): Map<string, TurbineProblem[]> {
  const out = new Map<string, TurbineProblem[]>();
  for (const p of problems) out.set(p.turbineId, [...(out.get(p.turbineId) ?? []), p]);
  return out;
}

export interface RollUpRow {
  key: LandRuleKey;
  /** "Transmission lines". */
  name: string;
  /** "Within 300 m of a transmission line". */
  label: string;
  on: boolean;
  /** Land of the AOI it takes, ha (null while off or still being worked out). */
  excludedHa: number | null;
  /** Where it is set (spec 05 rule 7). */
  section: RuleInfo['section'];
  /** Its shapes are still loading. */
  loading: boolean;
}

/**
 * "What limits the land": every rule that is on, and every rule that is off but has shapes within the AOI's reach
 * (so the published Brolga areas appear only where they matter). Roll-up order.
 */
/** The constraints that take land here, most first, for "Show available land constraints". */
export const landLimits = (tv: TurbineView): { key: LandRuleKey; name: string; ha: number }[] =>
  rollUp(tv)
    .filter((r) => r.on && (r.excludedHa ?? 0) > 0)
    .map((r) => ({ key: r.key, name: r.name, ha: r.excludedHa! }))
    .sort((a, b) => b.ha - a.ha);

/** `listOff`: rules listed even while off, so they can be switched on there (a state's own rules, Queensland). */
export function rollUp(view: Pick<TurbineView, 'settings' | 'land'>, listOff: readonly string[] = []): RollUpRow[] {
  const states = new Map((view.land.summary?.rules ?? []).map((r) => [r.key, r]));
  const out: RollUpRow[] = [];
  for (const key of LAND_RULE_KEYS) {
    const setting = view.settings.rules[key];
    const state = states.get(key);
    if (!setting.on && !state?.present && !listOff.includes(key)) continue;
    const info = RULE_INFO[key];
    // Always-on rules (Brolga flocking areas), and existing turbines' spacing (on by default), are listed only where
    // they reach the AOI.
    if ((info.always || key === 'existingTurbines') && !state?.present) continue;
    out.push({
      key,
      name: info.name,
      label: state?.label ?? info.name,
      on: setting.on,
      excludedHa: setting.on ? (state?.excludedHa ?? null) : null,
      section: info.section,
      loading: setting.on && (view.land.summary?.waitingFor.includes(key) ?? true),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Land input.
// ---------------------------------------------------------------------------------------------
/** House setback circles from the Dwellings rules (only houses with a circle). */
export const circlesOf = (effective: readonly EffectiveDwelling[]): DwellingCircle[] =>
  effective.filter((d) => d.radiusM > 0).map((d) => ({ lon: d.lon, lat: d.lat, radiusM: d.radiusM }));

/** Category rules cut only the categories they list: the other shapes are left out (same list, same answer). */
const filtered = new WeakMap<readonly RuleSourceFeature[], { key: string; out: RuleSourceFeature[] }>();
export function categorySources(rules: RuleSettings, sources: Partial<Record<IndexedRuleKey, readonly RuleSourceFeature[]>>): Partial<Record<IndexedRuleKey, readonly RuleSourceFeature[]>> {
  let out = sources;
  for (const key of CATEGORY_RULE_KEYS) {
    const src = sources[key];
    const setting = rules[key];
    if (!src || !setting?.categories) continue;
    const fp = JSON.stringify(setting.categories);
    let memo = filtered.get(src);
    if (!memo || memo.key !== fp) {
      memo = { key: fp, out: src.filter((f) => ruleKeepsOut(key, setting, f)) };
      filtered.set(src, memo);
    }
    out = { ...out, [key]: memo.out };
  }
  return out;
}

export function landInput(
  boundary: LandInput['boundary'],
  view: Pick<TurbineView, 'settings' | 'keepOuts'>,
  sources: Partial<Record<IndexedRuleKey, readonly RuleSourceFeature[]>>,
  circles: readonly DwellingCircle[],
  wetlands?: { setbacks: LandInput['wetlandSetbacks']; drawn: readonly RuleSourceFeature[]; corridors?: LandInput['wetlandCorridors'] },
  terrain?: LandInput['terrain'],
): LandInput {
  sources = categorySources(view.settings.rules, sources);
  const ground = terrain !== undefined ? { terrain } : {};
  if (!wetlands || !sources.wetlands) return { boundary, rules: view.settings.rules, sources, dwellingCircles: circles, keepOuts: view.keepOuts, ...ground };
  // Hand-drawn wetlands join the index wetlands; each wetland gets its own setback (Brolga & wetlands section).
  const all = { ...sources, wetlands: wetlands.drawn.length ? [...sources.wetlands, ...wetlands.drawn] : sources.wetlands };
  return { boundary, rules: view.settings.rules, sources: all, dwellingCircles: circles, keepOuts: view.keepOuts, wetlandSetbacks: wetlands.setbacks, ...(wetlands.corridors?.length ? { wetlandCorridors: wetlands.corridors } : {}), ...ground };
}

// ---------------------------------------------------------------------------------------------
// Edits (each returns new lists; nothing is changed in place).
// ---------------------------------------------------------------------------------------------
const round7 = (v: number): number => Math.round(v * 1e7) / 1e7;

/** A turbine placed by hand: kept, with the next free id. */
export function addTurbine(turbines: readonly StoredTurbine[], lon: number, lat: number): StoredTurbine[] {
  const [id] = nextTurbineIds(turbines.map((t) => t.id), 1);
  return [...turbines, { id: id!, lon: round7(lon), lat: round7(lat), kept: true }];
}

/** A turbine moved by hand becomes kept (it stays where it is when the land is filled again). */
export const moveTurbine = (turbines: readonly StoredTurbine[], id: string, lon: number, lat: number): StoredTurbine[] =>
  turbines.map((t) => (t.id === id ? { id: t.id, lon: round7(lon), lat: round7(lat), kept: true } : t));

export const removeTurbines = (turbines: readonly StoredTurbine[], ids: readonly string[]): StoredTurbine[] => {
  const gone = new Set(ids);
  return turbines.filter((t) => !gone.has(t.id));
};

/** "Kept when refilling - release". */
export const setKept = (turbines: readonly StoredTurbine[], ids: readonly string[], kept: boolean): StoredTurbine[] => {
  const which = new Set(ids);
  return turbines.map((t) => (which.has(t.id) && t.kept !== kept ? { id: t.id, lon: t.lon, lat: t.lat, kept } : t));
};

export function newKeepOutId(): string {
  const bytes = new Uint8Array(5);
  globalThis.crypto.getRandomValues(bytes);
  return `ko-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export const addKeepOut = (keepOuts: readonly KeepOut[], geometry: Polygon, id = newKeepOutId()): KeepOut[] => [...keepOuts, { id, geometry, note: '' }];
export const removeKeepOut = (keepOuts: readonly KeepOut[], id: string): KeepOut[] => keepOuts.filter((k) => k.id !== id);

/** A change to one rule: its switch, distance, categories, or its own limits (terrain, existing turbines). */
export interface RuleChange {
  on?: boolean;
  m?: number;
  categories?: string[] | null;
  slopePct?: number;
  valleyM?: number;
  alongD?: number;
  acrossD?: number;
  building?: boolean;
}

export function setRule(rules: RuleSettings, key: LandRuleKey, change: RuleChange): RuleSettings {
  const now = rules[key];
  if (key === 'existingTurbines') {
    // Existing turbines' spacing: the ellipse size in rotor diameters (steps of 0.5, within the limits) and stages.
    const was = existingSize(rules);
    const d = (v: number | undefined, keep: number, [lo, hi]: [number, number]): number => (v === undefined || !Number.isFinite(v) ? keep : Math.min(hi, Math.max(lo, snapD(v))));
    return {
      ...rules,
      existingTurbines: {
        on: change.on ?? now.on,
        alongD: d(change.alongD, was.alongD, EXISTING_SIZE_RANGES.alongD),
        acrossD: d(change.acrossD, was.acrossD, EXISTING_SIZE_RANGES.acrossD),
        building: change.building ?? was.building,
      },
    };
  }
  if (key === 'terrain') {
    // Steep ground or valley: its own two limits (spec 03 "Optional terrain screening").
    return { ...rules, terrain: { on: change.on ?? now.on, slopePct: change.slopePct ?? now.slopePct ?? TERRAIN_DEFAULTS.slopePct, valleyM: change.valleyM ?? now.valleyM ?? TERRAIN_DEFAULTS.valleyM } };
  }
  const next: RuleSettings[LandRuleKey] = RULE_INFO[key].hasDistance ? { on: change.on ?? now.on, m: change.m ?? now.m ?? RULE_INFO[key].defaultM } : { on: change.on ?? now.on };
  // Category rules keep their list unless it is given (null = every category).
  const categories = change.categories === undefined ? now.categories : change.categories ?? undefined;
  if (isCategoryRule(key) && categories) next.categories = categories;
  return { ...rules, [key]: next };
}

// ---------------------------------------------------------------------------------------------
// Saving.
// ---------------------------------------------------------------------------------------------
const turbineKey = (t: StoredTurbine): string => JSON.stringify([t.id, t.lon, t.lat, t.kept]);
const keepOutKey = (k: KeepOut): string => JSON.stringify([k.id, k.geometry, k.note]);

/** Same turbines (ignoring who/when and order). */
export const sameTurbines = (a: readonly StoredTurbine[], b: readonly StoredTurbine[]): boolean =>
  a.length === b.length && JSON.stringify(a.map(turbineKey).sort()) === JSON.stringify(b.map(turbineKey).sort());
export const sameKeepOuts = (a: readonly KeepOut[], b: readonly KeepOut[]): boolean =>
  a.length === b.length && JSON.stringify(a.map(keepOutKey).sort()) === JSON.stringify(b.map(keepOutKey).sort());

/** Every layout with the active one as being edited now (its turbines and model are the working copy's own). */
export function currentLayouts(view: Pick<TurbineView, 'layouts' | 'turbines' | 'settings'>): TurbineLayouts {
  const { active, layouts } = view.layouts;
  return { active, layouts: layouts.map((l) => (l.id === active ? { ...l, turbines: view.turbines, turbine: view.settings.turbine } : l)) };
}

const bare = (t: StoredTurbine): StoredTurbine => ({ id: t.id, lon: t.lon, lat: t.lat, kept: t.kept });

/** The layouts as the server stores them, without who/when, for comparing (the active entry is its id and name). */
export const layoutsKey = (l: TurbineLayouts): string =>
  JSON.stringify({
    active: l.active,
    list: storeLayouts(l).list.map((e) => ({ id: e.id, name: e.name, ...(e.turbines ? { turbines: e.turbines.map(turbineKey).sort(), turbine: e.turbine } : {}) })),
  });

/** The body of POST …/turbines: only the settings parts that changed are sent; the layouts only when they changed. */
export function saveBody(view: TurbineView, label: string): Record<string, unknown> {
  const settings: Record<string, unknown> = {};
  for (const part of ['turbine', 'wind', 'rules'] as const) {
    if (JSON.stringify(view.settings[part]) !== JSON.stringify(view.saved.settings[part])) settings[part] = view.settings[part];
  }
  const layouts = layoutsKey(view.layouts) !== layoutsKey(view.saved.layouts) ? storeLayouts(view.layouts) : null;
  return {
    basedOn: view.basedOn,
    label,
    turbines: view.turbines.map(bare),
    keepOuts: view.keepOuts.map((k) => ({ id: k.id, geometry: k.geometry, note: k.note })),
    ...(Object.keys(settings).length ? { settings } : {}),
    ...(layouts ? { layouts: { active: layouts.active, list: layouts.list.map((e) => (e.turbines ? { ...e, turbines: e.turbines.map(bare) } : e)) } } : {}),
  };
}

/** Whether the working copy differs from what is saved. */
export const hasChanges = (view: TurbineView): boolean =>
  !sameTurbines(view.turbines, view.saved.turbines) ||
  !sameKeepOuts(view.keepOuts, view.saved.keepOuts) ||
  JSON.stringify(view.settings) !== JSON.stringify(view.saved.settings) ||
  layoutsKey(view.layouts) !== layoutsKey(view.saved.layouts);

export type { WindSetting };
