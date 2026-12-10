// What can be ticked in the export box (owner, 24 Nov 2026: every piece on its own, only a few kept as one: Grid and
// Turbine constraints). Each item names the part that makes it and the layers it keeps. Older links used one name for a
// whole part; they still mean all of it. Preliminary prospecting information only.

/** The parts that are worked out (aoiExportRoutes.ts): a part is made when any of its items is ticked. */
export type PartKey = 'layout' | 'constraints' | 'dwellings' | 'turbines' | 'tracks' | 'grid' | 'wetlands' | 'titles' | 'notes' | 'site' | 'around' | 'wind';

export interface ExportItem {
  part: PartKey;
  /** The layers kept (by name); absent: all of the part. */
  layers?: readonly string[];
  /** Keeps the part's loose files (notes.txt). */
  files?: boolean;
}

export const EXPORT_ITEMS = {
  boundary: { part: 'layout', layers: ['aoi_boundary'] },
  properties: { part: 'layout', layers: ['properties'] },
  other_land: { part: 'layout', layers: ['other_land'] },
  neighbours: { part: 'site', layers: ['neighbours'] },
  summary: { part: 'site', layers: ['site_summary'] },
  turbine_positions: { part: 'turbines', layers: ['turbines'] },
  turbine_spacing: { part: 'turbines', layers: ['turbine_spacing'] },
  access_tracks: { part: 'tracks' },
  keep_outs: { part: 'turbines', layers: ['keep_outs'] },
  available_land: { part: 'turbines', layers: ['free_land'] },
  constraints: { part: 'constraints' },
  dwelling_points: { part: 'dwellings', layers: ['dwellings_points'] },
  dwelling_setbacks: { part: 'dwellings', layers: ['dwelling_setbacks'] },
  dwelling_turbines: { part: 'dwellings', layers: ['dwellings_turbines'] },
  wetland_areas: { part: 'wetlands', layers: ['wetlands'] },
  wetland_setbacks: { part: 'wetlands', layers: ['wetland_setbacks'] },
  brolga_records: { part: 'wetlands', layers: ['brolga_records'] },
  brolga_corridors: { part: 'wetlands', layers: ['brolga_corridors'] },
  brolga_published: { part: 'wetlands', layers: ['brolga_published'] },
  brolga_flocking: { part: 'wetlands', layers: ['brolga_flocking'] },
  birds_bats: { part: 'around', layers: ['birds_bats'] },
  vegetation: { part: 'around', layers: ['native_vegetation'] },
  watercourses: { part: 'around', layers: ['watercourses'] },
  heritage_places: { part: 'around', layers: ['heritage_register', 'heritage_inventory'] },
  heritage_sensitivity: { part: 'around', layers: ['heritage_sensitivity'] },
  planning_zones: { part: 'around', layers: ['planning_zones'] },
  planning_overlays: { part: 'around', layers: ['planning_overlays'] },
  roads: { part: 'around', layers: ['roads'] },
  airports: { part: 'around', layers: ['airports'] },
  telecom: { part: 'around', layers: ['telecom'] },
  grid: { part: 'grid' },
  energy_projects: { part: 'around', layers: ['energy_projects'] },
  forestry: { part: 'around', layers: ['forestry'] },
  wind_rose: { part: 'wind' },
  titles: { part: 'titles' },
  next_steps: { part: 'notes', layers: ['next_steps'] },
  notes: { part: 'notes', layers: [], files: true },
} as const satisfies Record<string, ExportItem>;

export type ExportItemId = keyof typeof EXPORT_ITEMS;

/** Older links: one name for a whole part. (`notes` was both; an older link gets both through `notes,next_steps`.) */
const OLD: Record<string, readonly ExportItemId[]> = {
  layout: ['boundary', 'properties', 'other_land'],
  dwellings: ['dwelling_points', 'dwelling_setbacks'],
  turbines: ['turbine_positions', 'keep_outs', 'available_land'],
  wetlands: ['wetland_areas', 'wetland_setbacks', 'brolga_records', 'brolga_corridors', 'brolga_published', 'brolga_flocking'],
};

/** The items asked for (`what=a,b`); unknown names are left out. Without `what`: the same as the old "everything". */
export function wantedItems(raw: string | undefined): Set<ExportItemId> {
  const out = new Set<ExportItemId>();
  for (const x of (raw ?? Object.keys(EXPORT_ITEMS).join(',')).split(',')) {
    if (OLD[x]) for (const id of OLD[x]) out.add(id);
    else if (x in EXPORT_ITEMS) out.add(x as ExportItemId);
  }
  return out;
}

export const partsOf = (items: ReadonlySet<ExportItemId>): Set<PartKey> => new Set([...items].map((id) => EXPORT_ITEMS[id].part));

/** Whether a layer of a part was asked for. */
export function keepsLayer(items: ReadonlySet<ExportItemId>, part: PartKey, layer: string): boolean {
  for (const id of items) {
    const item: ExportItem = EXPORT_ITEMS[id];
    if (item.part === part && (!item.layers || item.layers.includes(layer))) return true;
  }
  return false;
}

/** Whether a part's loose files were asked for. */
export function keepsFiles(items: ReadonlySet<ExportItemId>, part: PartKey): boolean {
  for (const id of items) {
    const item: ExportItem = EXPORT_ITEMS[id];
    if (item.part === part && (item.files || !item.layers)) return true;
  }
  return false;
}
