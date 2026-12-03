// Dwelling checks are kept for everyone (3 Dec 2026): a save sends only what this person changed, someone else's
// newer version is merged with unsaved changes instead of resetting them, Undo does not take other people's checks
// back, and the open AOI follows saves made elsewhere (aoi/followSaves.ts). The server is a stand-in fetch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DwellingRecord } from '@webgis/geometry/dwellings';

type Call = { url: string; method: string; body: Record<string, unknown> | null };
const calls: Call[] = [];
let answer: (call: Call) => unknown = () => ({});
vi.stubGlobal(
  'fetch',
  vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const call = { url, method: init?.method ?? 'GET', body: init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null };
    calls.push(call);
    return { ok: true, status: 200, json: async () => answer(call) } as unknown as Response;
  }),
);

const { useStore } = await import('../state/store');
const { dwellingActions } = await import('../dwellings/dwellingActions');
const { checkOpenAoi } = await import('../aoi/followSaves');

const SETTINGS = { gapJoinM: 50, setbacks: { internalM: 1000, externalM: 1500 } };
const theirs: DwellingRecord = { id: 'dw-theirs', candidateId: null, lon: 142.01, lat: -37.99, class: 'house', by: 'person-b', at: '2026-12-03T01:00:00Z' };
const versionFile = (version: number, dwellings: DwellingRecord[]) => ({ version, savedAt: '', savedBy: '', label: '', settings: SETTINGS, pieces: [], derived: null, dwellings });
const openAt = (version: number, dwellings: DwellingRecord[] = []) =>
  useStore.setState({
    openAoi: { id: 'aoi-1', variationId: 'v1', detail: null, version: versionFile(version, dwellings), land: null, error: null, sections: ['dwellings'], focus: 'dwellings' } as never,
  });
const keys = (): string[] => (useStore.getState().dwellings?.records ?? []).map((r) => r.id).sort();

beforeEach(() => {
  calls.length = 0;
  useStore.setState({ openAoi: null, dwellings: null, turbines: null, wetlands: null, editor: null });
});
afterEach(async () => {
  answer = () => ({});
  await dwellingActions.flush();
});

describe('dwelling saves are shared', () => {
  it('a save sends only the changed dwellings and keeps what someone else saved meanwhile', async () => {
    openAt(1);
    dwellingActions.addAt(142.02, -37.98);
    const mine = useStore.getState().dwellings!.records[0]!;
    answer = (call) => {
      if (call.method === 'POST') {
        return { version: 3, savedAt: '', savedBy: 'person-a', label: 'Check dwellings', dwellings: [theirs, { ...mine, by: 'person-a', at: 'x' }], settings: SETTINGS, merged: true };
      }
      if (call.url === '/api/aois/aoi-1') return { activeVariationId: 'v1', variations: [{ id: 'v1', versions: [{ version: 3 }] }] };
      if (call.url.endsWith('/versions/latest')) return versionFile(3, [theirs, { ...mine, by: 'person-a', at: 'x' }]);
      return {};
    };
    await dwellingActions.flush();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.url).toBe('/api/aois/aoi-1/variations/v1/dwellings');
    expect(post.body).toMatchObject({ basedOn: 1, changed: [{ id: mine.id, class: 'house' }], removed: [] });
    expect(post.body).not.toHaveProperty('dwellings');
    // Merged on the server: the AOI is reloaded and shows both people's checks, nothing left to save.
    expect(calls.some((c) => c.url.endsWith('/versions/latest'))).toBe(true);
    const dv = useStore.getState().dwellings!;
    expect(dv.basedOn).toBe(3);
    expect(keys()).toEqual([mine.id, 'dw-theirs'].sort());
    expect(dv.dirty).toBe(false);
  });

  it('a newer version arriving keeps unsaved changes on top and brings in the other checks; Undo keeps theirs', async () => {
    openAt(1);
    dwellingActions.addAt(142.02, -37.98);
    const mine = useStore.getState().dwellings!.records[0]!;
    openAt(2, [theirs]); // someone else's save arrived (reload or the regular check)
    let dv = useStore.getState().dwellings!;
    expect(dv.basedOn).toBe(2);
    expect(keys()).toEqual([mine.id, 'dw-theirs'].sort());
    expect(dv.saved.map((r) => r.id)).toEqual(['dw-theirs']);
    expect(dv.dirty).toBe(true);
    // Undo takes back only this person's point, not the other person's house.
    dwellingActions.undo();
    dv = useStore.getState().dwellings!;
    expect(keys()).toEqual(['dw-theirs']);
  });

  it('Undo of a change made before someone else’s save leaves their change of another dwelling alone', async () => {
    openAt(1, [{ ...theirs, class: 'unverified' }]);
    dwellingActions.addAt(142.02, -37.98);
    openAt(2, [{ ...theirs, class: 'shed', note: 'Hay' }]);
    dwellingActions.undo();
    expect(useStore.getState().dwellings!.records).toEqual([expect.objectContaining({ id: 'dw-theirs', class: 'shed', note: 'Hay' })]);
  });
});

describe('following other people’s saves', () => {
  it('reloads the open AOI when a newer version is saved, and not while a section is saving', async () => {
    openAt(2);
    answer = (call) => {
      if (call.url.endsWith('/versions/latest')) return versionFile(3, [theirs]);
      if (call.url.endsWith('/v1/latest')) return { version: 3 };
      if (call.url === '/api/aois/aoi-1') return { activeVariationId: 'v1', variations: [{ id: 'v1', versions: [{ version: 3 }] }] };
      return {};
    };
    useStore.setState({ turbines: { dirty: true, saving: false } as never });
    expect(await checkOpenAoi()).toBe(false);
    expect(calls).toHaveLength(0);
    useStore.setState({ turbines: null });
    expect(await checkOpenAoi()).toBe(true);
    expect(calls.map((c) => c.url)).toContain('/api/aois/aoi-1/variations/v1/latest');
    expect(useStore.getState().openAoi?.version?.version).toBe(3);
    expect(keys()).toEqual(['dw-theirs']);
  });

  it('does nothing when the open version is the newest', async () => {
    openAt(3);
    answer = (call) => (call.url.endsWith('/latest') ? { version: 3 } : {});
    expect(await checkOpenAoi()).toBe(false);
    expect(calls.map((c) => c.url)).toEqual(['/api/aois/aoi-1/variations/v1/latest']);
  });
});
