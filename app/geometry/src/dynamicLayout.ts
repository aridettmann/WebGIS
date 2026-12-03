// PROTOTYPE (not used by the app): a turbine layout driven by the wind rose and by the ground.
//
//   1. Rose-shaped spacing. The rose's shares are folded (a wake matters both ways along a line), smoothed, and turned
//      into a required clear distance for every bearing of the line joining two turbines:
//        d(b) = D × lerp(acrossD, alongD, min(1, r(b) / strongFactor)), never below the model's minimum,
//      where r(b) is the folded, smoothed share relative to an even rose (even rose: r = 1 everywhere).
//      An even rose gives (3 + 8) / 2 = 5.5 D all round; a rose from one direction gives 8 D along it and 3 D across.
//   2. Steep ground: the slope over a pad-sized window (default 90 m) above a limit (default 10%) cannot take a turbine.
//   3. Best sites first: candidate sites on a fine grid are scored (wind at 150 m and terrain position, terrain.ts
//      siteScorer), the best remaining one is placed, its rose-shaped zone is blocked, and so on. Kept turbines stay.
//   4. A rough wake-loss indicator (Jensen / Park top-hat wakes) to COMPARE layouts. It is not an energy yield and the
//      layouts are not wake-optimised.
//
// Rules of thumb (labelled as such in the report): 5-9 rotor diameters along the prevailing wind and 3-5 across; Jensen
// wake decay 0.075 onshore; slope limits around 10% (siting criteria) to 11% (1:9 road gradient). Everything here is
// pure maths in EPSG:7855 metres, deterministic, no DOM and no Node APIs. Preliminary prospecting information only.
//
// Version 2 (end of the file): today's ellipse kept at today's area (24 D²) but fitted to the rose: turned to the
// rose's principal axis (opposite directions folded) and rounder for a more even rose; fed to today's packing.
import { cellAt, type TerrainGrid } from './terrain.ts';

/** One rose sector: the direction the wind blows FROM (degrees clockwise from north) and its share (any units). */
export interface RoseShare {
  deg: number;
  share: number;
}

export interface RoseSpacingParams {
  /** Rotor diameters along the strongest axis. */
  alongD: number;
  /** Rotor diameters across (where the wind hardly ever blows along the line). */
  acrossD: number;
  /** r(b) at or above this (relative to an even rose) gets the full along distance. */
  strongFactor: number;
  /** Width (full width at half height) of the smoothing applied after folding, degrees. */
  kernelDeg: number;
}

export const ROSE_SPACING_DEFAULTS: RoseSpacingParams = { alongD: 8, acrossD: 3, strongFactor: 2, kernelDeg: 40 };

const norm = (d: number): number => ((d % 360) + 360) % 360;

/**
 * The folded, smoothed share for each axis bearing 0..179 (1° steps), relative to an even rose (mean 1). Each sector's
 * share is spread evenly over its width (360 / sectors), opposite directions are added, then a Gaussian of
 * `kernelDeg` full width at half height smooths it around the half circle.
 */
export function axialShare(sectors: readonly RoseShare[], kernelDeg = ROSE_SPACING_DEFAULTS.kernelDeg): Float64Array {
  const total = sectors.reduce((s, x) => s + (x.share > 0 ? x.share : 0), 0);
  const out = new Float64Array(180);
  if (!(total > 0) || sectors.length === 0) return out.fill(1);
  const width = 360 / sectors.length;
  const full = new Float64Array(360);
  for (const s of sectors) {
    if (!(s.share > 0)) continue;
    const per = s.share / total / width;
    // Spread over [deg - width/2, deg + width/2) at 0.1° resolution, summed into whole degrees.
    const steps = Math.max(1, Math.round(width * 10));
    for (let k = 0; k < steps; k++) {
      const a = norm(s.deg - width / 2 + (k + 0.5) * (width / steps));
      full[Math.floor(a) % 360]! += per * (width / steps);
    }
  }
  const folded = new Float64Array(180);
  for (let a = 0; a < 180; a++) folded[a] = full[a]! + full[a + 180]!;
  const sigma = Math.max(0.5, kernelDeg / 2.3548);
  const reach = Math.ceil(4 * sigma);
  const weights: number[] = [];
  for (let k = -reach; k <= reach; k++) weights.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  const wsum = weights.reduce((s, w) => s + w, 0);
  for (let a = 0; a < 180; a++) {
    let v = 0;
    for (let k = -reach; k <= reach; k++) v += folded[(((a + k) % 180) + 180) % 180]! * weights[k + reach]!;
    out[a] = (v / wsum) * 180; // an even rose puts 1/180 in every degree
  }
  return out;
}

