// The parcels of a property (Vicmap parcels, old layer 465, read from its GeoPackage by box): a parcel belongs to the
// property when at least half of it lies inside the property's boundary. Road parcels are left out (never offered for
// ordering). Alternative references (TP number, allotment / section / parish) are kept for "Not found in Terrain?".
// Results are kept in memory per property for the session.
import type { MultiPolygon, Polygon } from 'geojson';
import { shareInside } from '@webgis/geometry/land';
import type { ReferenceSources } from '../referenceSources.ts';

export interface Parcel {
  parcelPfi: string;
  spi: string;
  lot: string;
  plan: string;
  /** Other ways to name the parcel when Terrain rejects the SPI (only what the parcel data holds). */
  alternatives: string[];
  crown: boolean;
  areaHa: number;
  geometry: Polygon | MultiPolygon;
}

function boxOf(g: Polygon | MultiPolygon): [number, number, number, number] {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of g.type === 'Polygon' ? g.coordinates : g.coordinates.flat())
    for (const [x, y] of ring) {
      b[0] = Math.min(b[0], x!);
      b[1] = Math.min(b[1], y!);
      b[2] = Math.max(b[2], x!);
      b[3] = Math.max(b[3], y!);
    }
  return b;
}

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());

export class PropertyParcels {
  private readonly cache = new Map<string, Parcel[]>();
  private readonly sources: ReferenceSources;
  constructor(sources: ReferenceSources) {
    this.sources = sources;
  }

  available(): boolean {
    return this.sources.has('parcels');
  }

  of(pfi: string, property: Polygon | MultiPolygon): Parcel[] {
    const hit = this.cache.get(pfi);
    if (hit) return hit;
    const [w, s, e, n] = boxOf(property);
    const pad = 0.0005;
    const found = this.sources.inBox('parcels', [w - pad, s - pad, e + pad, n + pad]);
    const out: Parcel[] = [];
    const kept = found.filter((f) => str(f.a.parcel_road).toUpperCase() !== 'Y' && (f.g?.type === 'Polygon' || f.g?.type === 'MultiPolygon'));
    const shares = shareInside(property, kept.map((f) => f.g as Polygon | MultiPolygon));
    for (let i = 0; i < kept.length; i++) {
      const f = kept[i]!;
      const a = f.a;
      const g = f.g as Polygon | MultiPolygon;
      const { wholeHa: whole, share } = shares[i]!;
      if (whole <= 0 || share < 0.5) continue;
      const spi = str(a.parcel_spi).toUpperCase();
      const alternatives: string[] = [];
      const fd = str(a.parcel_further_description);
      if (/^TP\d+[A-Z]?$/i.test(fd)) alternatives.push(`${str(a.parcel_lot_number) ? `Lot ${str(a.parcel_lot_number)} on ` : ''}${fd.toUpperCase()}`);
      if (str(a.parcel_allotment) || str(a.parcel_sec) || str(a.parcel_parish_code))
        alternatives.push(
          [str(a.parcel_allotment) && `Allotment ${str(a.parcel_allotment)}`, str(a.parcel_sec) && `Section ${str(a.parcel_sec)}`, str(a.parcel_parish_code) && `Parish code ${str(a.parcel_parish_code)}`]
            .filter(Boolean)
            .join(', '),
        );
      out.push({
        parcelPfi: str(a.parcel_pfi),
        spi,
        lot: str(a.parcel_lot_number),
        plan: str(a.parcel_plan_number),
        alternatives,
        crown: /^[A-Z0-9~]+\\PP\d+/.test(spi),
        areaHa: Math.round(whole * 1000) / 1000,
        geometry: g,
      });
    }
    out.sort((x, y) => x.spi.localeCompare(y.spi));
    if (this.cache.size > 2000) this.cache.clear();
    this.cache.set(pfi, out);
    return out;
  }
}
