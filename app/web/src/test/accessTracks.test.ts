// Access tracks in the browser: planned when asked, saved by itself on the latest version, one Undo step; cancel
// changes nothing; moved turbines are said, never acted on; the company's figures are not sent; the map and legend.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHOICES, readTrackPlans, type TrackPlan } from '@webgis/geometry/accessTrackPlans';
import { planAccessTracksSync, type AccessTrackInput } from '@webgis/geometry/accessTracks';
import { fromMga } from '@webgis/geometry/mga';
import type { TrackReply, TrackWorkerLike } from '../tracks/trackRun';

const { useStore } = await import('../state/store');
const { resetTurbineSession, setWorkerFactory } = await import('../turbines/turbineActions');
const { clearUndo, nextUndo, redoLast, undoLast } = await import('../state/undo');
const { outdated, shownChoices, shownPlan, trackActions, useTracks } = await import('../tracks/trackActions');
const { setTrackWorkerFactory } = await import('../tracks/trackRun');
const { captureLegend } = await import('../slides/slides');
const { trackCollections, trackLegendRows } = await import('../tracks/trackMap');

const ll = (x: number, y: number) => fromMga(700_000 + x, 5_780_000 + y) as [number, number];
const T = (id: string, x: number, y: number) => ({ id, lon: ll(x, y)[0], lat: ll(x, y)[1], kept: true });
const boundary = { type: 'Polygon', coordinates: [[ll(0, 0), ll(2000, 0), ll(2000, 2000), ll(0, 2000), ll(0, 0)]] };
const TURBINES = [T('T001', 600, 800), T('T002', 1400, 1500)];
const ROADS = [{ id: '430:1', g: { type: 'LineString', coordinates: [ll(-500, -10), ll(2500, -10)] } }];
const COMPANY = { trackWidthM: 7.77, maxGradientPct: 21.5 }; // invented

type Version = Record<string, unknown> & { version: number };
let stored: Version;
const posts: { basedOn: number; layoutId: string; plan: TrackPlan | null; label: string }[] = [];
function fakeFetch(url: string, init?: { method?: string; body?: string }): Promise<Response> {
  const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  if (init?.method === 'POST' && url.endsWith('/access-tracks')) {
    const body = JSON.parse(init.body!) as (typeof posts)[number];
    posts.push(body);
    if (body.basedOn !== stored.version) return reply(409, { error: { code: 'stale', message: 'stale' } });
    const plans = { ...readTrackPlans(stored.accessTracks), [body.layoutId]: body.plan };
    if (!body.plan) delete plans[body.layoutId];
    stored = { ...stored, version: stored.version + 1, accessTracks: { schema: 1, plans } };
    return reply(200, { version: stored.version });
  }
  if (url === '/api/access-tracks/limits') return reply(200, { available: true, settings: COMPANY });
  if (url.startsWith('/api/access-tracks/roads')) return reply(200, { roads: ROADS, classed: true });
  if (url.startsWith('/api/access-tracks/vegetation')) return reply(400, { error: { code: 'bad', message: 'Too many features in that area.' } });
  if (url === '/api/aois/aoi-1') return reply(200, { id: 'aoi-1', name: 'Test', activeVariationId: 'v1', variations: [{ id: 'v1', name: 'V1', versions: [stored.version] }] });
  if (url.includes('/versions/latest')) return reply(200, { ...stored, derived: { boundary, areaHa: 400 } });
  return reply(404, { error: { code: 'not-found', message: 'not here' } });
}
/** Runs the real route finder at once, or never answers. */
const worker = (answers: boolean, seen: AccessTrackInput[] = []): TrackWorkerLike => {
  const w: TrackWorkerLike = {
    onmessage: null,
    onerror: null,
    terminate: vi.fn(),
    postMessage({ input }) {
      seen.push(input);
      if (answers) queueMicrotask(() => w.onmessage?.({ data: { kind: 'done', result: planAccessTracksSync(input) } } as MessageEvent<TrackReply>));
    },
  };
  return w;
};
const seen: AccessTrackInput[] = [];
const settled = () => vi.waitFor(() => expect([useTracks.getState().pending, useTracks.getState().saving]).toEqual([{}, false]), { timeout: 5000 });

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  setWorkerFactory(() => null);
  setTrackWorkerFactory(() => worker(true, seen));
  clearUndo();
  stored = { version: 1, savedAt: '', savedBy: 'x', label: '', pieces: [], turbines: TURBINES, keepOuts: [], settings: {} };
  useStore.setState({
    editor: null,
    openAoi: { id: 'aoi-1', variationId: 'v1', detail: null, version: { ...stored, derived: { boundary, areaHa: 400 } } as never, land: null, error: null, sections: ['tracks'], focus: 'tracks' },
  });
});
afterAll(() => {
  resetTurbineSession();
  useStore.setState({ openAoi: null, turbines: null });
  vi.unstubAllGlobals();
});

