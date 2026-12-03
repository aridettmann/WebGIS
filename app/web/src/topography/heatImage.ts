// Topography heat maps (owner, 26 Nov 2026): the AOI's ground coloured cell by cell, either by height (the AOI's
// lowest ground to its highest in the 27 solid bands of the wind speed maps' Wind Pioneers colours, dark purple to
// cream) or by steepness (flat to 15 degrees and over, blended).
// Cells outside the AOI are left clear. Drawn on the map as one picture laid over the grid's corners. Preliminary
// prospecting information only.
import { fromMga } from '@webgis/geometry/land';
import type { GridLike } from '@webgis/geometry/topography';

/** Low to high ground: the wind speed maps' bands (tools/wind_rasters.py WP_SPEED_BANDS), drawn as solid bands. */
export const HEIGHT_RAMP = [
  '#3b2c4d', '#4b3460', '#614484', '#736dbd', '#9589dd', '#a3b1ea', '#a1d6df', '#83bce6', '#679fce', '#4586a9', '#23967f', '#3eb78c', '#81c784', '#9cb546',
  '#cdcc42', '#f8e474', '#f4b93e', '#ee9a35', '#ee7d31', '#e8552e', '#d03a2d', '#9d3d3d', '#d56665', '#fd9c7d', '#fdcac6', '#f8e7e8', '#fbf3df',
] as const;
/** Flat to steep. */
export const SLOPE_RAMP = ['#ffffcc', '#fed976', '#fd8d3c', '#e31a1c', '#800026'] as const;
/** Steepness at the steep end of the colours (degrees); steeper ground has the same colour. */
export const SLOPE_TOP_DEG = 15;

const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/** Solid bands as 256 colours: each colour over an equal share. */
function bandTable(ramp: readonly string[]): Uint8Array {
  const out = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) out.set(rgb(ramp[Math.min(ramp.length - 1, Math.floor((i / 256) * ramp.length))]!), i * 3);
  return out;
}

/** A ramp as 256 colours (r, g, b, r, g, b, ...). */
function table(ramp: readonly string[]): Uint8Array {
  const stops = ramp.map(rgb);
  const out = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(t));
    const f = t - k;
    for (let ch = 0; ch < 3; ch++) out[i * 3 + ch] = Math.round(stops[k]![ch]! * (1 - f) + stops[k + 1]![ch]! * f);
  }
  return out;
}

/**
 * The picture's pixels (RGBA, north row first): each cell inside the AOI (`mask`) with a value, coloured by where its
 * value lies between `lo` and `hi` (`stepped`: in equal solid bands, one per ramp colour); the rest clear.
 */
export function heatPixels(values: Float32Array, mask: Uint8Array, cols: number, rows: number, ramp: readonly string[], lo: number, hi: number, stepped = false): Uint8ClampedArray {
  const colours = stepped ? bandTable(ramp) : table(ramp);
  const px = new Uint8ClampedArray(cols * rows * 4);
  const span = hi > lo ? hi - lo : 1;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const v = values[i]!;
      if (!mask[i] || !Number.isFinite(v)) continue;
      const k = Math.max(0, Math.min(255, Math.round(((v - lo) / span) * 255)));
      const o = ((rows - 1 - r) * cols + c) * 4;
      px[o] = colours[k * 3]!;
      px[o + 1] = colours[k * 3 + 1]!;
      px[o + 2] = colours[k * 3 + 2]!;
      px[o + 3] = 255;
    }
  return px;
}

/** The picture's corners in lon/lat (top left, top right, bottom right, bottom left): the outer edges of the cells. */
export function heatCorners(g: Pick<GridLike, 'x0' | 'y0' | 'step' | 'cols' | 'rows'>): [number, number][] {
  const w = g.x0 - g.step / 2;
  const s = g.y0 - g.step / 2;
  const e = g.x0 + (g.cols - 0.5) * g.step;
  const n = g.y0 + (g.rows - 0.5) * g.step;
  return [fromMga(w, n), fromMga(e, n), fromMga(e, s), fromMga(w, s)].map(([lon, lat]) => [+lon!.toFixed(7), +lat!.toFixed(7)] as [number, number]);
}

/** The pixels as a PNG data URL (null where the browser cannot draw). */
export function pixelsUrl(px: Uint8ClampedArray, cols: number, rows: number): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(cols, rows);
  img.data.set(px);
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

/** A CSS gradient of a ramp (for the legend); `stepped`: equal solid bands. */
export const rampCss = (ramp: readonly string[], stepped = false): string =>
  stepped
    ? `linear-gradient(to right, ${ramp.map((c, i) => `${c} ${((i / ramp.length) * 100).toFixed(2)}% ${(((i + 1) / ramp.length) * 100).toFixed(2)}%`).join(', ')})`
    : `linear-gradient(to right, ${ramp.join(', ')})`;
