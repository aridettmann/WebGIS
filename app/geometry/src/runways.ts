// Runway obstacle surfaces (owner, 24 Nov 2026: "turbines pretty close to the runway if they are parallel but not
// perpendicular … different size options … not an airport / not relevant … a 3D shape … depends on the height of the
// turbine"). Research and sources: docs/research/runway-clearances.md.
//
// A runway with a chosen size gets the ICAO Annex 14 style obstacle limitation surfaces (the shapes CASA's Part 139
// Manual of Standards uses), set on the runway's own direction and ground elevation:
//   - approach and take-off climb surfaces off BOTH ends (a runway is used both ways), sloping up from the ends;
//   - the transitional surface off the SIDES, rising steeply (14.3-20 %) from the runway strip's edge;
//   - the inner horizontal surface (45 m above the runway's level, a "racetrack" round the strip ends) and the
//     conical surface rising 5 % from its edge.
// The lowest surface over a spot is the limit there. A turbine "pokes through" where its blade tip (ground elevation +
// hub height + half the rotor) is above the limit, so a taller turbine gets a bigger zone. An optional turbulence gap
// (rotor diameters from the runway) applies at any height. Pure: no DOM, no Node APIs; metres in EPSG:7855.
// Preliminary prospecting information only: the real surfaces are set by the aerodrome operator and need an aviation
// assessment; nothing here says a turbine is permitted or safe.
import proj4 from 'proj4';
import type { TerrainGrid } from './terrain.ts';

const MGA55 = '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs';
const transform = proj4('EPSG:4326', MGA55);
const toXY = (lon: number, lat: number): [number, number] => transform.forward([lon, lat]) as [number, number];
const toLonLat = (x: number, y: number): [number, number] => transform.inverse([x, y]) as [number, number];

/** The size choices, smallest first, then "custom" (edited numbers) and "not relevant". */
export const RUNWAY_OPTIONS = ['farm', 'small', 'regional', 'large', 'custom', 'none'] as const;
export type RunwayOption = (typeof RUNWAY_OPTIONS)[number];
export type PresetOption = Exclude<RunwayOption, 'custom' | 'none'>;

/** Every number of the surfaces (metres and percent). A length or height of 0 switches that surface off. */
export interface RunwayDims {
  /** Half the runway strip's width: the transitional surface starts here (from the centreline). */
  stripHalfM: number;
  /** How far past the runway end the approach and take-off surfaces start. */
  edgeM: number;
  approachInnerM: number;
  approachDivPct: number;
  approach1M: number;
  approach1Pct: number;
  approach2M: number;
  approach2Pct: number;
  /** Level part after the sloping sections. */
  approachFlatM: number;
  takeoffInnerM: number;
  takeoffDivPct: number;
  takeoffFinalM: number;
  takeoffM: number;
  takeoffPct: number;
  transitionalPct: number;
  /** Radius of the inner horizontal surface round the strip ends (0 = none). */
  innerRadiusM: number;
  /** Its height above the runway's level; also where the transitional surface stops. */
  innerHeightM: number;
  /** How high the conical surface rises above the inner horizontal (0 = none). */
  conicalHeightM: number;
  conicalPct: number;
  /** Turbulence gap from the runway in rotor diameters, at any height (0 = none). */
  wakeD: number;
}
export const DIM_KEYS = [
  'stripHalfM', 'edgeM', 'approachInnerM', 'approachDivPct', 'approach1M', 'approach1Pct', 'approach2M', 'approach2Pct', 'approachFlatM',
  'takeoffInnerM', 'takeoffDivPct', 'takeoffFinalM', 'takeoffM', 'takeoffPct', 'transitionalPct', 'innerRadiusM', 'innerHeightM',
  'conicalHeightM', 'conicalPct', 'wakeD',
] as const satisfies readonly (keyof RunwayDims)[];
/** Largest value anyone may type for each kind of number. */
const DIM_MAX = (k: keyof RunwayDims): number => (k.endsWith('Pct') ? 100 : k === 'wakeD' ? 40 : 30_000);

/** Plain labels for the card (unit after the number). */
export const DIM_LABELS: Record<keyof RunwayDims, [string, string]> = {
  stripHalfM: ['Strip half-width (sides start here)', 'm'],
  edgeM: ['Surfaces start past the runway end', 'm'],
  approachInnerM: ['Approach: width at the start', 'm'],
  approachDivPct: ['Approach: widens each side', '%'],
  approach1M: ['Approach: first part length', 'm'],
  approach1Pct: ['Approach: first part slope', '%'],
  approach2M: ['Approach: second part length', 'm'],
  approach2Pct: ['Approach: second part slope', '%'],
  approachFlatM: ['Approach: level part length', 'm'],
  takeoffInnerM: ['Take-off: width at the start', 'm'],
  takeoffDivPct: ['Take-off: widens each side', '%'],
  takeoffFinalM: ['Take-off: widest', 'm'],
  takeoffM: ['Take-off: length', 'm'],
  takeoffPct: ['Take-off: slope', '%'],
  transitionalPct: ['Sides: slope up from the strip', '%'],
  innerRadiusM: ['Level surface round the ends: radius', 'm'],
  innerHeightM: ['Level surface: height above the runway', 'm'],
  conicalHeightM: ['Cone above it: rises', 'm'],
  conicalPct: ['Cone: slope', '%'],
  wakeD: ['Turbulence gap from the runway, any height (Guideline D: noticeable up to 16)', 'rotor diameters'],
};

