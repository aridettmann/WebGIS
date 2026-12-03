// Small catalogue for unit tests (shaped like catalog/layers.json).
import type { Catalog, CatalogLayer } from '../catalog/types';

export const layer = (overrides: Partial<CatalogLayer> & Pick<CatalogLayer, 'id'>): CatalogLayer => ({
  name: overrides.id,
  group: 'grid',
  kind: 'fill',
  source: { type: 'pmtiles', file: `${overrides.id}.pmtiles`, sourceLayer: overrides.id },
  built: true,
  ...overrides,
});

export const catalog: Catalog = {
  version: 1,
  groups: [
    { id: 'land', name: 'Land', order: 2 },
    { id: 'grid', name: 'Grid', order: 1 },
  ],
  layers: [
    layer({ id: 'rez', kind: 'fill', defaultVisible: false, style: { color: '#9b6ad6', outline: '#6a3fb0' } }),
    layer({
      id: 'lines',
      kind: 'line',
      defaultVisible: true,
      style: {
        color: '#8b9298',
        categories: {
          field: 'kv',
          values: [
            { value: 66, label: '66 kV', color: '#111111' },
            { value: 220, label: '220 kV', color: '#222222' },
          ],
          other: { label: 'Unknown voltage', color: '#8b9298' },
        },
      },
    }),
    layer({ id: 'stations', kind: 'circle', defaultVisible: true, style: { color: '#0f766e' } }),
    layer({ id: 'parcels', group: 'land', forceOffOnOpen: true, style: { color: '#e8b04a' } }),
    layer({ id: 'zones', group: 'land', built: false }),
  ],
};
