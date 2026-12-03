// The picture of a slide ("Add this view"; owner, 21 Nov 2026: pictures good enough for a report or PowerPoint):
// the part of the map beside the panel, rendered at a higher pixel ratio and over closer-in imagery so the picture is up
// to CAPTURE_WIDTH pixels wide whatever the window size (owner, 24 Nov 2026: more detail), with
// a title band (AOI, section, date), a legend of what is drawn, a scale bar, a north arrow and the line
// "Preliminary prospecting information only" drawn onto it. JPEG. Null when the map could not be read.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { drawStation } from '../map/stationIcon';

/** Width of every captured picture, pixels (height follows the window's shape). */
export const CAPTURE_WIDTH = 3200;
export const CAPTURE_QUALITY = 0.9;
/** Largest drawing the map makes, pixels each way (MapLibre's own limit). */
const MAX_CANVAS = 4096;

export interface LegendRow {
  label: string;
  color: string;
  /** station: the terminal station badge, as on the map. */
  kind: 'area' | 'line' | 'point' | 'station';
}

export interface CaptureInfo {
  /** e.g. "AOI 10 V2 · Planning". */
  title: string;
  /** e.g. "21 Nov 2026". */
  date: string;
  legend: LegendRow[];
}

const NICE = [1, 2, 5];
/** A round scale bar length (metres) no longer than `maxM`, and its words ("2 km", "500 m"). */
export function scaleBar(maxM: number): { m: number; words: string } {
  if (!(maxM > 0)) return { m: 0, words: '' };
  const p = 10 ** Math.floor(Math.log10(maxM));
  let m = p;
  for (const n of NICE) if (n * p <= maxM) m = n * p;
  return { m, words: m >= 1000 ? `${m / 1000} km` : `${m} m` };
}

/** Metres per CSS pixel at a latitude and zoom (Web Mercator, 512 px tiles as MapLibre uses). */
export const metresPerPixel = (lat: number, zoom: number): number => (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);

/** Reads the map's picture at `ratio` (inside a render, when the drawing buffer is valid). */
function readCanvas(map: MapLibreMap): Promise<HTMLCanvasElement | null> {
  return new Promise((resolve) => {
    map.once('render', () => {
      try {
        const src = map.getCanvas();
        const c = document.createElement('canvas');
        c.width = src.width;
        c.height = src.height;
        c.getContext('2d')!.drawImage(src, 0, 0);
        c.getContext('2d')!.getImageData(0, 0, 1, 1); // throws on a tainted canvas
        resolve(c);
      } catch {
        resolve(null);
      }
    });
    map.triggerRepaint();
  });
}

const idle = (map: MapLibreMap, ms: number): Promise<void> =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    map.once('idle', () => {
      clearTimeout(t);
      resolve();
    });
    map.triggerRepaint();
  });

/** The pixel ratio to draw at: CAPTURE_WIDTH across the part kept, within the largest drawing, never below the screen's. */
export const captureRatio = (cssW: number, cssH: number, left: number, screen: number): number =>
  Math.max(screen, Math.min(CAPTURE_WIDTH / Math.max(1, cssW - left), MAX_CANVAS / cssW, MAX_CANVAS / cssH));

/** `left`: CSS pixels of the map under the side panel, left out of the picture. `detail` adds closer-in imagery. */
export async function captureMapPicture(map: MapLibreMap, info: CaptureInfo, left = 0, detail?: { add: () => void; remove: () => void }): Promise<string | null> {
  const fullW = map.getContainer().clientWidth || 1;
  const cssW = Math.max(1, fullW - left);
  const old = map.getPixelRatio();
  const ratio = captureRatio(fullW, map.getContainer().clientHeight || 1, left, old);
  let src: HTMLCanvasElement | null = null;
  try {
    detail?.add();
    if (ratio !== old) map.setPixelRatio(ratio);
    await idle(map, 25_000);
    src = await readCanvas(map);
  } finally {
    if (map.getPixelRatio() !== old) map.setPixelRatio(old);
    detail?.remove();
  }
  if (!src) return null;
  const x0 = Math.round((left / fullW) * src.width);
  const out = document.createElement('canvas');
  out.width = Math.min(CAPTURE_WIDTH, src.width - x0);
  out.height = Math.round(src.height * (out.width / (src.width - x0)));
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, x0, 0, src.width - x0, src.height, 0, 0, out.width, out.height);
  const centre = map.getCenter();
  // Metres per output pixel: CSS pixels scaled to the output width.
  const mpp = metresPerPixel(centre.lat, map.getZoom()) * (cssW / out.width);
  decorate(ctx, out.width, out.height, info, mpp, map.getBearing());
  try {
    return out.toDataURL('image/jpeg', CAPTURE_QUALITY);
  } catch {
    return null;
  }
}