/**
 * The size choices. Figures: ICAO Annex 14 Vol I tables 4-1 and 4-2 (as reproduced in IAA ASAM 014 issue 3, 2015),
 * which the CASA Part 139 MOS 2019 chapter 7 follows; strip widths CASA MOS 2019 tables 6.17(1) and 6.17(4); farm strip
 * slopes CAAP 92-1(1) (5 % clear approach and take-off by day). Where a figure is a judgement, research doc says so.
 */
export const RUNWAY_PRESETS: Record<PresetOption, { name: string; hint: string; dims: RunwayDims }> = {
  farm: {
    name: 'Farm strip',
    hint: 'Aircraft landing area, day use (CASA guidance, not a rule)',
    dims: {
      stripHalfM: 30, edgeM: 30, approachInnerM: 60, approachDivPct: 10, approach1M: 1600, approach1Pct: 5, approach2M: 0, approach2Pct: 0, approachFlatM: 0,
      takeoffInnerM: 60, takeoffDivPct: 10, takeoffFinalM: 380, takeoffM: 1600, takeoffPct: 5, transitionalPct: 20,
      innerRadiusM: 0, innerHeightM: 45, conicalHeightM: 0, conicalPct: 5, wakeD: 0,
    },
  },
  small: {
    name: 'Small aerodrome',
    hint: 'Code 2, visual only (registered or private)',
    dims: {
      stripHalfM: 40, edgeM: 60, approachInnerM: 80, approachDivPct: 10, approach1M: 2500, approach1Pct: 4, approach2M: 0, approach2Pct: 0, approachFlatM: 0,
      takeoffInnerM: 80, takeoffDivPct: 10, takeoffFinalM: 580, takeoffM: 2500, takeoffPct: 4, transitionalPct: 20,
      innerRadiusM: 2500, innerHeightM: 45, conicalHeightM: 55, conicalPct: 5, wakeD: 0,
    },
  },
  regional: {
    name: 'Regional aerodrome',
    hint: 'Code 3, instrument approach (certified)',
    dims: {
      stripHalfM: 140, edgeM: 60, approachInnerM: 300, approachDivPct: 15, approach1M: 3000, approach1Pct: 2, approach2M: 3600, approach2Pct: 2.5, approachFlatM: 8400,
      takeoffInnerM: 180, takeoffDivPct: 12.5, takeoffFinalM: 1800, takeoffM: 15000, takeoffPct: 2, transitionalPct: 14.3,
      innerRadiusM: 4000, innerHeightM: 45, conicalHeightM: 75, conicalPct: 5, wakeD: 0,
    },
  },
  large: {
    name: 'Large or busy airport',
    hint: 'Code 4, precision approach',
    dims: {
      stripHalfM: 140, edgeM: 60, approachInnerM: 300, approachDivPct: 15, approach1M: 3000, approach1Pct: 2, approach2M: 3600, approach2Pct: 2.5, approachFlatM: 8400,
      takeoffInnerM: 180, takeoffDivPct: 12.5, takeoffFinalM: 1800, takeoffM: 15000, takeoffPct: 2, transitionalPct: 14.3,
      innerRadiusM: 4000, innerHeightM: 45, conicalHeightM: 100, conicalPct: 5, wakeD: 0,
    },
  },
};
export const OPTION_NAMES: Record<RunwayOption, string> = {
  farm: RUNWAY_PRESETS.farm.name,
  small: RUNWAY_PRESETS.small.name,
  regional: RUNWAY_PRESETS.regional.name,
  large: RUNWAY_PRESETS.large.name,
  custom: 'Custom size',
  none: 'Not an airport / not relevant',
};

/** One runway's choice as stored with the AOI (`settings.runways[id]`). */
export interface RunwayChoice {
  option: RunwayOption;
  /** The runway's two ends (lon/lat) as the map had them when chosen: the zone works without the map layer. */
  ends: [[number, number], [number, number]];
  /** Ground elevation at each end (m), null when unknown. */
  elevM: [number | null, number | null];
  name?: string;
  /** Only for "custom": every number. */
  dims?: RunwayDims;
}
export type RunwayChoices = Record<string, RunwayChoice>;

/** At most this many runway choices per AOI. */
export const MAX_RUNWAY_CHOICES = 200;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const isLonLat = (p: unknown): p is [number, number] =>
  Array.isArray(p) && p.length === 2 && typeof p[0] === 'number' && typeof p[1] === 'number' && p[0] >= 100 && p[0] <= 170 && p[1] >= -50 && p[1] <= -5;
const okElev = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v) && v > -500 && v < 9000);

/** A custom size's numbers, or null when any is missing or out of range. */
export function readDims(raw: unknown): RunwayDims | null {
  if (!isObj(raw)) return null;
  const out = {} as RunwayDims;
  for (const k of DIM_KEYS) {
    const v = raw[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > DIM_MAX(k)) return null;
    out[k] = v;
  }
  return out;
}

