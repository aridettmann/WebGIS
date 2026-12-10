// Access tracks as saved with an AOI (docs/spec/access-tracks.md): one plan per turbine layout, under the version's own
// `accessTracks` field. What is kept: the choices made, the lines (compact text, about 0.1 m), entrances, creek
// crossings, problems and totals. What is NOT kept:
//   - the company's limits: only that they were used (`limits: 'company'`), and with them nothing the figures can be
//     worked out from (no steepness or bend figures beside a problem; areas are worked out when shown);
//   - the turbines of a real ACCIONA project (RenewMap data is never copied to the store): tracks stop short of them
//     and are drawn up to the turbines this computer has.
// Also here: what the "Fewer entrances - Less track" control and the limits mean for the route finder, the words for
// each problem, and the facts every screen and export shows. Pure. Preliminary prospecting information only.
import { ACCESS_TRACK_RANGES, DEFAULT_ACCESS_TRACKS, normaliseAccessTrackSettings, type AccessTrackResult, type AccessTrackSettings } from './accessTracks.ts';

export type Position = [number, number];

// ---------------------------------------------------------------------------------------------
// The choices.
// ---------------------------------------------------------------------------------------------

/**
 * "Fewer entrances" to "Less track", the middle being the route finder's own settings. What an entrance must save to be
 * worth having, and what giving up an entrance that serves only a few turbines may cost. Tried on two AOIs (10 Dec
 * 2026): on the larger, 86 km with 30 entrances at one end, 75 km with 42 in the middle, 48 km with 85 at the other.
 * The route finder's dial (shortest - least impact) stays at its middle: near 0 it ignores vegetation and slopes, and
 * below the middle it did not shorten the tracks further.
 */
const BALANCE: readonly Partial<AccessTrackSettings>[] = [
  { smallEntranceCostM: 8000, entranceCostM: 3000, smallEntranceTurbines: 8 },
  { smallEntranceCostM: 4000, entranceCostM: 1225, smallEntranceTurbines: 6 },
  {},
  { smallEntranceCostM: 1000, entranceCostM: 400 },
  { smallEntranceCostM: 0, entranceCostM: 300 },
];
export const BALANCE_STEPS = BALANCE.length;
export const MIDDLE_BALANCE = 2;
export const BALANCE_WORDS: readonly string[] = ['Fewest entrances', 'Fewer entrances', 'Balanced', 'Less track', 'Least track'];

export type LimitSet = 'typical' | 'own' | 'company';

/** The limits anyone may type (the rest of the typical set follows them). */
export const OWN_LIMIT_KEYS = ['trackWidthM', 'maxGradientPct', 'minBendRadiusM', 'hardstandM2'] as const;
export type OwnLimits = Record<(typeof OWN_LIMIT_KEYS)[number], number>;
export const TYPICAL_LIMITS: OwnLimits = {
  trackWidthM: DEFAULT_ACCESS_TRACKS.trackWidthM,
  maxGradientPct: DEFAULT_ACCESS_TRACKS.maxGradientPct,
  minBendRadiusM: DEFAULT_ACCESS_TRACKS.minBendRadiusM,
  hardstandM2: DEFAULT_ACCESS_TRACKS.hardstandM2,
};

/** The settings a company limits file may hold. */
export const COMPANY_LIMIT_KEYS = [
  'trackWidthM', 'clearEachSideM', 'preferredGradientPct', 'flagGradientPct', 'maxGradientPct',
  'preferredBendRadiusM', 'acceptableBendRadiusM', 'minBendRadiusM', 'hardstandM2',
] as const satisfies readonly (keyof AccessTrackSettings)[];
export type CompanyLimits = Partial<Record<(typeof COMPANY_LIMIT_KEYS)[number], number>>;

export interface TrackChoices {
  /** 0 (fewest entrances) to 4 (least track). */
  balance: number;
  limits: LimitSet;
  /** With `limits: 'own'`. */
  own?: OwnLimits;
  /** Places the tracks must pass through, and entrances placed by hand. */
  through: Position[];
  entrances: Position[];
}
export const DEFAULT_CHOICES: TrackChoices = { balance: MIDDLE_BALANCE, limits: 'typical', through: [], entrances: [] };

