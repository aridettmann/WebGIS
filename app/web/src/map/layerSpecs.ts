// Pure conversion of a catalogue layer (plus the user's edits) into MapLibre sources and layers.
import type {
  DataDrivenPropertyValueSpecification,
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification,
  SourceSpecification,
} from 'maplibre-gl';
import type { CatalogLayer, CategoryValue, LayerStyle } from '../catalog/types';
import type { ResolvedLayer } from '../state/view';
import { darken, keyExpression, type Palette } from './shading';
import { HIDE, KEY_EXPR, communityFilter, isCommunityLayer, plainHidden } from '../legend/communities';
import { SPECIES } from '../legend/categoryTicks';
import { STATION_BOX, STATION_SIZES, stationImageId } from './stationIcon';
import { SITE_BOX, SITE_SIZES, TURBINE_SIZES, siteImageId } from './siteIcons';
import { layerTilesBase } from '../state/states';

export const FALLBACK_COLOR = '#6b7280';
/** Point symbols drawn from SDF images the map registers (see MapController); 'square' is the Grid section's. */
export const SYMBOL_IMAGES: Record<string, string> = { triangle: 'symbol-triangle', square: 'symbol-square', turbine: 'symbol-turbine' };
/** Catalogue symbol drawn as the terminal station badge (map/stationIcon.ts) instead of an SDF shape. */
export const STATION_SYMBOL = 'grid-station';
export const SYMBOL_IMAGE_SIZE = 32;
const OUTLINE_SUFFIX = '::outline';
/** A light band drawn under a line layer that has a `halo` (the state border), so it reads on any background. */
const HALO_SUFFIX = '::halo';

/** The site badges of a polygon layer with a `marker`. */
const MARKER_SUFFIX = '::marker';

const DEFAULT = { outline: 1.5, line: 2, radius: 5, circleStroke: 1 } as const;
const HIGHLIGHT_EXTRA = 2.5;
/** Ground metres per screen pixel at zoom 0 in Victoria (latitude about 37° S). */
const METRES_PER_PX_Z0 = 156543.03 * Math.cos((37 * Math.PI) / 180);

/** A legend row being hovered: one category, or the whole layer when `value` is absent. */
export interface Highlight {
  layerId: string;
  value?: CategoryValue;
  /** A section's own GeoJSON source (the legend's "This AOI" rows) and the row's filter on it. */
  source?: string;
  filter?: FilterSpecification;
  /** Areas lit as a whole (a land constraint): a white-cased thick outline and a yellow wash, readable over satellite. */
  area?: boolean;
}

type Color = DataDrivenPropertyValueSpecification<string>;
type Num = DataDrivenPropertyValueSpecification<number>;
type VectorRamp = Exclude<LayerStyle['ramp'], string[] | undefined>;

/** Expressions built from catalogue lists have lengths TypeScript cannot check. */
const expression = (parts: unknown[]): ExpressionSpecification => parts as unknown as ExpressionSpecification;

export const sourceId = (layerId: string): string => `src:${layerId}`;

/** The SDF image for a point layer drawn as a symbol, if any. */
export const symbolImage = (layer: CatalogLayer): string | undefined =>
  layer.kind === 'circle' && layer.style?.symbol && layer.style.symbol !== STATION_SYMBOL ? SYMBOL_IMAGES[layer.style.symbol] : undefined;

/** Badge size by zoom; a hovered legend row makes it a quarter larger. */
function stationSize(r: ResolvedLayer, highlight: Highlight | null): Num {
  const grow = highlight?.layerId === r.layer.id ? 1.25 : 1;
  return expression(['interpolate', ['linear'], ['zoom'], ...STATION_SIZES.flatMap(([z, px]) => [z, (px * grow) / STATION_BOX])]);
}

export const vectorRamp = (style: LayerStyle | undefined): VectorRamp | undefined =>
  style?.ramp && !Array.isArray(style.ramp) && style.ramp.stops.length ? style.ramp : undefined;

/** MapLibre layer ids for a catalogue layer, bottom to top. The first one is queried for features. */
export const mapLayerIds = (layer: CatalogLayer): string[] =>
  layer.kind === 'fill' ? [layer.id, layer.id + OUTLINE_SUFFIX, ...(layer.style?.marker ? [layer.id + MARKER_SUFFIX] : [])] : layer.kind === 'line' && layer.style?.halo ? [layer.id + HALO_SUFFIX, layer.id] : [layer.id];

/** The MapLibre layers of a catalogue layer that answer the pointer: the first one, and its site badges. */
export const pointerLayerIds = (layer: CatalogLayer): string[] => mapLayerIds(layer).filter((id, i) => i === 0 || id.endsWith(MARKER_SUFFIX));