/** One stored choice, or null when it cannot be read. */
export function readChoice(raw: unknown): RunwayChoice | null {
  if (!isObj(raw) || !(RUNWAY_OPTIONS as readonly string[]).includes(raw.option as string)) return null;
  const ends = raw.ends;
  if (!Array.isArray(ends) || ends.length !== 2 || !isLonLat(ends[0]) || !isLonLat(ends[1])) return null;
  const elev = Array.isArray(raw.elevM) && raw.elevM.length === 2 && okElev(raw.elevM[0]) && okElev(raw.elevM[1]) ? (raw.elevM as [number | null, number | null]) : [null, null];
  const out: RunwayChoice = { option: raw.option as RunwayOption, ends: [[ends[0][0], ends[0][1]], [ends[1][0], ends[1][1]]], elevM: [elev[0], elev[1]] };
  if (typeof raw.name === 'string' && raw.name.trim()) out.name = raw.name.trim().slice(0, 120);
  if (out.option === 'custom') {
    const dims = readDims(raw.dims);
    if (!dims) return null;
    out.dims = dims;
  }
  return out;
}

/** `settings.runways` in the current form: readable choices only (an AOI without any reads as {}). */
export function normaliseRunwayChoices(raw: unknown): RunwayChoices {
  const out: RunwayChoices = {};
  if (!isObj(raw)) return out;
  for (const [id, v] of Object.entries(raw).slice(0, MAX_RUNWAY_CHOICES)) {
    if (!/^rw-[0-9a-z.,_-]{1,80}$/i.test(id)) continue;
    const c = readChoice(v);
    if (c) out[id] = c;
  }
  return out;
}

/** The numbers in force for a choice (null for "not relevant"). */
export function dimsOf(choice: Pick<RunwayChoice, 'option' | 'dims'>): RunwayDims | null {
  if (choice.option === 'none') return null;
  if (choice.option === 'custom') return choice.dims ?? null;
  return RUNWAY_PRESETS[choice.option].dims;
}

/** Pieces of one runway lying this close to each other's line, and within this angle, are one runway. */
const PIECE_OFFSET_M = 40;
const PIECE_ANGLE_DEG = 8;
const PIECE_GAP_M = 120;
/** Lines side by side this close, mostly overlapping, are one runway drawn twice (wider apart: parallel runways). */
const SIDE_BY_SIDE_M = 80;

/**
 * Runway lines that are pieces of one runway joined into one (Vicmap cuts a runway where another crosses it: Lethbridge's
 * two runways came as four lines, each sized and drawn on its own; owner, 26 Nov 2026). Within 8° of each other:
 * pieces meeting at one point, pieces in line (each end within 40 m of the other's line, at most 120 m apart along it),
 * or one line drawn twice side by side (up to 80 m apart, overlapping over half the shorter) become one runway from the
 * furthest end to the furthest end (those ends' elevations kept); `pieces` lists the ids it was made from.
 */
export function joinRunwayPieces<R extends { id: string; ends: [[number, number], [number, number]] | null; lengthM: number; elevM: [number | null, number | null] }>(
  rows: readonly R[],
): (R & { pieces?: string[] })[] {
  const straight = rows.filter((r) => r.ends);
  const xy = straight.map((r) => r.ends!.map(([lon, lat]) => toXY(lon, lat)) as [[number, number], [number, number]]);
  const unit = (e: [[number, number], [number, number]]): [number, number] => {
    const dx = e[1][0] - e[0][0];
    const dy = e[1][1] - e[0][1];
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };
  const parent = straight.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const inLine = (i: number, j: number): boolean => {
    const a = xy[i]!;
    const b = xy[j]!;
    const ta = unit(a);
    const tb = unit(b);
    if (Math.abs(ta[0] * tb[0] + ta[1] * tb[1]) < Math.cos((PIECE_ANGLE_DEG * Math.PI) / 180)) return false;
    // Meeting at one point with a slight bend: one runway.
    if (a.some((p) => b.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 5))) return true;
    const off = (p: [number, number]): number => Math.abs((p[0] - a[0][0]) * ta[1] - (p[1] - a[0][1]) * ta[0]);
    const along = (p: [number, number]): number => (p[0] - a[0][0]) * ta[0] + (p[1] - a[0][1]) * ta[1];
    const aLen = along(a[1]);
    const [lo, hi] = [Math.min(along(b[0]), along(b[1])), Math.max(along(b[0]), along(b[1]))];
    const worst = Math.max(off(b[0]), off(b[1]));
    if (worst <= PIECE_OFFSET_M) return hi >= -PIECE_GAP_M && lo <= aLen + PIECE_GAP_M;
    // Side by side, close: one runway drawn twice when they overlap over most of the shorter one.
    const overlap = Math.min(hi, aLen) - Math.max(lo, 0);
    return worst <= SIDE_BY_SIDE_M && overlap >= 0.5 * Math.min(hi - lo, aLen);
  };
  for (let i = 0; i < straight.length; i++) for (let j = i + 1; j < straight.length; j++) if (inLine(i, j)) parent[find(i)] = find(j);
  const groups = new Map<number, number[]>();
  straight.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]));
  const joined = new Map<string, R & { pieces?: string[] }>();
  const skip = new Set<string>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const longest = g.reduce((p, q) => (straight[q]!.lengthM > straight[p]!.lengthM ? q : p));
    const t = unit(xy[longest]!);
    const o = xy[longest]![0];
    type End = { v: number; ll: [number, number]; e: number | null };
    let min: End | null = null;
    let max: End | null = null;
    for (const i of g)
      for (const k of [0, 1] as const) {
        const p = xy[i]![k];
        const v = (p[0] - o[0]) * t[0] + (p[1] - o[1]) * t[1];
        const here = { v, ll: straight[i]!.ends![k], e: straight[i]!.elevM[k] };
        if (!min || v < min.v) min = here;
        if (!max || v > max.v) max = here;
      }
    const ends: [[number, number], [number, number]] = [min!.ll, max!.ll];
    const base = straight[longest]!;
    const row = { ...base, id: runwayId(ends[0], ends[1]), ends, lengthM: Math.round(max!.v - min!.v), elevM: [min!.e, max!.e] as [number | null, number | null], pieces: g.map((i) => straight[i]!.id) };
    joined.set(base.id, row);
    for (const i of g) skip.add(straight[i]!.id);
  }
  const out: (R & { pieces?: string[] })[] = [];
  for (const r of rows) {
    const j = joined.get(r.id);
    if (j) out.push(j);
    else if (!skip.has(r.id)) out.push(r);
  }
  return out;
}

