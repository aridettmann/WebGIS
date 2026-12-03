// Topography section (owner, 24 Nov 2026): contour lines and the lowest / highest ground of an AOI, worked out from
// the same 25 m elevation grid as terrain screening (terrain.ts, POST /api/terrain/grid; Geoscience Australia's
// DEM-H 1 second, SRTM radar of February 2000). Pure: EPSG:7855 metres in, metres out. Ground only: trees and
// buildings are not in the elevations. Preliminary prospecting information only.
import type { TerrainGrid } from './terrain.ts';

export type GridLike = Pick<TerrainGrid, 'x0' | 'y0' | 'step' | 'cols' | 'rows' | 'z'>;

/** Contour intervals the section chooses from (m). Under 2 m is below what 1-second radar elevations can tell. */
export const CONTOUR_STEPS = [2, 5, 10, 20, 25, 50, 100] as const;
/** Every fifth contour is an index contour: drawn thicker and labelled. */
export const INDEX_EVERY = 5;

/** About forty lines across the site's relief, never closer than 2 m (a dozen read too coarse: owner, 26 Nov 2026). */
export function contourInterval(reliefM: number): number {
  const want = reliefM / 40;
  return CONTOUR_STEPS.find((s) => s >= want) ?? 100;
}

/** Ground height at a point by bilinear interpolation of the four cells around it (NaN outside or without data). */
export function groundAt(g: GridLike, x: number, y: number): number {
  const fx = (x - g.x0) / g.step;
  const fy = (y - g.y0) / g.step;
  const c = Math.floor(fx);
  const r = Math.floor(fy);
  if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return NaN;
  const c1 = Math.min(c + 1, g.cols - 1);
  const r1 = Math.min(r + 1, g.rows - 1);
  const tx = fx - c;
  const ty = fy - r;
  const a = g.z[r * g.cols + c]!;
  const b = g.z[r * g.cols + c1]!;
  const d = g.z[r1 * g.cols + c]!;
  const e = g.z[r1 * g.cols + c1]!;
  if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(d) && Number.isFinite(e)) {
    return (a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty;
  }
  // A missing neighbour: the nearest cell that has a value, else nothing.
  const near = [
    [tx + ty, a],
    [1 - tx + ty, b],
    [tx + 1 - ty, d],
    [2 - tx - ty, e],
  ].filter(([, v]) => Number.isFinite(v)).sort((p, q) => p[0]! - q[0]!);
  return near.length ? near[0]![1]! : NaN;
}

/**
 * The grid with cells merged in square blocks (their average) until it has at most `maxCells` cells: contours of a large
 * AOI from the 30 m grid took many seconds and froze the page (26 Nov 2026); lines from a coarser grid read the same.
 */
export function coarsened(g: GridLike, maxCells: number): GridLike {
  const f = Math.ceil(Math.sqrt((g.cols * g.rows) / maxCells));
  if (f <= 1) return g;
  const cols = Math.floor(g.cols / f);
  const rows = Math.floor(g.rows / f);
  const z = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let n = 0;
      for (let dr = 0; dr < f; dr++)
        for (let dc = 0; dc < f; dc++) {
          const v = g.z[(r * f + dr) * g.cols + c * f + dc]!;
          if (Number.isFinite(v)) {
            sum += v;
            n++;
          }
        }
      z[r * cols + c] = n ? sum / n : NaN;
    }
  // Each block's average sits at its centre.
  const half = ((f - 1) * g.step) / 2;
  return { x0: g.x0 + half, y0: g.y0 + half, step: g.step * f, cols, rows, z };
}

/** The grid with each cell averaged with its eight neighbours (radar speckle smoothed so contours read cleanly). */
export function smoothed(g: GridLike): Float32Array {
  const out = new Float32Array(g.cols * g.rows).fill(NaN);
  for (let r = 0; r < g.rows; r++) {
    for (let c = 0; c < g.cols; c++) {
      if (!Number.isFinite(g.z[r * g.cols + c]!)) continue;
      let sum = 0;
      let n = 0;
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= g.rows || cc >= g.cols) continue;
          const v = g.z[rr * g.cols + cc]!;
          if (Number.isFinite(v)) {
            sum += v;
            n++;
          }
        }
      out[r * g.cols + c] = sum / n;
    }
  }
  return out;
}

export interface ContourLine {
  /** Height of the line, m above sea level (AHD). */
  level: number;
  /** An index contour (every INDEX_EVERY intervals): thicker, labelled. */
  index: boolean;
  /** EPSG:7855 metres. Closed lines repeat their first point at the end. */
  points: [number, number][];
}

