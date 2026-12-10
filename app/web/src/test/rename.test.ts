// Right-click a name > Rename, and "Unlock all turbines" (owner, 10 Dec 2026). Invented names only.
import { createElement, type MouseEvent, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredTurbine } from '@webgis/geometry/turbines';
import { menuPlace, typedName, useRenameMenu } from '../ui/RenameMenu';

const { useStore } = await import('../state/store');
const { renameActions } = await import('../aoi/renameActions');
const { aoiActions } = await import('../aoi/aoiActions');
const { VariationPicker } = await import('../aoi/AoiView');
const { MainButtons } = await import('../turbines/TurbinesSection');
const { turbineActions, setWorkerFactory, resetTurbineSession } = await import('../turbines/turbineActions');
const { clearUndo, nextRedo, nextUndo, redoLast, undoLast } = await import('../state/undo');

/** The server, in short: an AOI with two variations whose names can be changed. */
const aoi = { name: 'Hill 1', v: { v1: 'Hill 1', v2: 'Hill 1 small' } as Record<string, string> };
const calls: { url: string; name: string }[] = [];
const detail = (abandoned: unknown = null) => ({ id: 'aoi-1', name: aoi.name, abandoned, activeVariationId: 'v1', variations: Object.entries(aoi.v).map(([id, name]) => ({ id, name, binned: null, latestVersion: null, versions: [] })) });
const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
function fakeFetch(url: string, init?: { method?: string; body?: string }): Promise<Response> {
  if (init?.method === 'PATCH') {
    const { name } = JSON.parse(init.body!) as { name: string };
    calls.push({ url, name });
    if (name === 'refused') return reply(400, { error: { code: 'bad', message: 'No.' } });
    const vid = /variations\/(v\d)$/.exec(url)?.[1];
    if (vid) aoi.v[vid] = name;
    else aoi.name = name;
    return reply(200, {});
  }
  if (url === '/api/aois/aoi-1') return reply(200, detail());
  if (url.startsWith('/api/aois')) return reply(200, { aois: [{ ...detail(), number: 1, color: '#112233', active: null }] });
  return reply(404, { error: { code: 'not-found', message: 'not here' } });
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  aoi.name = 'Hill 1';
  aoi.v = { v1: 'Hill 1', v2: 'Hill 1 small' };
  calls.length = 0;
  clearUndo();
  useStore.setState({ editor: null, aois: null, allAois: null, openAoi: { id: 'aoi-1', variationId: 'v1', detail: detail() as never, version: null, land: null, error: null } });
});
afterAll(() => {
  resetTurbineSession();
  useStore.setState({ openAoi: null, turbines: null, aois: null });
  vi.unstubAllGlobals();
});
const shown = () => useStore.getState().openAoi!.detail!;
const settle = () => new Promise((r) => setTimeout(r, 20));

describe('renaming from a right-click', () => {
  it('reads what was typed: empty refused, unchanged left alone, spaces at the ends dropped', () => {
    expect(typedName('  ', 'A')).toEqual({ kind: 'empty' });
    expect(typedName(' A ', 'A')).toEqual({ kind: 'same' });
    expect(typedName(' B ', 'A')).toEqual({ kind: 'new', name: 'B' });
  });

  it('keeps the menu inside the window', () => {
    expect(menuPlace(100, 100, 1000, 800)).toEqual({ left: 100, top: 100 });
    expect(menuPlace(990, 790, 1000, 800)).toEqual({ left: 812, top: 752 });
  });

  it('holds the browser menu back only where the name can be renamed', () => {
    let on: ReturnType<typeof useRenameMenu>['on'] = {};
    const Name = ({ rename }: { rename: (() => void) | null }): ReactElement => {
      on = useRenameMenu(rename).on;
      return createElement('i');
    };
    renderToStaticMarkup(createElement(Name, { rename: null }));
    expect(on).toEqual({});
    renderToStaticMarkup(createElement(Name, { rename: () => undefined }));
    const preventDefault = vi.fn();
    on.onContextMenu!({ preventDefault, clientX: 1, clientY: 2, currentTarget: {} } as unknown as MouseEvent<HTMLElement>);
    expect(preventDefault).toHaveBeenCalled();
  });

  it('the variation buttons say how, except on an abandoned AOI', () => {
    const html = (readOnly: boolean) => renderToStaticMarkup(createElement(VariationPicker, { detail: detail() as never, current: 'v1', readOnly }));
    expect(html(false).match(/Right-click to rename/g)).toHaveLength(2);
    expect(html(true)).not.toContain('Right-click');
  });
});

