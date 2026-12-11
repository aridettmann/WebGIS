// Turbines (docs/aoi-model.md, "Turbines and available land contract"): the stored model and its reader, the
// spacing ellipse, problems, and the layout generator (the packing itself is turbinePacking.ts). Pure TypeScript: no DOM and no Node-only APIs, so it runs in a
// Web Worker, on the server and in tests. Only proj4 is needed. Preliminary prospecting information only.
import { fromMga, toMga } from './mga.ts';
import { STATE_RULES_VERSION, metres, normaliseRules, withStateRulesOn, withoutVictorianRules, type LandRuleKey, type RuleData, type RuleSettings } from './rules.ts';
import { normaliseRose, type WindRose } from './wind.ts';
import { packSteps, type PackResult } from './turbinePacking.ts';

export type Position = number[];
export interface Polygon {
  type: 'Polygon';
  coordinates: Position[][];
}

// ---------------------------------------------------------------------------------------------
// Stored model.
// ---------------------------------------------------------------------------------------------
export interface TurbineSpacing {
  /** Minimum centre distance along the wind (the ellipse's half-length), metres. */
  alongM: number;
  /** Minimum centre distance across the wind (the ellipse's half-width), metres. */
  acrossM: number;
}

/** `settings.turbine`: the one machine every turbine of the AOI uses. */
export interface TurbineModel {
  model: string;
  ratingMw: number;
  rotorM: number;
  hubM: number;
  /** null = 8 rotor diameters along the wind and 3 across. */
  spacing: TurbineSpacing | null;
  /** Absolute minimum distance between any two turbines (300 m or more). */
  minM: number;
  /**
   * The spacing ellipses are a guide only: a turbine inside one is not a problem, only one closer than `minM` is. Set
   * for imported layouts (owner, 11 Dec 2026: a real layout follows more detailed wind data than the ellipses do).
   */
  guideSpacing?: true;
}

export const WIND_SOURCES = ['default', 'manual', 'legacy', 'gwa', 'csv', 'bom'] as const;
export interface WindSetting {
  /** Direction the dominant wind blows FROM, degrees clockwise from north. */
  fromDeg: number;
  /** Where `fromDeg` came from: a rose's dominant direction (gwa, csv), typed by hand, the old app, or the default. */
  source: (typeof WIND_SOURCES)[number];
  /** The active wind rose (frequency), when the AOI has one (wind.ts). */
  rose?: WindRose | null;
}

export interface StoredTurbine {
  /** T001, T002, … */
  id: string;
  lon: number;
  lat: number;
  /** Placed or moved by hand: stays exactly where it is when the land is filled again. */
  kept: boolean;
  by?: string;
  at?: string;
}

export interface KeepOut {
  id: string;
  geometry: Polygon;
  note: string;
  by?: string;
  at?: string;
}

export const DEFAULT_TURBINE: TurbineModel = { model: 'Generic 6.8 MW', ratingMw: 6.8, rotorM: 175, hubM: 150, spacing: null, minM: 300 };
export const DEFAULT_WIND: WindSetting = { fromDeg: 225, source: 'default' };
/** Limits the server checks and the reader keeps to (old app: rating 0.01-100, rotor and hub 1-500, minimum 300+). */
export const TURBINE_LIMITS = {
  ratingMw: [0.01, 100],
  rotorM: [1, 500],
  hubM: [1, 500],
  spacingM: [1, 20_000],
  minM: [300, 20_000],
} as const;
export const MAX_TURBINES = 2000;
export const MAX_KEEP_OUTS = 500;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, [lo, hi]: readonly [number, number], fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : fallback;

