// Airports: the runways near the open AOI and the size chosen for each (owner, 24 Nov 2026: "click the runway and there
// are different size options, and also an option of not an airport / not relevant"). The runways come from
// GET /api/runways; the choices are saved with the AOI (settings.runways) by themselves about a second after a change;
// Ctrl+Z takes the last change back. The turbines' land rule follows the choices at once (turbineActions listens).
// Geometry: @webgis/geometry/runways. Preliminary prospecting information only; needs an aviation assessment.
import { withCrs } from '../projection';
import { create } from 'zustand';
import { ruleSourceBox, toMga } from '@webgis/geometry/land';
import { normaliseRunwayChoices, runwayId, suggestOption, type PresetOption, type RunwayChoice, type RunwayChoices, type RunwayDims, type RunwayOption } from '@webgis/geometry/runways';
import { api, errorText } from '../api';
import { aoiActions } from '../aoi/aoiActions';
import { noteChange, registerUndo } from '../state/undo';
import { useStore, type OpenAoi } from '../state/store';

/** Runways are listed this far round the AOI (the largest surfaces reach about 15.6 km past a runway's end). */
export const RUNWAY_SEARCH_M = 16_000;

export interface RunwayInfo {
  id: string;
  name: string;
  ends: [[number, number], [number, number]] | null;
  lengthM: number;
  elevM: [number | null, number | null];
  suggestion: PresetOption | null;
  airport: { name: string; hierarchy: number | null } | null;
  /** The runway lines it was joined from (pieces of one runway). */
  pieces?: string[];
}

interface RunwayState {
  /** `${aoiId}|${variationId}` everything below belongs to. */
  key: string | null;
  list: RunwayInfo[] | null;
  listStatus: 'idle' | 'loading' | 'ready' | 'error';
  listMessage: string | null;
  /** The runways' ends had ground elevations (else the zone takes the ground as level with each runway). */
  elevation: boolean;
  /** Unsaved choices (null: the saved ones apply). */
  pending: RunwayChoices | null;
  undo: RunwayChoices[];
  saving: boolean;
  message: string | null;
  /** The open card: a runway, and the spot clicked for "how tall could a turbine be here". */
  card: { id: string; spot: [number, number] | null } | null;
  /** Drawing a runway (owner, 26 Nov 2026): null when not; `first` once one end is clicked. */
  drawing: { first: [number, number] | null } | null;
  /** The 3D view is open. */
  view3d: boolean;
  /** Go up with each "Down to eye level" / "Back up in the air" press (the map part acts on them). */
  eye: number;
  rise: number;
}
export const useRunways = create<RunwayState>(() => ({ key: null, list: null, listStatus: 'idle', listMessage: null, elevation: false, pending: null, undo: [], saving: false, message: null, card: null, view3d: false, eye: 0, rise: 0, drawing: null }));

const keyOf = (open: OpenAoi | null): string | null => (open?.variationId ? `${open.id}|${open.variationId}` : null);

/**
 * The choices in force for the open AOI: the unsaved ones if any, else the saved ones; a runway with no choice of its
 * own takes its airport's (one airport, one size: owner, 26 Nov 2026, Lethbridge's crossing runways, one sized before
 * sizes went per airport).
 */
export function choicesOf(open: OpenAoi | null = useStore.getState().openAoi, s: Pick<RunwayState, 'key' | 'pending'> & Partial<Pick<RunwayState, 'list'>> = useRunways.getState()): RunwayChoices {
  const key = keyOf(open);
  const own = key && s.key === key && s.pending ? s.pending : savedChoices(open);
  return wholeAirports(own, key && s.key === key ? (s.list ?? null) : null);
}