/** The route finder's settings for the choices; null when they need the company's limits and this computer has none. */
export function settingsFor(c: TrackChoices, company: CompanyLimits | null): AccessTrackSettings | null {
  if (c.limits === 'company' && !company) return null;
  const own = c.limits === 'own' ? { ...TYPICAL_LIMITS, ...c.own } : {};
  return normaliseAccessTrackSettings({ ...DEFAULT_ACCESS_TRACKS, ...(c.limits === 'company' ? company : own), ...BALANCE[c.balance] });
}

// ---------------------------------------------------------------------------------------------
// The saved form.
// ---------------------------------------------------------------------------------------------

/** What a plan was made without, or with less of. */
export const TRACK_GAPS = {
  ground: 'Gradients not checked: there are no ground heights for this area.',
  'ground-part': 'Gradients checked on part of the tracks only: some ground heights are missing.',
  roads: 'No road data for this area, so entrances could not be found. Place an entrance yourself.',
  'main-roads': 'Only main roads are known here. Local roads are missing, so check the entrances.',
  'road-classes': 'Road classes are not on this computer, so freeways and 4WD tracks count as ordinary roads.',
  creeks: 'Creeks were not looked at: no data on this computer.',
  wetlands: 'Wetlands were not looked at: no data on this computer.',
  vegetation: 'Native vegetation was not looked at: no data on this computer for this area.',
  houses: 'Houses were not looked at: no data on this computer.',
  coarse: 'This AOI is large, so the ground was read in bigger steps.',
} as const;
export type TrackGap = keyof typeof TRACK_GAPS;

export const PROBLEM_KINDS = ['steep', 'bend', 'side', 'wetland', 'outside', 'road', 'blocked', 'no-road', 'entrance', 'through', 'detour'] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];

export interface PlanTrack {
  id: string;
  /** Two or more turbines depend on it (else a spur). */
  main: boolean;
  lengthM: number;
  turbines: string[];
  /** Entrance, turbine or junction at each end; `from` is nearer the road. */
  from: string;
  to: string;
  line: string;
  creeks?: number;
  vegetationM?: number;
  steepestPct?: number;
}
export interface PlanEntrance {
  id: string;
  at: Position;
  /** Tracks meet the road here on both sides. */
  crossing?: true;
  placed?: true;
  turbines: string[];
}
export interface PlanProblem {
  kind: ProblemKind;
  /** Where to look (none: it is about the whole plan). */
  at?: Position;
  /** A steep stretch. */
  line?: string;
  lengthM?: number;
  /** Percent for a steep stretch, metres of radius for a bend; never with the company's limits. */
  value?: number;
}
export interface PlanSummary {
  totalKm: number;
  mainKm: number;
  /** Not on an existing track. */
  newKm: number;
  turbines: number;
  reached: number;
  entrances: number;
  crossings: number;
  creeks: number;
  vegetationKm: number;
  /** Null: not checked. */
  steepestPct: number | null;
  overKm: number | null;
  /** Allowed, but close to the limit. */
  nearKm: number | null;
  properties: number | null;
  nearestHouseM: number | null;
}
export interface TrackPlan {
  at: string;
  by?: string;
  choices: TrackChoices;
  /** Fingerprints of the turbines and the land it was planned for. */
  turbines: string;
  land: string;
  /** Tracks stop short of the turbines (the layout of a real ACCIONA project). */
  short?: true;
  gaps: TrackGap[];
  tracks: PlanTrack[];
  entrances: PlanEntrance[];
  /** Creek crossings. */
  creeks: string;
  problems: PlanProblem[];
  notReached: { id: string; why: string }[];
  summary: PlanSummary;
}

/** The plan of the read-only ACCIONA layout is kept under this name; the AOI's own layouts under their ids. */
export const ACCIONA_PLAN = 'acciona';
export interface SavedTrackPlans {
  schema: 1;
  plans: Record<string, TrackPlan>;
}

// ---------------------------------------------------------------------------------------------
// Lines as text: the steps between points in millionths of a degree (the usual "polyline" writing).
// ---------------------------------------------------------------------------------------------

