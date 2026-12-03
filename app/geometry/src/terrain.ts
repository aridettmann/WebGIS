// Optional terrain screening (docs/spec/03 "Optional terrain screening"): every place is compared with the ground
// 250 m away in eight directions. A place is a VALLEY when it lies at least `valleyM` (default 10 m) below the average
// of those eight, and STEEP when the slope across it (from the ground 250 m north, south, east and west) is more than
// `slopePct` (default 20%). Sites are scored 65% wind (mean 150 m speed) and 35% terrain position (higher than the
// ground around = better), used only to break ties between layouts with the same number of turbines.
// Pure: the elevations come from the server's value grid (GET/POST /api/terrain/grid). Preliminary screening only.

/** Elevations on a square grid in EPSG:7855 metres: cell (c, r) centre = (x0 + c*step, y0 + r*step); row 0 is the
 * southernmost. NaN = no data. `wind` (same cells), when given, is the mean 150 m wind speed. */
export interface TerrainGrid {
  /** Identifies the grid (fingerprints in the land session). */
  id: string;
  x0: number;
  y0: number;
  step: number;
  cols: number;
  rows: number;
  z: Float32Array;
  wind?: Float32Array | null;
}

export interface TerrainLimits {
  slopePct: number;
  valleyM: number;
}
export const DEFAULT_TERRAIN: TerrainLimits = { slopePct: 20, valleyM: 10 };
export const NEIGHBOUR_M = 250;
export const WIND_WEIGHT = 0.65;
export const TERRAIN_WEIGHT = 0.35;

export interface TerrainMeasures {
  /** Slope, percent (NaN where a neighbour is missing). */
  slope: Float32Array;
  /** Height above the average of the eight neighbours, m (negative = lower than the ground around: a valley). */
  tpi: Float32Array;
}

/** Slope and relative height of every cell, from the ground NEIGHBOUR_M away (nearest cells to that distance). */
export function terrainMeasures(g: TerrainGrid, neighbourM = NEIGHBOUR_M): TerrainMeasures {
  const n = g.cols * g.rows;
  const slope = new Float32Array(n).fill(NaN);
  const tpi = new Float32Array(n).fill(NaN);
  const k = Math.max(1, Math.round(neighbourM / g.step));
  const d = Math.max(1, Math.round(neighbourM / Math.SQRT2 / g.step));
  const at = (c: number, r: number): number => (c < 0 || r < 0 || c >= g.cols || r >= g.rows ? NaN : g.z[r * g.cols + c]!);
  const dist = k * g.step;
  for (let r = 0; r < g.rows; r++) {
    for (let c = 0; c < g.cols; c++) {
      const z = g.z[r * g.cols + c]!;
      if (!Number.isFinite(z)) continue;
      const e = at(c + k, r);
      const w = at(c - k, r);
      const nn = at(c, r + k);
      const s = at(c, r - k);
      const ne = at(c + d, r + d);
      const nw = at(c - d, r + d);
      const se = at(c + d, r - d);
      const sw = at(c - d, r - d);
      const eight = [e, w, nn, s, ne, nw, se, sw];
      if (eight.some((v) => !Number.isFinite(v))) continue;
      const i = r * g.cols + c;
      slope[i] = (Math.hypot((e - w) / (2 * dist), (nn - s) / (2 * dist)) * 100);
      tpi[i] = z - eight.reduce((a, b) => a + b, 0) / 8;
    }
  }
  return { slope, tpi };
}

/** 1 = steep, 2 = valley, 3 = both, 0 = neither (or no data). */
export function terrainFlag(slope: number, tpi: number, limits: TerrainLimits): number {
  let f = 0;
  if (Number.isFinite(slope) && slope > limits.slopePct) f |= 1;
  if (Number.isFinite(tpi) && -tpi >= limits.valleyM) f |= 2;
  return f;
}

/** The cell nearest a point (EPSG:7855 metres), or -1 outside the grid. */
export function cellAt(g: Pick<TerrainGrid, 'x0' | 'y0' | 'step' | 'cols' | 'rows'>, x: number, y: number): number {
  const c = Math.round((x - g.x0) / g.step);
  const r = Math.round((y - g.y0) / g.step);
  return c < 0 || r < 0 || c >= g.cols || r >= g.rows ? -1 : r * g.cols + c;
}

const pct = (v: number): string => `${Math.round(v)}%`;

/** Plain words for a place that the rule keeps turbines off. */
export function terrainWords(slope: number, tpi: number, limits: TerrainLimits): string {
  const f = terrainFlag(slope, tpi, limits);
  const parts: string[] = [];
  if (f & 1) parts.push(`On a ${pct(slope)} slope; the limit is ${pct(limits.slopePct)}`);
  if (f & 2) parts.push(`In a valley ${Math.round(-tpi)} m below the ground around it; the limit is ${Math.round(limits.valleyM)} m`);
  return parts.join('; ') || 'Steep ground or valley';
}

/**
 * The flagged cells as rectangles (runs of flagged cells along each row merged), in EPSG:7855 metres; each is
 * [minX, minY, maxX, maxY] of the cells' squares. The land engine unions them.
 */
export function flaggedRects(g: TerrainGrid, m: TerrainMeasures, limits: TerrainLimits): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const h = g.step / 2;
  for (let r = 0; r < g.rows; r++) {
    let start = -1;
    for (let c = 0; c <= g.cols; c++) {
      const i = r * g.cols + c;
      const on = c < g.cols && terrainFlag(m.slope[i]!, m.tpi[i]!, limits) !== 0;
      if (on && start < 0) start = c;
      if (!on && start >= 0) {
        out.push([g.x0 + start * g.step - h, g.y0 + r * g.step - h, g.x0 + (c - 1) * g.step + h, g.y0 + r * g.step + h]);
        start = -1;
      }
    }
  }
  return out;
}

/**
 * Site score 0-1 for breaking ties between layouts with the same number of turbines: 65% wind (mean 150 m speed,
 * scaled between the lowest and highest in the grid) and 35% terrain position (height above the ground around,
 * scaled between -20 m and +20 m). Where the wind is unknown only the terrain counts, and the other way round.
 */
export function siteScorer(g: TerrainGrid, m: TerrainMeasures): (x: number, y: number) => number {
  let wMin = Infinity;
  let wMax = -Infinity;
  if (g.wind) for (const v of g.wind) if (Number.isFinite(v)) {
    if (v < wMin) wMin = v;
    if (v > wMax) wMax = v;
  }
  const span = wMax > wMin ? wMax - wMin : 0;
  return (x, y) => {
    const i = cellAt(g, x, y);
    if (i < 0) return 0;
    const wv = g.wind?.[i];
    const w = span > 0 && wv !== undefined && Number.isFinite(wv) ? (wv - wMin) / span : NaN;
    const t = Number.isFinite(m.tpi[i]!) ? Math.min(1, Math.max(0, (m.tpi[i]! + 20) / 40)) : NaN;
    if (Number.isFinite(w) && Number.isFinite(t)) return WIND_WEIGHT * w + TERRAIN_WEIGHT * t;
    return Number.isFinite(w) ? w : Number.isFinite(t) ? t : 0;
  };
}