/** Title band, legend, scale bar, north arrow and the preliminary line, scaled to the picture. */
export function decorate(ctx: CanvasRenderingContext2D, w: number, h: number, info: CaptureInfo, mpp: number, bearing: number): void {
  const u = w / 1920; // 1 at 1920 px wide
  const font = (px: number, weight = 400): string => `${weight} ${Math.round(px * u)}px "Segoe UI", Arial, sans-serif`;
  const panel = (x: number, y: number, pw: number, ph: number): void => {
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 1 * u;
    ctx.fillRect(x, y, pw, ph);
    ctx.strokeRect(x, y, pw, ph);
  };
  const pad = 18 * u;

  // Title band (top left).
  ctx.font = font(30, 600);
  const titleW = ctx.measureText(info.title).width;
  ctx.font = font(20);
  const dateW = ctx.measureText(info.date).width;
  panel(pad, pad, Math.max(titleW, dateW) + 2 * pad, 86 * u);
  ctx.fillStyle = '#1b1f24';
  ctx.textBaseline = 'top';
  ctx.font = font(30, 600);
  ctx.fillText(info.title, 2 * pad, pad + 12 * u);
  ctx.font = font(20);
  ctx.fillStyle = '#4a525c';
  ctx.fillText(info.date, 2 * pad, pad + 54 * u);

  // Legend (top right).
  const rows = info.legend.slice(0, 12);
  const more = info.legend.length - rows.length;
  if (rows.length) {
    ctx.font = font(19);
    const lineH = 30 * u;
    const textW = Math.max(...rows.map((r) => ctx.measureText(r.label).width), more > 0 ? ctx.measureText(`and ${more} more`).width : 0);
    const pw = textW + 3 * pad + 26 * u;
    const ph = (rows.length + (more > 0 ? 1 : 0)) * lineH + 2 * pad - 8 * u;
    const x = w - pw - pad;
    panel(x, pad, pw, ph);
    rows.forEach((r, i) => {
      const y = pad + pad + i * lineH;
      const sx = x + pad;
      ctx.fillStyle = r.color;
      ctx.strokeStyle = r.color;
      if (r.kind === 'line') {
        ctx.lineWidth = 4 * u;
        ctx.beginPath();
        ctx.moveTo(sx, y + 11 * u);
        ctx.lineTo(sx + 26 * u, y + 11 * u);
        ctx.stroke();
      } else if (r.kind === 'station') {
        drawStation(ctx, sx + 13 * u, y + 11 * u, 22 * u, r.color);
      } else if (r.kind === 'point') {
        ctx.beginPath();
        ctx.arc(sx + 13 * u, y + 11 * u, 7 * u, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.globalAlpha = 0.65;
        ctx.fillRect(sx, y + 2 * u, 26 * u, 18 * u);
        ctx.globalAlpha = 1;
        ctx.lineWidth = 2 * u;
        ctx.strokeRect(sx, y + 2 * u, 26 * u, 18 * u);
      }
      ctx.fillStyle = '#1b1f24';
      ctx.fillText(r.label, sx + 26 * u + pad * 0.6, y);
    });
    if (more > 0) {
      ctx.fillStyle = '#4a525c';
      ctx.fillText(`and ${more} more`, x + pad, pad + pad + rows.length * lineH);
    }
  }

  // Scale bar (bottom left), at most a fifth of the width.
  const bar = scaleBar((w / 5) * mpp);
  if (bar.m > 0 && Number.isFinite(mpp)) {
    const len = bar.m / mpp;
    const x = pad * 1.5;
    const y = h - 70 * u;
    panel(x - 12 * u, y - 36 * u, len + 24 * u, 54 * u);
    ctx.fillStyle = '#1b1f24';
    ctx.fillRect(x, y, len, 6 * u);
    ctx.fillRect(x, y - 8 * u, 3 * u, 14 * u);
    ctx.fillRect(x + len - 3 * u, y - 8 * u, 3 * u, 14 * u);
    ctx.font = font(19, 600);
    ctx.textBaseline = 'bottom';
    ctx.fillText(bar.words, x, y - 6 * u);
  }

  // North arrow (bottom right, above the preliminary line).
  const cx = w - 50 * u;
  const cy = h - 110 * u;
  panel(cx - 30 * u, cy - 50 * u, 60 * u, 92 * u);
  ctx.save();
  ctx.translate(cx, cy + 14 * u);
  ctx.rotate((-bearing * Math.PI) / 180);
  ctx.fillStyle = '#1b1f24';
  ctx.beginPath();
  ctx.moveTo(0, -24 * u);
  ctx.lineTo(12 * u, 14 * u);
  ctx.lineTo(0, 6 * u);
  ctx.lineTo(-12 * u, 14 * u);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.font = font(18, 700);
  ctx.fillStyle = '#1b1f24';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  ctx.fillText('N', cx, cy - 46 * u);
  ctx.textAlign = 'left';

  // The preliminary line (bottom right).
  const words = 'Preliminary prospecting information only';
  ctx.font = font(17);
  const pw = ctx.measureText(words).width + 2 * pad;
  panel(w - pw - pad, h - 44 * u, pw, 30 * u);
  ctx.fillStyle = '#1b1f24';
  ctx.textBaseline = 'middle';
  ctx.fillText(words, w - pw - pad + pad, h - 29 * u);
}
