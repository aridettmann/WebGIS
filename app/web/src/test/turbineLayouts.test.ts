// Named turbine layouts in the browser (owner, 30 Nov 2026: "Saved layouts to switch"): an old version reads as
// "Layout A"; new / switch / rename / delete each save through the normal versioned turbine save and come back with
// Ctrl+Z; what other sections read (Topography's turbines, the saved version, the headline) follows the active layout.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TURBINE, type StoredTurbine, type TurbineModel } from '@webgis/geometry/turbines';
import { readLayouts } from '@webgis/geometry/turbineLayouts';

const { useStore } = await import('../state/store');
const { turbineActions, setWorkerFactory, resetTurbineSession } = await import('../turbines/turbineActions');
const { currentLayouts, hasChanges, headline, viewFromVersion } = await import('../turbines/turbineState');
const { aoiTurbines } = await import('../topography/topoActions');
const { clearUndo, nextUndo, redoLast, undoLast } = await import('../state/undo');

const T = (id: string, lon: number, kept = false): StoredTurbine => ({ id, lon, lat: -37.9, kept });
const T1 = T('T001', 142.0);
const T2 = T('T002', 142.01);
const MODEL: TurbineModel = { ...DEFAULT_TURBINE, ratingMw: 6.2 };
const BIG: TurbineModel = { ...DEFAULT_TURBINE, model: 'Big', ratingMw: 7.2, rotorM: 172 };

/** The server, in short: each turbine save is a new version holding what was sent (layouts only when sent). */
type Version = { version: number; savedAt: string; savedBy: string; label: string; pieces: []; turbines: StoredTurbine[]; keepOuts: []; settings: Record<string, unknown>; turbineLayouts?: unknown };
let stored: Version;
const posts: Record<string, unknown>[] = [];
function fakeFetch(url: string, init?: { method?: string; body?: string }): Promise<Response> {
  const reply = (status: number, body: unknown): Promise<Response> => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  if (init?.method === 'POST' && url === '/api/aois/aoi-1/variations/v1/turbines') {
    const body = JSON.parse(init.body!) as { basedOn: number; label: string; turbines: StoredTurbine[]; settings?: Record<string, unknown>; layouts?: unknown };
    posts.push(body);
    if (body.basedOn !== stored.version) return reply(409, { error: { code: 'stale', message: 'stale' } });
    const at = `2026-11-30T10:00:${String(stored.version).padStart(2, '0')}Z`;
    stored = {
      ...stored,
      version: stored.version + 1,
      savedAt: at,
      label: body.label,
      turbines: body.turbines.map((t) => ({ ...t, by: 'tester', at })),
      settings: { ...stored.settings, ...(body.settings ?? {}) },
      ...(body.layouts ? { turbineLayouts: body.layouts } : {}),
    };
    return reply(201, { ...stored });
  }
  if (url === '/api/aois/aoi-1') return reply(200, { id: 'aoi-1' });
  return reply(404, { error: { code: 'not-found', message: 'not here' } });
}

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  setWorkerFactory(() => null); // no land worker: the layouts do not need one
  stored = { version: 1, savedAt: '2026-11-29T00:00:00Z', savedBy: 'tester', label: 'Migrated', pieces: [], turbines: [T1, T2], keepOuts: [], settings: { turbine: MODEL } };
  clearUndo();
  useStore.setState({
    editor: null,
    openAoi: { id: 'aoi-1', variationId: 'v1', detail: null, version: { ...stored, derived: undefined } as never, land: null, error: null, sections: ['turbines'], focus: 'turbines' },
  });
});
afterAll(() => {
  resetTurbineSession();
  useStore.setState({ openAoi: null, turbines: null });
  vi.unstubAllGlobals();
});

const tv = () => useStore.getState().turbines!;
const names = () => currentLayouts(tv()).layouts.map((l) => `${l.name}${l.id === tv().layouts.active ? '*' : ''} ${l.turbines.length}`);
const lastPost = () => posts.at(-1) as { label: string; turbines: StoredTurbine[]; settings?: { turbine?: TurbineModel }; layouts?: { active: string; list: { id: string; name: string; turbines?: StoredTurbine[] }[] } };

