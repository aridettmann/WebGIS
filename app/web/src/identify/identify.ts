// Pure helpers for Identify results and the compact property popup.
import type { Geometry } from 'geojson';
import type { CatalogLayer, FieldLabel } from '../catalog/types';

export interface IdentifyHit {
  layerId: string;
  /** Feature id from the tiles, when the tiles carry one. */
  id?: string | number;
  properties: Record<string, unknown>;
  geometry: Geometry;
}

export interface FieldRow {
  label: string;
  value: string;
}

/**
 * Drops repeats of the same feature (a polygon that crosses tiles is returned once per tile).
 * Keeps the first (topmost) occurrence.
 */
export function dedupeHits<T extends IdentifyHit>(hits: T[]): T[] {
  const seen = new Set<string>();
  return hits.filter((hit) => {
    const key = `${hit.layerId}|${hit.id ?? JSON.stringify(hit.properties)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'number') return value.toLocaleString('en-AU', { maximumFractionDigits: 2 });
  return String(value);
}

/** A value that is nothing but one web address: where it goes, and the site name to show for it. Null for anything else. */
export function webLink(value: string): { href: string; text: string } | null {
  if (!/^https?:\/\/\S+$/i.test(value)) return null;
  try {
    const url = new URL(value);
    return { href: url.href, text: url.hostname.replace(/^www\./, '') };
  } catch {
    return null;
  }
}

/** The catalogue's friendly fields when it lists them; otherwise every source attribute as-is. */
export function identifyRows(layer: CatalogLayer, properties: Record<string, unknown>): FieldRow[] {
  const fields: FieldLabel[] = layer.identify?.length
    ? layer.identify
    : Object.keys(properties).map((field) => ({ field, label: field }));
  return fields.map(({ field, label }) => ({ label, value: formatValue(properties[field]) }));
}

/** Popup rows: only fields that have a value. */
export function popupRows(fields: FieldLabel[], properties: Record<string, unknown>): FieldRow[] {
  return fields
    .filter(({ field }) => properties[field] !== undefined && properties[field] !== null && properties[field] !== '')
    .map(({ field, label }) => ({ label, value: formatValue(properties[field]) }));
}

/** Cards with no short list of their own show this many rows, and keep any others under "More details". */
const CARD_ROWS = 6;

/**
 * The card for a clicked feature: what heads it (the layer's `popupTitle` field), the few rows that matter, and the rest
 * for the "More details" drop-down. `skip`: fields the card already shows elsewhere.
 */
export function popupCard(layer: CatalogLayer, properties: Record<string, unknown>, skip: readonly string[] = []): { title?: string; main: FieldRow[]; more: FieldRow[] } {
  const { popup, popupTitle, identify } = layer;
  const name = popupTitle === undefined ? undefined : properties[popupTitle];
  const title = name === undefined || name === null || name === '' ? undefined : String(name);
  const used = new Set([...skip, ...(title !== undefined ? [popupTitle!] : [])]);
  const left = (fields: FieldLabel[]): FieldLabel[] => fields.filter((f) => !used.has(f.field));
  const all = left(identify?.length ? identify : popup?.length ? popup : Object.keys(properties).map((field) => ({ field, label: field })));
  const head = title !== undefined ? { title } : {};
  if (popup?.length) {
    const short = new Set(popup.map((f) => f.field));
    return { ...head, main: popupRows(left(popup), properties), more: popupRows(all.filter((f) => !short.has(f.field)), properties) };
  }
  const rows = popupRows(all, properties);
  // One row left over is not worth a drop-down.
  return rows.length <= CARD_ROWS + 1 ? { ...head, main: rows, more: [] } : { ...head, main: rows.slice(0, CARD_ROWS), more: rows.slice(CARD_ROWS) };
}
