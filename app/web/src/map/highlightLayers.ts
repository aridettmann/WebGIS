// The yellow (hover, legend row) and blue (Identify) outline layers drawn over a layer's own features.
// Every filter here is in expression syntax: MapLibre rejects a filter that mixes the old ["==", field, value] form with
// expressions, and the old "keep everything" filter ["==", 1, 1] did exactly that inside ["all", ...] — the legend row
// "Other / unclassified overlay" lit nothing and logged "Mixing deprecated filter syntax" (owner QA, 30 Nov 2026).
import type { ExpressionSpecification, FilterSpecification, LayerSpecification } from 'maplibre-gl';

/** A filter that keeps every feature. */
export const ALL: FilterSpecification = ['literal', true];
export const isPoint: FilterSpecification = ['==', ['geometry-type'], 'Point'];
export const notPoint: FilterSpecification = ['!=', ['geometry-type'], 'Point'];

/** Outline layers for one highlighted feature, drawn from the layer's own tiles above all data. */
export function highlightLayers(
  kind: string,
  color: string,
  casing: boolean,
  source: string,
  sourceLayer: string | undefined,
  feature: FilterSpecification,
  pointRadius: number | ExpressionSpecification = 9,
): LayerSpecification[] {
  const layerOf = sourceLayer ? { 'source-layer': sourceLayer } : {};
  const shape = { source, ...layerOf, filter: ['all', notPoint, feature] as FilterSpecification };
  const layers: LayerSpecification[] = [];
  if (casing) layers.push({ id: `${kind}-casing`, type: 'line', ...shape, paint: { 'line-color': '#ffffff', 'line-width': 6 } });
  layers.push(
    { id: `${kind}-line`, type: 'line', ...shape, paint: { 'line-color': color, 'line-width': 3 } },
    {
      id: `${kind}-point`,
      type: 'circle',
      source,
      ...layerOf,
      filter: ['all', isPoint, feature] as FilterSpecification,
      paint: { 'circle-radius': pointRadius, 'circle-opacity': 0, 'circle-stroke-color': color, 'circle-stroke-width': 3 },
    },
  );
  return layers;
}

/**
 * A hovered land constraint (Houses, Airports, ...): the other constraints shown fade back under a pale veil and this
 * one gets a yellow wash ("hover over these ... highlight"; owner, 30 Nov 2026). `shown` is the constraints layer's own
 * filter while it is drawn (null when it is off: nothing to fade). Drawn just above the constraints, under the houses
 * and turbines; the white-cased outline from highlightLayers goes on top of everything.
 */
export function constraintHoverLayers(kind: string, color: string, source: string, feature: FilterSpecification, shown: FilterSpecification | null): LayerSpecification[] {
  const layers: LayerSpecification[] = [];
  if (shown) layers.push({ id: `${kind}-dim`, type: 'fill', source, filter: ['all', shown, ['!', feature]] as FilterSpecification, paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.6 } });
  layers.push({ id: `${kind}-fill`, type: 'fill', source, filter: ['all', notPoint, feature] as FilterSpecification, paint: { 'fill-color': color, 'fill-opacity': 0.45 } });
  return layers;
}