/** `settings.turbine` in the current form; unreadable fields take the default. */
export function normaliseTurbineModel(raw: unknown): TurbineModel {
  const r = isObj(raw) ? raw : {};
  const out: TurbineModel = {
    model: typeof r.model === 'string' && r.model.trim() ? r.model.trim().slice(0, 80) : DEFAULT_TURBINE.model,
    ratingMw: num(r.ratingMw, TURBINE_LIMITS.ratingMw, DEFAULT_TURBINE.ratingMw),
    rotorM: num(r.rotorM, TURBINE_LIMITS.rotorM, DEFAULT_TURBINE.rotorM),
    hubM: num(r.hubM, TURBINE_LIMITS.hubM, DEFAULT_TURBINE.hubM),
    spacing: null,
    minM: num(r.minM, TURBINE_LIMITS.minM, DEFAULT_TURBINE.minM),
  };
  if (isObj(r.spacing)) {
    const along = num(r.spacing.alongM, TURBINE_LIMITS.spacingM, NaN);
    const across = num(r.spacing.acrossM, TURBINE_LIMITS.spacingM, NaN);
    if (Number.isFinite(along) && Number.isFinite(across)) out.spacing = { alongM: along, acrossM: across };
  }
  if (r.guideSpacing === true) out.guideSpacing = true;
  return out;
}

export function normaliseWind(raw: unknown): WindSetting {
  const r = isObj(raw) ? raw : {};
  const fromDeg = typeof r.fromDeg === 'number' && Number.isFinite(r.fromDeg) ? ((r.fromDeg % 360) + 360) % 360 : DEFAULT_WIND.fromDeg;
  const source = (WIND_SOURCES as readonly string[]).includes(r.source as string) ? (r.source as WindSetting['source']) : DEFAULT_WIND.source;
  const rose = normaliseRose(r.rose);
  return rose ? { fromDeg, source, rose } : { fromDeg, source };
}

/** Turbines of a version file in the current form (unreadable entries dropped). */
export function normaliseTurbines(raw: unknown): StoredTurbine[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredTurbine[] = [];
  for (const t of raw) {
    if (!isObj(t) || typeof t.id !== 'string' || typeof t.lon !== 'number' || typeof t.lat !== 'number') continue;
    if (!Number.isFinite(t.lon) || !Number.isFinite(t.lat)) continue;
    const s: StoredTurbine = { id: t.id, lon: t.lon, lat: t.lat, kept: t.kept === true };
    if (typeof t.by === 'string') s.by = t.by;
    if (typeof t.at === 'string') s.at = t.at;
    out.push(s);
  }
  return out;
}

/** Keep-out areas of a version file in the current form (unreadable entries dropped). */
export function normaliseKeepOuts(raw: unknown): KeepOut[] {
  if (!Array.isArray(raw)) return [];
  const out: KeepOut[] = [];
  for (const k of raw) {
    if (!isObj(k) || typeof k.id !== 'string' || !isObj(k.geometry) || k.geometry.type !== 'Polygon' || !Array.isArray(k.geometry.coordinates)) continue;
    const ko: KeepOut = { id: k.id, geometry: k.geometry as unknown as Polygon, note: typeof k.note === 'string' ? k.note : '' };
    if (typeof k.by === 'string') ko.by = k.by;
    if (typeof k.at === 'string') ko.at = k.at;
    out.push(ko);
  }
  return out;
}

export interface TurbineSettings {
  turbine: TurbineModel;
  wind: WindSetting;
  rules: RuleSettings;
}

/**
 * The turbine, wind and rule settings of a version file's `settings`, each in the current form. `ruleData` false or a
 * list (an AOI in a state without Victoria's rule data, e.g. Queensland) turns the Victoria-only rules off, except
 * those in the list (the state's own rule data, rules.ts RuleData).
 */
export function normaliseTurbineSettings(settings: unknown, ruleData: RuleData | false = true): TurbineSettings {
  const s = isObj(settings) ? settings : {};
  let rules = normaliseRules(s.rules);
  if (ruleData !== true) {
    const own = ruleData === false ? [] : ruleData;
    // Saved before the state had its own rule data (no stamp, rules.ts STATE_RULES_VERSION): its default-on rules on.
    const stamped = typeof s.stateRulesVersion === 'number' && s.stateRulesVersion >= STATE_RULES_VERSION;
    rules = withoutVictorianRules(stamped || own.length === 0 ? rules : withStateRulesOn(rules, own), own);
  }
  return { turbine: normaliseTurbineModel(s.turbine), wind: normaliseWind(s.wind), rules };
}