/**
 * Contour lines every `interval` metres by marching squares over the grid's cells, joined into whole lines.
 * A cell with a missing corner is skipped. Saddles are settled by the average of the four corners.
 */
export function contourLines(g: GridLike, interval: number, z: Float32Array = g.z): ContourLine[] {
  const { cols, rows, step, x0, y0 } = g;
  if (!(interval > 0) || cols < 2 || rows < 2) return [];
  // Segments per level, as pairs of edge keys; an edge key names one grid edge (h = to the east, v = to the north).
  const byLevel = new Map<number, { a: number; b: number }[]>();
  // Crossing points by level and edge key (a number: a string key per crossing was slow on large grids).
  const edges = 2 * cols * rows;
  const point = new Map<number, [number, number]>();
  const pointKey = (level: number, key: number): number => Math.round(level / interval) * edges + key;
  const hKey = (c: number, r: number): number => 2 * (r * cols + c);
  const vKey = (c: number, r: number): number => 2 * (r * cols + c) + 1;
  const cross = (key: number, level: number, va: number, vb: number, xa: number, ya: number, xb: number, yb: number): void => {
    const id = pointKey(level, key);
    if (point.has(id)) return;
    const t = (level - va) / (vb - va);
    point.set(id, [xa + (xb - xa) * t, ya + (yb - ya) * t]);
  };
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const bl = z[r * cols + c]!;
      const br = z[r * cols + c + 1]!;
      const tl = z[(r + 1) * cols + c]!;
      const tr = z[(r + 1) * cols + c + 1]!;
      if (!(Number.isFinite(bl) && Number.isFinite(br) && Number.isFinite(tl) && Number.isFinite(tr))) continue;
      const lo = Math.min(bl, br, tl, tr);
      const hi = Math.max(bl, br, tl, tr);
      const first = Math.ceil(lo / interval) * interval;
      const X = x0 + c * step;
      const Y = y0 + r * step;
      for (let level = first; level <= hi; level += interval) {
        // "Above" is >= level, so a corner exactly on the level counts as above (no zero-length crossings).
        const code = (bl >= level ? 1 : 0) | (br >= level ? 2 : 0) | (tr >= level ? 4 : 0) | (tl >= level ? 8 : 0);
        if (code === 0 || code === 15) continue;
        const S = hKey(c, r);
        const N = hKey(c, r + 1);
        const W = vKey(c, r);
        const E = vKey(c + 1, r);
        const edge = (k: number): number => {
          if (k === S) cross(k, level, bl, br, X, Y, X + step, Y);
          else if (k === N) cross(k, level, tl, tr, X, Y + step, X + step, Y + step);
          else if (k === W) cross(k, level, bl, tl, X, Y, X, Y + step);
          else cross(k, level, br, tr, X + step, Y, X + step, Y + step);
          return k;
        };
        const segs: [number, number][] = [];
        switch (code) {
          case 1: case 14: segs.push([W, S]); break;
          case 2: case 13: segs.push([S, E]); break;
          case 3: case 12: segs.push([W, E]); break;
          case 4: case 11: segs.push([E, N]); break;
          case 6: case 9: segs.push([S, N]); break;
          case 7: case 8: segs.push([W, N]); break;
          case 5: case 10: {
            const mid = (bl + br + tl + tr) / 4 >= level;
            // 5 = bottom-left and top-right above.
            if ((code === 5) === mid) segs.push([W, N], [S, E]);
            else segs.push([W, S], [E, N]);
            break;
          }
        }
        let list = byLevel.get(level);
        if (!list) byLevel.set(level, (list = []));
        for (const [a, b] of segs) list.push({ a: edge(a), b: edge(b) });
      }
    }
  }
  const out: ContourLine[] = [];
  const indexStep = interval * INDEX_EVERY;
  for (const [level, segs] of [...byLevel].sort((p, q) => p[0] - q[0])) {
    // Each edge is shared by at most two segments of one level: join them into lines.
    const at = new Map<number, number[]>();
    segs.forEach((s, i) => {
      for (const k of [s.a, s.b]) {
        const l = at.get(k);
        if (l) l.push(i);
        else at.set(k, [i]);
      }
    });
    const used = new Uint8Array(segs.length);
    const walk = (from: number, key: number, keys: number[]): void => {
      let edgeKey = key;
      let seg = from;
      for (;;) {
        const next = at.get(edgeKey)?.find((i) => i !== seg && !used[i]);
        if (next === undefined) return;
        used[next] = 1;
        const s = segs[next]!;
        edgeKey = s.a === edgeKey ? s.b : s.a;
        keys.push(edgeKey);
        seg = next;
      }
    };
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const fwd = [segs[i]!.a, segs[i]!.b];
      walk(i, segs[i]!.b, fwd);
      const back: number[] = [];
      if (fwd[fwd.length - 1] !== fwd[0]) walk(i, segs[i]!.a, back);
      const keys = [...back.reverse(), ...fwd];
      const points = keys.map((k) => point.get(pointKey(level, k))!);
      if (points.length >= 2) out.push({ level, index: Math.abs(level / indexStep - Math.round(level / indexStep)) < 1e-9, points });
    }
  }
  return out;
}

