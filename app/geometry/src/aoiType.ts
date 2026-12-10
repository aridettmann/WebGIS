// AOI types (owner, 7 Dec 2026): Wind, Solar or Battery, optionally a hybrid with the other two, and which AOI
// sections each type shows. Pure, no dependencies; used by the server (checking and reading aoi.json `type`) and the
// browser (the create box, the type control, the section grid, the AOIs list icons).
//
// aoi.json: `type: { primary: 'wind' | 'solar' | 'battery', hybridWith: [...] }`. An AOI without `type` (every AOI
// made before 7 Dec 2026) is Wind; that is worked out when read, never written back.

export const AOI_KINDS = ['wind', 'solar', 'battery'] as const;
export type AoiKind = (typeof AOI_KINDS)[number];

export interface AoiType {
  primary: AoiKind;
  /** The other kinds it is a hybrid with, in AOI_KINDS order, never the primary. */
  hybridWith: AoiKind[];
}

export const DEFAULT_AOI_TYPE: AoiType = { primary: 'wind', hybridWith: [] };

export const KIND_LABEL: Record<AoiKind, string> = { wind: 'Wind', solar: 'Solar', battery: 'Battery' };

const isKind = (v: unknown): v is AoiKind => typeof v === 'string' && (AOI_KINDS as readonly string[]).includes(v);

/** A type as sent: null when it cannot be read (the server answers 400). Repeats and the primary are dropped from hybridWith. */
export function checkAoiType(raw: unknown): AoiType | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as { primary?: unknown; hybridWith?: unknown };
  if (!isKind(r.primary)) return null;
  const list = r.hybridWith === undefined ? [] : r.hybridWith;
  if (!Array.isArray(list) || !list.every(isKind)) return null;
  return { primary: r.primary, hybridWith: AOI_KINDS.filter((k) => k !== r.primary && list.includes(k)) };
}

/** The type of a stored AOI: its own when readable, else Wind (older AOIs). */
export const readAoiType = (raw: unknown): AoiType => checkAoiType(raw) ?? { ...DEFAULT_AOI_TYPE, hybridWith: [] };

/** Every kind in it, the primary first. */
export const kindsOf = (t: AoiType): AoiKind[] => [t.primary, ...t.hybridWith];

export const hasKind = (t: AoiType, k: AoiKind): boolean => kindsOf(t).includes(k);

/** "Wind", "Solar + Battery", "Wind + Solar + Battery". */
export const aoiTypeLabel = (t: AoiType): string => kindsOf(t).map((k) => KIND_LABEL[k]).join(' + ');

export const sameAoiType = (a: AoiType, b: AoiType): boolean => aoiTypeLabel(a) === aoiTypeLabel(b);

// ---------------------------------------------------------------------------------------------
// Sections per type. One list per kind; a hybrid shows every section of each of its kinds.
// ---------------------------------------------------------------------------------------------

/** Every section in the panel's order. 'land' (Available land) is the free land shown on its own, for AOIs without
 *  wind; with wind it is part of Turbines. */
export const SECTION_ORDER = [
  'layout', 'dwellings', 'wind', 'wetlands', 'vegetation', 'birds', 'airports', 'telecom', 'heritage', 'turbines', 'tracks', 'land',
  'grid', 'topography', 'regional', 'planning', 'landowners', 'nextsteps',
] as const;
export type SectionId = (typeof SECTION_ORDER)[number];

/** Sections every type has: properties and landowners, dwellings, planning, topography, grid, next steps and the
 *  general environment and context sections. */
export const GENERAL_SECTIONS: readonly SectionId[] = ['layout', 'dwellings', 'vegetation', 'heritage', 'grid', 'topography', 'regional', 'planning', 'landowners', 'nextsteps'];

/**
 * Wind-only: the wind rose and resource, Brolga and bird/bat collision rules, airspace and telecom links (turbine
 * height), the turbine generator, layouts and spacing ellipses, and the access tracks to the turbines.
 */
export const WIND_SECTIONS: readonly SectionId[] = ['wind', 'wetlands', 'birds', 'airports', 'telecom', 'turbines', 'tracks'];

/**
 * Solar and Battery: the general sections plus Available land (today's wind land rules for now; see
 * SOLAR_RULES_NOTE). LATER, not built yet:
 *   - 'sunshine'          solar resource (irradiance) for Solar
 *   - 'solar-land-rules'  solar's own land rules (slope, aspect, flood, glare) replacing the wind rules in 'land'
 * Add them to SECTION_ORDER and to the kind's list here when they are built.
 */
export const SECTIONS_BY_KIND: Record<AoiKind, readonly SectionId[]> = {
  wind: [...GENERAL_SECTIONS, ...WIND_SECTIONS],
  solar: [...GENERAL_SECTIONS, 'land'],
  battery: [...GENERAL_SECTIONS, 'land'],
};

/** The note under Available land while solar and battery borrow the wind rules. */
export const SOLAR_RULES_NOTE = 'Solar rules coming — currently using wind rules.';

/** The sections an AOI of this type shows, in the panel's order. Wind: exactly the sections of today. */
export function sectionsForType(t: AoiType): SectionId[] {
  const wanted = new Set<string>(kindsOf(t).flatMap((k) => SECTIONS_BY_KIND[k]));
  // With wind in it, the free land is in Turbines: no separate Available land.
  if (hasKind(t, 'wind')) wanted.delete('land');
  return SECTION_ORDER.filter((s) => wanted.has(s));
}

/** Turbine tools inside general sections (Topography's turbines in 3D, "which turbines can be seen", the KMZ). */
export const showsTurbineTools = (t: AoiType): boolean => hasKind(t, 'wind');
