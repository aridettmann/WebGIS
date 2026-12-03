import type { Geometry } from 'geojson';
import { describe, expect, it } from 'vitest';
import { collectValues, geometryBounds, workSignature, type FeatureLike } from '../map/backgroundWork';
import { LayerSync, type SyncTarget } from '../map/layerSync';
import { LIVE_MS, MARKER_KEY, beginLoad, endLoad, heartbeat, resumeLoad, type KeyValueStore } from '../safety/crashMarker';
import { HEAVY_BYTES, heavyShown, isHeavy } from '../safety/heavy';
import { StallDetector, layerToBlame } from '../safety/watchdog';
import { resolveAll } from '../state/store';
import * as V from '../state/view';
import { defaultOrder } from '../catalog/tree';
import type { Catalog } from '../catalog/types';
import { layer } from './fixtures';

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe('crash marker (safe start)', () => {
  it('a clean start, a normal finish and the next start are all normal', () => {
    const s = memoryStore();
    expect(beginLoad(s, 'a', 1000)).toBe(false);
    expect(s.data.has(MARKER_KEY)).toBe(true);
    endLoad(s, 'a');
    expect(s.data.has(MARKER_KEY)).toBe(false);
    expect(beginLoad(s, 'b', 60_000)).toBe(false);
  });

  it('a page that never finished loading makes the next start a safe start, once', () => {
    const s = memoryStore();
    beginLoad(s, 'a', 1000);
    heartbeat(s, 'a', 2000);
    // The page froze: no more heartbeats, then the person reloads.
    expect(beginLoad(s, 'b', 2000 + LIVE_MS + 1)).toBe(true);
    endLoad(s, 'b');
    expect(beginLoad(s, 'c', 99_000)).toBe(false);
  });

  it('another tab that is still loading is not a crash', () => {
    const s = memoryStore();
    beginLoad(s, 'a', 1000);
    heartbeat(s, 'a', 3000);
    expect(beginLoad(s, 'b', 3500)).toBe(false);
    // Each page removes only its own entry.
    endLoad(s, 'b');
    expect(JSON.parse(s.data.get(MARKER_KEY)!)).toEqual({ a: 3000 });
  });

  it('a page hidden while loading is not a crash; shown again, it counts as loading again', () => {
    const s = memoryStore();
    beginLoad(s, 'a', 1000);
    endLoad(s, 'a'); // hidden
    heartbeat(s, 'a', 2000); // a late heartbeat does not bring it back
    expect(beginLoad(s, 'b', 60_000)).toBe(false);
    endLoad(s, 'b');
    resumeLoad(s, 'a', 61_000); // shown again, then it freezes
    expect(beginLoad(s, 'c', 61_000 + LIVE_MS)).toBe(true);
  });

  it('survives a damaged marker and blocked storage', () => {
    const s = memoryStore();
    s.data.set(MARKER_KEY, '{not json');
    expect(beginLoad(s, 'a', 1000)).toBe(false);
    const blocked: KeyValueStore = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(beginLoad(blocked, 'a', 1000)).toBe(false);
    expect(() => endLoad(blocked, 'a')).not.toThrow();
  });
});