// ---------------------------------------------------------------------------------------------
// Spacing ellipse.
// ---------------------------------------------------------------------------------------------
/**
 * The spacing in force: 8 rotor diameters along and 3 across unless set by hand. Both are at least `minM` and
 * along is at least across (spec 03), so the ellipse alone also keeps the absolute minimum.
 */
export function spacingOf(model: TurbineModel): TurbineSpacing {
  const raw = model.spacing ?? { alongM: 8 * model.rotorM, acrossM: 3 * model.rotorM };
  const across = Math.max(model.minM, raw.acrossM);
  return { alongM: Math.max(across, raw.alongM), acrossM: across };
}

/** The ellipse's long axis, degrees counter-clockwise from east: (90 − FROM) mod 180 (spec 03). */
export const ellipseAngleDeg = (fromDeg: number): number => (((90 - fromDeg) % 180) + 180) % 180;

interface Ellipse {
  a: number;
  b: number;
  cos: number;
  sin: number;
}

function ellipseOf(model: TurbineModel, wind: WindSetting): Ellipse {
  const s = spacingOf(model);
  const angle = (ellipseAngleDeg(wind.fromDeg) * Math.PI) / 180;
  return { a: s.alongM, b: s.acrossM, cos: Math.cos(angle), sin: Math.sin(angle) };
}

/** Distance in "ellipse units": below 1 means the second centre is inside the first's ellipse. */
function normalisedDistance(e: Ellipse, dx: number, dy: number): number {
  const major = Math.abs(e.cos * dx + e.sin * dy);
  const minor = Math.abs(-e.sin * dx + e.cos * dy);
  return Math.hypot(major / e.a, minor / e.b);
}

const round7 = (v: number): number => Math.round(v * 1e7) / 1e7;

/** A turbine's spacing ellipse as a lon/lat polygon (for the map). */
export function spacingEllipse(lon: number, lat: number, model: TurbineModel, wind: WindSetting, segments = 96): Polygon {
  const e = ellipseOf(model, wind);
  const [cx, cy] = toMga(lon, lat);
  const ring: Position[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (2 * Math.PI * i) / segments;
    const u = e.a * Math.cos(t);
    const v = e.b * Math.sin(t);
    const [x, y] = fromMga(cx + e.cos * u - e.sin * v, cy + e.sin * u + e.cos * v);
    ring.push([round7(x), round7(y)]);
  }
  ring.push([...ring[0]!]);
  return { type: 'Polygon', coordinates: [ring] };
}

// ---------------------------------------------------------------------------------------------
// Existing wind farms' turbines near the AOI (existingTurbines.ts): fixed neighbours with their own ellipse.
// ---------------------------------------------------------------------------------------------
/**
 * An operating or being-built turbine of an existing wind farm, with the spacing ellipse it is given (its own rotor:
 * 8 diameters along the wind and 3 across unless changed in the rule, at least the AOI's minimum; existingTurbines.ts `existingSpacings`). The
 * "Existing turbines' spacing" land rule leaves these ellipses out of the free land; the problem check and the
 * generator keep proposed turbines' centres out of them.
 */
export interface ExistingSpacing {
  id: string;
  lon: number;
  lat: number;
  /** The wind farm ("Example Hill Wind Farm"). */
  project: string;
  stage: 'operating' | 'building';
  /** The turbine's own rotor from the data (null: the AOI's model was used). */
  rotorM: number | null;
  /** The ellipse's half-length along the wind and half-width across it, metres (both at least the AOI's minimum). */
  alongM: number;
  acrossM: number;
  /** The long axis, degrees counter-clockwise from east (ellipseAngleDeg of the AOI's wind). */
  angleDeg: number;
}

