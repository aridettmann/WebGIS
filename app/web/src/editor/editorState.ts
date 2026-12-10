// What the selection mode keeps while Create AOI or Edit layout is open, and pure questions about it.
import type { MultiPolygon, Polygon } from 'geojson';
import type { EffectiveDwelling } from '@webgis/geometry/dwellings';
import type { VersionFile } from '../aoi/types';
import { DEFAULT_GAP_JOIN_M, isOtherLand, isUnhandled, layoutKeys, pieceKey, sameLayout, type Draft, type Position } from './draft';
import type { PreviewDerived } from './preview';

/** The saved version an edit started from. */
export interface EditBase {
  version: VersionFile;
  variationName: string;
  boundary: Polygon | MultiPolygon | null;
}

/** One side of a property cut, as previewed while choosing which side to keep. */
export interface SplitSideView {
  geometry: MultiPolygon;
  areaHa: number;
  /** A point well inside it: stored as the split's `keep` when this side is chosen. */
  point: Position;
}

/** Split property, step by step: pick a property, draw the line, (worked out), choose the side to keep. */
export type SplitStep =
  | { stage: 'pick' }
  | { stage: 'line'; pfi: string }
  | { stage: 'working'; pfi: string; line: Position[] }
  | { stage: 'choose'; pfi: string; line: Position[]; left: SplitSideView; right: SplitSideView; ms: number };

/** What a map click does: add/remove properties, draw an area, or split a property. */
export type EditorTool = 'select' | 'draw' | 'split' | 'parcels';

/** One parcel of the property being divided ("Use part of a property"). */
export interface ParcelView {
  parcelPfi: string;
  spi: string;
  areaHa: number;
  crown: boolean;
  geometry: Polygon | MultiPolygon;
}

/** "Use part of a property": pick a property, then tick its parcels. */
export type ParcelStep =
  | { stage: 'pick' }
  | { stage: 'loading'; pfi: string }
  | { stage: 'choose'; pfi: string; parcels: ParcelView[]; chosen: string[] };

export const NO_POINTS: Position[] = [];

export interface EditorState {
  draft: Draft;
  /** Sorted piece keys of the layout the session started from ([] when creating). */
  startKeys: string[];
  base: EditBase | null;
  /** The starting layout recalculated with the shared geometry (shown beside the old saved area). */
  startDerived: PreviewDerived | null;
  /** The live preview of the draft. */
  derived: PreviewDerived | null;
  /** The starting property shapes have arrived and the preview has been calculated once. */
  ready: boolean;
  /** The shared geometry module is not available in this build. */
  noEngine: boolean;
  /** A preview calculation is running in the background. */
  computing: boolean;
  /** The last preview calculation failed (the selection itself is kept). */
  previewError: string | null;
  showProperties: boolean;
  /** "Select by": a click adds or removes a whole property, or a single parcel of one (owner, 23 Nov 2026). */
  selectBy: 'property' | 'parcel';
  showParcels: boolean;
  /** Properties filled by area band (about 35 %), as the home Property boundaries layer colours them. Off by default. */
  colourBySize: boolean;
  showBuffers: boolean;
  /** Dwelling points, internal setback circles, external setback circles (spec 02 feature 4). */
  showDwellings: boolean;
  showInternal: boolean;
  showExternal: boolean;
  /** Dwellings labelled against the live preview outline (null until the first labels arrive). */
  dwellings: EffectiveDwelling[] | null;
  /** Plain message when dwelling candidates could not be loaded. */
  dwellingMessage: string | null;
  dialog: 'finish' | 'cancel' | null;
  saving: boolean;
  /** Shown inside the Finish dialog. */
  saveError: string | null;
  /** Shown in the panel (for example, a property the land index does not have). */
  message: string | null;
  /** Saved properties the current land index does not have: kept in the layout but not drawn. */
  unknownPfis: string[];
  tool: EditorTool;
  /** Corners of the area being drawn, or points of the cut line (NO_POINTS when none). */
  sketch: Position[];
  split: SplitStep | null;
  parcels: ParcelStep | null;
  /** A plain message about drawing or splitting (shown in the panel beside the tool's instructions). */
  toolMessage: string | null;
  /** Kept side of each split piece in the draft, by piece key (worked out by the preview worker). */
  splitShapes: Readonly<Record<string, MultiPolygon>>;
  /** Split pieces whose cut could not be made again (by piece key), with the reason. */
  splitProblems: Readonly<Record<string, string>>;
  /** The "other land" row under the mouse (highlighted on the map). */
  hoverKey: string | null;
}

