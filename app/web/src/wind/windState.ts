// The Wind section (docs/spec/05-section-rethink.md "Wind"): its maps, legend rows, rose drawing maths and words.
// Pure (no store, no map, no fetch). Preliminary prospecting information only.
import { CENTRE_TOLERANCE_M, dominantFrom, distanceM, layoutCentre, normDeg, type RoseSector, type WindRose } from '@webgis/geometry/wind';
import type { MultiPolygon, Polygon } from 'geojson';
import type { CatalogLayer, RasterLegend } from '../catalog/types';

/** The five wind maps, in legend order (top to bottom), with their catalogue layer ids. */
export const WIND_MAPS = [
  { key: 'mean', layerId: 'wind-speed-blended-150m', label: 'Mean wind speed at 150 m' },
  { key: 'day', layerId: 'wind-speed-day-150m', label: 'Daytime wind speed at 150 m' },
  { key: 'night', layerId: 'wind-speed-night-150m', label: 'Night-time wind speed at 150 m' },
  { key: 'shear', layerId: 'wind-shear-alpha', label: 'Wind shear (alpha)' },
  { key: 'value', layerId: 'wind-value-power-price', label: 'Wind value (power price)' },
] as const;
export type WindMapKey = (typeof WIND_MAPS)[number]['key'];

/** The mean speed map of the states without Victoria's blended one (Queensland, New South Wales). */
export const GWA_MEAN_ID = 'wind-speed-gwa-150m';

/** This state's wind maps: the mean row is Victoria's blended map where it is built, otherwise the Global Wind Atlas map. */
export function windMaps(layers: readonly CatalogLayer[]): { key: WindMapKey; layerId: string; label: string }[] {
  const built = (id: string): boolean => layers.some((l) => l.id === id && l.built);
  return WIND_MAPS.map((m) =>
    m.key === 'mean' && !built(m.layerId) && built(GWA_MEAN_ID) ? { key: m.key, layerId: GWA_MEAN_ID, label: 'Mean wind speed at 150 m (Global Wind Atlas)' } : m,
  );
}

/** Mean speed on when the section opens; the other four are legend rows, off. */
export const DEFAULT_WIND_HIDDEN: readonly WindMapKey[] = ['day', 'night', 'shear', 'value'];

export interface WindMapRow {
  key: WindMapKey;
  layerId: string;
  label: string;
  hidden: boolean;
  /** The catalogue layer (tile file, legend, values); missing when the map is not built on this computer. */
  layer: CatalogLayer | null;
  /** Draw the colour scale under this row (the last visible row of each scale). */
  scale: RasterLegend | null;
}

/** Legend rows of the section: every built map, with its switch, and one colour scale per visible scale. */
export function windRows(layers: readonly CatalogLayer[], hidden: readonly WindMapKey[]): WindMapRow[] {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const rows = windMaps(layers).map((m) => {
    const layer = byId.get(m.layerId);
    return { key: m.key, layerId: m.layerId, label: m.label, hidden: hidden.includes(m.key), layer: layer && layer.built ? layer : null, scale: null as RasterLegend | null };
  }).filter((r) => r.layer);
  const lastOf = new Map<string, number>();
  rows.forEach((r, i) => {
    if (!r.hidden && r.layer?.legend) lastOf.set(r.layer.legend.scale, i);
  });
  for (const i of lastOf.values()) rows[i]!.scale = rows[i]!.layer!.legend!;
  return rows;
}

// ---------------------------------------------------------------------------------------------
// The rose drawing (SVG, y down). Angles are compass degrees: 0 = north (up), 90 = east (right).
// ---------------------------------------------------------------------------------------------
export const polar = (cx: number, cy: number, r: number, deg: number): [number, number] => {
  const a = (deg * Math.PI) / 180;
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)];
};

/** Compass degrees of a point relative to the centre (for dragging the arrow). */
export const angleOf = (cx: number, cy: number, x: number, y: number): number => normDeg((Math.atan2(x - cx, cy - y) * 180) / Math.PI);

/** Width of each sector, degrees (360 / sector count, at most 45). */
export function sectorWidth(sectors: readonly RoseSector[]): number {
  return Math.min(45, 360 / Math.max(1, sectors.length));
}

/** SVG path of a wedge from the centre between two compass angles. */
export function wedge(cx: number, cy: number, r: number, from: number, to: number): string {
  const [x1, y1] = polar(cx, cy, r, from);
  const [x2, y2] = polar(cx, cy, r, to);
  const large = to - from > 180 ? 1 : 0;
  return `M${cx.toFixed(2)},${cy.toFixed(2)} L${x1.toFixed(2)},${y1.toFixed(2)} A${r.toFixed(2)},${r.toFixed(2)} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z`;
}