describe('rename, Undo and Redo', () => {
  it('a variation: saved at once, taken back and put back', async () => {
    expect(await renameActions.variation('aoi-1', 'v2', ' Careful ')).toBe(true);
    expect(calls).toEqual([{ url: '/api/aois/aoi-1/variations/v2', name: 'Careful' }]);
    expect(shown().variations.map((v) => v.name)).toEqual(['Hill 1', 'Careful']);
    expect(nextUndo()).toBe('Rename to Careful');
    undoLast();
    await settle();
    expect(shown().variations[1]!.name).toBe('Hill 1 small');
    expect(nextUndo()).toBeNull();
    redoLast();
    await settle();
    expect(shown().variations[1]!.name).toBe('Careful');
    expect(nextUndo()).toBe('Rename to Careful');
  });

  it('the AOI, then a variation: Undo takes them back newest first', async () => {
    await renameActions.aoi('aoi-1', 'Ridge');
    await renameActions.variation('aoi-1', 'v1', 'Big');
    undoLast();
    await settle();
    expect([shown().name, shown().variations[0]!.name]).toEqual(['Ridge', 'Hill 1']);
    undoLast();
    await settle();
    expect(shown().name).toBe('Hill 1');
    expect(nextRedo()).toBe('Rename to Ridge');
  });

  it('unchanged or refused: no Undo step', async () => {
    expect(await renameActions.aoi('aoi-1', 'Hill 1 ')).toBe(true);
    expect(calls).toEqual([]);
    expect(await renameActions.variation('aoi-1', 'v2', 'refused')).toBe(false);
    expect(shown().variations[1]!.name).toBe('Hill 1 small');
    expect(nextUndo()).toBeNull();
  });

  it('an AOI renamed from the list while it is not open adds no Undo step', async () => {
    useStore.setState({ openAoi: null });
    await aoiActions.loadAois();
    expect(await renameActions.aoi('aoi-1', 'Ridge')).toBe(true);
    expect(useStore.getState().aois![0]!.name).toBe('Ridge');
    expect(nextUndo()).toBeNull();
  });
});

describe('Unlock all turbines', () => {
  const T = (id: string, lon: number, kept: boolean): StoredTurbine => ({ id, lon, lat: -37.9, kept });
  const turbines = [T('T001', 142, true), T('T002', 142.01, false), T('T003', 142.02, true)];
  const tv = () => useStore.getState().turbines!;
  const buttons = () => renderToStaticMarkup(createElement(MainButtons, { tv: tv() }));

  it('frees every turbine in one Undo step without moving or removing any, and shows only while some are kept', () => {
    setWorkerFactory(() => null);
    const version = { version: 1, savedAt: '2026-12-01T00:00:00Z', savedBy: 'tester', label: 'x', pieces: [], turbines, keepOuts: [], settings: {} };
    useStore.setState({ openAoi: { id: 'aoi-2', variationId: 'v1', detail: null, version: version as never, land: null, error: null } });
    expect(buttons()).toContain('Unlock all turbines (2)');
    turbineActions.releaseAll();
    expect(tv().turbines).toEqual(turbines.map((t) => ({ ...t, kept: false })));
    expect(tv().dirty).toBe(true);
    expect(buttons()).not.toContain('Release all');
    expect(nextUndo()).toBe('Turbines: release 2 kept');
    turbineActions.releaseAll(); // nothing kept: no step
    expect(tv().undoCount).toBe(1);
    undoLast();
    expect(tv().turbines).toEqual(turbines);
    expect(nextUndo()).toBeNull();
  });
});
