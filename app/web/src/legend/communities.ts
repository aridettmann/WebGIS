// Native vegetation by community (owner, 21 Nov 2026; docs/spec/03 "Native vegetation"): the layer maps vegetation
// COMMUNITIES (Ecological Vegetation Classes, 2005), not plant species. Legend rows are communities in view, under
// their conservation status (most threatened first), nearest the screen centre first. A community is EVC number +
// bioregion. Show/hide and Only per community live in the layer's hidden categories with a prefix, so Undo, saved
// views and the status rows keep working: "evc:<key>" hides one community, "evc-only:<key>" entries show only those.
import type { ExpressionSpecification } from 'maplibre-gl';
import type { CatalogLayer, CategoryValue } from '../catalog/types';

export const HIDE = 'evc:';
export const ONLY = 'evc-only:';
/** Conservation status order for headings (most threatened first; unknown last). */
export const STATUS_ORDER = ['Endangered', 'Vulnerable', 'Depleted', 'Rare', 'Least Concern', 'Not applicable'];
/** Below this zoom no community names (the tiles start at zoom 10 since the 30 Nov 2026 rebuild; older ones carried only status and EVC number below it). */
export const NAMES_FROM_ZOOM = 10;

export interface CommunityRow {
  key: string;
  name: string;
  evc: string;
  bioregion: string;
  status: string;
  color: string;
  /** Distance of its nearest patch from the screen centre (degrees, scaled); Infinity when not measured. */
  d: number;
}

export const isCommunityLayer = (layer: CatalogLayer): boolean => !!layer.style?.communityShade;

/**
 * "evc|bioregion". Tiles without a bioregion (the zoom 10-11 tiles before the 30 Nov 2026 rebuild; every zoom carries it now), and one EVC can have a different status in different
 * bioregions (EVC 23 is Endangered in one, Vulnerable in another), so there the key is "evc|*status": each status of
 * an EVC keeps its own legend row and colour (owner, 30 Nov 2026: the orange Vulnerable patches had no legend row).
 */
export function communityKey(props: Record<string, unknown>): string {
  const bioregion = props.bioregion === undefined || props.bioregion === null ? '' : String(props.bioregion);
  return bioregion ? `${String(props.evc ?? '')}|${bioregion}` : `${String(props.evc ?? '')}|*${String(props.status ?? '')}`;
}

/** The key without the bioregion ("evc|*status"), as tiles without a bioregion give it. */
export const bareCommunityKey = (props: Record<string, unknown>): string => communityKey({ evc: props.evc, status: props.status });

/** The map's expression for the same key. */
export const KEY_EXPR: ExpressionSpecification = [
  'case',
  ['!=', ['to-string', ['get', 'bioregion']], ''],
  ['concat', ['to-string', ['get', 'evc']], '|', ['to-string', ['get', 'bioregion']]],
  ['concat', ['to-string', ['get', 'evc']], '|*', ['to-string', ['get', 'status']]],
];

/** "Plains Grassy Woodland — EVC 55 · Victorian Volcanic Plain". */
export const communityLabel = (c: Pick<CommunityRow, 'name' | 'evc' | 'bioregion'>): string =>
  `${c.name || 'Unnamed community'} — EVC ${c.evc}${c.bioregion ? ` · ${c.bioregion}` : ''}`;

export const statusRank = (status: string): number => {
  const i = STATUS_ORDER.indexOf(status);
  return i < 0 ? STATUS_ORDER.length : i;
};

export function sortCommunities(rows: readonly CommunityRow[]): CommunityRow[] {
  return [...rows].sort((a, b) => statusRank(a.status) - statusRank(b.status) || a.d - b.d || a.name.localeCompare(b.name));
}

const strings = (hidden: readonly CategoryValue[], prefix: string): string[] =>
  hidden.filter((v): v is string => typeof v === 'string' && v.startsWith(prefix)).map((v) => v.slice(prefix.length));

export const hiddenCommunities = (hidden: readonly CategoryValue[]): string[] => strings(hidden, HIDE);
export const onlyCommunities = (hidden: readonly CategoryValue[]): string[] => strings(hidden, ONLY);
/** The status values among the hidden categories (the rest are community entries). */
export const plainHidden = (hidden: readonly CategoryValue[]): CategoryValue[] =>
  hidden.filter((v) => !(typeof v === 'string' && (v.startsWith(HIDE) || v.startsWith(ONLY))));

export function communityShown(hidden: readonly CategoryValue[], key: string, status: string): boolean {
  if (hidden.includes(status)) return false;
  const only = onlyCommunities(hidden);
  if (only.length) return only.includes(key);
  return !hiddenCommunities(hidden).includes(key);
}

/** Hidden categories after ticking / unticking one community. */
export function toggleCommunity(hidden: readonly CategoryValue[], key: string, show: boolean): CategoryValue[] {
  const only = onlyCommunities(hidden);
  if (only.length) {
    const next = show ? [...new Set([...only, key])] : only.filter((k) => k !== key);
    return [...hidden.filter((v) => !(typeof v === 'string' && v.startsWith(ONLY))), ...next.map((k) => ONLY + k)];
  }
  const rest = hidden.filter((v) => v !== HIDE + key);
  return show ? rest : [...rest, HIDE + key];
}

/** Only this community (its status shown, every other community hidden). */
export function onlyCommunity(hidden: readonly CategoryValue[], key: string, status: string): CategoryValue[] {
  return [...plainHidden(hidden).filter((v) => v !== status), ONLY + key];
}

/** Map filter clauses for the community entries (combined with the status filter). */
export function communityFilter(hidden: readonly CategoryValue[]): ExpressionSpecification[] {
  const only = onlyCommunities(hidden);
  if (only.length) return [['match', KEY_EXPR, only, true, false]];
  const off = hiddenCommunities(hidden);
  return off.length ? [['match', KEY_EXPR, off, false, true]] : [];
}