/** A stable id for a runway from its ends (order-free, about 1 m): "rw-144.12345,-37.12345,144.13456,-37.13456". */
export function runwayId(a: [number, number], b: [number, number]): string {
  const f = (v: number): string => v.toFixed(5);
  const [p, q] = a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
  return `rw-${f(p[0])},${f(p[1])},${f(q[0])},${f(q[1])}`;
}

/**
 * A runway line's direction: its first and last points, when the line is straight enough (every vertex within
 * max(15 m, 2 % of its length) of that line) and at least 100 m long; null otherwise (no direction: the round
 * buffer stays for it).
 */
export function runwayAxis(coords: readonly (readonly number[])[]): { ends: [[number, number], [number, number]]; lengthM: number } | null {
  if (coords.length < 2) return null;
  const a = coords[0]!;
  const b = coords[coords.length - 1]!;
  const [ax, ay] = toXY(a[0]!, a[1]!);
  const [bx, by] = toXY(b[0]!, b[1]!);
  const len = Math.hypot(bx - ax, by - ay);
  if (!(len >= 100)) return null;
  const tol = Math.max(15, 0.02 * len);
  for (const p of coords) {
    const [px, py] = toXY(p[0]!, p[1]!);
    const off = Math.abs((px - ax) * (by - ay) - (py - ay) * (bx - ax)) / len;
    if (off > tol) return null;
  }
  return { ends: [[a[0]!, a[1]!], [b[0]!, b[1]!]], lengthM: len };
}

/** A suggestion from the map's airport class (Vicmap `hierarchy` of the nearest airport point, if any). */
export function suggestOption(hierarchy: number | null, lengthM: number): PresetOption {
  if (hierarchy === 1) return 'large';
  if (hierarchy === 2) return 'regional';
  if (hierarchy === 3) return lengthM < 600 ? 'farm' : 'small';
  return 'farm';
}

// ---------------------------------------------------------------------------------------------
// The surfaces over a spot.
// ---------------------------------------------------------------------------------------------

/** A runway prepared for many spots: its frame in metres and the numbers. */
export interface PreparedRunway {
  id: string;
  name: string;
  dims: RunwayDims;
  mx: number;
  my: number;
  tx: number;
  ty: number;
  halfL: number;
  /** End elevations (A at u = -halfL, B at u = +halfL) and the level the horizontal surfaces are measured from. */
  eA: number;
  eB: number;
  datum: number;
  /** Elevations were unknown: the ground is taken as level with the runway. */
  flat: boolean;
  /** Furthest any surface reaches from the runway's middle (m). */
  reach: number;
}

export type SurfaceName = 'strip' | 'approach' | 'take-off' | 'sides' | 'level' | 'cone';
export const SURFACE_WORDS: Record<SurfaceName, string> = {
  strip: 'the runway strip',
  approach: 'the approach surface',
  'take-off': 'the take-off surface',
  sides: 'the side (transitional) surface',
  level: 'the level surface 45 m up',
  cone: 'the cone round the level surface',
};

export function prepareRunway(id: string, choice: RunwayChoice): PreparedRunway | null {
  const dims = dimsOf(choice);
  if (!dims) return null;
  const [ax, ay] = toXY(choice.ends[0][0], choice.ends[0][1]);
  const [bx, by] = toXY(choice.ends[1][0], choice.ends[1][1]);
  const len = Math.hypot(bx - ax, by - ay);
  if (!(len > 0)) return null;
  const known = choice.elevM.filter((v): v is number => typeof v === 'number');
  const flat = known.length === 0;
  const eA = choice.elevM[0] ?? known[0] ?? 0;
  const eB = choice.elevM[1] ?? known[0] ?? 0;
  const approachLen = dims.approach1M + dims.approach2M + dims.approachFlatM;
  const reach =
    len / 2 +
    Math.max(
      dims.innerRadiusM + (dims.conicalPct > 0 ? dims.conicalHeightM / (dims.conicalPct / 100) : 0) + dims.edgeM,
      dims.edgeM + approachLen + dims.approachInnerM / 2 + approachLen * (dims.approachDivPct / 100) + (dims.transitionalPct > 0 ? dims.innerHeightM / (dims.transitionalPct / 100) : 0),
      dims.edgeM + dims.takeoffM + dims.takeoffFinalM / 2,
      dims.stripHalfM + (dims.transitionalPct > 0 ? dims.innerHeightM / (dims.transitionalPct / 100) : 0),
    );
  return { id, name: choice.name ?? 'Runway', dims, mx: (ax + bx) / 2, my: (ay + by) / 2, tx: (bx - ax) / len, ty: (by - ay) / len, halfL: len / 2, eA, eB, datum: (eA + eB) / 2, flat, reach };
}

