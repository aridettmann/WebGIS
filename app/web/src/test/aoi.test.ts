import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { AOI_FILL, aoiCollection, aoiEntry, bbox, landCollection } from '../aoi/aoiMap';
import { propertyText } from '../aoi/AoiRow';
import { compareAois, type AoiSummary, type LandCollection, type VersionFile } from '../aoi/types';
import { AOI_GROUP_ID, flattenNodes, groupKey, isGroupKey, idOf, mergeOrder, defaultOrder } from '../catalog/tree';
import type { Catalog } from '../catalog/types';
import { layer } from './fixtures';

const square = (x: number): Polygon => ({ type: 'Polygon', coordinates: [[[x, -38], [x + 1, -38], [x + 1, -37], [x, -38]]] });

const aoi = (id: string, name: string, number: number | null, extra: Partial<AoiSummary> = {}): AoiSummary => ({
  id,
  name,
  number,
  color: '#e4572e',
  abandoned: null,
  activeVariationId: 'v',
  variations: [{ id: 'v', name: 'Main', binned: null, latestVersion: 1 }],
  active: { variationId: 'v', version: 1, derived: { boundary: square(number ?? 0), areaHa: 10, propertyCount: 2 } },
  ...extra,
});

describe('AOI list', () => {
  it('orders by number (AOI 2 before AOI 10), then name; unnumbered last', () => {
    const sorted = [aoi('c', 'Zed', null), aoi('b', 'AOI 10', 10), aoi('a', 'AOI 2', 2), aoi('d', 'Alpha', null)].sort(compareAois);
    expect(sorted.map((a) => a.name)).toEqual(['AOI 2', 'AOI 10', 'Alpha', 'Zed']);
  });

  it('draws live AOIs with a boundary, higher rows on top; abandoned ones are left out', () => {
    const list = [aoi('a', 'AOI 2', 2), aoi('b', 'AOI 10', 10, { abandoned: { at: 'x', by: 'y' } }), aoi('c', 'AOI 11', 11)];
    const collection = aoiCollection(list);
    expect(collection.features.map((f) => [f.properties!.id, f.properties!.rank])).toEqual([
      ['a', 2],
      ['c', 1],
    ]);
  });

  it('shows only ticked AOIs, highlights the hovered one, ~80 % transparent fill', () => {
    const entry = aoiEntry([aoi('a', 'AOI 2', 2)], ['a'], true, 'a');
    const fill = entry.specs.find((s) => s.id === AOI_FILL)!;
    expect(fill).toMatchObject({ filter: ['in', ['get', 'id'], ['literal', ['a']]] });
    expect((fill.paint as Record<string, unknown>)['fill-opacity']).toEqual(['case', ['==', ['get', 'id'], 'a'], 0.38, 0.2]);
  });

  it('says properties plainly, with * for other land', () => {
    expect(propertyText(31, true)).toBe('31 properties*');
    expect(propertyText(1)).toBe('1 property');
  });
});

describe('open AOI land', () => {
  it('draws properties from the land index and shapes from the file; unknown kinds are skipped', () => {
    const version: VersionFile = {
      version: 2,
      savedAt: 'x',
      savedBy: 'y',
      label: 'Layout edit',
      pieces: [
        { kind: 'property', pfi: '100' },
        { kind: 'property', pfi: 'gone' },
        { kind: 'shape', id: 's1', geometry: square(5), origin: 'drawn' },
        { kind: 'future-kind', anything: true },
      ],
      derived: { boundary: square(1) },
    };
    const land: LandCollection = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', id: '100', properties: { pfi: '100' }, geometry: square(2) }],
      missing: ['gone'],
    };
    const kinds = landCollection(version, land).features.map((f) => f.properties!.kind);
    expect(kinds).toEqual(['land', 'land', 'boundary']);
    expect(bbox(square(5))).toEqual([5, -38, 6, -37]);
  });
});

describe('AOI group in draw order', () => {
  it('sits where the AOI group is in the list (top for the catalogue default)', () => {
    const catalog: Catalog = {
      version: 2,
      groups: [
        { id: AOI_GROUP_ID, name: "AOI's", parent: null, order: 1 },
        { id: 'grid', name: 'Grid', parent: null, order: 2 },
      ],
      layers: [layer({ id: 'lines', group: 'grid', order: 1, kind: 'line' }), layer({ id: 'props', group: null, order: 3 })],
    };
    const nodes = flattenNodes(mergeOrder(undefined, defaultOrder(catalog)));
    expect(nodes[0]).toBe(groupKey(AOI_GROUP_ID));
    expect(nodes.filter((k) => !isGroupKey(k)).map(idOf)).toEqual(['lines', 'props']);
  });
});
