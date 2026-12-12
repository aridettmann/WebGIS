// Types for catalog/layers.json (contract: docs/architecture.md, extended as noted below).

import type { SiteGlyph } from '../map/siteIcons';

export type LayerKind = 'fill' | 'line' | 'circle' | 'raster';
export type CategoryValue = string | number;

export interface Category {
  value: CategoryValue;
  label: string;
  color: string;
  /** A heading the category is listed under (Birds & bats: "Probable concern", "Precautionary concern"). */
  group?: string;
  /** Outline colour for this category (defaults to its fill colour). */
  outline?: string;
  /** Fixed fill opacity for this category, ignoring the transparency slider (e.g. 0 = outline only). */
  fillOpacity?: number;
  outlineWidth?: number;
}

/** Hue/saturation/lightness ranges (degrees, percent) for one conservation status. */
export interface ShadeFamily {
  h: [number, number];
  s: [number, number];
  l: [number, number];
}

export interface LayerStyle {
  color?: string;
  /** Outline (polygons) or point border colour; `null` means no border. Default: fill × 0.55. */
  outline?: string | null;
  /** Polygon outline is exactly each feature's fill colour. */
  outlineMatchesFill?: boolean;
  outlineWidth?: number;
  /** Default fill opacity; takes precedence over the layer's defaultOpacity. */
  fillOpacity?: number;
  /** Line width: pixels, or ground metres with widthUnits 'metres'. */
  width?: number;
  widthUnits?: 'px' | 'metres';
  /** Default line opacity. */
  lineOpacity?: number;
  /** Default opacity for rasters. */
  opacity?: number;
  /** Point radius in pixels. */
  radius?: number;
  /** Polygons: a round badge at each one up to zoom `maxzoom`, while its outline is too small to see (map/siteIcons.ts). `byValue`: another drawing per category value. */
  marker?: { glyph: SiteGlyph; byValue?: Record<string, SiteGlyph>; maxzoom: number };
  /** Point symbol: 'triangle', 'turbine', or 'grid-station' (the terminal station badge, map/stationIcon.ts); otherwise a circle. */
  symbol?: string;
  /** Dashed outline (line dash pattern in line widths), e.g. a broad study area. */
  dash?: number[];
  /** Points whose `field` equals `value` get this ring instead (bats among the bird and bat records). */
  ring?: { field: string; value: string | number; color: string; width: number; label?: string };
  /** Points whose number `field` is under `before` (or missing) are drawn at `opacity` times the layer's opacity (old records of the solar species). */
  dim?: { field: string; before: number; opacity: number; label?: string };
  /** White (or given colour) ring around points. */
  halo?: string;
  haloWidth?: number;
  /** Vector layers: colour by a numeric field ('step' = colour from each stop up). Rasters: a colour list baked into the tiles. */
  ramp?: { field: string; type?: 'step' | 'linear'; stops: [number, string][] } | string[];
  /** Lightness shift per value of this field within its category colour. */
  shadeBy?: string;
  /** A distinct colour per value of this field (hashed). */
  colorByHash?: string;
  /** Status picks an HSL family; a hash of these fields picks the shade inside it. */
  communityShade?: { fields: string[]; families: Record<string, ShadeFamily> };
  categories?: {
    field: string;
    values: Category[];
    /** Features whose value is not listed. */
    other?: { label: string; color: string };
  };
}

export interface FieldLabel {
  field: string;
  label: string;
}

export interface CatalogLayer {
  id: string;
  /** The tile attribute used as the feature id, when the tiles were built with ids (tools/build_tiles.py --feature-ids). */
  promoteId?: string;
  oldId?: number | null;
  name: string;
  /** Parent group id; null puts the layer at the root of the tree. */
  group: string | null;
  kind: LayerKind;
  /** base 'vic': a Victorian tile reused by a private state (from /tiles/, not that state's own folder). */
  /** base: 'vic' or another state id (that state's tiles), or 'personal' (this computer's personal layers). */
  source: { type: 'pmtiles'; file: string; sourceLayer: string; base?: string };
  /** Zoom range present in the tile file. */
  minzoom?: number | null;
  maxzoom?: number | null;
  /** Zoom from which the layer is drawn (defaults to minzoom). */
  displayMinzoom?: number;
  /** [west, south, east, north] in degrees. */
  bounds?: [number, number, number, number];
  defaultVisible?: boolean;
  /** Fill opacity for polygons; overall opacity otherwise. Outlines are always solid. */
  defaultOpacity?: number;
  style?: LayerStyle;
  identify?: FieldLabel[];
  /** Proposed extension: fields for the compact popup on a plain map click. */
  popup?: FieldLabel[];
  /** The field whose value heads the popup (a project's name) instead of the layer's name. */
  popupTitle?: string;
  /** Proposed extension: always switched off when the app opens, whatever was saved. */
  forceOffOnOpen?: boolean;
  /** Position among its siblings (layers and sub-groups together): lower numbers are higher in the list. */
  order?: number;
  attribution?: string;
  notes?: string;
  /** Size of the tile file in bytes (written by the tile builder). */
  fileBytes?: number;
  /** Proposed extension: true/false overrides the size rule for "heavy" layers (see safety/heavy.ts). */
  heavy?: boolean;
  /** Rasters: the colour scale baked into the tiles (value, colour), the values written beside it, and a note. */
  legend?: RasterLegend;
  /** Rasters with a value grid: the original cell values can be read at a point (/api/raster-values/:id). */
  values?: { file: string; measure?: string; units?: string };
  built: boolean;
}

export interface RasterLegend {
  scale: string;
  stops: [number, string][];
  ticks: number[];
  note?: string;
  /** Solid bands (the wind speed maps since 26 Nov 2026): each stop is a band's lower value and colour. */
  stepped?: boolean;
}

export interface CatalogGroup {
  id: string;
  name: string;
  /** Parent group id; null or absent for a top-level group. */
  parent?: string | null;
  /** Position among its siblings (layers and sub-groups together). */
  order: number;
}

export interface Catalog {
  version: number;
  groups: CatalogGroup[];
  layers: CatalogLayer[];
}
