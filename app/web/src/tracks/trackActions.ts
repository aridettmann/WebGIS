// Access tracks for the open AOI: one plan per turbine layout, made when asked ("Plan access tracks"), saved with the
// AOI by itself, one Undo step each. The choices in the panel (the control, the limits, points placed by hand) are
// drafts until the tracks are planned again; nothing already planned changes by itself.
// The company's limits are read from this computer's server and stay in this file's state: never saved or exported.
// Preliminary prospecting information only.
import { create } from 'zustand';
import { ACCIONA_PLAN, DEFAULT_CHOICES, landCode, normaliseChoices, planFromResult, readTrackPlans, settingsFor, turbinesCode, type CompanyLimits, type Position, type TrackChoices, type TrackPlan } from '@webgis/geometry/accessTrackPlans';
import type { TrackPoint } from '@webgis/geometry/accessTracks';
import { ApiFailure, api, errorText } from '../api';
import { aoiActions } from '../aoi/aoiActions';
import { focusOf, sectionsOf, useStore, type OpenAoi } from '../state/store';
import { noteChange, registerUndo } from '../state/undo';
import { accionaShown, shownView } from '../turbines/shownLayout';
import { turbineActions } from '../turbines/turbineActions';
import { gatherInputs } from './trackInputs';
import { runTracks, type TrackRun } from './trackRun';

export type TrackCard =
  | { kind: 'track'; id: string; at: Position }
  | { kind: 'entrance'; id: string; at: Position }
  | { kind: 'creek'; at: Position }
  | { kind: 'problem'; index: number; at: Position }
  | { kind: 'turbine'; id: string; at: Position }
  | { kind: 'placed'; what: 'entrances' | 'through'; index: number; at: Position };

type Plans = Record<string, TrackPlan>;
interface Step {
  layout: string;
  plan: TrackPlan | null;
}
interface TrackState {
  /** `${aoiId}|${variationId}` everything below belongs to. */
  key: string | null;
  /** Plans not saved yet, by layout (null: taken away); the saved ones apply otherwise. */
  pending: Record<string, TrackPlan | null>;
  undo: Step[];
  /** Choices changed since the layout's plan was made. */
  drafts: Record<string, TrackChoices>;
  running: { fraction: number; message: string } | null;
  saving: boolean;
  message: string | null;
  card: TrackCard | null;
  /** The next map click places one. */
  placing: 'entrances' | 'through' | null;
  /** The company's limits: undefined until asked, null when this computer has none. */
  company: CompanyLimits | null | undefined;
}
const fresh = { pending: {}, undo: [], drafts: {}, running: null, saving: false, message: null, card: null, placing: null };
export const useTracks = create<TrackState>(() => ({ key: null, ...fresh, company: undefined }));

const keyOf = (open: OpenAoi | null): string | null => (open?.variationId ? `${open.id}|${open.variationId}` : null);

let savedMemo: { raw: unknown; value: Plans } | null = null;
function savedPlans(open: OpenAoi | null): Plans {
  const raw = (open?.version as { accessTracks?: unknown } | null | undefined)?.accessTracks;
  if (!savedMemo || savedMemo.raw !== raw) savedMemo = { raw, value: readTrackPlans(raw) };
  return savedMemo.value;
}

/** The turbine layout on screen: "acciona" or the AOI's active layout. */
export function shownLayoutId(s = useStore.getState()): string | null {
  if (!s.turbines || s.turbines.aoiId !== s.openAoi?.id) return null;
  return accionaShown(s.turbines) ? ACCIONA_PLAN : s.turbines.layouts.active;
}

/** The plan of the layout on screen. */
export function shownPlan(s = useStore.getState(), t: Pick<TrackState, 'key' | 'pending'> = useTracks.getState()): TrackPlan | null {
  const id = shownLayoutId(s);
  if (!id) return null;
  return planOf(id, s.openAoi, t);
}
function planOf(id: string, open: OpenAoi | null, t: Pick<TrackState, 'key' | 'pending'>): TrackPlan | null {
  if (t.key === keyOf(open) && id in t.pending) return t.pending[id]!;
  return savedPlans(open)[id] ?? null;
}

/** The choices the panel shows: the draft, else the plan's, else the usual ones. */
export function shownChoices(s = useStore.getState(), t: Pick<TrackState, 'key' | 'pending' | 'drafts'> = useTracks.getState()): TrackChoices {
  const id = shownLayoutId(s);
  return (id && t.key === keyOf(s.openAoi) ? t.drafts[id] : undefined) ?? shownPlan(s, t)?.choices ?? DEFAULT_CHOICES;
}

/** Why the tracks on screen no longer fit what is on screen: null when they do. */
export function outdated(plan: TrackPlan, s = useStore.getState()): string | null {
  const tv = shownView(s.turbines);
  const derived = s.openAoi?.version?.derived;
  if (tv && turbinesCode(tv.turbines) !== plan.turbines) return 'Turbines have moved since this was planned.';
  if (derived && landCode(derived.boundary, derived.areaHa) !== plan.land) return 'The AOI’s land has changed since this was planned.';
  return null;
}