describe('access tracks', () => {
  it('cancel stops the run and changes nothing', async () => {
    const stuck = worker(false);
    setTrackWorkerFactory(() => stuck);
    const going = trackActions.plan();
    await vi.waitFor(() => expect(stuck.onmessage).toBeTruthy());
    trackActions.cancel();
    await going;
    expect(stuck.terminate).toHaveBeenCalled();
    expect([useTracks.getState().running, shownPlan(), posts.length]).toEqual([null, null, 0]);
    setTrackWorkerFactory(() => worker(true, seen));
  });

  it('planning shows and saves the tracks, with what could not be read; one Undo step each', async () => {
    await trackActions.plan();
    const plan = shownPlan()!;
    expect(plan.summary).toMatchObject({ turbines: 2, reached: 2 });
    // The land rules, vegetation and ground heights of this pretend server cannot be read: it goes on and says so.
    expect(plan.gaps).toEqual(expect.arrayContaining(['vegetation', 'ground', 'creeks']));
    expect(nextUndo()).toBe('Access tracks: planned');
    await settled();
    expect(posts.at(-1)).toMatchObject({ basedOn: 1, layoutId: 'layout-1', label: 'Access tracks: planned' });
    expect(readTrackPlans(stored.accessTracks)['layout-1']).toEqual(plan);
    undoLast();
    expect(shownPlan()).toBeNull();
    redoLast();
    expect(shownPlan()).toEqual(plan);
  });

  it('a save on top of someone else’s newer version goes through', async () => {
    await vi.waitFor(() => expect(useTracks.getState().saving).toBe(false));
    stored = { ...stored, version: stored.version + 5, label: 'someone else' };
    await trackActions.plan();
    await vi.waitFor(() => expect(posts.at(-1)!.basedOn).toBe(stored.version - 1));
    expect(stored.label).toBe('someone else');
  });

  it('moved turbines are said and the tracks stay as they are', () => {
    const plan = shownPlan()!;
    expect(outdated(plan)).toBeNull();
    const tv = useStore.getState().turbines!;
    useStore.setState({ turbines: { ...tv, turbines: tv.turbines.map((t, i) => (i ? t : { ...t, lon: t.lon + 0.001 })) } });
    expect(outdated(plan)).toBe('Turbines have moved since this was planned.');
    expect(shownPlan()).toBe(plan);
    useStore.setState({ turbines: tv });
    expect(outdated(plan)).toBeNull();
  });

  it('choices are drafts until planned again; the company figures go to the route finder only', async () => {
    trackActions.setChoices({ limits: 'company' });
    trackActions.startPlacing('through');
    trackActions.place(ll(300, 1500));
    expect(shownPlan()!.choices).toEqual(DEFAULT_CHOICES);
    expect(shownChoices()).toMatchObject({ limits: 'company', through: [ll(300, 1500).map((v) => +v.toFixed(6))] });
    const before = posts.length;
    await trackActions.plan();
    expect(seen.at(-1)!.settings).toMatchObject(COMPANY);
    expect(seen.at(-1)!.throughPoints).toHaveLength(1);
    await vi.waitFor(() => expect(posts.length).toBeGreaterThan(before));
    expect(JSON.stringify(posts)).not.toMatch(/7\.77|21\.5\b/);
    expect(shownPlan()!.choices.limits).toBe('company');
  });

  it('the map has tracks, entrances, problems and placed points; the legend only what is there', () => {
    const plan = shownPlan()!;
    const where = new Map(TURBINES.map((t) => [t.id, [t.lon, t.lat] as [number, number]]));
    const card = { kind: 'track' as const, id: plan.tracks[0]!.id, at: ll(0, 0) };
    const c = trackCollections({ ...plan, notReached: [{ id: 'T002', why: 'No way in.' }], problems: [{ kind: 'steep', at: ll(5, 5), line: plan.tracks[0]!.line, lengthM: 90 }] } as TrackPlan, where, card, plan.choices);
    expect(c.lines.features.filter((f) => f.properties!.cur)).toHaveLength(1);
    expect(c.lines.features.some((f) => f.properties!.kind === 'steep')).toBe(true);
    const kinds = c.points.features.map((f) => f.properties!.kind);
    expect(kinds.filter((k) => k === 'problem')).toHaveLength(2);
    expect(kinds).toEqual(expect.arrayContaining(['entrance', 'placed']));
    const keys = trackLegendRows({ ...plan, problems: [], notReached: [], creeks: '' }).map((r) => r.key);
    expect(keys.slice(0, 3)).toEqual(['main', 'spur', 'entrance']);
    expect(keys).not.toContain('problem');
    expect(trackLegendRows(null)).toEqual([]);
    // A presentation slide's legend gives the length and the entrances.
    const labels = captureLegend().map((r) => r.label).join('; ');
    expect(labels).toContain('km in all, preliminary');
    expect(labels).toContain(`Entrances from public roads (${plan.summary.entrances - plan.summary.crossings})`);
  });
});
