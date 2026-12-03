// Get titles as a map picker (owner, 26 Nov 2026: "these titles need to be presented visually"): which properties are
// still to get, how many titles each needs, the totals line and the quick choices. Pure, so tests load it without a map.
// The order list itself is made by the server from the ticked properties, exactly as before.
import { spiKey } from '@webgis/geometry/titles';

/** The few fields of a property row this needs (PropertyRow fits). */
export interface PickRow {
  pfi: string;
  areaHa: number | null;
  parcels: { spi: string }[];
  owners: { titleStatus: 'full' | 'partial' | 'none'; titledParcels: string[] };
}

/** How a property shows on the map while Get titles is open. */
export type PickStatus = 'ticked' | 'unticked' | 'held';

/** The tick colour (vermilion): fills, dashed edges and badge rims. */
export const PICK_EDGE = '#d55e00';

export const PICK_COLOURS: Record<PickStatus, { color: string; opacity: number; label: string }> = {
  // Okabe-Ito vermilion and bluish green: apart for every common kind of colour blindness.
  ticked: { color: '#d55e00', opacity: 0.8, label: 'Ticked: titles to get' },
  // Pale (a white wash hides the layout colours underneath) with a dashed vermilion edge (landownerMap.ts).
  unticked: { color: '#ffffff', opacity: 0.85, label: 'Not ticked (pale, dashed edge)' },
  held: { color: '#009e73', opacity: 0.7, label: 'Every parcel has a title' },
};

/** Parcels of the property still without a title (what an order would ask Terrain for). */
export function neededParcels(p: PickRow): number {
  const titled = new Set(p.owners.titledParcels);
  return p.parcels.filter((x) => !titled.has(spiKey(x.spi))).length;
}

export function pickStatus(p: PickRow, ticked: ReadonlySet<string>): PickStatus {
  if (p.owners.titleStatus === 'full') return 'held';
  return ticked.has(p.pfi) ? 'ticked' : 'unticked';
}

/** The properties offered: without a full set of titles, biggest first. */
export function pickList<T extends PickRow>(rows: readonly T[]): T[] {
  return rows.filter((p) => p.owners.titleStatus !== 'full').sort((a, b) => (b.areaHa ?? 0) - (a.areaHa ?? 0));
}

/** "48 of 62 properties, 210 parcels chosen". */
export function pickTotals(rows: readonly PickRow[], ticked: ReadonlySet<string>): { chosen: number; offered: number; parcels: number } {
  const list = pickList(rows);
  const chosen = list.filter((p) => ticked.has(p.pfi));
  return { chosen: chosen.length, offered: list.length, parcels: chosen.reduce((s, p) => s + neededParcels(p), 0) };
}

export type QuickChoice = 'all' | 'none' | 'single' | 'biggest10';

export const QUICK_CHOICES: { id: QuickChoice; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'none', label: 'None' },
  { id: 'single', label: 'One-parcel only' },
  { id: 'biggest10', label: 'Biggest 10' },
];

/** The ticks a quick choice gives (it replaces the current ticks). */
export function quickPick(rows: readonly PickRow[], choice: QuickChoice): string[] {
  const list = pickList(rows);
  if (choice === 'none') return [];
  if (choice === 'single') return list.filter((p) => neededParcels(p) === 1).map((p) => p.pfi);
  if (choice === 'biggest10') return list.slice(0, 10).map((p) => p.pfi);
  return list.map((p) => p.pfi);
}

/** A lon/lat box round a polygon geometry (for "zoom to the property"). */
export function geometryBox(geometry: { type: string; coordinates: unknown } | null | undefined): [number, number, number, number] | null {
  if (!geometry) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const walk = (c: unknown): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number' && typeof c[1] === 'number') {
      minX = Math.min(minX, c[0]);
      maxX = Math.max(maxX, c[0]);
      minY = Math.min(minY, c[1]);
      maxY = Math.max(maxY, c[1]);
      return;
    }
    for (const x of c) walk(x);
  };
  walk(geometry.coordinates);
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
}