export const sameChoices = (a: TrackChoices, b: TrackChoices): boolean => JSON.stringify(normaliseChoices(a)) === JSON.stringify(normaliseChoices(b));

/** Access tracks on the map: the section on, an AOI open and no layout edit. */
export const tracksOn = (s = useStore.getState()): boolean => !s.editor && !!s.openAoi?.version && sectionsOf(s.openAoi).includes('tracks');
export const tracksInFront = (s = useStore.getState()): boolean => tracksOn(s) && focusOf(s.openAoi) === 'tracks';

// ---------------------------------------------------------------------------------------------
// Saving: one layout's plan at a time, on the latest version.
// ---------------------------------------------------------------------------------------------
let saving: Promise<void> = Promise.resolve();

async function saveOne(open: OpenAoi, layout: string, plan: TrackPlan | null, label: string): Promise<void> {
  const send = (basedOn: number): Promise<unknown> =>
    api(`/api/aois/${open.id}/variations/${open.variationId}/access-tracks`, { method: 'POST', body: { basedOn, layoutId: layout, plan, label } });
  try {
    await send(open.version!.version);
  } catch (error) {
    if (!(error instanceof ApiFailure && error.code === 'stale')) throw error;
    // Someone (or another section) saved meanwhile. Only this layout's tracks are changed, so it can go on top.
    const { version } = await api<{ version: number }>(`/api/aois/${open.id}/variations/${open.variationId}/versions/latest`);
    await send(version);
  }
}

/** Saved one after another, also when the AOI is left meanwhile. */
function save(open: OpenAoi, layout: string, plan: TrackPlan | null, label: string): void {
  const here = (): boolean => useTracks.getState().key === keyOf(open);
  const latest = (): boolean => here() && useTracks.getState().pending[layout] === plan;
  saving = saving.then(async () => {
    if (here() && !latest()) return; // planned again or undone before this one's turn
    await turbineActions.flush(); // a layout just made or changed is saved first
    const now = useStore.getState().openAoi;
    const on = keyOf(now) === keyOf(open) && now?.version ? now : open;
    let failed: string | null = null;
    if (here()) useTracks.setState({ saving: true });
    try {
      await saveOne(on, layout, plan, label);
      await aoiActions.refresh(open.id);
    } catch (error) {
      failed = `The tracks are not saved: ${errorText(error)}`;
    }
    if (!here()) return;
    // Kept on screen until the saved version is open here (a refresh can fail).
    const done = !failed && latest() && useStore.getState().openAoi?.version !== on.version;
    useTracks.setState(({ pending: { [layout]: _done, ...rest } }) => ({ saving: false, message: failed, ...(done ? { pending: rest } : {}) }));
  });
}

function put(layout: string, plan: TrackPlan | null, label: string): void {
  const open = useStore.getState().openAoi;
  const key = keyOf(open);
  if (!key) return;
  useTracks.setState((t) => {
    const { [layout]: _draft, ...drafts } = t.drafts;
    return { pending: { ...t.pending, [layout]: plan }, undo: [...t.undo, { layout, plan: planOf(layout, open, t) }].slice(-50), drafts, message: null, card: null };
  });
  noteChange('tracks', label);
  save(open!, layout, plan, label);
}

let run: TrackRun | null = null;
let token = 0;

function draft(change: (c: TrackChoices) => Partial<TrackChoices>): void {
  const id = shownLayoutId();
  if (!id) return;
  const now = shownChoices();
  useTracks.setState((t) => ({ drafts: { ...t.drafts, [id]: normaliseChoices({ ...now, ...change(now) }) } }));
}