interface FixedEllipse {
  x: number;
  y: number;
  e: Ellipse;
  t: ExistingSpacing;
}

/**
 * Finds, for a point (EPSG:7855 metres), the existing turbine whose ellipse it is deepest inside, or that is closer
 * than the minimum distance. Cells as large as the longest ellipse.
 */
export class ExistingIndex {
  private readonly buckets = new Map<string, FixedEllipse[]>();
  private readonly cell: number;
  private readonly minM: number;
  private readonly growM: number;
  readonly size: number;
  /** `growM` grows every ellipse (and the minimum) by that much, metres (the generator's rounding allowance). */
  constructor(list: readonly ExistingSpacing[], minM: number, growM = 0) {
    this.minM = minM;
    this.growM = growM;
    this.cell = Math.max(minM, ...list.map((t) => Math.max(t.alongM, t.acrossM))) + growM + 1;
    this.size = list.length;
    for (const t of list) {
      if (!Number.isFinite(t.lon) || !Number.isFinite(t.lat) || !(t.alongM > 0) || !(t.acrossM > 0)) continue;
      const [x, y] = toMga(t.lon, t.lat);
      const angle = (t.angleDeg * Math.PI) / 180;
      const item = { x, y, t, e: { a: t.alongM + growM, b: t.acrossM + growM, cos: Math.cos(angle), sin: Math.sin(angle) } };
      const key = `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)}`;
      const at = this.buckets.get(key);
      if (at) at.push(item);
      else this.buckets.set(key, [item]);
    }
  }
  /**
   * The conflict at a point, the deepest one: the existing turbine, how far (m), and whether the point is inside its
   * ellipse (false: only closer than the minimum). `allowM` forgives that much (stored positions are rounded).
   */
  conflict(x: number, y: number, allowM = 0): { t: ExistingSpacing; d: number; inside: boolean } | null {
    if (this.size === 0) return null;
    const cx = Math.floor(x / this.cell);
    const cy = Math.floor(y / this.cell);
    let best: { t: ExistingSpacing; d: number; inside: boolean; depth: number } | null = null;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const f of this.buckets.get(`${cx + dx},${cy + dy}`) ?? []) {
          const depth = normalisedDistance(f.e, x - f.x, y - f.y);
          const d = Math.hypot(x - f.x, y - f.y);
          const inside = depth < 1 - allowM / Math.min(f.e.a, f.e.b);
          const close = d + allowM < this.minM + this.growM;
          if ((inside || close) && (!best || depth < best.depth)) best = { t: f.t, d, inside, depth };
        }
      }
    }
    return best && { t: best.t, d: best.d, inside: best.inside };
  }
}

/** Nameplate capacity: turbine count × the AOI's rating (every turbine uses the AOI's model). */
export const capacityMw = (count: number, model: TurbineModel): number => Math.round(count * model.ratingMw * 100) / 100;