describe('turbine layouts in the browser', () => {
  it('an AOI saved before layouts existed shows one layout, "Layout A", with its turbines', () => {
    expect(names()).toEqual(['Layout A* 2']);
    expect(tv().saved.layouts.layouts).toHaveLength(1);
  });

  it('+ New layout copies the active one, is saved at once as a version, and Ctrl+Z takes it back', async () => {
    turbineActions.newLayout();
    expect(names()).toEqual(['Layout A 2', 'Layout B* 2']);
    expect(nextUndo()).toBe('Turbines: new layout (Layout B)');
    await turbineActions.flush();
    expect(lastPost().label).toBe('Turbine layouts');
    expect(lastPost().layouts).toEqual({ active: 'layout-2', list: [{ id: 'layout-1', name: 'Layout A', turbines: [T1, T2], turbine: MODEL }, { id: 'layout-2', name: 'Layout B' }] });
    expect(stored.version).toBe(2);
    expect(hasChanges(tv())).toBe(false);
    // The open AOI's saved version follows (history, reload).
    expect(readLayouts(useStore.getState().openAoi!.version).layouts.map((l) => l.name)).toEqual(['Layout A', 'Layout B']);
  });

  it('edits change only the active layout; switching shows the other one everywhere and saves', async () => {
    turbineActions.removeTurbines(['T002']);
    turbineActions.addTurbine(142.02, -37.9);
    turbineActions.setTurbineModel(BIG);
    await turbineActions.flush();
    expect(names()).toEqual(['Layout A 2', 'Layout B* 2']);
    expect(lastPost().layouts).toBeUndefined(); // an edit inside a layout leaves the list alone
    expect(stored.turbines.map((t) => t.id)).toEqual(['T001', 'T002']); // T002 is the new hand-placed one (next free id)
    expect(headline(tv()).mw).toBe(14.4);

    turbineActions.switchLayout('layout-1');
    expect(tv().turbines.map((t) => t.lon)).toEqual([142.0, 142.01]);
    expect(tv().settings.turbine).toEqual(MODEL);
    expect(headline(tv()).mw).toBe(12.4);
    // Topography (and the legend, problems, map, 3D, KMZ) read the Turbines working copy: the active layout.
    expect(aoiTurbines()!.turbines.map((t) => t.lon)).toEqual([142.0, 142.01]);
    expect(aoiTurbines()!.model).toEqual(MODEL);
    await turbineActions.flush();
    const sent = lastPost();
    expect(sent.layouts!.active).toBe('layout-1');
    expect(sent.layouts!.list[1]!.turbines!.map((t) => [t.id, t.lon, t.kept])).toEqual([
      ['T001', 142.0, false],
      ['T002', 142.02, true],
    ]);
    expect(sent.settings?.turbine).toEqual(MODEL);
    // The saved version (read by the exports, Grid and anything reading the file) holds the active layout.
    expect(stored.turbines.map((t) => t.lon)).toEqual([142.0, 142.01]);
    expect(useStore.getState().openAoi!.version!.turbines).toHaveLength(2);
  });

  it('Ctrl+Z takes back the switch (and Redo puts it back), each saved', async () => {
    expect(nextUndo()).toBe('Turbines: switch to Layout A');
    undoLast();
    expect(names()).toEqual(['Layout A 2', 'Layout B* 2']);
    expect(tv().settings.turbine).toEqual(BIG);
    await turbineActions.flush();
    expect(lastPost().layouts!.active).toBe('layout-2');
    expect(lastPost().label).toBe('Turbine layouts');
    redoLast();
    expect(names()).toEqual(['Layout A* 2', 'Layout B 2']);
    await turbineActions.flush();
    expect(lastPost().layouts!.active).toBe('layout-1');
  });

  it('rename: saved; a name in use or an empty one is refused', async () => {
    expect(turbineActions.renameLayout('layout-2', 'layout a')).toBe(false);
    expect(turbineActions.renameLayout('layout-2', '  ')).toBe(false);
    expect(turbineActions.renameLayout('layout-2', 'Tight spacing')).toBe(true);
    expect(nextUndo()).toBe('Turbines: rename Layout B to Tight spacing');
    await turbineActions.flush();
    expect(lastPost().layouts!.list.map((e) => e.name)).toEqual(['Layout A', 'Tight spacing']);
  });

  it('delete: the active one goes to its neighbour; never the last one; Ctrl+Z brings it back', async () => {
    turbineActions.deleteLayout('layout-1');
    expect(names()).toEqual(['Tight spacing* 2']);
    expect(tv().turbines.find((t) => t.lon === 142.02)?.kept).toBe(true);
    turbineActions.deleteLayout('layout-2'); // the last one stays
    expect(names()).toEqual(['Tight spacing* 2']);
    await turbineActions.flush();
    expect(lastPost().layouts).toEqual({ active: 'layout-2', list: [{ id: 'layout-2', name: 'Tight spacing' }] });
    expect(nextUndo()).toBe('Turbines: delete Layout A');
    undoLast();
    expect(names()).toEqual(['Layout A* 2', 'Tight spacing 2']);
    await turbineActions.flush();
    expect(lastPost().layouts!.list.map((e) => e.name)).toEqual(['Layout A', 'Tight spacing']);
  });

  it('a reload reads the same layouts from the saved version', () => {
    const fresh = viewFromVersion('aoi-1', 'v1', stored);
    expect(currentLayouts(fresh).layouts.map((l) => [l.name, l.turbines.length, l.turbine.model])).toEqual([
      ['Layout A', 2, MODEL.model],
      ['Tight spacing', 2, 'Big'],
    ]);
    expect(fresh.layouts.active).toBe('layout-1');
    expect(fresh.turbines.map((t) => t.lon)).toEqual([142.0, 142.01]);
  });
});
