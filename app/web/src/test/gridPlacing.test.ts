// Grid's "Add a substation" button (owner, 30 Nov 2026): placing mode starts, the next click places one with the
// default collector layout and opens its card, and Esc / the button again / leaving the section stops it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultLayout } from '@webgis/geometry/substationLayout';
import { DEFAULT_GRID } from '@webgis/geometry/grid';
import { useStore } from '../state/store';
import { gridActions, useGrid, type GridView } from '../grid/gridActions';

const open = (focus: string, sections = ['turbines', 'grid']) =>
  ({ id: 'aoi-1', variationId: 'v1', detail: null, version: null, land: null, error: null, sections, focus }) as unknown as ReturnType<typeof useStore.getState>['openAoi'];

const view = (): GridView => ({
  aoiId: 'aoi-1',
  variationId: 'v1',
  basedOn: 1,
  substations: [],
  routes: [],
  settings: DEFAULT_GRID,
  saved: { substations: [], routes: [], settings: DEFAULT_GRID },
  headline: { status: 'ready', text: '' },
  stats: {},
  card: null,
  drawing: null,
  placing: false,
  dirty: false,
  saving: false,
  rulesDirty: false,
  message: null,
  undoCount: 0,
});
const g = (): GridView => useGrid.getState().view!;

describe('Grid: Add a substation', () => {
  beforeEach(() => {
    vi.useFakeTimers(); // the background save never runs
    useStore.setState({ editor: null, openAoi: open('grid') });
    useGrid.setState({ view: view() });
  });
  afterEach(() => {
    useGrid.setState({ view: null });
    useStore.setState({ openAoi: null });
    vi.useRealTimers();
  });

  it('starts, and the next click places one with the default layout and opens its card', () => {
    gridActions.startPlacing();
    expect(g().placing).toBe(true);
    expect(gridActions.placeSubstation(146.5, -38.3)).toBe(true);
    const v = g();
    expect(v.placing).toBe(false);
    expect(v.substations).toHaveLength(1);
    expect(v.substations[0]).toMatchObject({ lon: 146.5, lat: -38.3, layout: defaultLayout() });
    expect(v.card).toEqual({ kind: 'substation', id: v.substations[0]!.id, rename: true });
    // Only one per press: a second click is not taken.
    expect(gridActions.placeSubstation(146.6, -38.3)).toBe(false);
    expect(g().substations).toHaveLength(1);
  });

  it('starting closes the open card and stops a route being drawn', () => {
    useGrid.setState({ view: { ...view(), drawing: [[146.5, -38.3]], card: { kind: 'route', id: 'rt-1' } } });
    gridActions.startPlacing();
    expect(g()).toMatchObject({ placing: true, drawing: null, card: null });
    gridActions.startRoute();
    expect(g().placing).toBe(false);
  });

  it('stops (Esc or the button again) without adding anything', () => {
    gridActions.startPlacing();
    gridActions.stopPlacing();
    expect(g().placing).toBe(false);
    expect(gridActions.placeSubstation(146.5, -38.3)).toBe(false);
    expect(g().substations).toHaveLength(0);
  });

  it('stops when another section comes to the front, Grid is turned off or a layout edit starts', () => {
    gridActions.startPlacing();
    useStore.setState({ openAoi: open('turbines') });
    expect(g().placing).toBe(false);

    useStore.setState({ openAoi: open('grid') });
    gridActions.startPlacing();
    useStore.setState({ openAoi: open('turbines', ['turbines']) });
    expect(g().placing).toBe(false);

    useStore.setState({ openAoi: open('grid') });
    gridActions.startPlacing();
    useStore.setState({ editor: {} as never });
    expect(g().placing).toBe(false);
  });
});
