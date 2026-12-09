// Which catalogue layers a section shows while it is on (spec 05: the section's layers appear with it, each with a
// switch in the legend's "This AOI" rows). The home Layers list keeps its own ticks; a section only adds its layers
// on top while it is on. Category show/hide stays the home layer's (one place for it), so the section's category
// controls and the legend's hover work the same everywhere.
import { create } from 'zustand';
import type { AoiSection } from '../dwellings/dwellingState';
import { DEFAULT_STATE, currentState } from '../state/states';

export interface SectionLayerSpec {
  layerId: string;
  /** Shown when the section opens. */
  on: boolean;
  /** Legend row words (defaults to the catalogue name). */
  label?: string;
  /** Its category list starts open in the section; once the user closes it, it stays closed for the session. */
  categoriesOpen?: boolean;
  /** Drawn (and listed in the legend) only while its section is in front, not while it is on behind another one. */
  frontOnly?: boolean;
}

export const SECTION_LAYERS: Partial<Record<AoiSection, SectionLayerSpec[]>> = {
  grid: [
    { layerId: 'transmission-lines', on: true, label: 'Existing transmission lines' },
    { layerId: 'terminal-stations', on: true, label: 'Terminal stations' },
    { layerId: 'substation-outlines', on: true, label: 'Substation outlines' },
    { layerId: 'transmission-projects', on: false, label: 'Transmission projects under development' },
  ],
  airports: [
    { layerId: 'airports', on: true, label: 'Airports' },
    // Drawn from the AOI's own airport distance in the section (reference/airportBuffer.ts); the label says that distance.
    // Only with Airports in front (owner, 30 Nov 2026, SF 02 Lismore: "why is there an airport buffer even though the
    // airport section is not highlighted"): with another section in front, Airports' big rings covered the layout.
    { layerId: 'airport-buffers-5km', on: true, label: 'Airport buffer', frontOnly: true },
    { layerId: 'airport-runways', on: true, label: 'Runways' },
  ],
  birds: [{ layerId: 'birds-bats-concern', on: true, label: 'Bird and bat records of concern' }],
  vegetation: [{ layerId: 'native-vegetation', on: true, label: 'Native vegetation communities', categoriesOpen: true }],
  telecom: [{ layerId: 'telecom-buffer', on: true, label: 'Telecommunications buffer' }],
  heritage: [
    { layerId: 'heritage-register', on: true, label: 'Heritage register' },
    { layerId: 'heritage-inventory', on: true, label: 'Heritage inventory' },
    { layerId: 'cultural-heritage-sensitivity', on: true, label: 'Cultural heritage sensitivity' },
    // Traditional Owner areas with their names (owner, 3 Dec 2026, a coworker's request for one AOI: "add ... the
    // boundaries of Traditional Owners"); state-wide outlines, so drawn only with Cultural heritage in front.
    { layerId: 'rap-boundaries', on: true, label: 'Registered Aboriginal Parties (Traditional Owners)', frontOnly: true },
  ],
  planning: [
    { layerId: 'planning-overlays', on: true, label: 'Planning overlays' },
    { layerId: 'planning-zones', on: false, label: 'Planning zones' },
    { layerId: 'land-use', on: false, label: 'Land use' },
    { layerId: 'planning-scheme-boundaries', on: false, label: 'Planning scheme boundaries' },
    // Vicmap Crown land tenure areas and road casement (road reserve) polygons; off until asked for (owner, 30 Nov 2026).
    { layerId: 'crown-land-areas', on: false, label: 'Crown land' },
    { layerId: 'road-corridors', on: false, label: 'Road reserves' },
  ],
  regional: [
    { layerId: 'energy-projects', on: true, label: 'Wind, solar and battery projects' },
    { layerId: 'wind-turbines', on: true, label: 'Wind turbines (RenewMap)' },
    // VicGrid's 2026 zones; context, so on with the section (owner, 30 Nov 2026: "add the REZs in as well").
    { layerId: 'rez-2026', on: true, label: 'Renewable Energy Zones (VicGrid 2026)' },
    { layerId: 'data-centres', on: false, label: 'Data centres' },
  ],
};