export interface GroundRange {
  min: number;
  max: number;
  /** Where the lowest and highest cells are (EPSG:7855 metres). */
  minAt: [number, number];
  maxAt: [number, number];
  cells: number;
}

type Ring = number[][];

/** Even-odd point in polygon over rings in EPSG:7855 metres (outer rings and holes together). */
export function insideRings(x: number, y: number, rings: readonly Ring[]): boolean {
  let hit = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!;
      const [xj, yj] = ring[j]!;
      if (yi! > y !== yj! > y && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) hit = !hit;
    }
  return hit;
}

/**
 * Which grid cells have their centre inside the rings (1) or not (0), row by row: where the rings' edges cross the row,
 * then the cells between each pair of crossings (even-odd, as insideRings; a cell exactly on a west edge is inside).
 * Testing every cell against every edge took 17 s on a large AOI (26 Nov 2026).
 */
export function insideMask(g: GridLike, rings: readonly Ring[]): Uint8Array {
  const mask = new Uint8Array(g.cols * g.rows);
  const xs: number[] = [];
  for (let r = 0; r < g.rows; r++) {
    const y = g.y0 + r * g.step;
    xs.length = 0;
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const yi = ring[i]![1]!;
        const yj = ring[j]![1]!;
        if (yi > y !== yj > y) {
          const xi = ring[i]![0]!;
          xs.push(((ring[j]![0]! - xi) * (y - yi)) / (yj - yi) + xi);
        }
      }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil((xs[k]! - g.x0) / g.step));
      const to = Math.min(g.cols - 1, Math.ceil((xs[k + 1]! - g.x0) / g.step) - 1);
      for (let c = from; c <= to; c++) {
        const x = g.x0 + c * g.step;
        if (x >= xs[k]! && x < xs[k + 1]!) mask[r * g.cols + c] = 1;
      }
    }
  }
  return mask;
}

/** The lowest and highest ground among cells whose centre lies inside the rings (null when none has a value). */
export function groundRange(g: GridLike, rings: readonly Ring[], mask: Uint8Array = insideMask(g, rings)): GroundRange | null {
  let out: GroundRange | null = null;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const v = g.z[i]!;
    if (!Number.isFinite(v)) continue;
    const r = Math.floor(i / g.cols);
    const at: [number, number] = [g.x0 + (i - r * g.cols) * g.step, g.y0 + r * g.step];
    if (!out) out = { min: v, max: v, minAt: at, maxAt: at, cells: 0 };
    if (v < out.min) {
      out.min = v;
      out.minAt = at;
    }
    if (v > out.max) {
      out.max = v;
      out.maxAt = at;
    }
    out.cells++;
  }
  return out;
}

/**
 * The steepness of the ground at each cell in degrees (0 = flat), from the height change to the neighbouring cells on
 * each side (one side at an edge or next to a missing value); NaN without a value.
 */
export function slopeDegrees(g: GridLike): Float32Array {
  const out = new Float32Array(g.cols * g.rows).fill(NaN);
  const z = g.z;
  const rise = (i: number, a: number, b: number, ok: (j: number) => boolean): number => {
    const za = ok(a) ? z[a]! : NaN;
    const zb = ok(b) ? z[b]! : NaN;
    if (Number.isFinite(za) && Number.isFinite(zb)) return (zb - za) / (2 * g.step);
    if (Number.isFinite(zb)) return (zb - z[i]!) / g.step;
    if (Number.isFinite(za)) return (z[i]! - za) / g.step;
    return 0;
  };
  for (let r = 0; r < g.rows; r++)
    for (let c = 0; c < g.cols; c++) {
      const i = r * g.cols + c;
      if (!Number.isFinite(z[i]!)) continue;
      const dx = rise(i, i - 1, i + 1, (j) => (j === i - 1 ? c > 0 : c < g.cols - 1));
      const dy = rise(i, i - g.cols, i + g.cols, (j) => (j === i - g.cols ? r > 0 : r < g.rows - 1));
      out[i] = (Math.atan(Math.hypot(dx, dy)) * 180) / Math.PI;
    }
  return out;
}
