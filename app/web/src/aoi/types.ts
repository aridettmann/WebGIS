// Shapes returned by the AOI endpoints (docs/aoi-model.md, "API").
import type { FeatureCollection, Geometry, MultiPolygon, Polygon } from 'geojson';
import type { DwellingRecord, Setbacks } from '@webgis/geometry/dwellings';
import type { AoiType } from '@webgis/geometry/aoiType';
import type { ProjectLink } from '@webgis/geometry/accionaProjects';

export type Stamp = { at: string; by: string } | null;

export interface Derived {
  /** `geometry@<n>`, or `migrated-legacy` for the old app's saved boundary. */
  by?: string;
  boundary?: Polygon | MultiPolygon | null;
  areaHa?: number | null;
  propertyCount?: number | null;
  hasOtherLand?: boolean;
  /** The gap-join strips on their own (versions saved by the shared geometry). */
  bridges?: MultiPolygon | null;
  repaired?: { key: string; areaChangeM2: number }[];
}

export interface VariationSummary {
  id: string;
  name: string;
  binned: Stamp;
  latestVersion: number | null;
}

export interface AoiSummary {
  id: string;
  name: string;
  number: number | null;
  color: string;
  abandoned: Stamp;
  activeVariationId: string;
  variations: VariationSummary[];
  active: { variationId: string; version: number | null; derived: Derived | null } | null;
  /** The state ('qld' …); absent = Victoria. */
  state?: string;
  /** The AOI's metre-based projection, "EPSG:7854" / "EPSG:7855" / "EPSG:7856"; absent = EPSG:7855 (@webgis/geometry/crs). */
  crs?: string;
  /** A heading All AOIs lists it under (the Automated Siting Study's sets); absent = no heading. */
  group?: string;
  /** Where that heading comes in the list (lower first). */
  groupOrder?: number;
  /**
   * Who owns it (server people.ts): the person chosen, else its creator; `name` null when nobody is known (the old
   * app's migrated AOIs). `set`: someone chose it. Absent from an older server.
   */
  owner?: AoiOwner;
  /** Wind, Solar or Battery and its hybrids (@webgis/geometry/aoiType); absent from an older server = Wind. */
  type?: AoiType;
  /** The real ACCIONA project this AOI is (@webgis/geometry/accionaProjects); absent = an ordinary AOI. */
  project?: ProjectLink;
}

export interface AoiOwner {
  name: string | null;
  login: string | null;
  set: boolean;
  at?: string;
  by?: string;
  byName?: string;
}

/** One recorded type change (aoi.json `typeChanges`). */
export interface TypeChange {
  at: string;
  by: string;
  byName?: string;
  from: AoiType;
  to: AoiType;
}

/** One recorded link to, or unlink from, an ACCIONA project (aoi.json `projectChanges`); null = none. */
export interface ProjectChange {
  at: string;
  by: string;
  byName?: string;
  from: { id: string; name: string } | null;
  to: { id: string; name: string } | null;
}

/** One recorded owner change (aoi.json `ownerChanges`). */
export interface OwnerChange {
  at: string;
  by: string;
  byName?: string;
  from: { name: string | null; login: string | null } | null;
  /** null: back to the creator. */
  to: { name: string; login: string | null } | null;
}

export interface VersionEntry {
  version: number;
  savedAt: string;
  savedBy: string;
  /** The saver's own name (given in "What's your name?"), when known. */
  savedByName?: string;
  label: string;
}

export interface AoiDetail extends Omit<AoiSummary, 'variations' | 'active'> {
  variations: (VariationSummary & { versions: VersionEntry[] })[];
  ownerChanges?: OwnerChange[];
  typeChanges?: TypeChange[];
  projectChanges?: ProjectChange[];
}

/** A land piece; kinds this build does not draw are kept as they are. */
export type Piece =
  | { kind: 'property'; pfi: string }
  | { kind: 'shape'; id: string; geometry: Geometry; origin: string; pfi?: string; note?: string }
  /** A property cut along `line`, keeping the side the point `keep` lies on (docs/aoi-model.md). */
  | { kind: 'split'; pfi: string; line: number[][]; keep: number[]; note?: string }
  | { kind: string; [key: string]: unknown };

export interface VersionFile {
  version: number;
  savedAt: string;
  savedBy: string;
  label: string;
  /** Kept whole when saving a new version; the editor only changes `gapJoinM`. */
  settings?: { gapJoinM?: number; setbacks?: Partial<Setbacks>; [key: string]: unknown };
  pieces: Piece[];
  /** Touched dwellings only (classified, moved, added, own setback); the rest come from the candidate index. */
  dwellings?: DwellingRecord[];
  /** Turbines and keep-out areas (read with normaliseTurbines / normaliseKeepOuts from @webgis/geometry/turbines). */
  turbines?: unknown[];
  keepOuts?: unknown[];
  /** Named turbine layouts (read with readLayouts from @webgis/geometry/turbineLayouts); the active one is `turbines`. */
  turbineLayouts?: unknown;
  dataVersions?: Record<string, string>;
  derived?: Derived;
}

export interface LandCollection extends FeatureCollection {
  missing: string[];
}

/** AOI list order: by number, then name; AOIs without a number come last. */
/** Live AOIs under their All AOIs headings (`group`), in heading order then by name; one untitled list when none has a heading. */
export function groupAois(aois: readonly AoiSummary[]): { group: string | null; aois: AoiSummary[] }[] {
  if (!aois.some((a) => a.group)) return [{ group: null, aois: [...aois] }];
  const byGroup = new Map<string, AoiSummary[]>();
  for (const a of aois) {
    const g = a.group ?? '';
    byGroup.set(g, [...(byGroup.get(g) ?? []), a]);
  }
  const order = (g: string): number => (g ? Math.min(...byGroup.get(g)!.map((a) => a.groupOrder ?? 1e6)) : Infinity);
  return [...byGroup.keys()]
    .sort((x, y) => order(x) - order(y) || x.localeCompare(y))
    .map((g) => ({ group: g || 'Other AOIs', aois: byGroup.get(g)!.sort((a, b) => a.name.localeCompare(b.name, 'en-AU', { numeric: true })) }));
}

export function compareAois(a: AoiSummary, b: AoiSummary): number {
  const na = a.number ?? Infinity;
  const nb = b.number ?? Infinity;
  return na - nb || a.name.localeCompare(b.name, 'en-AU', { numeric: true });
}
