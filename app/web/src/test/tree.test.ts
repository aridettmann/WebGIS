import type { LayerSpecification } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';
import { defaultOrder, flattenLayers, groupKey, layerKey, mergeIds, mergeOrder, moveAcross, moveChild, moveId } from '../catalog/tree';
import type { Catalog } from '../catalog/types';
import { mapLayerIds } from '../map/layerSpecs';
import { LayerSync, catalogEntry, type SyncTarget } from '../map/layerSync';
import { resolveAll } from '../state/store';
import * as V from '../state/view';
import { catalog as flatCatalog, layer } from './fixtures';

// Grid › (turbines, layouts); a root raster; Constraints › (roads, Environmental › (Birds › (Non-brolga › fauna, brolga), veg)).
const nested: Catalog = {
  version: 1,
  groups: [
    { id: 'grid', name: 'Grid', parent: null, order: 1 },
    { id: 'constraints', name: 'Constraints', parent: null, order: 2 },
    { id: 'env', name: 'Environmental', parent: 'constraints', order: 2 },
    { id: 'birds', name: 'Bird and Bat Sightings', parent: 'env', order: 1 },
    { id: 'nonbrolga', name: 'Non Brolga', parent: 'birds', order: 1 },
  ],
  layers: [
    layer({ id: 'turbines', group: 'grid', order: 1, kind: 'circle', defaultVisible: true, style: { symbol: 'triangle' } }),
    layer({ id: 'layouts', group: 'grid', order: 2, kind: 'fill', defaultVisible: true }),
    layer({ id: 'wind-speed', group: null, order: 1.5, kind: 'raster' }),
    layer({ id: 'roads', group: 'constraints', order: 1, kind: 'fill', defaultVisible: true }),
    layer({ id: 'veg', group: 'env', order: 3, kind: 'fill' }),
    layer({ id: 'brolga', group: 'birds', order: 2, kind: 'circle', defaultVisible: true }),
    layer({ id: 'fauna', group: 'nonbrolga', order: 1, kind: 'circle', defaultVisible: true }),
  ],
};

const TOP_TO_BOTTOM = ['turbines', 'layouts', 'wind-speed', 'roads', 'fauna', 'brolga', 'veg'];

describe('layer tree order', () => {
  it('flattens depth-first, with sub-groups and layers sharing one order per parent', () => {
    const order = defaultOrder(nested);
    expect(order.children['']).toEqual([groupKey('grid'), layerKey('wind-speed'), groupKey('constraints')]);
    expect(order.children.constraints).toEqual([layerKey('roads'), groupKey('env')]);
    expect(flattenLayers(order)).toEqual(TOP_TO_BOTTOM);
  });

  it('follows a drag among siblings', () => {
    const dragged = moveChild(defaultOrder(nested), 'env', groupKey('birds'), 1);
    expect(flattenLayers(dragged)).toEqual(['turbines', 'layouts', 'wind-speed', 'roads', 'veg', 'fauna', 'brolga']);
    const raised = moveChild(defaultOrder(nested), '', groupKey('constraints'), 0);
    expect(flattenLayers(raised).slice(0, 4)).toEqual(['roads', 'fauna', 'brolga', 'veg']);
  });

  it('still reads the old flat catalogue (no parent, every layer in a group)', () => {
    const order = defaultOrder(flatCatalog);
    expect(order.children['']).toEqual([groupKey('grid'), groupKey('land')]);
    expect(flattenLayers(order)).toEqual(['stations', 'lines', 'rez', 'parcels', 'zones']);
  });

  it('keeps saved order, drops ids that are gone and slots new ones in catalogue order', () => {
    expect(mergeIds(['c', 'a'], ['a', 'b', 'c'])).toEqual(['c', 'a', 'b']);
    expect(moveId(['a', 'b', 'c'], 'b', 2)).toEqual(['a', 'c', 'b']);
    // The pre-nesting saved shape from people's browsers.
    const oldSaved = { groups: ['constraints', 'gone', 'grid'], layers: { grid: ['layouts', 'turbines', 'gone'] } };
    const merged = mergeOrder(oldSaved, defaultOrder(nested));
    expect(merged.children['']).toEqual([groupKey('constraints'), groupKey('grid'), layerKey('wind-speed')]);
    expect(merged.children.grid).toEqual([layerKey('layouts'), layerKey('turbines')]);
    expect(merged.children.birds).toEqual(defaultOrder(nested).children.birds);
    expect(mergeOrder('junk', defaultOrder(nested))).toEqual(defaultOrder(nested));
  });

  it('a new parent group takes in sub-groups that a saved order still has under their old parent', () => {
    // Owner, 30 Nov 2026: Bird and Bat Sightings › Brolga › (Breeding, Sighting); before, both sat in Bird and Bat Sightings.
    const before: Catalog = {
      ...nested,
      groups: [
        ...nested.groups,
        { id: 'breeding', name: 'Brolga Breeding', parent: 'birds', order: 2 },
        { id: 'sighting', name: 'Brolga sighting', parent: 'birds', order: 3 },
      ],
      layers: [
        ...nested.layers.filter((l) => l.id !== 'brolga'),
        layer({ id: 'breeding-records', group: 'breeding', order: 1, kind: 'circle', defaultVisible: true }),
        layer({ id: 'sighting-records', group: 'sighting', order: 1, kind: 'circle' }),
      ],
    };
    const after: Catalog = {
      ...before,
      groups: [
        ...nested.groups,
        { id: 'brolga-all', name: 'Brolga', parent: 'birds', order: 2 },
        { id: 'breeding', name: 'Brolga Breeding', parent: 'brolga-all', order: 1 },
        { id: 'sighting', name: 'Brolga sighting', parent: 'brolga-all', order: 2 },
      ],
    };
    // The user had put Sighting above Breeding.
    const saved = moveChild(defaultOrder(before), 'birds', groupKey('sighting'), 0);
    const merged = mergeOrder(JSON.parse(JSON.stringify(saved)), defaultOrder(after));
    expect(merged.children.birds).toEqual([groupKey('nonbrolga'), groupKey('brolga-all')]);
    expect(merged.children['brolga-all']).toEqual([groupKey('breeding'), groupKey('sighting')]);
    expect(flattenLayers(merged)).toEqual(flattenLayers(defaultOrder(after)));
    // Ticks and a switched-off sub-group survive; the new parent's box switches both.
    const view: V.ViewState = { ...V.emptyView(), order: merged, groupsOff: ['sighting'] };
    const r = resolveAll(after, view).find((x) => x.layer.id === 'breeding-records')!;
    expect(r.groups).toEqual(['breeding', 'brolga-all', 'birds', 'env', 'constraints']);
    expect(r.shown).toBe(true);
    const off = V.toggleGroup(view, 'brolga-all', resolveAll(after, view).filter((x) => x.groups.includes('brolga-all')));
    expect(resolveAll(after, off).find((x) => x.layer.id === 'breeding-records')!.shown).toBe(false);
  });
});