export function encodeLine(points: readonly (readonly number[])[]): string {
  let out = '';
  let last = [0, 0];
  const put = (v: number): void => {
    let n = v < 0 ? -v * 2 - 1 : v * 2;
    for (; n >= 32; n = Math.floor(n / 32)) out += String.fromCharCode((n % 32) + 32 + 63);
    out += String.fromCharCode(n + 63);
  };
  for (const p of points) {
    const now = [Math.round(p[0]! * 1e6), Math.round(p[1]! * 1e6)];
    put(now[0]! - last[0]!);
    put(now[1]! - last[1]!);
    last = now;
  }
  return out;
}

export function decodeLine(text: string): Position[] {
  const out: Position[] = [];
  let at = 0;
  const take = (): number => {
    let n = 0;
    for (let scale = 1; at < text.length; scale *= 32) {
      const c = text.charCodeAt(at++) - 63;
      n += (c % 32) * scale;
      if (c < 32) break;
    }
    return n % 2 ? -(n + 1) / 2 : n / 2;
  };
  let [x, y] = [0, 0];
  while (at < text.length) {
    x += take();
    y += take();
    out.push([x / 1e6, y / 1e6]);
  }
  return out;
}

const M_PER_DEG = 111_320;
/** Metres between two nearby places (good to a fraction of a percent over a few kilometres). */
export const metresApart = (a: Position, b: Position): number => Math.hypot((a[0] - b[0]) * M_PER_DEG * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * M_PER_DEG);

/** Points that move the line by less than `tol` metres are left out. */
function simplify(points: readonly Position[], tol: number): Position[] {
  if (points.length < 3) return [...points];
  const kx = M_PER_DEG * Math.cos((points[0]![1] * Math.PI) / 180);
  const keep = new Set([0, points.length - 1]);
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = points[a]!;
    const dx = (points[b]![0] - ax) * kx;
    const dy = (points[b]![1] - ay) * M_PER_DEG;
    const len2 = dx * dx + dy * dy;
    let far = tol;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = (points[i]![0] - ax) * kx;
      const py = (points[i]![1] - ay) * M_PER_DEG;
      const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > far) [far, at] = [d, i];
    }
    if (at < 0) continue;
    keep.add(at);
    stack.push([a, at], [at, b]);
  }
  return points.filter((_, i) => keep.has(i));
}

// ---------------------------------------------------------------------------------------------
// Fingerprints.
// ---------------------------------------------------------------------------------------------

/** A short code that changes when the text does (not for secrets). */
function shortCode(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

export const turbinesCode = (turbines: readonly { id: string; lon: number; lat: number }[]): string =>
  shortCode(
    turbines
      .map((t) => `${t.id} ${t.lon.toFixed(6)} ${t.lat.toFixed(6)}`)
      .sort()
      .join('|'),
  );

/** The AOI's outline: its box to about 10 m and its size to the hectare (an unchanged outline saved again is the same). */
export function landCode(boundary: { coordinates: unknown } | null | undefined, areaHa: number | null | undefined): string {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const visit = (c: unknown): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number') {
      box[0] = Math.min(box[0]!, c[0]);
      box[1] = Math.min(box[1]!, c[1] as number);
      box[2] = Math.max(box[2]!, c[0]);
      box[3] = Math.max(box[3]!, c[1] as number);
    } else c.forEach(visit);
  };
  visit(boundary?.coordinates);
  return shortCode(`${box.map((v) => v.toFixed(4)).join(' ')} ${Math.round(areaHa ?? 0)}`);
}

// ---------------------------------------------------------------------------------------------
// From the route finder's answer.
// ---------------------------------------------------------------------------------------------

/** A project layout’s tracks stop this far before the turbine they end at. */
const SHORT_M = 60;
/** Too many to read; the map still shows every track. */
const MAX_PROBLEMS = 300;

const round = (v: number, digits: number): number => {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
};
const place = (lon: number, lat: number): Position => [round(lon, 6), round(lat, 6)];