export const trackActions = {
  /** Asks once whether this computer has the company's limits. */
  async loadLimits(): Promise<void> {
    if (useTracks.getState().company !== undefined) return;
    try {
      const r = await api<{ available: boolean; settings?: CompanyLimits }>('/api/access-tracks/limits');
      useTracks.setState({ company: r.available ? (r.settings ?? null) : null });
    } catch {
      useTracks.setState({ company: null });
    }
  },

  /** Plans the tracks of the layout on screen. */
  async plan(): Promise<void> {
    const { openAoi: open, turbines } = useStore.getState();
    const layout = shownLayoutId();
    const key = keyOf(open);
    if (!open?.version || !turbines || !layout || !key || useTracks.getState().running) return;
    const tv = shownView(turbines);
    if (!tv.turbines.length) return;
    await trackActions.loadLimits();
    const choices = shownChoices();
    const settings = settingsFor(choices, useTracks.getState().company ?? null);
    if (!settings) return void useTracks.setState({ message: 'The company limits are not on this computer. Choose other limits below.' });
    const mine = ++token;
    const current = (): boolean => mine === token && useTracks.getState().key === key;
    const acciona = layout === ACCIONA_PLAN;
    useTracks.setState({ key, running: { fraction: 0, message: 'Reading the map data' }, message: null, card: null, placing: null });
    try {
      const got = await gatherInputs(open, tv);
      if (!current()) return;
      if (!got) throw new Error('This AOI has no land yet.');
      const point = ([lon, lat]: Position, i: number): TrackPoint => ({ id: String(i + 1), lon, lat });
      const input = { ...got.input, settings, throughPoints: choices.through.map(point), entrances: choices.entrances.map(point) };
      run = runTracks(input, (p) => current() && useTracks.setState({ running: { fraction: p.fraction, message: p.message } }));
      const result = await run.result;
      if (!current()) return;
      if (result) {
        const derived = open.version.derived;
        const plan = planFromResult(result, { choices, turbines: input.turbines, land: landCode(derived?.boundary, derived?.areaHa), gaps: got.gaps, acciona, at: new Date().toISOString() });
        put(layout, plan, 'Access tracks: planned');
      }
    } catch (error) {
      if (current()) useTracks.setState({ message: `The tracks could not be planned: ${error instanceof ApiFailure ? error.message : error instanceof Error ? error.message : 'something went wrong.'}` });
    } finally {
      if (mine === token) {
        run = null;
        useTracks.setState({ running: null });
      }
    }
  },
  cancel(): void {
    token++;
    run?.cancel();
    run = null;
    useTracks.setState({ running: null });
  },
  /** Takes the layout's tracks away (Ctrl+Z brings them back). */
  remove(): void {
    const id = shownLayoutId();
    if (id && shownPlan()) put(id, null, 'Access tracks: removed');
  },

  setChoices: (c: Partial<TrackChoices>): void => draft(() => c),
  /** Back to the choices the tracks on screen were made with. */
  dropDraft(): void {
    const id = shownLayoutId();
    if (id) useTracks.setState(({ drafts: { [id]: _gone, ...drafts } }) => ({ drafts }));
  },
  startPlacing(what: 'entrances' | 'through' | null): void {
    useTracks.setState((t) => ({ placing: t.placing === what ? null : what, card: null }));
  },
  place(at: Position): void {
    const what = useTracks.getState().placing;
    if (!what) return;
    draft((c) => ({ [what]: [...c[what], at] }));
    useTracks.setState({ placing: null });
  },
  unplace(what: 'entrances' | 'through', index: number): void {
    draft((c) => ({ [what]: c[what].filter((_, i) => i !== index) }));
    useTracks.setState({ card: null });
  },

  openCard: (card: TrackCard): void => useTracks.setState({ card }),
  closeCard(): void {
    if (useTracks.getState().card) useTracks.setState({ card: null });
  },
  /** Moves the map to a problem (or a turbine with no track) and opens its card. */
  show(card: TrackCard): void {
    const zoom = Math.max(useStore.getState().view.camera?.zoom ?? 0, 14.5);
    useStore.setState((s) => ({ cameraJump: { ...(s.view.camera ?? {}), center: card.at, zoom, seq: (s.cameraJump?.seq ?? 0) + 1 } as typeof s.cameraJump }));
    useTracks.setState({ card });
  },
  dismissMessage: (): void => useTracks.setState({ message: null }),

  undo(): void {
    const t = useTracks.getState();
    const last = t.undo.at(-1);
    const open = useStore.getState().openAoi;
    if (!last || !open || t.key !== keyOf(open)) return;
    const { [last.layout]: _draft, ...drafts } = t.drafts;
    useTracks.setState({ pending: { ...t.pending, [last.layout]: last.plan }, undo: t.undo.slice(0, -1), drafts, message: null, card: null });
    save(open, last.layout, last.plan, 'Access tracks: undo');
  },
};

// Another AOI or variation: a run is stopped, drafts and cards go. Plans are saved as soon as they are made.
useStore.subscribe((s, prev) => {
  if (s.openAoi === prev.openAoi || keyOf(s.openAoi) === useTracks.getState().key) return;
  trackActions.cancel();
  useTracks.setState({ key: keyOf(s.openAoi), ...fresh });
});

registerUndo('tracks', {
  count: () => useTracks.getState().undo.length,
  undo: () => trackActions.undo(),
  capture: () => {
    const last = useTracks.getState().undo.at(-1);
    const open = useStore.getState().openAoi;
    return last && { key: keyOf(open), layout: last.layout, plan: planOf(last.layout, open, useTracks.getState()) };
  },
  restore: (snap) => {
    const r = snap as { key: string; layout: string; plan: TrackPlan | null } | undefined;
    if (r && r.key === keyOf(useStore.getState().openAoi)) put(r.layout, r.plan, 'Access tracks: planned');
  },
});