describe('moving a layer into another group', () => {
  it('moves it, keeps it there when the catalogue is merged again, and the new group switches it', () => {
    const moved = moveAcross(defaultOrder(nested), 'grid', 'constraints', layerKey('turbines'), 1);
    expect(moved.children.grid).toEqual([layerKey('layouts')]);
    expect(moved.children.constraints).toEqual([layerKey('roads'), layerKey('turbines'), groupKey('env')]);
    expect(moveAcross(moved, '', 'grid', groupKey('constraints'), 0)).toBe(moved); // groups stay where they are
    const merged = mergeOrder(JSON.parse(JSON.stringify(moved)), defaultOrder(nested));
    expect(merged).toEqual(moved);
    expect(flattenLayers(merged).filter((id) => id === 'turbines')).toHaveLength(1);
    const view: V.ViewState = { ...V.emptyView(), order: merged, groupsOff: ['constraints'] };
    expect(resolveAll(nested, view).find((r) => r.layer.id === 'turbines')?.shown).toBe(false);
    expect(resolveAll(nested, { ...view, groupsOff: ['grid'] }).find((r) => r.layer.id === 'turbines')?.shown).toBe(true);
  });
});

describe('nested group checkboxes', () => {
  const view0 = (): V.ViewState => ({ ...V.emptyView(), order: defaultOrder(nested) });
  const shown = (view: V.ViewState) => resolveAll(nested, view).filter((r) => r.shown).map((r) => r.layer.id);
  const inside = (view: V.ViewState, ids: string[]) => resolveAll(nested, view).filter((r) => ids.includes(r.layer.id));

  const env = (view: V.ViewState) => inside(view, ['fauna', 'brolga', 'veg']);
  const birds = (view: V.ViewState) => inside(view, ['fauna', 'brolga']);

  it('a parent box masks its sub-groups; the sub-groups and ticks are remembered', () => {
    let view = view0();
    expect(V.groupCheck('env', env(view), view)).toBe('on'); // fauna and brolga ticked
    view = V.toggleGroup(view, 'birds', birds(view)); // child off
    expect(shown(view)).toEqual(['turbines', 'layouts', 'roads']);
    view = V.toggleGroup(view, 'constraints', inside(view, ['roads', 'fauna', 'brolga', 'veg'])); // parent off
    expect(shown(view)).toEqual(['turbines', 'layouts']);
    view = V.toggleGroup(view, 'constraints', inside(view, ['roads', 'fauna', 'brolga', 'veg'])); // parent on again
    expect(shown(view)).toEqual(['turbines', 'layouts', 'roads']); // birds still off by its own box
    view = V.toggleGroup(view, 'birds', birds(view));
    expect(shown(view)).toEqual(['turbines', 'layouts', 'roads', 'fauna', 'brolga']);
    const veg = resolveAll(nested, view).find((r) => r.layer.id === 'veg')!;
    expect(veg.ticked).toBe(false);
    expect(veg.groups).toEqual(['env', 'constraints']);
  });

  it('switching a group on inside a switched-off parent switches the parent on too', () => {
    let view = V.toggleGroup(view0(), 'constraints', inside(view0(), ['roads', 'fauna', 'brolga', 'veg']));
    view = V.toggleGroup(view, 'birds', birds(view)); // birds is not off itself: this switches it off
    view = V.toggleGroup(view, 'birds', birds(view)); // on again: parent comes on with it
    expect(view.groupsOff).toEqual([]);
    expect(shown(view)).toContain('fauna');
  });
});