export function planFromResult(
  result: AccessTrackResult,
  about: { choices: TrackChoices; turbines: readonly { id: string; lon: number; lat: number }[]; land: string; gaps: readonly TrackGap[]; acciona: boolean; at: string },
): TrackPlan {
  const { summary: s, segments } = result;
  const turbineAt = new Map(about.turbines.map((t) => [t.id, [t.lon, t.lat] as Position]));
  // Figures beside a problem would show where a limit lies.
  const figures = about.choices.limits !== 'company';
  const gaps = new Set(about.gaps);
  // (With no track at all there was nothing to check.)
  if (s.gradientChecked === 0 && segments.length) gaps.add('ground');
  else if (s.gradientChecked > 0 && s.gradientChecked < 0.95) gaps.add('ground-part');
  if (result.warnings.some((w) => w.kind === 'grid')) gaps.add('coarse');

  const line = (seg: AccessTrackResult['segments'][number]): string => {
    let points = simplify(seg.coordinates, 0.3);
    if (about.acciona) {
      const first = turbineAt.get(seg.from);
      const last = turbineAt.get(seg.to);
      points = points.filter((p) => !(first && metresApart(p, first) < SHORT_M) && !(last && metresApart(p, last) < SHORT_M));
    }
    return encodeLine(points);
  };

  const problems: PlanProblem[] = [];
  for (const q of result.steep) {
    if (!q.overLimit) continue;
    const mid = q.coordinates[Math.floor(q.coordinates.length / 2)]!;
    problems.push({ kind: 'steep', at: place(...mid), line: encodeLine(simplify(q.coordinates, 0.3)), lengthM: Math.round(q.lengthM), ...(figures ? { value: round(q.steepestPct, 1) } : {}) });
  }
  const KIND: Partial<Record<AccessTrackResult['warnings'][number]['kind'], ProblemKind>> = {
    bend: 'bend', 'side-slope': 'side', wetland: 'wetland', 'outside-aoi': 'outside', road: 'road', blocked: 'blocked', entrance: 'entrance', 'through-point': 'through',
  };
  for (const w of result.warnings) {
    let kind = KIND[w.kind];
    if (!kind) continue;
    // Points placed by hand: used, but not where one would expect.
    if (kind === 'entrance' && w.message.includes('used as placed')) {
      if (gaps.has('roads')) continue; // no road data here at all: said already
      kind = 'no-road';
    }
    if (kind === 'through' && w.message.includes('ends there')) kind = 'detour';
    const at = w.lon !== undefined && w.lat !== undefined ? { at: place(w.lon, w.lat) } : {};
    // "A bend of about 42 m radius; …": the first figure is the bend's own.
    const radius = kind === 'bend' && figures ? Number(/about (\d+) m/.exec(w.message)?.[1]) : NaN;
    const km = kind === 'wetland' ? s.wetlandKm : kind === 'outside' ? s.outsideAoiKm : kind === 'side' ? (s.overSideSlopeKm ?? 0) : 0;
    problems.push({ kind, ...at, ...(km ? { lengthM: Math.round(km * 1000) } : {}), ...(Number.isFinite(radius) ? { value: radius } : {}) });
  }
  problems.sort((a, b) => PROBLEM_KINDS.indexOf(a.kind) - PROBLEM_KINDS.indexOf(b.kind) || (b.lengthM ?? 0) - (a.lengthM ?? 0));

  const c = about.choices;
  return {
    at: about.at,
    choices: { balance: c.balance, limits: c.limits, ...(c.limits === 'own' ? { own: { ...TYPICAL_LIMITS, ...c.own } } : {}), through: c.through, entrances: c.entrances },
    turbines: turbinesCode(about.turbines),
    land: about.land,
    ...(about.acciona ? { short: true as const } : {}),
    gaps: (Object.keys(TRACK_GAPS) as TrackGap[]).filter((g) => gaps.has(g)),
    tracks: segments.map((seg) => ({
      id: seg.id,
      main: seg.kind === 'spine',
      lengthM: Math.round(seg.lengthM),
      turbines: seg.turbineIds,
      from: seg.from,
      to: seg.to,
      line: line(seg),
      ...(seg.watercourseCrossings ? { creeks: seg.watercourseCrossings } : {}),
      ...(seg.vegetationM >= 1 ? { vegetationM: Math.round(seg.vegetationM) } : {}),
      ...(figures && seg.steepestPct !== null ? { steepestPct: round(seg.steepestPct, 0) } : {}),
    })),
    entrances: result.entrances.map((e) => ({ id: e.id, at: place(e.lon, e.lat), ...(e.kind === 'crossing' ? { crossing: true as const } : {}), ...(e.fixedId ? { placed: true as const } : {}), turbines: e.turbineIds })),
    creeks: encodeLine(result.watercoursePoints),
    problems: problems.slice(0, MAX_PROBLEMS),
    notReached: result.turbines.filter((t) => !t.reached).map((t) => ({ id: t.id, why: t.reason ?? 'No way was found to it.' })),
    summary: {
      totalKm: round(s.totalKm, 2),
      mainKm: round(s.spineKm, 2),
      newKm: round(s.newKm, 2),
      turbines: about.turbines.length,
      reached: s.turbinesReached,
      entrances: s.entrances,
      crossings: s.roadCrossings,
      creeks: s.watercourseCrossings,
      vegetationKm: round(s.vegetationKm, 2),
      steepestPct: s.steepestPct === null ? null : round(s.steepestPct, 0),
      overKm: s.overGradientKm,
      nearKm: s.flaggedGradientKm,
      properties: s.propertiesCrossed,
      nearestHouseM: s.nearestHouseM === null ? null : Math.round(s.nearestHouseM),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Reading a saved plan.
// ---------------------------------------------------------------------------------------------

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const number = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const count = (v: unknown): number => Math.max(0, number(v) ?? 0);
const words = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length <= 40).slice(0, 2000) : []);
const position = (v: unknown): Position | null =>
  Array.isArray(v) && number(v[0]) !== null && number(v[1]) !== null && Math.abs(v[0] as number) <= 180 && Math.abs(v[1] as number) <= 90 ? place(v[0] as number, v[1] as number) : null;
const positions = (v: unknown): Position[] => (Array.isArray(v) ? v.map(position).filter((p): p is Position => !!p).slice(0, 50) : []);
const rows = (v: unknown, max: number): Raw[] => (Array.isArray(v) ? v.filter(isObject).slice(0, max) : []);
const LINE_TEXT = 200_000;

export function normaliseChoices(raw: unknown): TrackChoices {
  const r = isObject(raw) ? raw : {};
  const balance = number(r.balance);
  const limits: LimitSet = r.limits === 'company' || r.limits === 'own' ? r.limits : 'typical';
  const own = isObject(r.own) ? r.own : {};
  return {
    balance: balance === null ? MIDDLE_BALANCE : Math.min(BALANCE_STEPS - 1, Math.max(0, Math.round(balance))),
    limits,
    ...(limits === 'own'
      ? {
          own: Object.fromEntries(
            OWN_LIMIT_KEYS.map((k) => {
              const [lo, hi] = ACCESS_TRACK_RANGES[k];
              return [k, Math.min(hi, Math.max(lo, number(own[k]) ?? TYPICAL_LIMITS[k]))];
            }),
          ) as OwnLimits,
        }
      : {}),
    through: positions(r.through),
    entrances: positions(r.entrances),
  };
}

/** A saved (or sent) plan with only what belongs in it, or null when it cannot be read. */
export function normaliseTrackPlan(raw: unknown): TrackPlan | null {
  if (!isObject(raw) || !isObject(raw.summary) || !Array.isArray(raw.tracks) || typeof raw.turbines !== 'string') return null;
  const choices = normaliseChoices(raw.choices);
  const figures = choices.limits !== 'company';
  const s = raw.summary;
  return {
    at: words(raw.at, 40),
    ...(typeof raw.by === 'string' && raw.by ? { by: words(raw.by, 120) } : {}),
    choices,
    turbines: words(raw.turbines, 40),
    land: words(raw.land, 40),
    ...(raw.short === true ? { short: true as const } : {}),
    gaps: (Object.keys(TRACK_GAPS) as TrackGap[]).filter((g) => Array.isArray(raw.gaps) && raw.gaps.includes(g)),
    tracks: rows(raw.tracks, 5000).map((t) => ({
      id: words(t.id, 40),
      main: t.main === true,
      lengthM: count(t.lengthM),
      turbines: ids(t.turbines),
      from: words(t.from, 40),
      to: words(t.to, 40),
      line: words(t.line, LINE_TEXT),
      ...(count(t.creeks) ? { creeks: count(t.creeks) } : {}),
      ...(count(t.vegetationM) ? { vegetationM: count(t.vegetationM) } : {}),
      ...(figures && number(t.steepestPct) !== null ? { steepestPct: count(t.steepestPct) } : {}),
    })),
    entrances: rows(raw.entrances, 1000).flatMap((e) => {
      const at = position(e.at);
      return at ? [{ id: words(e.id, 40), at, ...(e.crossing === true ? { crossing: true as const } : {}), ...(e.placed === true ? { placed: true as const } : {}), turbines: ids(e.turbines) }] : [];
    }),
    creeks: words(raw.creeks, LINE_TEXT),
    problems: rows(raw.problems, MAX_PROBLEMS).flatMap((p) => {
      if (!(PROBLEM_KINDS as readonly unknown[]).includes(p.kind)) return [];
      const at = position(p.at);
      return [
        {
          kind: p.kind as ProblemKind,
          ...(at ? { at } : {}),
          ...(typeof p.line === 'string' ? { line: words(p.line, LINE_TEXT) } : {}),
          ...(count(p.lengthM) ? { lengthM: count(p.lengthM) } : {}),
          ...(figures && number(p.value) !== null ? { value: count(p.value) } : {}),
        },
      ];
    }),
    notReached: rows(raw.notReached, 2000).map((t) => ({ id: words(t.id, 40), why: words(t.why, 200) })),
    summary: {
      totalKm: count(s.totalKm),
      mainKm: count(s.mainKm),
      newKm: count(s.newKm),
      turbines: count(s.turbines),
      reached: count(s.reached),
      entrances: count(s.entrances),
      crossings: count(s.crossings),
      creeks: count(s.creeks),
      vegetationKm: count(s.vegetationKm),
      steepestPct: number(s.steepestPct),
      overKm: number(s.overKm),
      nearKm: number(s.nearKm),
      properties: number(s.properties),
      nearestHouseM: number(s.nearestHouseM),
    },
  };
}

/** Every readable plan of a version's `accessTracks`. */
export function readTrackPlans(raw: unknown): Record<string, TrackPlan> {
  const plans = isObject(raw) && isObject(raw.plans) ? raw.plans : {};
  const out: Record<string, TrackPlan> = {};
  for (const [id, p] of Object.entries(plans)) {
    const plan = normaliseTrackPlan(p);
    if (plan) out[id] = plan;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// What the screens and exports show.
// ---------------------------------------------------------------------------------------------

/** A track's line; one that stops short of a turbine is drawn up to where the turbine is (when this computer has it). */
export function trackLine(plan: Pick<TrackPlan, 'short'>, t: PlanTrack, turbines: ReadonlyMap<string, Position>): Position[] {
  const line = decodeLine(t.line);
  if (!plan.short) return line;
  const first = turbines.get(t.from);
  const last = turbines.get(t.to);
  return [...(first ? [first] : []), ...line, ...(last ? [last] : [])];
}

const au = (v: number, digits = 0): string => v.toLocaleString('en-AU', { minimumFractionDigits: 0, maximumFractionDigits: digits });
/** "850 m", "1.2 km", "12 km". */
export const distanceWords = (m: number): string => (m < 1000 ? `${au(Math.round(m))} m` : `${au(m / 1000, m < 10_000 ? 1 : 0)} km`);

export function problemWords(p: PlanProblem): string {
  const length = p.lengthM ? distanceWords(p.lengthM) : '';
  switch (p.kind) {
    case 'steep':
      return `Too steep${length ? ` for ${length}` : ''}${p.value !== undefined ? `, up to ${p.value}%` : ''}`;
    case 'bend':
      return `Bend too tight${p.value !== undefined ? `, about ${p.value} m radius` : ''}`;
    case 'side':
      return `${length || 'Some track'} runs across a steep slope`;
    case 'wetland':
      return `${length || 'Some track'} is in a mapped wetland`;
    case 'outside':
      return `${length || 'Some track'} crosses land outside the AOI`;
    case 'road':
      return 'An entrance is on a highway';
    case 'blocked':
      return 'A track clips ground it should not enter';
    case 'entrance':
      return 'An entrance you placed is not used';
    case 'no-road':
      return 'An entrance you placed is not on a mapped public road';
    case 'detour':
      return 'The track to a point you placed ends there';
    case 'through':
      return 'No track goes to a point you placed';
  }
}

/** What to do about it, for the card. */
export const PROBLEM_HELP: Record<ProblemKind, string> = {
  steep: 'It would need cut and fill, or another way round.',
  bend: 'Long blades may not get round it without widening.',
  side: 'The track would need cutting into the slope.',
  wetland: 'Check with the environment team.',
  outside: 'Permission would be needed, for example for a road or creek reserve.',
  road: 'The road authority may not allow it.',
  blocked: 'Check it.',
  'no-road': 'The tracks start there anyway. Check that trucks can get to it, or remove it and place one on a road.',
  entrance: 'It is too far from AOI land, or another entrance is closer to every turbine.',
  through: 'It is on ground tracks cannot use, or on a separate piece of land with no turbines.',
  detour: 'No turbine is reached more sensibly through it.',
};

export interface TrackAreas {
  clearedHa: number;
  hardstandHa: number;
  vegetationHa: number;
}
/** Areas from the plan's lengths and its limits; null when they need the company's limits and this computer has none. */
export function trackAreas(plan: TrackPlan, company: CompanyLimits | null): TrackAreas | null {
  const s = settingsFor(plan.choices, company);
  if (!s) return null;
  const width = s.trackWidthM + 2 * s.clearEachSideM;
  return { clearedHa: (plan.summary.newKm * width) / 10, hardstandHa: (plan.summary.reached * s.hardstandM2) / 10_000, vegetationHa: (plan.summary.vegetationKm * width) / 10 };
}

export interface TrackFact {
  label: string;
  value: string;
}
/** The plan's facts, in the panel's order. */
export function trackFacts(plan: TrackPlan, company: CompanyLimits | null): TrackFact[] {
  const s = plan.summary;
  const areas = trackAreas(plan, company);
  const ha = (v: number): string => `${au(v, v < 10 ? 1 : 0)} ha`;
  const missing = (g: TrackGap): boolean => plan.gaps.includes(g);
  return [
    { label: 'Total length', value: `${au(s.totalKm, 1)} km` },
    { label: 'Per turbine', value: s.reached ? `${au(s.totalKm / s.reached, 2)} km` : '-' },
    { label: 'Shared by turbines', value: `${au(s.mainKm, 1)} km` },
    { label: 'Entrances from roads', value: `${au(s.entrances - s.crossings)}${s.crossings ? `, and ${au(s.crossings)} straight across a road` : ''}` },
    { label: 'Turbines not reached', value: `${au(s.turbines - s.reached)} of ${au(s.turbines)}` },
    { label: 'Steepest', value: missing('ground') || s.steepestPct === null ? 'Not checked' : `${au(s.steepestPct)}%${s.overKm ? ` (${distanceWords(s.overKm * 1000)} too steep)` : ''}` },
    { label: 'Land cleared', value: areas ? `${ha(areas.clearedHa)} of track, ${ha(areas.hardstandHa)} of hardstands` : 'Needs the company limits' },
    { label: 'Native vegetation', value: missing('vegetation') ? 'Not checked' : areas ? `${ha(areas.vegetationHa)} (${distanceWords(s.vegetationKm * 1000)})` : distanceWords(s.vegetationKm * 1000) },
    { label: 'Creek crossings', value: missing('creeks') ? 'Not checked' : au(s.creeks) },
    ...(s.nearestHouseM !== null && !missing('houses') ? [{ label: 'Nearest house', value: distanceWords(s.nearestHouseM) }] : []),
  ];
}

export const REAL_TRACKS_NOTE = 'Real farms’ tracks tend to be longer (about 20%): they also follow fences and what landowners want.';
export const LIMIT_SET_WORDS: Record<LimitSet, string> = { typical: 'Typical limits, to be confirmed', own: 'Limits typed for this AOI', company: 'Company limits' };