/** `n` new ids T001, T002, … skipping ids already in use. */
export function nextTurbineIds(inUse: Iterable<string>, n: number): string[] {
  const used = new Set(inUse);
  const out: string[] = [];
  for (let counter = 1; out.length < n; counter++) {
    const id = `T${String(counter).padStart(3, '0')}`;
    if (!used.has(id)) {
      used.add(id);
      out.push(id);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Problems (recomputed by themselves; problem turbines are never removed or moved).
// ---------------------------------------------------------------------------------------------
export type ProblemKind = 'outside-aoi' | 'excluded' | 'too-close' | 'in-ellipse' | 'existing-spacing' | 'duplicate-id';

export interface TurbineProblem {
  turbineId: string;
  kind: ProblemKind;
  /** Plain words, ready to show: "This turbine is 240 m from T012; the minimum is 300 m." */
  message: string;
  /** For `excluded`: the rules covering it. */
  rules?: LandRuleKey[];
  /** For spacing problems: the other turbine (for `existing-spacing`, the existing turbine's id). */
  peerId?: string;
  distanceM?: number;
  /** For `existing-spacing`: the existing turbine's wind farm. */
  project?: string;
}

/** What the problem check needs from the land: the rules covering a point (["outside"] outside the AOI). */
export interface LandLookup {
  whyExcluded(lon: number, lat: number): { key: LandRuleKey | 'outside'; label: string }[];
}

/**
 * Every problem of every turbine, in turbine order (each spacing problem is listed for both turbines). `land` is
 * null while the available land is still being worked out; then only spacing and ids are checked.
 *
 * `existing`: the existing wind farms' turbines in force (the "Existing turbines' spacing" rule is on). A turbine
 * inside one's ellipse, or closer than the minimum to one, is an `existing-spacing` problem (the deepest one only);
 * the land rule's own reason is then left out of `excluded`, so it is not said twice.
 *
 * With `model.guideSpacing` no ellipse counts, the AOI's own or an existing turbine's: only the minimum distance does.
 */
export function findProblems(turbines: readonly StoredTurbine[], model: TurbineModel, wind: WindSetting, land: LandLookup | null, existing: readonly ExistingSpacing[] = []): TurbineProblem[] {
  const e = ellipseOf(model, wind);
  const guide = model.guideSpacing === true;
  const minM = model.minM;
  const fixed = existing.length ? new ExistingIndex(guide ? existing.map((t) => ({ ...t, alongM: minM, acrossM: minM })) : existing, minM) : null;
  const byTurbine = new Map<number, TurbineProblem[]>();
  const add = (i: number, p: TurbineProblem): void => {
    const list = byTurbine.get(i);
    if (list) list.push(p);
    else byTurbine.set(i, [p]);
  };
  const ids = new Map<string, number[]>();
  turbines.forEach((t, i) => ids.set(t.id, [...(ids.get(t.id) ?? []), i]));
  const xy = turbines.map((t) => toMga(t.lon, t.lat));
  turbines.forEach((t, i) => {
    if ((ids.get(t.id)?.length ?? 0) > 1) add(i, { turbineId: t.id, kind: 'duplicate-id', message: `Two turbines are called ${t.id}.` });
    const hit = fixed?.conflict(xy[i]![0], xy[i]![1], 0.01);
    if (hit) {
      const message = hit.inside && !guide
        ? `This turbine is inside the spacing of an existing turbine (${hit.t.project}), ${metres(hit.d)} away.`
        : `This turbine is ${metres(hit.d)} from an existing turbine (${hit.t.project}); the minimum is ${metres(minM)}.`;
      add(i, { turbineId: t.id, kind: 'existing-spacing', peerId: hit.t.id, distanceM: hit.d, project: hit.t.project, message });
    }
    if (!land) return;
    const reasons = land.whyExcluded(t.lon, t.lat).filter((r) => !fixed || r.key !== 'existingTurbines');
    if (reasons.some((r) => r.key === 'outside')) {
      add(i, { turbineId: t.id, kind: 'outside-aoi', message: 'This turbine is outside the AOI.' });
    } else if (reasons.length) {
      add(i, {
        turbineId: t.id,
        kind: 'excluded',
        message: `This turbine is in excluded land: ${reasons.map((r) => r.label).join('; ')}.`,
        rules: reasons.map((r) => r.key as LandRuleKey),
      });
    }
  });
  // Pairs, through a grid of cells as large as the ellipse's long axis.
  const cell = Math.max(e.a, e.b, minM);
  const buckets = new Map<string, number[]>();
  const along = metres(e.a);
  const across = metres(e.b);
  xy.forEach(([x, y], i) => {
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of buckets.get(`${cx + dx},${cy + dy}`) ?? []) {
          const [ox, oy] = xy[j]!;
          const d = Math.hypot(x - ox, y - oy);
          const a = turbines[i]!;
          const b = turbines[j]!;
          // Stored positions are rounded to 7 decimals (about 1 cm), hence the small allowances.
          if (d + 0.01 < minM) {
            add(i, { turbineId: a.id, kind: 'too-close', peerId: b.id, distanceM: d, message: `This turbine is ${metres(d)} from ${b.id}; the minimum is ${metres(minM)}.` });
            add(j, { turbineId: b.id, kind: 'too-close', peerId: a.id, distanceM: d, message: `This turbine is ${metres(d)} from ${a.id}; the minimum is ${metres(minM)}.` });
          }
          if (!guide && normalisedDistance(e, x - ox, y - oy) < 1 - 0.01 / Math.min(e.a, e.b)) {
            const text = (peer: string): string => `This turbine is inside the spacing of ${peer} (${along} along the wind, ${across} across).`;
            add(i, { turbineId: a.id, kind: 'in-ellipse', peerId: b.id, distanceM: d, message: text(b.id) });
            add(j, { turbineId: b.id, kind: 'in-ellipse', peerId: a.id, distanceM: d, message: text(a.id) });
          }
        }
      }
    }
    const key = `${cx},${cy}`;
    buckets.set(key, [...(buckets.get(key) ?? []), i]);
  });
  const out: TurbineProblem[] = [];
  turbines.forEach((_, i) => out.push(...(byTurbine.get(i) ?? [])));
  return out;
}