export interface RoseSpacing {
  /** Required clear distance (m) for each axis bearing 0..179. */
  table: Float64Array;
  /** Relative share r(b) behind it. */
  share: Float64Array;
  maxM: number;
  minM: number;
  rotorM: number;
}

/** The rose-shaped spacing for a rotor diameter (metres), never below `minM`. */
export function roseSpacing(sectors: readonly RoseShare[], rotorM: number, minM: number, params: RoseSpacingParams = ROSE_SPACING_DEFAULTS): RoseSpacing {
  const share = axialShare(sectors, params.kernelDeg);
  const table = new Float64Array(180);
  let maxM = 0;
  for (let a = 0; a < 180; a++) {
    const t = Math.min(1, share[a]! / params.strongFactor);
    table[a] = Math.max(minM, rotorM * (params.acrossD + (params.alongD - params.acrossD) * t));
    if (table[a]! > maxM) maxM = table[a]!;
  }
  return { table, share, maxM, minM, rotorM };
}

/**
 * Today's ellipse written as a spacing table, so the same placement can be tried with it: the distance from the centre
 * to an ellipse with half-length `alongM` on the axis of the wind from `fromDeg` and half-width `acrossM`.
 */
export function ellipseSpacing(alongM: number, acrossM: number, fromDeg: number, rotorM: number, minM: number): RoseSpacing {
  const table = new Float64Array(180);
  let maxM = 0;
  for (let a = 0; a < 180; a++) {
    const phi = ((a - fromDeg) * Math.PI) / 180;
    const d = 1 / Math.hypot(Math.cos(phi) / alongM, Math.sin(phi) / acrossM);
    table[a] = d;
    if (d > maxM) maxM = d;
  }
  return { table, share: new Float64Array(180).fill(1), maxM, minM, rotorM };
}

/** Area (m²) of a spacing shape: how much room each turbine claims (a quarter of it, roughly, per turbine in a packing). */
export function spacingArea(sp: RoseSpacing): number {
  let a = 0;
  for (let b = 0; b < 180; b++) a += sp.table[b]! ** 2;
  return a * (Math.PI / 180); // ½ ∫ r² dθ over 360° = ∫ r² dθ over 180°
}

/** Bearing (degrees clockwise from north) of the line from (0, 0) to (dx, dy); dx east, dy north. */
export const bearingOf = (dx: number, dy: number): number => norm((Math.atan2(dx, dy) * 180) / Math.PI);

/** The required distance (m) between two turbines whose joining line has this bearing (linear between degrees). */
export function requiredAt(sp: RoseSpacing, bearingDeg: number): number {
  const a = norm(bearingDeg) % 180;
  const i = Math.floor(a);
  const f = a - i;
  return sp.table[i]! * (1 - f) + sp.table[(i + 1) % 180]! * f;
}

export const requiredDistance = (sp: RoseSpacing, dx: number, dy: number): number => requiredAt(sp, bearingOf(dx, dy));