/** Approach height above the end's level, r metres past the start of the approach surface (Infinity beyond it). */
function approachRise(d: RunwayDims, r: number): number {
  let h = 0;
  let left = r;
  for (const [len, pct] of [[d.approach1M, d.approach1Pct], [d.approach2M, d.approach2Pct], [d.approachFlatM, 0]] as const) {
    if (len <= 0) continue;
    if (left <= len) return h + left * (pct / 100);
    h += len * (pct / 100);
    left -= len;
  }
  return Infinity;
}

/** Distance from (u, v) to the segment u in [-s, s] on v = 0. */
const toSegment = (u: number, v: number, s: number): number => Math.hypot(Math.max(0, Math.abs(u) - s), v);

/**
 * The lowest surface over a spot (m above sea level, Infinity when no surface covers it) and its name. Spots inside
 * the runway strip are limited at the runway's own level ("strip").
 */
export function surfaceAt(rw: PreparedRunway, x: number, y: number): { limit: number; surface: SurfaceName | null } {
  const d = rw.dims;
  const px = x - rw.mx;
  const py = y - rw.my;
  if (px * px + py * py > rw.reach * rw.reach) return { limit: Infinity, surface: null };
  const u = px * rw.tx + py * rw.ty;
  const v = Math.abs(-px * rw.ty + py * rw.tx);
  const top = rw.datum + d.innerHeightM;
  const tr = d.transitionalPct / 100;
  let limit = Infinity;
  let surface: SurfaceName | null = null;
  const take = (h: number, name: SurfaceName): void => {
    if (h < limit) {
      limit = h;
      surface = name;
    }
  };
  // Along the strip: the strip itself, then the sides rising to the level surface's height.
  const stripEnd = rw.halfL + d.edgeM;
  if (Math.abs(u) <= stripEnd) {
    const t = Math.max(-1, Math.min(1, u / rw.halfL));
    const e = rw.eA + ((t + 1) / 2) * (rw.eB - rw.eA);
    if (v <= d.stripHalfM) take(e, 'strip');
    else if (tr > 0) {
      const h = e + (v - d.stripHalfM) * tr;
      if (h <= top) take(h, 'sides');
    }
  }
  // Off each end: approach (with its own sides) and take-off.
  for (const s of [-1, 1] as const) {
    const past = s * u - rw.halfL;
    const r = past - d.edgeM;
    if (r < 0) continue;
    const e = s < 0 ? rw.eA : rw.eB;
    const rise = approachRise(d, r);
    if (Number.isFinite(rise) && d.approachInnerM > 0) {
      const w = d.approachInnerM / 2 + r * (d.approachDivPct / 100);
      if (v <= w) take(e + rise, 'approach');
      else if (tr > 0) {
        const h = e + rise + (v - w) * tr;
        if (h <= top) take(h, 'sides');
      }
    }
    if (d.takeoffM > 0 && r <= d.takeoffM && d.takeoffInnerM > 0) {
      const w = Math.min(d.takeoffInnerM / 2 + r * (d.takeoffDivPct / 100), d.takeoffFinalM / 2);
      if (v <= w) take(e + r * (d.takeoffPct / 100), 'take-off');
    }
  }
  // Round the strip ends: the level surface, then the cone.
  if (d.innerRadiusM > 0) {
    const D = toSegment(u, v, stripEnd);
    if (D <= d.innerRadiusM) take(top, 'level');
    else if (d.conicalHeightM > 0 && d.conicalPct > 0) {
      const rise = (D - d.innerRadiusM) * (d.conicalPct / 100);
      if (rise <= d.conicalHeightM) take(top + rise, 'cone');
    }
  }
  return { limit, surface };
}

/** Whether a spot is within the turbulence gap of the runway (any height). */
export function inWake(rw: PreparedRunway, x: number, y: number, rotorM: number): boolean {
  if (!(rw.dims.wakeD > 0)) return false;
  const px = x - rw.mx;
  const py = y - rw.my;
  const u = px * rw.tx + py * rw.ty;
  const v = -px * rw.ty + py * rw.tx;
  return toSegment(u, v, rw.halfL) <= rw.dims.wakeD * rotorM;
}

export interface TurbineSize {
  hubM: number;
  rotorM: number;
}
/** Ground to blade tip. */
export const tipHeight = (t: TurbineSize): number => t.hubM + t.rotorM / 2;