// ---------------------------------------------------------------------------------------------
// Layout generation: the most turbines the free land takes (turbinePacking.ts; spec 03 "How generation works").
// ---------------------------------------------------------------------------------------------
/** The land to fill, in EPSG:7855 metres (LandResult.fillableLand; a RingIndex of the available land fits). */
export interface FillableLand {
  containsXY(x: number, y: number): boolean;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  /**
   * The land's edge lines, flat [x1, y1, x2, y2, ...] in metres (RingIndex.edges), when it has them: turbines are
   * also tried right along the edge and at its corners, and empty country is skipped quickly. Without them the land
   * is filled from an even grid of sites alone.
   */
  edges?(): ArrayLike<number>;
}

export interface GenerateInput {
  land: FillableLand;
  model: TurbineModel;
  wind: WindSetting;
  /** The current turbines: kept ones stay exactly where they are; the others are replaced. */
  turbines: readonly StoredTurbine[];
  /**
   * Optional site score 0-1 at a point (EPSG:7855 metres) from terrain screening (terrain.ts siteScorer: 65% wind,
   * 35% terrain position). It never costs a turbine: after the search for the most turbines, further moves are kept
   * only when the number of turbines holds and the new turbines' total score does not fall.
   */
  siteScore?: (x: number, y: number) => number;
  /**
   * Existing wind farms' turbines in force ("Existing turbines' spacing" on): fixed neighbours. No new turbine is put
   * inside one's ellipse or closer than the minimum to one, even where the free land's drawn edge would allow it.
   */
  existing?: readonly ExistingSpacing[];
  /** Search moves (turbinePacking.ts SEARCH_MOVES when left out). For tests and evidence runs; the app never sets it. */
  searchMoves?: number;
}

export interface GenerateResult {
  /** Kept turbines first (unchanged), then the new ones (kept: false, no by/at; the server stamps them). */
  turbines: StoredTurbine[];
  added: number;
  kept: number;
  /** Candidate sites looked at and search moves made. */
  sites: number;
  moves: number;
  /** The search hit its time limit and the best layout so far was returned (it may differ between computers). */
  stoppedEarly: boolean;
}

export interface GenerateProgress {
  /** 0 to 1. */
  fraction: number;
  message: string;
}

export class GenerationCancelled extends Error {
  constructor() {
    super('Generation was cancelled.');
  }
}