let wholeMemo: { from: RunwayChoices; list: readonly RunwayInfo[] | null; value: RunwayChoices } | null = null;
function wholeAirports(choices: RunwayChoices, list: readonly RunwayInfo[] | null): RunwayChoices {
  if (!list?.length) return choices;
  if (wholeMemo && wholeMemo.from === choices && wholeMemo.list === list) return wholeMemo.value;
  let out = choices;
  // Sizes saved on pieces of a runway (before pieces were joined) move to the whole runway; the pieces' go.
  for (const r of list) {
    if (!r.pieces) continue;
    const old = r.pieces.map((p) => choices[p]).find((x) => !!x);
    if (!old && !r.pieces.some((p) => p in out)) continue;
    if (out === choices) out = { ...choices };
    for (const p of r.pieces) if (p !== r.id) delete out[p];
    if (old && !out[r.id]) {
      const c = choiceFor(r, old.option, old.option === 'custom' ? old.dims : undefined);
      if (c) out[r.id] = c;
    }
  }
  const own = out;
  for (const g of airportGroups(list)) {
    const chosen = g.map((r) => own[r.id]).find((c) => !!c);
    if (!chosen) continue;
    for (const r of g) {
      if (own[r.id]) continue;
      const c = choiceFor(r, chosen.option, chosen.option === 'custom' ? chosen.dims : undefined);
      if (!c) continue;
      if (out === choices) out = { ...choices };
      out[r.id] = c;
    }
  }
  wholeMemo = { from: choices, list, value: out };
  return out;
}
let savedMemo: { raw: unknown; value: RunwayChoices } | null = null;
function savedChoices(open: OpenAoi | null): RunwayChoices {
  const raw = (open?.version?.settings as { runways?: unknown } | undefined)?.runways;
  if (!savedMemo || savedMemo.raw !== raw) savedMemo = { raw, value: normaliseRunwayChoices(raw) };
  return savedMemo.value;
}

let timer: ReturnType<typeof setTimeout> | undefined;
let lastLabel = 'Airports: runway sizes';

async function save(): Promise<void> {
  const s = useRunways.getState();
  const open = useStore.getState().openAoi;
  // One save at a time: a change made meanwhile is saved when this one has come back (on the new version).
  if (s.saving || !s.pending || !open?.version || s.key !== keyOf(open)) return;
  const sent = s.pending;
  useRunways.setState({ saving: true });
  try {
    await api(`/api/aois/${open.id}/variations/${open.variationId}/runways`, { method: 'POST', body: { basedOn: open.version.version, runways: sent, label: lastLabel } });
    await aoiActions.refresh(open.id);
    // Changes made while saving stay pending (saved next).
    useRunways.setState((r) => (r.pending === sent ? { pending: null, saving: false, message: null } : { saving: false }));
    if (useRunways.getState().pending) schedule();
  } catch (error) {
    useRunways.setState({ saving: false, pending: null, undo: [], message: `The runway sizes could not be saved, so the last change was undone: ${errorText(error)}` });
    await aoiActions.refresh(open.id);
  }
}
function schedule(): void {
  clearTimeout(timer);
  timer = setTimeout(() => void save(), 900);
}

function put(next: RunwayChoices, label: string): void {
  const open = useStore.getState().openAoi;
  const key = keyOf(open);
  if (!key) return;
  const now = choicesOf(open);
  useRunways.setState((s) => ({ key, pending: next, undo: [...(s.key === key ? s.undo : []), now].slice(-50), message: null }));
  lastLabel = label;
  noteChange('runways', label);
  schedule();
}

/** A runway's choice record from its info (ends and elevations as the map has them now). */
function choiceFor(info: Pick<RunwayInfo, 'ends' | 'elevM' | 'name'>, option: RunwayOption, dims?: RunwayDims): RunwayChoice | null {
  if (!info.ends) return null;
  return { option, ends: info.ends, elevM: info.elevM, name: info.name, ...(option === 'custom' && dims ? { dims } : {}) };
}

/** The info of a runway: from the list, else from its stored choice (a runway the layer no longer has). */
export function runwayInfo(id: string): RunwayInfo | null {
  const listed = useRunways.getState().list?.find((r) => r.id === id);
  if (listed) return listed;
  const c = choicesOf()[id];
  return c ? { id, name: c.name ?? 'Runway', ends: c.ends, lengthM: 0, elevM: c.elevM, suggestion: null, airport: null } : null;
}

/** Runways this close to each other belong to one airport (when no airport point names them). */
const ONE_AIRPORT_M = 1000;

