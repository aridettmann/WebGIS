// Owner QA, 30 Nov 2026: the legend highlight cleared on another AOI, the flat map's zoom after the 3D view, the
// Street View lens only at eye level with the sight lines from its camera height, the "zoom in" line for road
// reserves, and the proposed substation's card beside its footprint.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EYE_HEIGHT_M } from '@webgis/geometry/viewshed';
import { toMga } from '@webgis/geometry/land';
import { actions, useStore, type OpenAoi } from '../state/store';
import { SV_CAMERA_HEIGHT_M, lensFovApplies, streetLensActions } from '../topography/streetLens';
import { zoomInHint } from '../sections/sectionLayers';
import { CARD_TOP_ROOM, cardBeside } from '../grid/cardPlace';

vi.mock('maplibre-gl', () => ({ NavigationControl: class {}, LngLat: class {} }));
const { flatViewAfter3d } = await import('../topography/view3d');
const { topoActions, useTopo } = await import('../topography/topoActions');

const aoi = (id: string, variationId = 'v1'): OpenAoi => ({ id, variationId, detail: null, version: null, land: null, error: null });

describe('legend row highlight', () => {
  afterEach(() => useStore.setState({ openAoi: null, legendHover: null }));

  it('is cleared when another AOI or variation opens, or on going back to All AOIs', () => {
    useStore.setState({ openAoi: aoi('a') });
    actions.setLegendHover({ layerId: 'planning-overlays', value: 'BMO' });
    useStore.setState({ openAoi: aoi('b') });
    expect(useStore.getState().legendHover).toBeNull();

    actions.setLegendHover({ layerId: 'planning-overlays', value: 'BMO' });
    useStore.setState({ openAoi: aoi('b', 'v2') });
    expect(useStore.getState().legendHover).toBeNull();

    actions.setLegendHover({ layerId: 'planning-overlays', value: 'BMO' });
    useStore.setState({ openAoi: null });
    expect(useStore.getState().legendHover).toBeNull();
  });

  it('stays while the same AOI only changes (a save, a section switched)', () => {
    useStore.setState({ openAoi: aoi('a') });
    const h = { layerId: 'planning-overlays', value: 'BMO' };
    actions.setLegendHover(h);
    useStore.setState({ openAoi: { ...aoi('a'), sections: ['planning'] } });
    expect(useStore.getState().legendHover).toBe(h);
  });
});

describe('back to the flat map', () => {
  const before = { center: [146, -38] as [number, number], zoom: 13 };

  it('from eye level: the view in the air just before going down, not zoom 19 over one spot', () => {
    const inAir = { center: [146.1, -38.1] as [number, number], zoom: 14.2 };
    expect(flatViewAfter3d({ center: [146.2, -38.2], zoom: 18.9 }, before, inAir)).toEqual(inAir);
  });

  it('flown in close without eye level: the zoom it started from, where it is now', () => {
    expect(flatViewAfter3d({ center: [146.2, -38.2], zoom: 17.5 }, before, null)).toEqual({ center: [146.2, -38.2], zoom: 13 });
  });

  it('otherwise stays where the 3D view was', () => {
    const now = { center: [146.2, -38.2] as [number, number], zoom: 14 };
    expect(flatViewAfter3d(now, before, null)).toBe(now);
  });
});

describe('Street View lens', () => {
  afterEach(() => streetLensActions.set(false));

  it('widens the field of view only standing at eye level in the 3D view', () => {
    expect(lensFovApplies(true, true, true)).toBe(true);
    expect(lensFovApplies(true, true, false)).toBe(false); // zoomed out in the air: houses and ellipses keep their size
    expect(lensFovApplies(true, false, true)).toBe(false);
    expect(lensFovApplies(false, true, true)).toBe(false);
  });

  it('works the view from the point out at the eye height in use, and again when the lens is ticked', async () => {
    const lon = 146.5;
    const lat = -38.3;
    const [x, y] = toMga(lon, lat);
    const cols = 41;
    const grid = { x0: x - 500, y0: y - 500, step: 25, cols, rows: cols, z: new Float32Array(cols * cols).fill(100) };
    useStore.setState({ openAoi: { ...aoi('topo'), version: { turbines: [{ id: 'T1', lon: lon + 0.002, lat }] } } as unknown as OpenAoi });
    useTopo.setState({ grid } as never);
    await topoActions.viewFrom(lon, lat);
    expect(useTopo.getState().viewpoint?.eyeM).toBe(EYE_HEIGHT_M);
    streetLensActions.set(true);
    await vi.waitFor(() => expect(useTopo.getState().sightStatus).toBe('ready'));
    expect(useTopo.getState().viewpoint?.eyeM).toBe(SV_CAMERA_HEIGHT_M);
    useStore.setState({ openAoi: null });
  });
});

describe('road reserves below zoom 13', () => {
  it('says to zoom in only while the map does not draw the layer', () => {
    const layer = { minzoom: 12, displayMinzoom: 13 };
    expect(zoomInHint('Road reserves', layer, 11.5)).toBe('Zoom in to see road reserves.');
    expect(zoomInHint('Road reserves', layer, 13)).toBeNull();
    expect(zoomInHint('Planning overlays', { minzoom: null }, 6)).toBeNull();
    expect(zoomInHint('Road reserves', layer, undefined)).toBeNull();
  });
});

describe("the proposed substation's card", () => {
  const view = { width: 1240, height: 760, left: 340 };

  it('stands beside the footprint, below the top bar, and no taller than the room left', () => {
    const p = cardBeside({ left: 600, right: 700, top: 40, bottom: 140 }, view);
    expect(p.anchor).toBe('top-left');
    expect(p.x).toBeGreaterThan(700);
    expect(p.y).toBe(CARD_TOP_ROOM);
    expect(p.y + p.maxHeight).toBeLessThanOrEqual(view.height);
  });

  it('goes to the left with no room on the right, and hangs upwards low on the screen', () => {
    const p = cardBeside({ left: 900, right: 1100, top: 620, bottom: 700 }, view);
    expect(p.anchor).toBe('bottom-right');
    expect(p.x).toBeLessThan(900);
    expect(p.y).toBeLessThanOrEqual(view.height);
    expect(p.y - p.maxHeight).toBeGreaterThanOrEqual(CARD_TOP_ROOM);
  });
});