export function initialEditorState(draft: Draft, base: EditBase | null, startKeys: string[]): EditorState {
  return {
    draft,
    startKeys,
    base,
    startDerived: null,
    derived: null,
    ready: false,
    noEngine: false,
    previewError: null,
    computing: false,
    showProperties: true,
    selectBy: 'property',
    showParcels: false,
    colourBySize: false,
    // The reference shapes start off in the editor, so the properties to choose from are not hidden under them.
    showBuffers: false,
    showDwellings: true,
    showInternal: false,
    showExternal: false,
    dwellings: null,
    dwellingMessage: null,
    dialog: null,
    saving: false,
    saveError: null,
    message: null,
    unknownPfis: [],
    tool: 'select',
    sketch: NO_POINTS,
    split: null,
    parcels: null,
    toolMessage: null,
    splitShapes: {},
    splitProblems: {},
    hoverKey: null,
  };
}

/** Whether the draft's land differs from where the session started. */
export const hasChanges = (e: EditorState): boolean => !sameLayout(layoutKeys(e.draft.pieces), e.startKeys) || gapChanged(e);

/** The saved version's gap joining, as the editor opened it. */
export const startGap = (base: EditBase): number => base.version.settings?.gapJoinM ?? DEFAULT_GAP_JOIN_M;
/** Whether the gap joining of a saved layout has been changed (a new AOI has nothing to compare with). */
export const gapChanged = (e: EditorState): boolean => !!e.base && e.draft.settings.gapJoinM !== startGap(e.base);

/** "Other land" areas (old unexplained land, drawn areas): listed in the panel, each removable. */
export const otherLandCount = (e: EditorState): number => e.draft.pieces.filter(isOtherLand).length;

/** Stored pieces of kinds this build cannot show yet. */
export const unhandledCount = (e: EditorState): number => e.draft.pieces.filter(isUnhandled).length;

export interface OtherLandRow {
  key: string;
  label: string;
  geometry: Polygon | MultiPolygon | null;
}

/** The "other land" rows in layout order, numbered per kind ("Drawn area 1", "Unexplained old land 1"). */
export function otherLandRows(pieces: Draft['pieces']): OtherLandRow[] {
  let drawn = 0;
  let old = 0;
  const rows: OtherLandRow[] = [];
  pieces.forEach((p, i) => {
    if (!isOtherLand(p)) return;
    const geometry = (p as { geometry?: Polygon | MultiPolygon }).geometry ?? null;
    const label = (p as { origin?: unknown }).origin === 'drawn' ? `Drawn area ${++drawn}` : `Unexplained old land ${++old}`;
    rows.push({ key: pieceKey(p, i), label, geometry });
  });
  return rows;
}

/** Whether a map click is drawing points (an area, or a cut line). */
export const isSketching = (e: EditorState | null): boolean =>
  !!e && (e.tool === 'draw' || (e.tool === 'split' && e.split?.stage === 'line'));

/** The old app's saved area, when the AOI still has its migrated boundary. */
export function legacyArea(e: EditorState): number | null {
  const derived = e.base?.version.derived;
  return derived?.by === 'migrated-legacy' && typeof derived.areaHa === 'number' ? derived.areaHa : null;
}
