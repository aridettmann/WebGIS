// Highlight outlines must use expression filters only: MapLibre rejects a layer whose filter mixes the old syntax
// with expressions (the "Other / unclassified overlay" legend row lit nothing; owner QA, 30 Nov 2026).
import { describe, expect, it } from 'vitest';
import { featureFilter, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { FilterSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { ALL, highlightLayers } from '../map/highlightLayers';

const errorsOf = (layers: LayerSpecification[]): string[] => {
  const style = { version: 8, sources: { s: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } }, layers } as unknown as StyleSpecification;
  return validateStyleMin(style as never).map((e: { message: string }) => e.message);
};

describe('legend and hover highlight filters', () => {
  it('"keep everything" is valid inside the point / not-point split, with and without a casing', () => {
    expect(errorsOf(highlightLayers('h', '#ffd400', false, 's', undefined, ALL))).toEqual([]);
    expect(errorsOf(highlightLayers('h', '#ffd400', true, 's', undefined, ALL))).toEqual([]);
    expect(errorsOf(highlightLayers('h', '#ffd400', false, 's', undefined, ['==', ['get', 'kind'], 'x']))).toEqual([]);
  });

  it('the old ["==", 1, 1] would have been rejected (so the check above means something)', () => {
    const old = ['==', 1, 1] as unknown as FilterSpecification;
    expect(errorsOf(highlightLayers('h', '#ffd400', false, 's', undefined, old)).join(' ')).toMatch(/deprecated filter syntax/i);
  });

  it('keeps every feature', () => {
    const f = featureFilter(['all', ['!=', ['geometry-type'], 'Point'], ALL] as never, 'layers[0].filter');
    const line = { type: 2, properties: {}, geometry: [] } as never;
    expect(f.filter({ zoom: 12 } as never, line)).toBe(true);
  });
});