describe('heavy layers and safe start', () => {
  const big = layer({ id: 'big', group: null, fileBytes: HEAVY_BYTES * 3, defaultVisible: true });
  const mid = layer({ id: 'mid', group: null, fileBytes: HEAVY_BYTES, defaultVisible: true });
  const small = layer({ id: 'small', group: null, fileBytes: 1000, defaultVisible: true });
  const flagged = layer({ id: 'flagged', group: null, heavy: true, defaultVisible: true });
  const unflagged = layer({ id: 'unflagged', group: null, heavy: false, fileBytes: HEAVY_BYTES * 9, defaultVisible: true });
  const catalog: Catalog = { version: 2, groups: [], layers: [small, mid, big, flagged, unflagged] };
  const view: V.ViewState = { ...V.emptyView(), order: defaultOrder(catalog) };

  it('comes from the catalogue: the heavy flag, else the tile file size', () => {
    expect([big, mid, small, flagged, unflagged].map(isHeavy)).toEqual([true, true, false, true, false]);
    expect(isHeavy(layer({ id: 'unknown' }))).toBe(false);
  });

  it('lists shown heavy layers heaviest first', () => {
    expect(heavyShown(resolveAll(catalog, view)).map((r) => r.layer.id)).toEqual(['big', 'mid', 'flagged']);
    expect(heavyShown(resolveAll(catalog, view, ['big'])).map((r) => r.layer.id)).toEqual(['mid', 'flagged']);
  });

  it('with a zoom, leaves out heavy layers not drawn yet at that zoom', () => {
    const zoomed: Catalog = { ...catalog, layers: catalog.layers.map((l) => (l.id === 'big' ? { ...l, minzoom: 11 } : l)) };
    expect(heavyShown(resolveAll(zoomed, view), 9).map((r) => r.layer.id)).toEqual(['mid', 'flagged']);
    expect(heavyShown(resolveAll(zoomed, view), 11).map((r) => r.layer.id)).toEqual(['big', 'mid', 'flagged']);
  });

  it('held-off layers are unticked and not drawn, but the saved view is unchanged', () => {
    const resolved = resolveAll(catalog, view, ['big']);
    const r = resolved.find((x) => x.layer.id === 'big')!;
    expect([r.ticked, r.shown]).toEqual([false, false]);
    expect(resolved.find((x) => x.layer.id === 'mid')!.shown).toBe(true);
    expect(view.layers.big).toBeUndefined();
  });
});

describe('stall watchdog', () => {
  it('one long block is a stall; ordinary long tasks are not', () => {
    const d = new StallDetector();
    expect(d.addLongTask(0, 400)).toBe(false);
    expect(d.addLongTask(1000, 900)).toBe(false);
    expect(d.addLongTask(10_000, 2500)).toBe(true);
  });

  it('many long tasks close together are a stall, spread out they are not', () => {
    const spread = new StallDetector();
    let stalled = false;
    for (let t = 0; t < 60_000; t += 3000) stalled ||= spread.addLongTask(t, 500);
    expect(stalled).toBe(false);
    const dense = new StallDetector();
    const results = [0, 800, 1600, 2400, 3200, 4000].map((t) => dense.addLongTask(t, 700));
    expect(results.at(-1)).toBe(true);
  });

  it('several seconds of very slow frames while moving are a stall; smooth or short moves are not', () => {
    const smooth = new StallDetector();
    let stalled = false;
    for (let t = 0; t < 10_000; t += 16) stalled ||= smooth.addFrame(t);
    expect(stalled).toBe(false);

    const short = new StallDetector();
    for (let t = 0; t < 2000; t += 500) stalled ||= short.addFrame(t);
    expect(stalled).toBe(false);

    const slow = new StallDetector();
    for (let t = 0; t <= 5000; t += 400) stalled ||= slow.addFrame(t);
    expect(stalled).toBe(true);
  });

  it('frame times do not carry over between separate moves', () => {
    const d = new StallDetector();
    let stalled = d.addFrame(0) || d.addFrame(16);
    d.endFrames();
    stalled ||= d.addFrame(30_000) || d.addFrame(30_016);
    expect(stalled).toBe(false);
  });

  it('names each layer at most once per session, heaviest first', () => {
    const warned = new Set<string>();
    expect(layerToBlame(['parcels', 'veg'], warned)).toBe('parcels');
    warned.add('parcels');
    expect(layerToBlame(['parcels', 'veg'], warned)).toBe('veg');
    warned.add('veg');
    expect(layerToBlame(['parcels', 'veg'], warned)).toBeNull();
    expect(layerToBlame([], new Set())).toBeNull();
  });
});