/** The spacing zone around a point as a ring of (x, y) points in metres, for drawing. */
export function spacingShape(sp: RoseSpacing, x: number, y: number, steps = 144): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k < steps; k++) {
    const b = (360 * k) / steps;
    const d = requiredAt(sp, b);
    const rad = (b * Math.PI) / 180;
    out.push([x + d * Math.sin(rad), y + d * Math.cos(rad)]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Steep ground.
// ---------------------------------------------------------------------------------------------
export const DEFAULT_SLOPE_LIMIT_PCT = 10;
export const DEFAULT_SLOPE_WINDOW_M = 90;

/**
 * Slope (percent) of every cell, measured across a window of about `windowM` (central differences between the cells
 * half the window away east-west and north-south; at least one cell). NaN where a neighbour is missing. With 25 m
 * cells and 90 m the half-distance rounds to 50 m (a 100 m window).
 */
export function padSlope(g: TerrainGrid, windowM = DEFAULT_SLOPE_WINDOW_M): { slope: Float32Array; windowM: number } {
  const k = Math.max(1, Math.round(windowM / 2 / g.step));
  const slope = new Float32Array(g.cols * g.rows).fill(NaN);
  const at = (c: number, r: number): number => (c < 0 || r < 0 || c >= g.cols || r >= g.rows ? NaN : g.z[r * g.cols + c]!);
  const span = 2 * k * g.step;
  for (let r = 0; r < g.rows; r++) {
    for (let c = 0; c < g.cols; c++) {
      const e = at(c + k, r);
      const w = at(c - k, r);
      const n = at(c, r + k);
      const s = at(c, r - k);
      if (![e, w, n, s].every(Number.isFinite)) continue;
      slope[r * g.cols + c] = Math.hypot((e - w) / span, (n - s) / span) * 100;
    }
  }
  return { slope, windowM: span };
}

/** The slope (percent) at a point, or NaN (no data / outside the grid). */
export function slopeAt(g: TerrainGrid, slope: Float32Array, x: number, y: number): number {
  const i = cellAt(g, x, y);
  return i < 0 ? NaN : slope[i]!;
}

/** Land the slope limit takes away: of the grid cells whose centre is fillable, how many are too steep (ha). */
export function slopeRemoval(g: TerrainGrid, slope: Float32Array, limitPct: number, land: FillableArea): { availableHa: number; removedHa: number; maxPct: number } {
  let all = 0;
  let steep = 0;
  let maxPct = 0;
  for (let r = 0; r < g.rows; r++) {
    const y = g.y0 + r * g.step;
    if (y < land.minY || y > land.maxY) continue;
    for (let c = 0; c < g.cols; c++) {
      const x = g.x0 + c * g.step;
      if (x < land.minX || x > land.maxX || !land.containsXY(x, y)) continue;
      all++;
      const v = slope[r * g.cols + c]!;
      if (v > limitPct) steep++;
      if (v > maxPct) maxPct = v;
    }
  }
  const cellHa = (g.step * g.step) / 10_000;
  return { availableHa: all * cellHa, removedHa: steep * cellHa, maxPct };
}

// ---------------------------------------------------------------------------------------------
// Best sites first.
// ---------------------------------------------------------------------------------------------
export interface FillableArea {
  containsXY(x: number, y: number): boolean;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface Pt {
  x: number;
  y: number;
}

export interface BestFirstInput {
  land: FillableArea;
  spacing: RoseSpacing;
  /** Site score (higher is better); ties go to the more southerly, then westerly site. */
  score: (x: number, y: number) => number;
  /** Sites that cannot take a turbine (steep ground). */
  blocked?: (x: number, y: number) => boolean;
  /** Kept turbines: placed first, whatever the ground and the score. */
  kept?: readonly Pt[];
  /** Candidate grid step, metres (default 50). */
  stepM?: number;
}

export interface BestFirstResult {
  /** Kept first, then the new turbines in the order they were placed. */
  points: Pt[];
  candidates: number;
  blocked: number;
}

/** Turbines whose clear distance to every other is at least the rose-shaped distance; a grid of cells for speed. */
class RoseIndex {
  private readonly cells = new Map<string, Pt[]>();
  private readonly sp: RoseSpacing;
  constructor(sp: RoseSpacing) {
    this.sp = sp;
  }
  private key(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }
  add(p: Pt): void {
    const k = this.key(Math.floor(p.x / this.sp.maxM), Math.floor(p.y / this.sp.maxM));
    const list = this.cells.get(k);
    if (list) list.push(p);
    else this.cells.set(k, [p]);
  }
  fits(x: number, y: number): boolean {
    const cx = Math.floor(x / this.sp.maxM);
    const cy = Math.floor(y / this.sp.maxM);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const p of this.cells.get(this.key(cx + i, cy + j)) ?? []) {
          const dx = x - p.x;
          const dy = y - p.y;
          // 3 cm of room, as the app's generator keeps (positions are saved to 7 decimals).
          if (Math.hypot(dx, dy) < requiredDistance(this.sp, dx, dy) + 0.03) return false;
        }
    return true;
  }
}

/** Places the best remaining site, blocks its zone, repeats. Deterministic. */
export function placeBestFirst(input: BestFirstInput): BestFirstResult {
  const step = input.stepM ?? 50;
  const { land } = input;
  const kept = [...(input.kept ?? [])];
  const index = new RoseIndex(input.spacing);
  for (const p of kept) index.add(p);
  const sites: { x: number; y: number; s: number }[] = [];
  let blocked = 0;
  if (land.maxX > land.minX && land.maxY > land.minY) {
    for (let y = Math.ceil(land.minY / step) * step; y <= land.maxY; y += step) {
      for (let x = Math.ceil(land.minX / step) * step; x <= land.maxX; x += step) {
        if (!land.containsXY(x, y)) continue;
        if (input.blocked?.(x, y)) {
          blocked++;
          continue;
        }
        const s = input.score(x, y);
        sites.push({ x, y, s: Number.isFinite(s) ? s : 0 });
      }
    }
  }
  sites.sort((a, b) => b.s - a.s || a.y - b.y || a.x - b.x);
  const points: Pt[] = [...kept];
  for (const site of sites) {
    if (!index.fits(site.x, site.y)) continue;
    const p = { x: site.x, y: site.y };
    points.push(p);
    index.add(p);
  }
  return { points, candidates: sites.length, blocked };
}

/** Pairs closer than the rose-shaped distance (for checking a layout, including today's generator's). */
export function roseConflicts(points: readonly Pt[], sp: RoseSpacing): number {
  let n = 0;
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++) {
      const dx = points[j]!.x - points[i]!.x;
      const dy = points[j]!.y - points[i]!.y;
      if (Math.hypot(dx, dy) + 0.01 < requiredDistance(sp, dx, dy)) n++;
    }
  return n;
}

// ---------------------------------------------------------------------------------------------
// Rough wake-loss indicator (for comparing layouts only).
// ---------------------------------------------------------------------------------------------
export interface WakeParams {
  /** Thrust coefficient. */
  ct: number;
  /** Wake decay constant (0.075 onshore). */
  k: number;
  /** Directions tried within each sector, degrees either side of its centre (averaged). */
  spreadDeg: readonly number[];
}

export const WAKE_DEFAULTS: WakeParams = { ct: 0.8, k: 0.075, spreadDeg: [-10, -5, 0, 5, 10] };

/**
 * Indicative wake loss (0-1): for each wind direction, every turbine's speed deficit from the turbines upwind of it
 * (Jensen / Park top-hat wake: deficit (1 − √(1 − Ct)) × (R / (R + k·x))² inside a wake of radius R + k·x, combined as
 * the root of the sum of squares), turned into power as (1 − deficit)³, averaged over turbines, weighted by how often
 * the wind blows from each sector. Same free wind everywhere; no terrain, no turbulence, no yield.
 */
export function wakeLoss(points: readonly Pt[], sectors: readonly RoseShare[], rotorM: number, params: WakeParams = WAKE_DEFAULTS): number {
  if (points.length < 2) return 0;
  const total = sectors.reduce((s, x) => s + (x.share > 0 ? x.share : 0), 0);
  if (!(total > 0)) return 0;
  const R = rotorM / 2;
  const a = 1 - Math.sqrt(1 - params.ct);
  let loss = 0;
  for (const sector of sectors) {
    if (!(sector.share > 0)) continue;
    let sectorLoss = 0;
    for (const off of params.spreadDeg) {
      // Wind FROM θ blows towards θ + 180: unit vector of travel (east, north).
      const to = ((sector.deg + off + 180) * Math.PI) / 180;
      const ux = Math.sin(to);
      const uy = Math.cos(to);
      let power = 0;
      for (let j = 0; j < points.length; j++) {
        let sum2 = 0;
        for (let i = 0; i < points.length; i++) {
          if (i === j) continue;
          const dx = points[j]!.x - points[i]!.x;
          const dy = points[j]!.y - points[i]!.y;
          const x = dx * ux + dy * uy; // downwind distance from i to j
          if (x <= 0) continue;
          const r = Math.abs(dx * uy - dy * ux);
          const rw = R + params.k * x;
          if (r > rw) continue;
          const d = a * (R / rw) ** 2;
          sum2 += d * d;
        }
        power += (1 - Math.min(1, Math.sqrt(sum2))) ** 3;
      }
      sectorLoss += 1 - power / points.length;
    }
    loss += (sector.share / total) * (sectorLoss / params.spreadDeg.length);
  }
  return loss;
}

// ---------------------------------------------------------------------------------------------
// Version 2: a rose-fitted ellipse at today's area, fed to today's packing.
// ---------------------------------------------------------------------------------------------
/**
 * The rose's principal axis with opposite directions folded together (doubled angles):
 *   axis = ½ · atan2(Σ w sin 2b, Σ w cos 2b), R = |Σ w e^(i·2b)| / Σ w.
 * `axisDeg` is a bearing 0-180 (clockwise from north) of the line along which the wind most often blows (wind from
 * either end counts the same); R is 0 for a rose with no preferred line (even) and 1 for wind along one line only.
 */
export function roseAxis(sectors: readonly RoseShare[]): { axisDeg: number; R: number } {
  let c = 0;
  let s = 0;
  let total = 0;
  for (const x of sectors) {
    if (!(x.share > 0)) continue;
    const a = (2 * x.deg * Math.PI) / 180;
    c += x.share * Math.cos(a);
    s += x.share * Math.sin(a);
    total += x.share;
  }
  if (!(total > 0)) return { axisDeg: 0, R: 0 };
  const axis = (0.5 * Math.atan2(s, c) * 180) / Math.PI;
  return { axisDeg: ((axis % 180) + 180) % 180, R: Math.hypot(c, s) / total };
}

/** Rotor diameters squared of today's 8 × 3 ellipse: the area every fitted ellipse keeps. */
export const ELLIPSE_AREA_D2 = 24;

export interface FittedEllipse {
  alongM: number;
  acrossM: number;
  /** The axis as a wind direction FROM (degrees), for the generator (its long axis lies along the wind). */
  fromDeg: number;
  R: number;
}

/**
 * The ellipse for a rose at today's area: across = lerp(√24 D, 3 D, min(1, R / Rref)), along = 24 D² / across, neither
 * under `minM`. An even rose gets a 4.9 D circle; a rose at least as one-directional as Rref gets today's 8 × 3.
 */
export function fittedEllipse(sectors: readonly RoseShare[], rotorM: number, minM: number, Rref: number, areaD2 = ELLIPSE_AREA_D2): FittedEllipse {
  const { axisDeg, R } = roseAxis(sectors);
  const t = Rref > 0 ? Math.min(1, R / Rref) : 1;
  const round = Math.sqrt(areaD2);
  const acrossD = round + (3 - round) * t;
  const across = Math.max(minM, acrossD * rotorM);
  const along = Math.max(across, minM, (areaD2 * rotorM * rotorM) / across);
  return { alongM: along, acrossM: across, fromDeg: axisDeg, R };
}

/** Value at a fraction (0-1) of a sorted list (linear between neighbours). */
export function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const i = Math.floor(pos);
  const f = pos - i;
  return i + 1 < sorted.length ? sorted[i]! * (1 - f) + sorted[i + 1]! * f : sorted[i]!;
}