/**
 * The generator as steps: yields progress at checkpoints and returns the result. `generateLayout` (async, with
 * cancel) and `generateLayoutSync` drive it. Deterministic: the same input always gives the same layout (unless the
 * search's time limit stops it, `stoppedEarly`).
 */
export function* generateSteps(input: GenerateInput): Generator<GenerateProgress, GenerateResult, void> {
  // Neighbours may sit exactly on each other's ellipse. Positions are stored rounded to 7 decimals (about 1 cm per
  // coordinate), which can pull such a pair just inside, so the generator works with an ellipse 3 cm larger each
  // way; every saved pair then passes the problem check.
  const exact = ellipseOf(input.model, input.wind);
  const kept = input.turbines.filter((t) => t.kept);
  // Existing turbines are fixed neighbours with their own ellipses (3 cm larger, as above): a site inside one is not land.
  const existing = input.existing?.length ? new ExistingIndex(input.existing, input.model.minM, 0.03) : null;
  const packing = packSteps({
    land: input.land,
    ...(existing ? { blocked: (x: number, y: number) => existing.conflict(x, y) !== null } : {}),
    a: exact.a + 0.03,
    b: exact.b + 0.03,
    cos: exact.cos,
    sin: exact.sin,
    kept: kept.map((t) => {
      const [x, y] = toMga(t.lon, t.lat);
      return { x, y };
    }),
    ...(input.siteScore ? { siteScore: input.siteScore } : {}),
    ...(input.searchMoves !== undefined ? { searchMoves: input.searchMoves } : {}),
  });
  let packed: PackResult;
  let shown = 0; // the bar never goes backwards (a coarser grid of sites starts that step again)
  for (;;) {
    const next = packing.next();
    if (next.done) {
      packed = next.value;
      break;
    }
    shown = Math.max(shown, next.value.fraction);
    yield { fraction: shown, message: next.value.message };
  }
  const ids = nextTurbineIds(kept.map((t) => t.id), packed.points.length);
  const added = packed.points.map((p, i): StoredTurbine => {
    const [lon, lat] = fromMga(p.x, p.y);
    return { id: ids[i]!, lon: round7(lon), lat: round7(lat), kept: false };
  });
  yield { fraction: 1, message: 'Done' };
  return { turbines: [...kept.map((t) => ({ ...t })), ...added], added: added.length, kept: kept.length, sites: packed.sites, moves: packed.moves, stoppedEarly: packed.stoppedEarly };
}

/** Runs the generator to the end without pausing (server, tests). */
export function generateLayoutSync(input: GenerateInput, onProgress?: (p: GenerateProgress) => void): GenerateResult {
  const steps = generateSteps(input);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
    onProgress?.(next.value);
  }
}

export interface GenerateOptions {
  onProgress?: (p: GenerateProgress) => void;
  /** Checked at every checkpoint; when `aborted` is true the run stops with GenerationCancelled. */
  signal?: { readonly aborted: boolean };
  /** Give the event loop a turn this often (ms), so a worker can receive "cancel". Default 30. */
  yieldEveryMs?: number;
}

/** setTimeout exists in Web Workers and in Node; this package is typed without either environment. */
const timers = globalThis as unknown as { setTimeout(callback: () => void, ms: number): unknown };

/** Runs the generator, pausing now and then so messages (cancel) get through. Works in a Web Worker and in Node. */
export async function generateLayout(input: GenerateInput, options: GenerateOptions = {}): Promise<GenerateResult> {
  const every = options.yieldEveryMs ?? 30;
  const steps = generateSteps(input);
  let last = Date.now();
  for (;;) {
    if (options.signal?.aborted) throw new GenerationCancelled();
    const next = steps.next();
    if (next.done) return next.value;
    options.onProgress?.(next.value);
    if (Date.now() - last >= every) {
      await new Promise<void>((resolve) => timers.setTimeout(resolve, 0));
      last = Date.now();
      if (options.signal?.aborted) throw new GenerationCancelled();
    }
  }
}