describe('bounded background work', () => {
  const square = (x: number, y: number, size = 0.1): Geometry => ({
    type: 'Polygon',
    coordinates: [
      [
        [x, y],
        [x + size, y],
        [x + size, y + size],
        [x, y + size],
        [x, y],
      ],
    ],
  });
  /** A feature that counts how often its shape is read. */
  const feature = (value: string, geometry: Geometry, reads: { n: number }): FeatureLike => ({
    properties: { zone: value },
    get geometry() {
      reads.n++;
      return geometry;
    },
  });

  it('bounds of every geometry type', () => {
    expect(geometryBounds(square(1, 2))).toEqual([1, 2, 1.1, 2.1]);
    expect(geometryBounds({ type: 'Point', coordinates: [5, 6] })).toEqual([5, 6, 5, 6]);
    expect(geometryBounds({ type: 'MultiLineString', coordinates: [] })).toBeNull();
  });

  it('collects values in view, skips hidden ones, and reads shapes only for new values', () => {
    const reads = { n: 0 };
    const view: [number, number, number, number] = [0, 0, 1, 1];
    const features = [
      feature('A', square(0.2, 0.2), reads),
      feature('A', square(0.3, 0.3), reads),
      feature('A', square(0.4, 0.4), reads),
      feature('B', square(5, 5), reads), // outside the view
      feature('C', square(0.5, 0.5), reads),
      feature('H', square(0.5, 0.5), reads),
    ];
    const seen = new Set<string | number>();
    collectValues(features, 'zone', ['H'], view, seen);
    expect([...seen].sort()).toEqual(['A', 'C']);
    expect(reads.n).toBe(3); // A once, B, C; never the repeats or the hidden value
  });

  it('stops reading shapes once the budget is used and then counts new values as present', () => {
    const reads = { n: 0 };
    const far = Array.from({ length: 50 }, (_, i) => feature(`far${i}`, square(9, 9), reads));
    const seen = new Set<string | number>();
    collectValues(far, 'zone', [], [0, 0, 1, 1], seen, { checks: 10, ms: 1000 });
    expect(reads.n).toBe(10);
    expect(seen.size).toBe(40);
  });

  it('stops reading shapes when the time limit is reached', () => {
    const reads = { n: 0 };
    let clock = 0;
    // Each shape read takes 1 ms on this fake clock.
    const slow = Array.from({ length: 100 }, (_, i) => {
      const f = feature(`v${i}`, square(9, 9), reads);
      return {
        properties: f.properties,
        get geometry() {
          clock += 1;
          return f.geometry;
        },
      };
    });
    const seen = new Set<string | number>();
    collectValues(slow, 'zone', [], [0, 0, 1, 1], seen, { checks: 1000, ms: 20, now: () => clock });
    expect(reads.n).toBeLessThanOrEqual(32);
    expect(seen.size).toBe(100 - reads.n);
  });

  it('the signature changes with the view, the drawn layers and the legend, not otherwise', () => {
    const base = { structure: 3, view: [140, -38, 145, -36] as [number, number, number, number], zoom: 9, legend: true, expanded: [] };
    const sig = workSignature(base);
    expect(workSignature({ ...base })).toBe(sig);
    expect(workSignature({ ...base, structure: 4 })).not.toBe(sig);
    expect(workSignature({ ...base, zoom: 9.5 })).not.toBe(sig);
    expect(workSignature({ ...base, view: [140.01, -38, 145, -36] })).not.toBe(sig);
    expect(workSignature({ ...base, legend: false })).not.toBe(sig);
    expect(workSignature({ ...base, expanded: ['veg'] })).not.toBe(sig);
  });

  it('layer sync counts only changes that affect which features are drawn', () => {
    const order: string[] = [];
    const target: SyncTarget = {
      getSource: () => undefined,
      addSource: () => undefined,
      addLayer: (spec) => void order.push(spec.id),
      moveLayer: () => undefined,
      getLayersOrder: () => order,
      setPaintProperty: () => undefined,
      setLayoutProperty: () => undefined,
      setFilter: () => undefined,
    };
    const sync = new LayerSync(target, 'anchor');
    const entry = (visibility: 'visible' | 'none', color: string, filter?: unknown) => ({
      id: 'x',
      shown: true,
      specs: [
        {
          id: 'x',
          type: 'fill',
          source: 's',
          layout: { visibility },
          paint: { 'fill-color': color },
          ...(filter ? { filter } : {}),
        },
      ] as never,
    });
    sync.sync([entry('visible', '#000')]);
    const added = sync.structure;
    expect(added).toBeGreaterThan(0);
    sync.sync([entry('visible', '#fff')]);
    expect(sync.structure).toBe(added);
    sync.sync([entry('none', '#fff')]);
    expect(sync.structure).toBe(added + 1);
    sync.sync([entry('none', '#fff', ['==', ['get', 'a'], 1])]);
    expect(sync.structure).toBe(added + 2);
  });
});
