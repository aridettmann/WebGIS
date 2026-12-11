// Pure legend logic: which rows to show for the layers that are on and in view.
import type { Category, CatalogLayer, CategoryValue, RasterLegend } from '../catalog/types';
import { baseColor, vectorRamp } from '../map/layerSpecs';
import type { ResolvedLayer } from '../state/view';
import { HIDE, communityLabel, communityShown, sortCommunities, type CommunityRow } from './communities';

/** Per shown layer: category values seen in the view, or `true` if the layer has anything in view. */
export type Presence = Record<string, CategoryValue[] | true>;

export type Swatch = 'area' | 'line' | 'circle' | 'triangle' | 'square' | 'station' | 'turbine' | 'image';

export interface LegendRow {
  key: string;
  layerId: string;
  label: string;
  color: string;
  /** The category this row stands for; absent for whole-layer, ramp and "Other" rows. */
  value?: CategoryValue;
  /** A heading the row sits under (Native vegetation: the conservation status), and its category value. */
  group?: string;
  groupValue?: CategoryValue;
  /** Unticked in the legend (hidden on the map): still listed, greyed, so it can be ticked back. */
  off?: boolean;
}

export interface LegendSection {
  layerId: string;
  name: string;
  swatch: Swatch;
  /** Rows are categories or ramp steps, shown under the layer name. */
  detailed: boolean;
  rows: LegendRow[];
  /** Rasters with a colour scale (wind maps): drawn as a colour bar under the layer name. */
  scale?: { legend: RasterLegend; units?: string };
}

export const legendKey = (layerId: string, value?: CategoryValue): string =>
  value === undefined ? layerId : `${layerId}|${typeof value}:${value}`;

export function swatchOf(layer: CatalogLayer): Swatch {
  if (layer.kind === 'circle' && layer.style?.symbol === 'triangle') return 'triangle';
  if (layer.kind === 'circle' && layer.style?.symbol === 'grid-station') return 'station';
  if (layer.kind === 'circle' && layer.style?.symbol === 'turbine') return 'turbine';
  return ({ fill: 'area', line: 'line', circle: 'circle', raster: 'image' } as const)[layer.kind];
}

const fmt = (n: number): string => n.toLocaleString('en-AU');

function rampRows(r: ResolvedLayer): LegendRow[] | null {
  const stops = vectorRamp(r.layer.style)?.stops;
  if (!stops?.length || r.color !== r.layer.style?.color) return null;
  return stops.map(([value, color], i) => {
    const next = stops[i + 1];
    return {
      key: `${r.layer.id}|ramp:${i}`,
      layerId: r.layer.id,
      label: next ? `${fmt(value)} – ${fmt(next[0])}` : `${fmt(value)}+`,
      color,
    };
  });
}

function categoryRows(r: ResolvedLayer, present: CategoryValue[], communities?: readonly CommunityRow[]): LegendRow[] {
  const categories = r.layer.style?.categories;
  if (!categories) return [];
  if (communities?.length) {
    // Native vegetation at zoom 10+: one row per community shown, under its status, nearest the centre first.
    return sortCommunities(communities)
      .map((c) => ({
        off: !communityShown(r.hiddenCategories, c.key, c.status),
        key: legendKey(r.layer.id, HIDE + c.key),
        layerId: r.layer.id,
        label: communityLabel(c),
        color: c.color,
        value: HIDE + c.key,
        group: categories.values.find((v) => v.value === c.status)?.label ?? 'Other / unknown',
        groupValue: c.status,
      }));
  }
  const id = r.layer.id;
  const seen = new Set(present);
  const rows: LegendRow[] = categories.values
    .filter((c) => seen.has(c.value) || r.hiddenCategories.includes(c.value))
    .map((c) => ({ key: legendKey(id, c.value), layerId: id, label: c.label, color: c.color, value: c.value, ...(r.hiddenCategories.includes(c.value) ? { off: true } : {}) }));
  const known = new Set(categories.values.map((c) => c.value));
  if (present.some((v) => !known.has(v))) {
    rows.push({ key: `${id}|other`, layerId: id, label: categories.other?.label ?? 'Other', color: baseColor(r) });
  }
  const ring = r.layer.style?.ring;
  if (ring && rows.length) rows.push({ key: `${id}|ring`, layerId: id, label: ring.label ?? 'Ringed points', color: ring.color });
  const dim = r.layer.style?.dim;
  if (dim && rows.length) rows.push({ key: `${id}|dim`, layerId: id, label: dim.label ?? `Dimmed: before ${dim.before}`, color: '#b0b0b0' });
  return rows;
}

/** Sections in list order (top of the list first). */
export function computeLegend(layers: ResolvedLayer[], presence: Presence, communities: Record<string, readonly CommunityRow[]> = {}): LegendSection[] {
  const sections: LegendSection[] = [];
  for (const r of layers) {
    const present = presence[r.layer.id];
    if (!r.shown || present === undefined) continue;
    const { id, name } = r.layer;
    const swatch = swatchOf(r.layer);
    if (r.layer.kind === 'raster' && r.layer.legend) {
      sections.push({ layerId: id, name, swatch, detailed: true, rows: [], scale: { legend: r.layer.legend, ...(r.layer.values?.units ? { units: r.layer.values.units } : {}) } });
      continue;
    }
    const detail = Array.isArray(present) ? categoryRows(r, present, communities[r.layer.id]) : rampRows(r);
    if (detail?.length) {
      sections.push({ layerId: id, name, swatch, detailed: true, rows: detail });
    } else if (!Array.isArray(present)) {
      sections.push({
        layerId: id,
        name,
        swatch,
        detailed: false,
        rows: [{ key: id, layerId: id, label: name, color: baseColor(r) }],
      });
    }
  }
  return sections;
}

/**
 * Categories to list under a layer: those in view plus any the user has hidden by hand.
 * With no view information (layer off, or not computed yet) every category is listed.
 */
export function categoriesToList(r: ResolvedLayer, present: CategoryValue[] | true | undefined): Category[] {
  const all = r.layer.style?.categories?.values ?? [];
  if (!Array.isArray(present)) return all;
  const keep = new Set([...present, ...r.hiddenCategories]);
  return all.filter((c) => keep.has(c.value));
}

export type Bounds = [number, number, number, number];

export const boundsIntersect = (a: Bounds, b: Bounds): boolean =>
  a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