/** What the surfaces allow at a spot, for the card: the tallest tip before the lowest surface, and which one. */
export interface SpotAnswer {
  /** Ground elevation used (m), null when unknown (taken level with the runway). */
  groundM: number | null;
  /** Tallest turbine (ground to blade tip) before it reaches a surface; Infinity when no surface is over the spot. */
  maxTipM: number;
  surface: SurfaceName | null;
  runwayId: string | null;
  /** In a runway's turbulence gap (applies at any height). */
  wake: boolean;
  /** Whether a turbine of this size would poke through (or is in the turbulence gap). */
  pokes: boolean;
}

/** Ground elevation at a spot from a grid (nearest cell), or null. */
export function groundAt(grid: TerrainGrid | null | undefined, x: number, y: number): number | null {
  if (!grid) return null;
  const c = Math.round((x - grid.x0) / grid.step);
  const r = Math.round((y - grid.y0) / grid.step);
  if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) return null;
  const z = grid.z[r * grid.cols + c]!;
  return Number.isFinite(z) ? z : null;
}

export function spotAnswer(runways: readonly PreparedRunway[], lon: number, lat: number, turbine: TurbineSize, grid: TerrainGrid | null | undefined): SpotAnswer {
  const [x, y] = toXY(lon, lat);
  const g = groundAt(grid, x, y);
  const best: SpotAnswer = { groundM: g, maxTipM: Infinity, surface: null, runwayId: null, wake: false, pokes: false };
  for (const rw of runways) {
    const s = surfaceAt(rw, x, y);
    const max = s.limit - (g ?? rw.datum);
    if (max < best.maxTipM) {
      best.maxTipM = max;
      best.surface = s.surface;
      best.runwayId = rw.id;
    }
    if (inWake(rw, x, y, turbine.rotorM)) {
      best.wake = true;
      best.runwayId ??= rw.id;
    }
  }
  best.pokes = best.wake || tipHeight(turbine) > best.maxTipM;
  return best;
}

/**
 * Where this turbine would poke through any runway's surfaces (or sit in a turbulence gap), as rectangles
 * [x0, y0, x1, y1] in EPSG:7855 metres within the box. Spots are the elevation grid's cells when there is one (its
 * ground elevation), else `stepM` (25 m) cells over the box taken level with each runway. Runs of cells along a row are
 * joined. `skip`: a box left out (where another pass has drawn with the ground heights).
 */
export function zoneRects(
  runways: readonly PreparedRunway[],
  turbine: TurbineSize,
  grid: TerrainGrid | null | undefined,
  box: [number, number, number, number],
  opts: { stepM?: number; skip?: [number, number, number, number]; reasons?: string[] } = {},
): [number, number, number, number][] {
  if (!runways.length) return [];
  const tip = tipHeight(turbine);
  const step = grid?.step ?? opts.stepM ?? 25;
  const skip = opts.skip;
  const x0 = grid ? grid.x0 : Math.floor(box[0] / step) * step;
  const y0 = grid ? grid.y0 : Math.floor(box[1] / step) * step;
  const c0 = Math.max(0, Math.floor((box[0] - x0) / step));
  const r0 = Math.max(0, Math.floor((box[1] - y0) / step));
  const c1 = grid ? Math.min(grid.cols - 1, Math.ceil((box[2] - x0) / step)) : Math.ceil((box[2] - x0) / step);
  const r1 = grid ? Math.min(grid.rows - 1, Math.ceil((box[3] - y0) / step)) : Math.ceil((box[3] - y0) / step);
  // Only runways whose surfaces reach the box.
  const near = runways.filter((rw) => rw.mx + rw.reach >= box[0] && rw.mx - rw.reach <= box[2] && rw.my + rw.reach >= box[1] && rw.my - rw.reach <= box[3]);
  if (!near.length) return [];
  const out: [number, number, number, number][] = [];
  const h = step / 2;
  const reasons = opts.reasons;
  for (let r = r0; r <= r1; r++) {
    const y = y0 + r * step;
    let runStart = -1;
    let runWhy = '';
    const close = (cEnd: number): void => {
      out.push([x0 + runStart * step - h, y - h, x0 + cEnd * step + h, y + h]);
      reasons?.push(runWhy);
      runStart = -1;
    };
    for (let c = c0; c <= c1 + 1; c++) {
      let why: string | null = null;
      if (c <= c1) {
        const x = x0 + c * step;
        if (skip && x >= skip[0] && x <= skip[2] && y >= skip[1] && y <= skip[3]) {
          if (runStart >= 0) close(c - 1);
          continue;
        }
        const g = grid ? groundAt(grid, x, y) : null;
        for (let k = 0; k < near.length; k++) {
          const rw = near[k]!;
          const ground = g ?? rw.datum;
          if (inWake(rw, x, y, turbine.rotorM)) {
            why = 'wake';
            break;
          }
          const s = surfaceAt(rw, x, y);
          if (ground + tip > s.limit) {
            // Which runway and surface made it red (`reasons`): its edge can follow that surface's outline.
            why = `${runways.indexOf(rw)}|${s.surface ?? ''}`;
            break;
          }
        }
      }
      if (why !== null && runStart >= 0 && reasons && why !== runWhy) close(c - 1);
      if (why !== null && runStart < 0) {
        runStart = c;
        runWhy = why;
      } else if (why === null && runStart >= 0) close(c - 1);
    }
  }
  return out;
}