/** The catalogue layer id a MapLibre layer belongs to. */
export const catalogIdOf = (mapLayerId: string): string => mapLayerId.replace(OUTLINE_SUFFIX, '').replace(HALO_SUFFIX, '').replace(MARKER_SUFFIX, '');

export function sourceSpec(layer: CatalogLayer, origin: string): SourceSpecification {
  // This state's tiles folder: /tiles/ for Victoria (as always), /tiles/qld/ for Queensland (state/states.ts).
  const url = `pmtiles://${origin}${layerTilesBase(layer.source)}${encodeURIComponent(layer.source.file)}`;
  const attribution = layer.attribution;
  if (layer.kind === 'raster') return { type: 'raster', url, tileSize: 256, attribution };
  // Tiles built with feature ids carry them as an attribute (GDAL writes no MVT ids): the map promotes it.
  return { type: 'vector', url, attribution, ...(layer.promoteId ? { promoteId: layer.promoteId } : {}) };
}

/** The colour of features with no category or below the ramp. */
export const baseColor = (r: ResolvedLayer): string =>
  r.color ?? r.layer.style?.categories?.other?.color ?? FALLBACK_COLOR;

const recoloured = (r: ResolvedLayer): boolean => r.color !== r.layer.style?.color;

/** Colour from the catalogue: categories, then ramp, then the single colour (or the user's colour). */
function staticColor(r: ResolvedLayer, darkened: boolean): Color {
  const style = r.layer.style;
  const tone = (c: string): string => (darkened ? darken(c) : c);
  const categories = style?.categories;
  if (categories?.values.length) {
    const pairs = categories.values.flatMap((c) => [c.value, darkened ? (c.outline ?? darken(c.color)) : c.color]);
    return expression(['match', ['get', categories.field], ...pairs, tone(baseColor(r))]);
  }
  const ramp = vectorRamp(style);
  // A colour the user picked replaces the ramp.
  if (ramp && !recoloured(r)) {
    const input = ['to-number', ['get', ramp.field], 0];
    if (ramp.type === 'step') {
      return expression(['step', input, tone(ramp.stops[0]![1]), ...ramp.stops.flatMap(([v, c]) => [v, tone(c)])]);
    }
    return expression(['interpolate', ['linear'], input, ...ramp.stops.flatMap(([v, c]) => [v, tone(c)])]);
  }
  return tone(baseColor(r));
}

/** Per-feature colours from the palette (if the layer has one), falling back to the catalogue colours. */
function paletteOr(r: ResolvedLayer, palette: Palette | undefined, fallback: Color, darkened: boolean): Color {
  if (!palette?.size || recoloured(r)) return fallback;
  const pairs = [...palette].flatMap(([key, color]) => [key, darkened ? darken(color) : color]);
  return expression(['match', keyExpression(r.layer), ...pairs, fallback]);
}

export function colorValue(r: ResolvedLayer, palette?: Palette): Color {
  return paletteOr(r, palette, staticColor(r, false), false);
}

/**
 * Outlines are solid and in the fill's hue: the catalogue's outline colour when it gives one,
 * the exact fill colour with outlineMatchesFill, otherwise the fill darkened to 55 % (as v6.12).
 */
function outlineValue(r: ResolvedLayer, palette: Palette | undefined): Color {
  const style = r.layer.style;
  if (style?.outlineMatchesFill) return colorValue(r, palette);
  if (recoloured(r)) return darken(r.color ?? FALLBACK_COLOR);
  if (style?.colorByHash) return colorValue(r, palette);
  if (style?.outline && !style.categories && !vectorRamp(style)) return style.outline;
  return paletteOr(r, style?.shadeBy ? undefined : palette, staticColor(r, true), true);
}

/** Fill opacity: the slider value, except categories the catalogue pins to a fixed opacity. */
function fillOpacityValue(r: ResolvedLayer): Num {
  const categories = r.layer.style?.categories;
  const fixed = categories?.values.filter((c) => c.fillOpacity !== undefined) ?? [];
  if (!categories || fixed.length === 0) return r.opacity;
  const pairs = fixed.flatMap((c) => [c.value, c.fillOpacity as number]);
  return expression(['match', ['get', categories.field], ...pairs, r.opacity]);
}

/** Point opacity: the slider value, times the style's dim factor for records older than its year (or with no year). */
export function pointOpacity(r: ResolvedLayer): Num {
  const dim = r.layer.style?.dim;
  if (!dim) return r.opacity;
  return expression(['case', ['<', ['to-number', ['get', dim.field], 0], dim.before], r.opacity * dim.opacity, r.opacity]);
}