type XY = [number, number];
const seg2 = (p: XY, a: XY, b: XY): number => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return (a[0] + t * dx - p[0]) ** 2 + (a[1] + t * dy - p[1]) ** 2;
};
/** Metres between two runway lines (0 when they cross). */
function apartM(a: RunwayInfo, b: RunwayInfo): number {
  const [a0, a1] = a.ends!.map(([lon, lat]) => toMga(lon, lat) as XY) as [XY, XY];
  const [b0, b1] = b.ends!.map(([lon, lat]) => toMga(lon, lat) as XY) as [XY, XY];
  const side = (p: XY, q: XY, r: XY): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  if (side(a0, a1, b0) * side(a0, a1, b1) < 0 && side(b0, b1, a0) * side(b0, b1, a1) < 0) return 0;
  return Math.sqrt(Math.min(seg2(a0, b0, b1), seg2(a1, b0, b1), seg2(b0, a0, a1), seg2(b1, a0, a1)));
}

/**
 * The runways of one airport (owner, 26 Nov 2026: "these are all one runway / well one airport"): the same named airport
 * point, or lines within 1 km of each other (pieces of one strip, crossing runways). A size is chosen per airport.
 */
export function airportGroups(list: readonly RunwayInfo[] = useRunways.getState().list ?? []): RunwayInfo[][] {
  const rws = list.filter((r) => r.ends);
  const parent = rws.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < rws.length; i++)
    for (let j = i + 1; j < rws.length; j++) {
      const a = rws[i]!;
      const b = rws[j]!;
      const named = !!a.airport?.name && a.airport.name === b.airport?.name;
      if (named || apartM(a, b) <= ONE_AIRPORT_M) parent[find(i)] = find(j);
    }
  const groups = new Map<number, RunwayInfo[]>();
  rws.forEach((r, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), r]));
  return [...groups.values()];
}

/** The runways at the same airport as `id` (just itself when it is not in the list). */
export function airportRunways(id: string): RunwayInfo[] {
  const g = airportGroups().find((x) => x.some((r) => r.id === id));
  if (g) return g;
  const one = runwayInfo(id);
  return one ? [one] : [];
}

let loadSeq = 0;
async function loadList(open: OpenAoi): Promise<void> {
  const boundary = open.version?.derived?.boundary;
  const box = ruleSourceBox(boundary ?? null, RUNWAY_SEARCH_M);
  const key = keyOf(open);
  if (!box || !key) return;
  const seq = ++loadSeq;
  useRunways.setState({ listStatus: 'loading', listMessage: null });
  try {
    const r = await api<{ runways: RunwayInfo[]; elevation: boolean }>(withCrs(`/api/runways?bbox=${box.map((v) => v.toFixed(5)).join(',')}`));
    if (seq !== loadSeq || keyOf(useStore.getState().openAoi) !== key) return;
    useRunways.setState({ list: r.runways, elevation: r.elevation, listStatus: 'ready' });
  } catch (error) {
    if (seq !== loadSeq) return;
    useRunways.setState({ list: [], listStatus: 'error', listMessage: errorText(error) });
  }
}

