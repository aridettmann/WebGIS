// Draw order with an AOI open (owner, 22 Nov 2026: "the layout ... should always be behind everything"). Top first:
//   top      tools, local files, turbines, dwelling points, wetland labels and points, grid drawing, the layout editor
//   front    what the section in front draws (setback circles, its catalogue layers, the wind maps, Brolga shapes)
//   middle   the other AOI-section shapes (free land, keep-outs, wetland buffers), the wind maps
//   homeList the home layer list (every catalogue layer, the other AOIs' outlines)
//   layout   the open AOI at the very bottom: its outline, owner outlines, property edges, owner and layout fills
// Only the background imagery is below the layout. This replaces the 21 Nov order (lines near the top).
// Where something opaque lies over the AOI (a wind map, a filled planning overlay at full opacity) the AOI outline
// and fills are hidden under it, as asked. Pure, so the order can be tested.
import type { AoiSection } from '../dwellings/dwellingState';
import type { SyncEntry } from './layerSync';
import { SECTION_LAYERS, isLayerOn } from '../sections/sectionLayers';

/** Catalogue layers the section in front shows (none during a layout edit or with no AOI open). */
export function frontLayerIds(focus: AoiSection | null, switched: Record<string, boolean>): Set<string> {
  if (!focus) return new Set();
  return new Set((SECTION_LAYERS[focus] ?? []).filter((spec) => isLayerOn(focus, spec, switched)).map((spec) => spec.layerId));
}

export interface AoiStack {
  top: SyncEntry[];
  front: SyncEntry[];
  middle: SyncEntry[];
  homeList: SyncEntry[];
  /** The open AOI's outline, owner outlines, property edges and fills: always at the back. */
  layout: SyncEntry[];
}

/** Top of the list first (LayerSync draws the first entry on top). */
export const stackAoi = (s: AoiStack): SyncEntry[] => [...s.top, ...s.front, ...s.middle, ...s.homeList, ...s.layout];
