// Original cell values of raster maps with a value grid (wind maps), read from the server at a point.
import { api } from '../api';
import type { CatalogLayer } from '../catalog/types';
import { withState } from '../state/states';

export interface RasterValue {
  layerId: string;
  name: string;
  measure: string;
  units: string | null;
  value: number | null;
}

/** "7.47" for speeds, "0.238" for small numbers such as shear (the source keeps more digits; this is for reading). */
export function valueText(v: number | null): string {
  if (v === null) return 'no value here';
  const digits = Math.abs(v) < 1 ? 3 : 2;
  return v.toLocaleString('en-AU', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** One line for a card or popup: "Mean wind speed at 150 m: 7.47 (units not stated in the source)". */
export const valueLine = (r: RasterValue): string => `${r.measure}: ${valueText(r.value)}${r.value !== null && r.units ? ` (${r.units})` : ''}`;

const inBounds = (l: CatalogLayer, lon: number, lat: number): boolean =>
  !l.bounds || (lon >= l.bounds[0] && lon <= l.bounds[2] && lat >= l.bounds[1] && lat <= l.bounds[3]);

/** Values of the given raster layers at a point (layers without a value grid or out of bounds are skipped), from the
 * open state's catalogue and tiles (`?state=`). */
export async function rasterValuesAt(layers: readonly CatalogLayer[], lon: number, lat: number): Promise<RasterValue[]> {
  const wanted = layers.filter((l) => l.kind === 'raster' && l.values && inBounds(l, lon, lat));
  const out = await Promise.all(
    wanted.map(async (l) => {
      try {
        const r = await api<{ value: number | null; measure: string | null; units: string | null }>(
          withState(`/api/raster-values/${encodeURIComponent(l.id)}?lon=${lon.toFixed(6)}&lat=${lat.toFixed(6)}`),
        );
        return { layerId: l.id, name: l.name, measure: r.measure ?? l.values?.measure ?? l.name, units: r.units ?? l.values?.units ?? null, value: r.value };
      } catch {
        return null;
      }
    }),
  );
  return out.filter((x): x is RasterValue => x !== null);
}