/** Rings for the frequency scale: up to 3 round numbers below the largest share. */
export function rings(maxPct: number): number[] {
  const step = maxPct > 20 ? 10 : maxPct > 9 ? 5 : maxPct > 4 ? 2 : 1;
  const out: number[] = [];
  for (let v = step; v < maxPct + 1e-9 && out.length < 4; v += step) out.push(v);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Words.
// ---------------------------------------------------------------------------------------------
const dateWords = (iso: string | null): string | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
};

/** "Frequency rose (share of time the wind blows from each direction) · Global Wind Atlas · 150 m · 2008–2017". */
export function roseCaption(rose: WindRose): string {
  const parts = [
    'Frequency rose: share of time the wind blows from each direction',
    rose.sourceName,
    rose.heightM ? `${rose.heightM} m` : null,
    rose.period,
    rose.source === 'bom' ? 'about 12 km squares; preliminary prospecting information' : null,
  ];
  return parts.filter(Boolean).join(' · ');
}

/** "Sampled at 38.1390° S, 142.0928° E on 12 Nov 2026". */
export function sampleWords(rose: WindRose): string | null {
  const when = dateWords(rose.capturedAt);
  if (!rose.samplePoint && !when) return null;
  const at = rose.samplePoint ? `at ${Math.abs(rose.samplePoint[1]).toFixed(4)}° S, ${rose.samplePoint[0].toFixed(4)}° E` : null;
  if (rose.source === 'bom') return [rose.samplePoint ? `For the square nearest ${at!.slice(3)}` : null, when ? `(roses file built ${when})` : null].filter(Boolean).join(' ');
  return [rose.source === 'csv' ? 'Imported' : 'Sampled', at, when ? `on ${when}` : null].filter(Boolean).join(' ');
}

type Ring = number[][];
const polysOf = (g: Polygon | MultiPolygon): Ring[][] => (g.type === 'Polygon' ? [g.coordinates as Ring[]] : (g.coordinates as Ring[][]));

/** Inside any part of the boundary (parts may overlap; each part's holes count). */
export function insideBoundary(pt: [number, number], g: Polygon | MultiPolygon): boolean {
  return polysOf(g).some((rings) => {
    let hit = false;
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i]!;
        const [xj, yj] = ring[j]!;
        if (yi! > pt[1] !== yj! > pt[1] && pt[0] < ((xj! - xi!) * (pt[1] - yi!)) / (yj! - yi!) + xi!) hit = !hit;
      }
    return hit;
  });
}

/** Shortest distance (m) from a point to the boundary's vertices and edges (rough, for a note). */
export function distanceToBoundary(pt: [number, number], g: Polygon | MultiPolygon): number {
  let best = Infinity;
  const k = Math.cos((pt[1] * Math.PI) / 180);
  for (const rings of polysOf(g))
    for (const ring of rings)
      for (let i = 1; i < ring.length; i++) {
        const [ax, ay] = ring[i - 1]!;
        const [bx, by] = ring[i]!;
        const dx = (bx! - ax!) * k;
        const dy = by! - ay!;
        const px = (pt[0] - ax!) * k;
        const py = pt[1] - ay!;
        const t = dx || dy ? Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy))) : 0;
        const q: [number, number] = [ax! + t * (bx! - ax!), ay! + t * (by! - ay!)];
        best = Math.min(best, distanceM(pt, q));
      }
  return best;
}

/** The layout's centre when a Bureau rose is for another point, else null. */
export function movedCentre(rose: WindRose | null | undefined, boundary: Polygon | MultiPolygon | null | undefined): [number, number] | null {
  const c = layoutCentre(boundary);
  if (!c || rose?.source !== 'bom' || !rose.samplePoint) return null;
  return distanceM(rose.samplePoint, c) > CENTRE_TOLERANCE_M ? c : null;
}

/** A small note when the rose was sampled outside the AOI (null when inside or unknown). */
export function sampleNote(rose: WindRose | null, boundary: Polygon | MultiPolygon | null | undefined): string | null {
  if (!rose?.samplePoint || !boundary) return null;
  if (insideBoundary(rose.samplePoint, boundary)) return null;
  // The centre of a layout in several parts can fall between them: that is the right point.
  if (rose.source === 'bom' && !movedCentre(rose, boundary)) return null;
  const d = distanceToBoundary(rose.samplePoint, boundary);
  if (d < 25) return null; // on the boundary line
  const km = d >= 1000 ? `${(d / 1000).toLocaleString('en-AU', { maximumFractionDigits: 1 })} km` : `${Math.round(d)} m`;
  return `The rose was sampled ${km} outside this AOI${d > 3000 ? ', so it may not describe the site well' : ''}.`;
}

/** The atlas (rose) direction, when there is a rose with one clear top direction. */
export const roseDirection = (rose: WindRose | null | undefined): number | null => (rose ? dominantFrom(rose.sectors) : null);
