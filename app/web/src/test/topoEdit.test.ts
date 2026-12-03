// Topography's "Edit turbines" button and its "Spacing ellipses" row (owner, 30 Nov 2026): the button brings the
// Turbines section to the front (its 3D view at the same camera when Topography was in 3D), the ellipse layer, and the
// dragged turbine's 3D shape being shared.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Map as MapLibreMap } from 'maplibre-gl';

// The shared 3D view, recorded (who takes it and lets it go) instead of drawn.
const calls = vi.hoisted(() => [] as string[]);
vi.mock('../topography/view3d', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../topography/view3d')>()),
  show3d: (_map: unknown, who = 'topography') => void calls.push(`show:${who}`),
  hide3d: (_map: unknown, who = 'topography') => void calls.push(`hide:${who}`),
  set3dShapes: () => undefined,
}));

const { focusOf, sectionsOf, useStore } = await import('../state/store');
const { topoActions, topoEllipses, useTopo } = await import('../topography/topoActions');
const { TP_ELLIPSES, ellipseEntries } = await import('../topography/topoMap');
const { Turbine3dPart, dragIn3d, draggedIn3d, onDragIn3d } = await import('../turbines/turbine3dMap');
const { TURBINE_COLORS } = await import('../turbines/turbineMap');
const { useTurbineUi } = await import('../turbines/turbineUi');

type S = ReturnType<typeof useStore.getState>;
const turbine = { id: 'T001', lon: 146.5, lat: -38.3, kept: false };
const state = (over: { sections?: string[]; focus?: string; editor?: unknown } = {}): S =>
  ({
    ...useStore.getState(),
    editor: over.editor ?? null,
    openAoi: { id: 'aoi-1', variationId: 'v1', version: null, sections: over.sections ?? ['turbines', 'topography'], focus: over.focus ?? 'topography' },
  }) as unknown as S;

/** An open AOI with its turbines loaded and Topography in front. */
function openWith(sections: string[]): void {
  useStore.setState({
    editor: null,
    openAoi: { id: 'aoi-1', variationId: 'v1', detail: null, version: null, land: null, error: null, sections, focus: 'topography' } as never,
    turbines: { aoiId: 'aoi-1', variationId: 'v1', turbines: [turbine], settings: { turbine: { hubM: 150, rotorM: 170 }, wind: { fromDeg: 270 } } } as never,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  useStore.setState({ openAoi: null, turbines: null });
  useTopo.setState({ view3d: false });
  useTurbineUi.setState({ view3d: false });
  calls.length = 0;
});

describe('Topography: Edit turbines', () => {
  it('from the flat map: the Turbines section comes to the front on the flat map', () => {
    openWith(['turbines', 'topography']);
    topoActions.editTurbines();
    expect(focusOf(useStore.getState().openAoi)).toBe('turbines');
    expect(sectionsOf(useStore.getState().openAoi)).toEqual(['turbines', 'topography']);
    expect(useTurbineUi.getState().view3d).toBe(false);
  });

  it('switches the Turbines section on when it is off', () => {
    openWith(['topography']);
    topoActions.editTurbines();
    expect(sectionsOf(useStore.getState().openAoi)).toEqual(['topography', 'turbines']);
    expect(focusOf(useStore.getState().openAoi)).toBe('turbines');
  });

  it('from the 3D view: the Turbines section’s 3D view takes the shared 3D view over before Topography lets go (no camera reset)', () => {
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => (f(0), 1));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    openWith(['turbines', 'topography']);
    useTopo.setState({ view3d: true });
    const off = useTopo.subscribe((t, prev) => {
      if (!t.view3d && prev.view3d) calls.push('topography 3D off');
    });
    const part = new Turbine3dPart({} as MapLibreMap);
    topoActions.editTurbines();
    expect(focusOf(useStore.getState().openAoi)).toBe('turbines');
    expect(useTurbineUi.getState().view3d).toBe(true);
    expect(useTopo.getState().view3d).toBe(false);
    // Turbines holds the 3D view first, so Topography's hide3d leaves it (and the camera) as it is.
    expect(calls).toEqual(['show:turbines', 'topography 3D off']);
    off();
    part.destroy();
  });

  it('has no in-place edit mode any more', () => {
    expect('edit' in useTopo.getInitialState()).toBe(false);
    expect('setEdit' in topoActions).toBe(false);
  });
});

describe('Topography: spacing ellipses', () => {
  it('off at first; shown with Topography on (in front or not), flat or 3D, never in a layout edit', () => {
    expect(useTopo.getInitialState().hidden).toContain('ellipses');
    expect(topoEllipses(state(), { hidden: ['ellipses'] })).toBe(false);
    expect(topoEllipses(state(), { hidden: [] })).toBe(true);
    expect(topoEllipses(state({ focus: 'turbines' }), { hidden: [] })).toBe(true);
    expect(topoEllipses(state({ sections: ['turbines'] }), { hidden: [] })).toBe(false);
    expect(topoEllipses(state({ editor: {} }), { hidden: [] })).toBe(false);
  });

  it('its own layer in the Turbines section’s ellipse colour', () => {
    const [e] = ellipseEntries(true);
    expect(e!.id).toBe(TP_ELLIPSES);
    expect(e!.shown).toBe(true);
    // A dark casing under the amber line (thicker ellipses; owner QA, 30 Nov 2026).
    expect(e!.specs.map((x) => x.id)).toEqual([`${TP_ELLIPSES}::casing`, `${TP_ELLIPSES}::line`]);
    expect(JSON.stringify(e!.specs[1])).toContain(TURBINE_COLORS.ellipse);
    expect(ellipseEntries(false)[0]!.specs.every((x) => (x.layout as { visibility?: string }).visibility === 'none')).toBe(true);
  });
});

describe('the turbine dragged in 3D', () => {
  it('tells every 3D view (Turbines and Topography) where it is', () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = onDragIn3d(a);
    const offB = onDragIn3d(b);
    dragIn3d({ id: 'T001', lon: 146.51, lat: -38.3 });
    expect(draggedIn3d()).toEqual({ id: 'T001', lon: 146.51, lat: -38.3 });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    offA();
    dragIn3d(null);
    expect(draggedIn3d()).toBeNull();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
    offB();
  });
});