/** The prepared runways of an AOI's choices ("not relevant" and unreadable ones left out), in id order. */
export function preparedRunways(choices: RunwayChoices): PreparedRunway[] {
  return Object.keys(choices)
    .sort()
    .map((id) => prepareRunway(id, choices[id]!))
    .filter((r): r is PreparedRunway => r !== null);
}

/**
 * The airports rule's round-buffer centres (airport points and runway middles) that a chosen runway replaces: every
 * point within 2 km of a runway with a choice (its own middle and its airport's point), "not relevant" included.
 */
export const REPLACE_WITHIN_M = 2000;
export function withoutChosenAirports<T extends { g: { type: string; coordinates: unknown } }>(sources: readonly T[], choices: RunwayChoices): T[] {
  const mids = Object.values(choices).map((c) => {
    const [ax, ay] = toXY(c.ends[0][0], c.ends[0][1]);
    const [bx, by] = toXY(c.ends[1][0], c.ends[1][1]);
    return [(ax + bx) / 2, (ay + by) / 2, Math.hypot(bx - ax, by - ay) / 2] as const;
  });
  if (!mids.length) return [...sources];
  return sources.filter((f) => {
    if (f.g?.type !== 'Point') return true;
    const p = f.g.coordinates as number[];
    const [x, y] = toXY(p[0]!, p[1]!);
    return !mids.some(([mx, my, hl]) => Math.hypot(x - mx, y - my) <= hl + REPLACE_WITHIN_M);
  });
}

// ---------------------------------------------------------------------------------------------
// Shapes for the map (outlines) and the 3D view (slabs), lon/lat.
// ---------------------------------------------------------------------------------------------
type Ring = [number, number][];
const ringOf = (rw: PreparedRunway, pts: [number, number][]): Ring => {
  const ring = pts.map(([u, v]) => toLonLat(rw.mx + u * rw.tx - v * rw.ty, rw.my + u * rw.ty + v * rw.tx));
  ring.push(ring[0]!);
  return ring;
};

/** A racetrack round the segment u in [-s, s] with radius R, in (u, v). */
function racetrack(s: number, R: number, n = 24): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / n;
    pts.push([s + R * Math.cos(a), R * Math.sin(a)]);
  }
  for (let i = 0; i <= n; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / n;
    pts.push([-s + R * Math.cos(a), R * Math.sin(a)]);
  }
  return pts;
}

/** Outlines of a runway's surfaces on the ground (lon/lat rings), for the map. */
/** The surfaces' outlines in EPSG:7855 metres (the same shapes as surfaceOutlines). */
export function surfaceFootprints(rw: PreparedRunway): { kind: SurfaceName; ring: [number, number][] }[] {
  return surfaceOutlines(rw).map((o) => ({ kind: o.kind, ring: o.ring.map(([lon, lat]) => toXY(lon!, lat!)) }));
}

export function surfaceOutlines(rw: PreparedRunway): { kind: SurfaceName; ring: Ring }[] {
  const d = rw.dims;
  const out: { kind: SurfaceName; ring: Ring }[] = [];
  const stripEnd = rw.halfL + d.edgeM;
  out.push({ kind: 'strip', ring: ringOf(rw, [[-stripEnd, -d.stripHalfM], [stripEnd, -d.stripHalfM], [stripEnd, d.stripHalfM], [-stripEnd, d.stripHalfM]]) });
  const aLen = d.approach1M + d.approach2M + d.approachFlatM;
  for (const s of [-1, 1]) {
    if (aLen > 0 && d.approachInnerM > 0) {
      const w0 = d.approachInnerM / 2;
      const w1 = w0 + aLen * (d.approachDivPct / 100);
      const u0 = s * (rw.halfL + d.edgeM);
      const u1 = s * (rw.halfL + d.edgeM + aLen);
      out.push({ kind: 'approach', ring: ringOf(rw, [[u0, -w0], [u1, -w1], [u1, w1], [u0, w0]]) });
    }
    if (d.takeoffM > 0 && d.takeoffInnerM > 0) {
      const w0 = d.takeoffInnerM / 2;
      const wf = d.takeoffFinalM / 2;
      const rf = d.takeoffDivPct > 0 ? Math.min(d.takeoffM, (wf - w0) / (d.takeoffDivPct / 100)) : d.takeoffM;
      const u0 = s * (rw.halfL + d.edgeM);
      const uf = s * (rw.halfL + d.edgeM + Math.max(0, rf));
      const u1 = s * (rw.halfL + d.edgeM + d.takeoffM);
      const wAt = Math.min(wf, w0 + Math.max(0, rf) * (d.takeoffDivPct / 100));
      out.push({ kind: 'take-off', ring: ringOf(rw, [[u0, -w0], [uf, -wAt], [u1, -wAt], [u1, wAt], [uf, wAt], [u0, w0]]) });
    }
  }
  if (d.innerRadiusM > 0) {
    out.push({ kind: 'level', ring: ringOf(rw, racetrack(stripEnd, d.innerRadiusM)) });
    if (d.conicalHeightM > 0 && d.conicalPct > 0) out.push({ kind: 'cone', ring: ringOf(rw, racetrack(stripEnd, d.innerRadiusM + d.conicalHeightM / (d.conicalPct / 100))) });
  }
  return out;
}

/** One translucent slab of the 3D view: a ground shape between two heights above the runway's level (m). */
export interface Slab {
  kind: SurfaceName;
  ring: Ring;
  hole?: Ring;
  base: number;
  top: number;
}

