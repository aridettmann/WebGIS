// The proposed substation's card opens on the map (30 Nov 2026): placing it beside the footprint only moved the card,
// so a closed card stayed closed and no substation card ever showed (new, double-clicked or clicked).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GRID } from '@webgis/geometry/grid';
import { defaultLayout } from '@webgis/geometry/substationLayout';

const popups: { open: boolean }[] = [];
vi.mock('maplibre-gl', () => ({
  Popup: class {
    options: Record<string, unknown> = {};
    open = false;
    constructor() {
      popups.push(this);
    }
    setDOMContent() { return this; }
    on() { return this; }
    setOffset() { return this; }
    setLngLat() { return this; }
    isOpen() { return this.open; }
    addTo() { this.open = true; return this; }
    remove() { this.open = false; return this; }
  },
  Marker: class {
    setLngLat() { return this; }
    addTo() { return this; }
    remove() { return this; }
  },
}));

const { useStore } = await import('../state/store');
const { gridActions, useGrid } = await import('../grid/gridActions');
const { GridMapPart } = await import('../grid/gridMap');
type GridView = NonNullable<ReturnType<typeof useGrid.getState>['view']>;

const open = { id: 'aoi-1', variationId: 'v1', detail: null, version: null, land: null, error: null, sections: ['grid'], focus: 'grid' } as unknown as ReturnType<typeof useStore.getState>['openAoi'];
const view = (): GridView => ({
  aoiId: 'aoi-1',
  variationId: 'v1',
  basedOn: 1,
  substations: [{ id: 'ss-1', name: 'Substation 1', lon: 146.5, lat: -38.3, layout: defaultLayout() }] as GridView['substations'],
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

const fakeMap = () =>
  ({
    on() {},
    off() {},
    getSource: () => undefined,
    getCanvas: () => ({ style: {}, clientWidth: 1600, clientHeight: 900 }),
    project: ([lon, lat]: [number, number]) => ({ x: 800 + (lon - 146.5) * 1e5, y: 450 - (lat + 38.3) * 1e5 }),
    unproject: ([x, y]: [number, number]) => ({ lng: 146.5 + (x - 800) / 1e5, lat: -38.3 - (y - 450) / 1e5 }),
    getCenter: () => ({ lat: -38.3, lng: 146.5 }),
    getZoom: () => 12,
  }) as never;

describe('Connection: the substation card opens', () => {
  beforeEach(() => {
    vi.useFakeTimers(); // the background save never runs
    vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal('document', { documentElement: {} });
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '340px' }));
    useStore.setState({ editor: null, openAoi: open });
    useGrid.setState({ view: view() });
  });
  afterEach(() => {
    useGrid.setState({ view: null });
    useStore.setState({ openAoi: null });
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('opens when a substation card is chosen, and closes with it', () => {
    const part = new GridMapPart(fakeMap(), { style: {} } as HTMLElement);
    const popup = popups[popups.length - 1]!;
    part.redraw();
    expect(popup.open).toBe(false);
    const before = useGrid.getState().view;
    gridActions.openCard({ kind: 'substation', id: 'ss-1' });
    part.draw(useGrid.getState().view, before);
    expect(popup.open).toBe(true);
    const shown = useGrid.getState().view;
    gridActions.closeCard();
    part.draw(useGrid.getState().view, shown);
    expect(popup.open).toBe(false);
  });
});
