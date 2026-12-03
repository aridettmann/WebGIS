// Opening an AOI (owner, 21 Nov 2026): every group's master tick box starts off and so does Property boundaries;
// the selection inside each group is kept; the home map's ticks come back exactly on return; each opening starts
// all-off again; a reload or share link (catalogue arriving after the AOI) behaves the same; the version history
// starts folded.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { History } from '../aoi/History';
import type { AoiDetail } from '../aoi/types';
import { defaultOrder } from '../catalog/tree';
import type { Catalog } from '../catalog/types';
import { actions, resetAoiLayers, resolveAll, savedViewOf, useStore, type OpenAoi } from '../state/store';
import * as V from '../state/view';
import { layer } from './fixtures';

const catalog: Catalog = {
  version: 1,
  groups: [
    { id: 'aois', name: "AOI's", order: 1 },
    { id: 'infrastructure', name: 'Infrastructure', order: 2 },
    { id: 'infrastructure-lines', name: 'Lines', parent: 'infrastructure', order: 1 },
    { id: 'infrastructure-subs', name: 'Substations', parent: 'infrastructure', order: 2 },
    { id: 'infrastructure-dc', name: 'Data centres', parent: 'infrastructure', order: 3 },
    { id: 'constraints', name: 'Constraints', order: 3 },
  ],
  layers: [
    layer({ id: 'substations', group: 'infrastructure', defaultVisible: false }),
    layer({ id: 'substation-outlines', group: 'infrastructure-subs', defaultVisible: true }),
    layer({ id: 'data-centres', group: 'infrastructure-dc', defaultVisible: false }),
    layer({ id: 'lines', group: 'infrastructure-lines', defaultVisible: false }),
    layer({ id: 'wetlands', group: 'constraints', defaultVisible: false }),
    layer({ id: 'properties', group: undefined, defaultVisible: true }),
    layer({ id: 'satellite-imagery', group: undefined, kind: 'raster', defaultVisible: true }),
  ],
};
const open = (id: string): OpenAoi => ({ id, variationId: 'v1', detail: null, version: null, land: null, error: null });
const home: V.ViewState = {
  layers: { substations: { visible: true }, lines: { visible: true }, properties: { visible: true }, 'data-centres': { visible: true } },
  groupsOff: ['constraints'],
  aoisHidden: ['aoi-x'],
  order: defaultOrder(catalog),
};
const shown = (): string[] => resolveAll(useStore.getState().catalog, useStore.getState().view).filter((r) => r.shown).map((r) => r.layer.id);

beforeEach(() => {
  resetAoiLayers();
  useStore.setState({ catalog, view: home, openAoi: null, editor: null });
});

describe('layers when an AOI opens', () => {
  it('turns every group master off and Property boundaries off, keeping the selection inside each group', () => {
    expect(shown()).toEqual(expect.arrayContaining(['substations', 'lines', 'properties', 'satellite-imagery']));
    useStore.setState({ openAoi: open('aoi-1') });
    const v = useStore.getState().view;
    expect(v.groupsOff).toEqual(expect.arrayContaining(['aois', 'infrastructure', 'constraints']));
    expect(v.layers.substations?.visible).toBe(true); // the selection stays
    expect(v.layers.properties?.visible).toBe(false);
    expect(shown()).toEqual(['satellite-imagery']); // the background imagery is untouched
    // Ticking a group back on shows the same layers as before.
    actions.toggleGroup('infrastructure');
    expect(shown().sort()).toEqual(['data-centres', 'lines', 'satellite-imagery', 'substation-outlines', 'substations']);
  });

  it('back on the home map: the fixed home selection; ticks made inside never reach it; other groups keep their ticks', () => {
    useStore.setState({ openAoi: open('aoi-1') });
    actions.toggleGroup('constraints');
    actions.setLayerTicked('wetlands', true);
    expect(savedViewOf(useStore.getState().view)).toMatchObject({ layers: home.layers, groupsOff: home.groupsOff, aoisHidden: home.aoisHidden });
    useStore.setState({ openAoi: null });
    const v = useStore.getState().view;
    // Only the home layers (here: substation outlines) and the imagery are drawn.
    expect(shown().sort()).toEqual(['satellite-imagery', 'substation-outlines']);
    expect(v.groupsOff.sort()).toEqual(['aois', 'constraints', 'infrastructure-dc', 'infrastructure-lines'].sort());
    expect(v.layers.wetlands?.visible).toBeUndefined(); // ticked inside the AOI: not kept
    expect(v.layers['data-centres']?.visible).toBe(true); // remembered inside its (switched-off) group
    expect(v.layers.properties?.visible).toBe(false);
    expect(v.order).toEqual(home.order);
    expect(savedViewOf(v)).toBe(v);
  });

  it('Reset to defaults gives the same home selection', () => {
    actions.resetView();
    expect(shown().sort()).toEqual(['satellite-imagery', 'substation-outlines']);
  });

  it('starts all-off again at every fresh opening, also when moving straight to another AOI', () => {
    useStore.setState({ openAoi: open('aoi-1') });
    actions.toggleGroup('infrastructure');
    useStore.setState({ openAoi: open('aoi-2') });
    expect(useStore.getState().view.groupsOff).toContain('infrastructure');
    useStore.setState({ openAoi: null });
    expect(useStore.getState().view.layers.lines?.visible).toBe(true); // the home ticks underneath, not the first AOI's
    useStore.setState({ openAoi: open('aoi-1') });
    expect(shown()).toEqual(['satellite-imagery']);
  });

  it('after a reload or a share link (the AOI opens before the catalogue arrives) behaves the same', () => {
    useStore.setState({ catalog: null, openAoi: open('aoi-1') });
    expect(useStore.getState().view.groupsOff).toEqual(['constraints']); // nothing to apply yet
    useStore.setState({ catalog });
    expect(shown()).toEqual(['satellite-imagery']);
    useStore.setState({ openAoi: null });
    expect(shown().sort()).toEqual(['satellite-imagery', 'substation-outlines']);
  });

  it('a saved view picked inside an AOI still restores what it stored', () => {
    useStore.setState({ openAoi: open('aoi-1') });
    actions.applySavedView({ layers: { wetlands: { visible: true } }, groupsOff: [] });
    expect(shown()).toContain('wetlands');
  });
});

describe('version history', () => {
  it('starts folded', () => {
    const detail = { variations: [{ id: 'v1', name: 'V1', binned: null, latestVersion: 2, versions: [1, 2].map((n) => ({ version: n, label: `Save ${n}`, savedBy: 'tester', savedAt: '2026-11-21T10:00:00Z' })) }] } as unknown as AoiDetail;
    const html = renderToStaticMarkup(createElement(History, { detail, variationId: 'v1' }));
    expect(html).toMatch(/^<details class="history">/);
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(html).toContain('Version history (2)');
  });
});