/** What the grid's stations are called here: Victoria's data holds terminal stations, the other states' every substation. */
export const stationWord = (): string => (currentState().id === DEFAULT_STATE ? 'terminal station' : 'substation');
/** A row's own words, if it has any. */
export const specLabel = (spec: SectionLayerSpec): string | undefined => (spec.layerId === 'terminal-stations' && currentState().id !== DEFAULT_STATE ? 'Substations' : spec.label);

interface SectionLayerUi {
  /** `${section}:${layerId}` -> shown, when switched from its default. */
  switched: Record<string, boolean>;
  /** Layer ids whose start-open category list the user closed this session. */
  closedCategories: Record<string, true>;
}

export const useSectionLayerUi = create<SectionLayerUi>(() => ({ switched: {}, closedCategories: {} }));

/** Layers whose category lists a section opens when it shows: marked to start open, not closed by the user, not open already. */
export const categoriesToOpen = (specs: readonly SectionLayerSpec[], expanded: readonly string[], closed: Record<string, true>): string[] =>
  specs.filter((s) => s.categoriesOpen && !closed[s.layerId] && !expanded.includes(s.layerId)).map((s) => s.layerId);

/** Remembers that the user closed (or reopened) a start-open category list, so a section does not reopen it. */
export function noteCategoriesToggled(spec: SectionLayerSpec, wasOpen: boolean): void {
  if (!spec.categoriesOpen) return;
  const closed = { ...useSectionLayerUi.getState().closedCategories };
  if (wasOpen) closed[spec.layerId] = true;
  else delete closed[spec.layerId];
  useSectionLayerUi.setState({ closedCategories: closed });
}

export const isLayerOn = (section: AoiSection, spec: SectionLayerSpec, switched: Record<string, boolean>): boolean =>
  switched[`${section}:${spec.layerId}`] ?? spec.on;

export function toggleSectionLayer(section: AoiSection, spec: SectionLayerSpec): void {
  const switched = useSectionLayerUi.getState().switched;
  useSectionLayerUi.setState({ switched: { ...switched, [`${section}:${spec.layerId}`]: !isLayerOn(section, spec, switched) } });
}

/**
 * A ticked layer the map does not draw at this zoom (road reserves only from zoom 13): a short "zoom in" line, as the
 * native vegetation list's "Zoom in for community names" (owner QA, 30 Nov 2026). Null when it is drawn.
 */
export function zoomInHint(label: string, layer: { minzoom?: number | null; displayMinzoom?: number | null }, zoom: number | undefined): string | null {
  const from = layer.displayMinzoom ?? layer.minzoom ?? 0;
  return zoom !== undefined && zoom < from ? `Zoom in to see ${label.charAt(0).toLowerCase()}${label.slice(1)}.` : null;
}

/** Whether a section's layer is drawn now: switched on, and for a front-only layer (the airport buffer), its section in front. */
export const sectionLayerDrawn = (section: AoiSection, spec: SectionLayerSpec, switched: Record<string, boolean>, focus: AoiSection | null): boolean =>
  isLayerOn(section, spec, switched) && (!spec.frontOnly || section === focus);

/**
 * Catalogue layers the open AOI's sections show now (layer id -> true); during a layout edit, the layers added to the
 * editor. `focus` is the section in front (focusOf): a front-only layer of a section that is on behind it stays off.
 */
export function sectionShown(sections: readonly AoiSection[], editing: boolean, switched: Record<string, boolean>, editorLayers: readonly string[] = [], focus: AoiSection | null = null): Map<string, boolean> {
  const out = new Map<string, boolean>();
  if (editing) return new Map(editorLayers.map((id) => [id, true]));
  for (const section of sections) for (const spec of SECTION_LAYERS[section] ?? []) if (sectionLayerDrawn(section, spec, switched, focus)) out.set(spec.layerId, true);
  return out;
}