/** Minimal stand-in for the MapLibre map: just the layer stack. */
class FakeMap implements SyncTarget {
  stack = ['background', 'basemap', 'overlay:anchor', 'overlay:hover-line'];
  private sources = new Set<string>();
  getSource(id: string) {
    return this.sources.has(id) ? {} : undefined;
  }
  addSource(id: string) {
    this.sources.add(id);
  }
  addLayer(spec: LayerSpecification, beforeId?: string) {
    this.insert(spec.id, beforeId);
  }
  moveLayer(id: string, beforeId?: string) {
    this.stack = this.stack.filter((x) => x !== id);
    this.insert(id, beforeId);
  }
  getLayersOrder() {
    return [...this.stack];
  }
  setPaintProperty() {}
  setLayoutProperty() {}
  setFilter() {}
  private insert(id: string, beforeId?: string) {
    const at = beforeId ? this.stack.indexOf(beforeId) : this.stack.length;
    this.stack.splice(at, 0, id);
  }
}

describe('MapLibre draw order equals list order', () => {
  /** What the map must look like: list order reversed, each fill's outline right above it. */
  const expected = (view: V.ViewState, added: Set<string>) => [
    'background',
    'basemap',
    ...[...flattenLayers(view.order!)]
      .reverse()
      .filter((id) => added.has(id))
      .flatMap((id) => mapLayerIds(nested.layers.find((l) => l.id === id)!)),
    'overlay:anchor',
    'overlay:hover-line',
  ];

  it('stays equal after toggling, group switching and reordering', () => {
    const map = new FakeMap();
    const sync = new LayerSync(map, 'overlay:anchor');
    const added = new Set<string>();
    const run = (view: V.ViewState) => {
      const resolved = resolveAll(nested, view);
      resolved.filter((r) => r.shown).forEach((r) => added.add(r.layer.id));
      sync.sync(resolved.map((r) => catalogEntry(r, null, undefined, 'http://test')));
      expect(map.getLayersOrder()).toEqual(expected(view, added));
    };

    let view: V.ViewState = { ...V.emptyView(), order: defaultOrder(nested) };
    run(view);
    // Turbines (top of the list) draw above the layout fill and its outline.
    const stack = map.getLayersOrder();
    expect(stack.indexOf('turbines')).toBeGreaterThan(stack.indexOf('layouts::outline'));
    expect(stack.indexOf('layouts::outline')).toBe(stack.indexOf('layouts') + 1);

    view = V.setLayerTicked(view, resolveAll(nested, view).find((r) => r.layer.id === 'veg')!, true);
    run(view);
    view = V.setLayerTicked(view, resolveAll(nested, view).find((r) => r.layer.id === 'roads')!, false);
    run(view);
    const envNow = (v: V.ViewState) => resolveAll(nested, v).filter((r) => r.groups.includes('env'));
    view = V.toggleGroup(view, 'env', envNow(view));
    run(view);
    view = V.toggleGroup(view, 'env', envNow(view));
    run(view);
    view = { ...view, order: moveChild(view.order!, '', groupKey('constraints'), 0) };
    run(view);
    view = { ...view, order: moveChild(view.order!, 'grid', layerKey('turbines'), 1) };
    run(view);
    const after = map.getLayersOrder();
    expect(after.indexOf('layouts')).toBeGreaterThan(after.indexOf('turbines'));
  });
});