/**
 * The surfaces as thin slabs for a 3D view: each sloping surface cut into bands (approach and take-off every 250 m,
 * sides every 5 m of height, the cone every 10 m), each band at its middle height. Heights are above the runway's
 * level (its two ends' average).
 */
export function surfaceSlabs(rw: PreparedRunway, thickness = 3): Slab[] {
  const d = rw.dims;
  const out: Slab[] = [];
  const stripEnd = rw.halfL + d.edgeM;
  const slab = (kind: SurfaceName, pts: [number, number][], h: number, hole?: [number, number][]): void => {
    const base = Math.max(0, h - thickness / 2);
    out.push({ kind, ring: ringOf(rw, pts), ...(hole ? { hole: ringOf(rw, hole) } : {}), base, top: base + thickness });
  };
  const top = d.innerHeightM;
  const tr = d.transitionalPct / 100;
  // Sides along the strip, in bands of 5 m height.
  if (tr > 0) {
    for (let h = 0; h < top; h += 5) {
      const v0 = d.stripHalfM + h / tr;
      const v1 = d.stripHalfM + Math.min(top, h + 5) / tr;
      for (const sv of [-1, 1]) slab('sides', [[-stripEnd, sv * v0], [stripEnd, sv * v0], [stripEnd, sv * v1], [-stripEnd, sv * v1]], h + 2.5);
    }
  }
  const aLen = d.approach1M + d.approach2M + d.approachFlatM;
  for (const s of [-1, 1]) {
    const endRise = (s < 0 ? rw.eA : rw.eB) - rw.datum;
    const band = (kind: SurfaceName, r0: number, r1: number, w0: number, w1: number, h: number): void => {
      const u0 = s * (rw.halfL + d.edgeM + r0);
      const u1 = s * (rw.halfL + d.edgeM + r1);
      slab(kind, [[u0, -w0], [u1, -w1], [u1, w1], [u0, w0]], h + endRise);
    };
    for (let r = 0; aLen > 0 && d.approachInnerM > 0 && r < aLen; r += 250) {
      const r1 = Math.min(aLen, r + 250);
      const w = (q: number): number => d.approachInnerM / 2 + q * (d.approachDivPct / 100);
      band('approach', r, r1, w(r), w(r1), approachRise(d, (r + r1) / 2));
    }
    for (let r = 0; d.takeoffM > 0 && d.takeoffInnerM > 0 && r < d.takeoffM; r += 250) {
      const r1 = Math.min(d.takeoffM, r + 250);
      const w = (q: number): number => Math.min(d.takeoffFinalM / 2, d.takeoffInnerM / 2 + q * (d.takeoffDivPct / 100));
      band('take-off', r, r1, w(r), w(r1), ((r + r1) / 2) * (d.takeoffPct / 100));
    }
  }
  if (d.innerRadiusM > 0) {
    slab('level', racetrack(stripEnd, d.innerRadiusM), top);
    const cp = d.conicalPct / 100;
    if (d.conicalHeightM > 0 && cp > 0) {
      for (let h = 0; h < d.conicalHeightM; h += 10) {
        const R0 = d.innerRadiusM + h / cp;
        const R1 = d.innerRadiusM + Math.min(d.conicalHeightM, h + 10) / cp;
        slab('cone', racetrack(stripEnd, R1), top + h + 5, racetrack(stripEnd, R0));
      }
    }
  }
  return out;
}

/** Plain words for a height: "240 m", or "no limit from these surfaces". */
export function maxTipWords(a: SpotAnswer, turbine: TurbineSize): string {
  if (a.wake) return 'In the turbulence gap: any turbine counts here';
  if (!Number.isFinite(a.maxTipM)) return 'No runway surface over this spot';
  const max = Math.max(0, Math.floor(a.maxTipM + 1e-6));
  const words = `Up to about ${max.toLocaleString('en-AU')} m to the blade tip before ${SURFACE_WORDS[a.surface ?? 'level']}`;
  return tipHeight(turbine) > a.maxTipM ? `${words}; this turbine (${Math.round(tipHeight(turbine))} m) pokes through` : words;
}

/**
 * How far this turbine's zone reaches on level ground (level with the runway): off the ends (past the runway end,
 * along its line) and off the sides (from the centreline, square to it at the middle), to the nearest 25 m.
 */
export function zoneReach(rw: PreparedRunway, turbine: TurbineSize): { endM: number; sideM: number } {
  const tip = tipHeight(turbine);
  const walk = (dx: number, dy: number, from: number): number => {
    let last = 0;
    for (let d = 0; d <= rw.reach; d += 25) {
      const x = rw.mx + dx * (from + d);
      const y = rw.my + dy * (from + d);
      const ground = rw.datum;
      if (inWake(rw, x, y, turbine.rotorM) || ground + tip > surfaceAt(rw, x, y).limit) last = d;
    }
    return last;
  };
  const end = Math.max(walk(rw.tx, rw.ty, rw.halfL), walk(-rw.tx, -rw.ty, rw.halfL));
  const side = Math.max(walk(-rw.ty, rw.tx, 0), walk(rw.ty, -rw.tx, 0));
  return { endM: end, sideM: side };
}