export const runwayActions = {
  /** Loads the runway list once per AOI outline (called when Airports is shown). */
  ensure(): void {
    const open = useStore.getState().openAoi;
    const key = keyOf(open);
    if (!open || !key || !open.version?.derived?.boundary) return;
    const s = useRunways.getState();
    // Loaded, or loading, for this outline: nothing to do. (Checking only for a finished list started a new load on
    // every change while one was on its way, each throwing the last away: hundreds of requests, 26 Nov 2026.)
    if (s.key === key && listFor === open.version.derived.boundary && (s.list || s.listStatus === 'loading')) return;
    if (s.key !== key) useRunways.setState({ key, list: null, pending: null, undo: [], card: null, message: null });
    listFor = open.version.derived.boundary;
    void loadList(open);
  },
  openCard(id: string, spot: [number, number] | null = null): void {
    useRunways.setState({ card: { id, spot } });
  },
  closeCard(): void {
    if (useRunways.getState().card) useRunways.setState({ card: null });
  },
  /** One of the size choices (presets, "not relevant"), or back to "not set" (null: the round buffer again). */
  choose(id: string, option: Exclude<RunwayOption, 'custom'> | null): void {
    // The whole airport: every runway (and piece of runway) at it takes the same size.
    const runways = airportRunways(id);
    if (!runways.length) return;
    const next = { ...choicesOf() };
    for (const info of runways) {
      if (option === null) delete next[info.id];
      else {
        const c = choiceFor(info, option);
        if (c) next[info.id] = c;
      }
    }
    put(next, option === null ? 'Airports: airport size cleared' : option === 'none' ? 'Airports: airport not relevant' : 'Airports: airport size');
  },
  /** An edited number: the runway becomes "Custom size" with every number kept. */
  setDims(id: string, dims: RunwayDims): void {
    const next = { ...choicesOf() };
    for (const info of airportRunways(id)) {
      const c = choiceFor(info, 'custom', dims);
      if (c) next[info.id] = c;
    }
    put(next, 'Airports: airport size edited');
  },
  undo(): void {
    const s = useRunways.getState();
    const open = useStore.getState().openAoi;
    if (!s.undo.length || s.key !== keyOf(open)) return;
    useRunways.setState({ pending: s.undo.at(-1)!, undo: s.undo.slice(0, -1), message: null });
    lastLabel = 'Airports: runway sizes (undo)';
    schedule();
  },
  /** Draw a runway: the next two map clicks are its ends. */
  startDraw(): void {
    useRunways.setState({ drawing: { first: null }, card: null });
  },
  cancelDraw(): void {
    if (useRunways.getState().drawing) useRunways.setState({ drawing: null });
  },
  /** A drawn runway: kept with the AOI's runway choices (a farm strip to start with), then its card opens. */
  addDrawn(a: [number, number], b: [number, number], elevM: [number | null, number | null]): void {
    const id = runwayId(a, b);
    const lengthM = Math.round(Math.hypot(...((): [number, number] => {
      const [ax, ay] = toMga(a[0], a[1]);
      const [bx, by] = toMga(b[0], b[1]);
      return [bx - ax, by - ay];
    })()));
    const choice: RunwayChoice = { option: suggestOption(null, lengthM), ends: [a, b], elevM, name: 'Drawn runway' };
    put({ ...choicesOf(), [id]: choice }, 'Airports: runway drawn');
    useRunways.setState({ drawing: null, card: { id, spot: null } });
  },
  set3d(open: boolean): void {
    useRunways.setState({ view3d: open });
  },
  eyeLevel(): void {
    useRunways.setState({ eye: useRunways.getState().eye + 1 });
  },
  riseUp(): void {
    useRunways.setState({ rise: useRunways.getState().rise + 1 });
  },
  dismissMessage(): void {
    useRunways.setState({ message: null });
  },
};
let listFor: unknown = null;

// Leaving the AOI: unsaved choices are saved first; the card and history go.
useStore.subscribe((s, prev) => {
  if (keyOf(s.openAoi) === keyOf(prev.openAoi)) return;
  const r = useRunways.getState();
  if (r.pending && r.key === keyOf(prev.openAoi)) {
    clearTimeout(timer);
    // Saved against the AOI it belongs to (still the latest version it knew).
    const open = prev.openAoi;
    if (open?.version) void api(`/api/aois/${open.id}/variations/${open.variationId}/runways`, { method: 'POST', body: { basedOn: open.version.version, runways: r.pending, label: lastLabel } }).catch(() => undefined);
  }
  listFor = null;
  useRunways.setState({ key: keyOf(s.openAoi), list: null, listStatus: 'idle', pending: null, undo: [], card: null, message: null, view3d: false });
});

registerUndo('runways', {
  count: () => useRunways.getState().undo.length,
  undo: () => runwayActions.undo(),
  capture: () => ({ key: keyOf(useStore.getState().openAoi), choices: choicesOf() }),
  restore: (snap) => {
    const r = snap as { key: string | null; choices: RunwayChoices };
    if (!r.key || r.key !== keyOf(useStore.getState().openAoi)) return;
    put(r.choices, 'Airports: runway sizes (redo)');
  },
});