export function categoryFilter(r: ResolvedLayer): FilterSpecification | undefined {
  const field = r.layer.style?.categories?.field;
  if (!field || r.hiddenCategories.length === 0) return undefined;
  // Native vegetation: communities hidden or shown alone (legend/communities.ts) besides the status rows.
  const hidden = (isCommunityLayer(r.layer) ? plainHidden(r.hiddenCategories) : r.hiddenCategories).filter((v) => !(typeof v === 'string' && v.startsWith(SPECIES)));
  // Bird and bat species hidden one by one (legend/categoryTicks.ts).
  const species = r.hiddenCategories.filter((v): v is string => typeof v === 'string' && v.startsWith(SPECIES)).map((v) => v.slice(SPECIES.length));
  // Match labels must share one type, so numbers and strings are tested separately.
  const numbers = hidden.filter((v): v is number => typeof v === 'number');
  const strings = hidden.filter((v): v is string => typeof v === 'string');
  const tests: ExpressionSpecification[] = isCommunityLayer(r.layer) ? communityFilter(r.hiddenCategories) : [];
  if (numbers.length) tests.push(['match', ['get', field], numbers, false, true]);
  if (strings.length) tests.push(['match', ['get', field], strings, false, true]);
  if (species.length) tests.push(['!', ['in', ['get', 'species'], ['literal', species]]]);
  if (tests.length === 0) return undefined;
  return tests.length === 1 ? tests[0] : ['all', ...tests];
}

/** Outline width, per category where the catalogue sets one. */
function outlineWidthValue(r: ResolvedLayer): Num {
  const style = r.layer.style ?? {};
  const normal = style.outlineWidth ?? DEFAULT.outline;
  const categories = style.categories;
  const own = categories?.values.filter((c) => c.outlineWidth !== undefined) ?? [];
  if (!categories || own.length === 0) return normal;
  return expression(['match', ['get', categories.field], ...own.flatMap((c) => [c.value, c.outlineWidth]), normal]);
}

/** Line width in px; ground widths scale with zoom so they stay true to size. */
function lineWidthValue(style: LayerStyle): Num {
  const width = style.width ?? DEFAULT.line;
  if (style.widthUnits !== 'metres') return width;
  return expression(['interpolate', ['exponential', 2], ['zoom'], 0, width / METRES_PER_PX_Z0, 24, (width / METRES_PER_PX_Z0) * 2 ** 24]);
}

/** Thicker where the hovered legend row matches. */
function width(r: ResolvedLayer, highlight: Highlight | null, normal: Num): Num {
  if (highlight?.layerId !== r.layer.id) return normal;
  const strong = typeof normal === 'number' ? normal + HIGHLIGHT_EXTRA : expression(['+', normal, HIGHLIGHT_EXTRA]);
  const field = r.layer.style?.categories?.field;
  if (highlight.value === undefined || !field) return strong;
  if (typeof highlight.value === 'string' && highlight.value.startsWith(HIDE)) {
    return expression(['case', ['==', KEY_EXPR, highlight.value.slice(HIDE.length)], strong, normal]);
  }
  return expression(['case', ['==', ['get', field], highlight.value], strong, normal]);
}

/** The badge over each polygon of a layer with a `marker`, in its category's colour. Badges that would overlap wait for a closer zoom. */
function markerSpec(r: ResolvedLayer, vector: object, visibility: 'visible' | 'none'): LayerSpecification[] {
  const { layer } = r;
  const marker = layer.style?.marker;
  if (!marker) return [];
  const categories = layer.style?.categories;
  const plain = siteImageId(marker.glyph, baseColor(r));
  const pairs = categories?.values.flatMap((c) => [c.value, siteImageId(marker.byValue?.[String(c.value)] ?? marker.glyph, c.color)]) ?? [];
  return [
    {
      ...vector,
      id: layer.id + MARKER_SUFFIX,
      type: 'symbol',
      maxzoom: marker.maxzoom,
      layout: {
        visibility,
        'icon-image': categories && pairs.length ? expression(['match', ['get', categories.field], ...pairs, plain]) : plain,
        'icon-size': expression(['interpolate', ['linear'], ['zoom'], ...SITE_SIZES.flatMap(([z, px]) => [z, px / SITE_BOX])]),
        'icon-padding': 0,
      },
    } as LayerSpecification,
  ];
}

