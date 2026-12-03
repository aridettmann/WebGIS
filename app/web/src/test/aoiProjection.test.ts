// The open AOI's own MGA zone in the browser (aoi/aoiProjection.ts, projection.ts): followed from the AOI list and
// detail, EPSG:7855 for AOIs without `crs` (Victoria) and with nothing open, sent to workers and to the server's
// metre routes only when it is not 7855 (Victorian requests unchanged). Invented AOIs. Preliminary prospecting only.
import { DEFAULT_EPSG, setWorkingEpsg, withEpsg, workingEpsg } from '@webgis/geometry/crs';
import { afterEach, describe, expect, it } from 'vitest';
import { followAoiProjection, openAoiEpsg } from '../aoi/aoiProjection';
import type { AoiSummary } from '../aoi/types';
import { sendsEpsg, takeEpsg, withCrs } from '../projection';
import { useStore } from '../state/store';

const summary = (id: string, crs?: string): AoiSummary => ({
  id,
  name: id,
  number: null,
  color: '#e4572e',
  abandoned: null,
  activeVariationId: 'v',
  variations: [],
  active: null,
  ...(crs ? { crs } : {}),
});
const opened = (id: string) => ({ id, variationId: null, detail: null, version: null, land: null, error: null });

afterEach(() => {
  useStore.setState({ openAoi: null, aois: null });
  setWorkingEpsg(DEFAULT_EPSG);
});

describe('the open AOI sets the working projection', () => {
  it('uses the stored crs, EPSG:7855 for an AOI without one or with nothing open', () => {
    const aois = [summary('vic-old'), summary('nsw', 'EPSG:7856'), summary('qld-west', 'EPSG:7854')];
    expect(openAoiEpsg({ openAoi: null, aois })).toBe(7855);
    expect(openAoiEpsg({ openAoi: opened('vic-old'), aois })).toBe(7855);
    expect(openAoiEpsg({ openAoi: opened('nsw'), aois })).toBe(7856);
    expect(openAoiEpsg({ openAoi: opened('qld-west'), aois })).toBe(7854);
    // An AOI opened from a link before the list arrives: 7855 until its detail says otherwise.
    expect(openAoiEpsg({ openAoi: opened('nsw'), aois: null })).toBe(7855);
    const detail = { ...summary('nsw', 'EPSG:7856'), variations: [] };
    expect(openAoiEpsg({ openAoi: { ...opened('nsw'), detail }, aois: null })).toBe(7856);
  });

  it('follows opening and closing AOIs', () => {
    const stop = followAoiProjection();
    useStore.setState({ aois: [summary('vic-old'), summary('nsw', 'EPSG:7856')] });
    expect(workingEpsg()).toBe(7855);
    useStore.setState({ openAoi: opened('nsw') });
    expect(workingEpsg()).toBe(7856);
    useStore.setState({ openAoi: opened('vic-old') });
    expect(workingEpsg()).toBe(7855);
    useStore.setState({ openAoi: opened('nsw') });
    useStore.setState({ openAoi: null });
    expect(workingEpsg()).toBe(7855);
    stop();
  });
});

describe('workers and server requests', () => {
  it('adds the projection to every worker message and the worker takes it', () => {
    const sent: unknown[] = [];
    const worker = sendsEpsg({ postMessage: (m: unknown) => void sent.push(m) });
    worker.postMessage({ kind: 'land', seq: 1 } as never);
    withEpsg(7856, () => worker.postMessage({ kind: 'land', seq: 2 } as never));
    expect(sent).toEqual([{ kind: 'land', seq: 1, epsg: 7855 }, { kind: 'land', seq: 2, epsg: 7856 }]);
    expect(takeEpsg(sent[0])).toBe(false);
    expect(takeEpsg(sent[1])).toBe(true);
    expect(workingEpsg()).toBe(7856);
    expect(takeEpsg({ kind: 'old message without epsg' })).toBe(true);
    expect(workingEpsg()).toBe(7855);
  });

  it('asks the server for another zone only when it is not EPSG:7855', () => {
    expect(withCrs('/api/terrain/grid')).toBe('/api/terrain/grid');
    expect(withCrs('/api/runways?bbox=1,2,3,4')).toBe('/api/runways?bbox=1,2,3,4');
    setWorkingEpsg(7856);
    expect(withCrs('/api/terrain/grid')).toBe('/api/terrain/grid?crs=EPSG%3A7856');
    expect(withCrs('/api/runways?bbox=1,2,3,4')).toBe('/api/runways?bbox=1,2,3,4&crs=EPSG%3A7856');
  });
});