export function layerSpecs(r: ResolvedLayer, highlight: Highlight | null, palette?: Palette): LayerSpecification[] {
  const { layer } = r;
  const style = layer.style ?? {};
  const minzoom = layer.displayMinzoom ?? layer.minzoom;
  const base = {
    source: sourceId(layer.id),
    ...(minzoom != null ? { minzoom } : {}),
  };
  const visibility = r.shown ? ('visible' as const) : ('none' as const);
  if (layer.kind === 'raster') {
    return [
      {
        ...base,
        id: layer.id,
        type: 'raster',
        layout: { visibility },
        // Blended between cells: square cell edges looked jagged, above all tilted in 3D (owner, 26 Nov 2026).
        paint: { 'raster-opacity': r.opacity, 'raster-resampling': 'linear' },
      },
    ];
  }
  const filter = categoryFilter(r);
  const vector = { ...base, 'source-layer': layer.source.sourceLayer, ...(filter ? { filter } : {}) };
  const color = colorValue(r, palette);

  if (layer.kind === 'fill') {
    return [
      {
        ...vector,
        id: layer.id,
        type: 'fill',
        layout: { visibility },
        paint: { 'fill-color': color, 'fill-opacity': fillOpacityValue(r) },
      },
      {
        ...vector,
        id: layer.id + OUTLINE_SUFFIX,
        type: 'line',
        layout: { visibility, 'line-join': 'round' },
        paint: { 'line-color': outlineValue(r, palette), 'line-width': width(r, highlight, outlineWidthValue(r)), ...(style.dash ? { 'line-dasharray': style.dash } : {}) },
      },
      ...markerSpec(r, vector, visibility),
    ];
  }
  if (layer.kind === 'line') {
    const lineWidth = width(r, highlight, lineWidthValue(style));
    const halo = style.halo
      ? [
          {
            ...vector,
            id: layer.id + HALO_SUFFIX,
            type: 'line' as const,
            layout: { visibility, 'line-join': 'round' as const, 'line-cap': 'round' as const },
            paint: { 'line-color': style.halo, 'line-opacity': r.opacity, 'line-width': width(r, highlight, (style.width ?? DEFAULT.line) + 2 * (style.haloWidth ?? 1.5)) },
          },
        ]
      : [];
    return [
      ...halo,
      {
        ...vector,
        id: layer.id,
        type: 'line',
        layout: { visibility, 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': color, 'line-opacity': r.opacity, 'line-width': lineWidth },
      },
    ];
  }
  const radius = style.radius ?? DEFAULT.radius;
  const ring = style.halo ?? (style.outline === null ? undefined : (style.outline ?? '#ffffff'));
  const ringWidth = ring ? (style.haloWidth ?? style.outlineWidth ?? DEFAULT.circleStroke) : 0;
  if (layer.kind === 'circle' && style.symbol === STATION_SYMBOL) {
    // One image per colour, so the layer-look colour still applies (the map draws it on first use).
    return [
      {
        ...vector,
        id: layer.id,
        type: 'symbol',
        layout: {
          visibility,
          'icon-image': stationImageId(baseColor(r)),
          'icon-size': stationSize(r, highlight),
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: { 'icon-opacity': r.opacity },
      },
    ];
  }
  const image = symbolImage(layer);
  if (image) {
    // Symbols draw in list order like any layer; overlap is allowed so no icon is ever dropped.
    return [
      {
        ...vector,
        id: layer.id,
        type: 'symbol',
        layout: {
          visibility,
          'icon-image': image,
          'icon-size': style.symbol === 'turbine' ? expression(['interpolate', ['linear'], ['zoom'], ...TURBINE_SIZES.flatMap(([z, px]) => [z, px / SITE_BOX])]) : (radius * 2.4) / SYMBOL_IMAGE_SIZE,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: {
          'icon-color': color,
          'icon-opacity': r.opacity,
          'icon-halo-color': ring ?? '#ffffff',
          // A full-width edge would swamp the small turbines of the zoomed-out map.
          'icon-halo-width': style.symbol === 'turbine' && highlight?.layerId !== layer.id ? expression(['interpolate', ['linear'], ['zoom'], 7, 0, 12, ringWidth]) : width(r, highlight, ringWidth),
        },
      },
    ];
  }
  return [
    {
      ...vector,
      id: layer.id,
      type: 'circle',
      layout: { visibility },
      paint: {
        'circle-color': color,
        'circle-radius': radius,
        'circle-opacity': pointOpacity(r),
        'circle-stroke-color': style.ring ? expression(['case', ['==', ['get', style.ring.field], style.ring.value], style.ring.color, ring ?? '#ffffff']) : (ring ?? '#ffffff'),
        'circle-stroke-opacity': pointOpacity(r),
        'circle-stroke-width': style.ring ? expression(['case', ['==', ['get', style.ring.field], style.ring.value], style.ring.width, ringWidth]) : width(r, highlight, ringWidth),
      },
    },
  ];
}
