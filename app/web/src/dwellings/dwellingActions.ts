// The open AOI's dwellings (section rethink, docs/spec/05-section-rethink.md): loads candidates near the boundary,
// keeps a working copy of the touched records, applies every change at once (the map redraws first) and saves it
// in the background: about 5 s after the last change and before anything else saves this
// AOI. A failed save rolls the change back with a message. Undo takes back the last change of this session, even
// one already saved (the earlier state is saved as a new version). One version per batch.
import { sectionOffered } from '../state/states';
import { noteChange, registerUndo } from '../state/undo';
import type { MultiPolygon, Polygon } from 'geojson';
import {
  applyDwellingDelta,
  dwellingDelta,
  emptyDelta,
  normaliseDwellings,
  type Candidate,
  type DwellingDelta,
  type DwellingException,
  type DwellingRecord,
  type Setbacks,
} from '@webgis/geometry/dwellings';
import { api, ApiFailure, errorText } from '../api';
import { aoiActions } from '../aoi/aoiActions';
import { bbox } from '../aoi/aoiMap';
import type { AoiDetail, VersionFile } from '../aoi/types';
import { sectionsOf, useStore, type OpenAoi } from '../state/store';
import { CandidateCache, grow, type Bbox } from './candidates';
import {
  addByHand,
  answer,
  computeEffective,
  moveTo,
  readSetbacks,
  removeByHand,
  sameRecords,
  sameSetbacks,
  setException,
  setOwnDistance,
  DEFAULT_DWELLING_HIDDEN,
  type DwellingType,
  setNote,
  type AoiSection,
  type DwellingRow,
  type DwellingView,
} from './dwellingState';

const set = useStore.setState;
const get = useStore.getState;

/** Save this long after the last change (contract: about 5 s). */
export const SAVE_DELAY_MS = 5000;

export const candidateCache = new CandidateCache((box) =>
  api<{ version: string | null; candidates: Candidate[] }>(`/api/dwelling-candidates?bbox=${box.map((v) => v.toFixed(6)).join(',')}`),
);

/** Candidates near a boundary, from the session cache (fetching new cells only). */
export async function candidatesNear(boundary: Polygon | MultiPolygon | null | undefined): Promise<Candidate[]> {
  const box = bbox(boundary ?? null);
  return box ? candidateCache.get(grow(box as Bbox)) : [];
}

const boundaryOf = (open: OpenAoi | null): Polygon | MultiPolygon | null => open?.version?.derived?.boundary ?? null;

function patch(p: Partial<DwellingView>, recompute = false): void {
  set((s) => {
    const dv = s.dwellings;
    if (!dv) return {};
    const next = { ...dv, ...p };
    if (recompute) next.effective = computeEffective(boundaryOf(s.openAoi), next.candidates, next.records, next.setbacks);
    return { dwellings: next };
  });
}

/** A fresh working copy for the open AOI's current version (display choices kept for the same AOI). */
function fromVersion(open: OpenAoi, version: VersionFile, previous: DwellingView | null): DwellingView {
  const keep = previous && previous.aoiId === open.id ? previous : null;
  // Older files are read in the current form (house / not a house, exceptions).
  const records = normaliseDwellings(version.dwellings);
  const setbacks = readSetbacks(version.settings?.setbacks);
  return {
    aoiId: open.id,
    variationId: open.variationId ?? '',
    basedOn: version.version,
    status: keep?.status === 'ready' ? 'ready' : 'loading',
    loadMessage: null,
    candidates: keep?.candidates ?? [],
    records,
    saved: records,
    setbacks,
    savedSetbacks: setbacks,
    effective: computeEffective(version.derived?.boundary, keep?.candidates ?? [], records, setbacks),
    hidden: keep?.hidden ?? [...DEFAULT_DWELLING_HIDDEN],
    selection: [],
    card: null,
    saving: false,
    dirty: false,
    // A failed save's message stays when the AOI is reloaded because of it.
    message: keep?.message ?? null,
    undoCount: keep ? undo.length : 0,
    camera: null,
  };
}

let loadSeq = 0;

async function loadCandidates(open: OpenAoi): Promise<void> {
  const seq = ++loadSeq;
  try {
    const candidates = await candidatesNear(boundaryOf(open));
    if (seq !== loadSeq || get().dwellings?.aoiId !== open.id) return; // a late answer for an older AOI (rule 17)
    patch({ candidates, status: 'ready', loadMessage: null }, true);
  } catch (error) {
    if (seq !== loadSeq || get().dwellings?.aoiId !== open.id) return;
    const unavailable = error instanceof ApiFailure && (error.status === 503 || error.status === 404);
    patch({
      status: unavailable ? 'unavailable' : 'error',
      loadMessage: unavailable
        ? 'Buildings to check are not available on this computer yet (the dwelling index has not been built, or the server needs a restart). Saved dwellings are still shown.'
        : `Buildings to check could not be loaded: ${errorText(error)}`,
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Undo (this session): the state before each change, and the state it made (`after`). Taking a step back undoes
// only the dwellings that step changed, so other people's checks merged in since are not taken back with it.
// ---------------------------------------------------------------------------------------------
interface Snapshot {
  aoiId: string;
  variationId: string;
  records: DwellingRecord[];
  setbacks: Setbacks;
  after?: { records: DwellingRecord[]; setbacks: Setbacks };
}
let undo: Snapshot[] = [];
const UNDO_LIMIT = 200;
/** The last capture for Redo: the undo that follows fills in the state it made. */
let lastCapture: Snapshot | null = null;

function remember(dv: DwellingView): Snapshot {
  const step: Snapshot = { aoiId: dv.aoiId, variationId: dv.variationId, records: dv.records, setbacks: dv.setbacks };
  undo.push(step);
  if (undo.length > UNDO_LIMIT) undo.shift();
  noteChange('dwellings', dwellingWords(lastWhat));
  return step;
}

/**
 * Going from `from` to `to` (a step back or forward) on top of what is shown now: only the dwellings that differ
 * between the two change, and the setbacks only if they differ. Without `from` the whole state is put back.
 */
function stepTo(now: DwellingView, from: { records: DwellingRecord[]; setbacks: Setbacks } | undefined, to: { records: DwellingRecord[]; setbacks: Setbacks }): { records: DwellingRecord[]; setbacks: Setbacks } {
  if (!from) return to;
  return {
    records: applyDwellingDelta(now.records, dwellingDelta(from.records, to.records)),
    setbacks: sameSetbacks(from.setbacks, to.setbacks) ? now.setbacks : to.setbacks,
  };
}

/** "Dwellings: house ×2", "Dwellings: moved a dwelling". */
const dwellingWords = (what: string): string => `Dwellings: ${({ move: 'moved a dwelling', add: 'added a house', remove: 'removed a point', 'own distance': 'a setback distance', exception: 'a setback exception', setbacks: 'the setbacks' } as Record<string, string>)[what] ?? what}`;

// ---------------------------------------------------------------------------------------------
// Background saving.
// ---------------------------------------------------------------------------------------------
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<void> | null = null;

function scheduleSave(): void {
  clearTimeout(timer);
  timer = setTimeout(() => void save(), SAVE_DELAY_MS);
}

/** Saves the given working copy (the current one by default) if it differs from what is saved. */
async function save(view: DwellingView | null = get().dwellings): Promise<void> {
  clearTimeout(timer);
  if (inFlight) {
    await inFlight;
    // Saving the current copy again picks up anything changed while the last save ran.
    return view === null || get().dwellings?.aoiId === view.aoiId ? save(get().dwellings) : save(view);
  }
  if (!view || !view.dirty) return;
  const recordsChanged = !sameRecords(view.records, view.saved);
  const setbacksChanged = !sameSetbacks(view.setbacks, view.savedSetbacks);
  const isCurrent = (): boolean => get().dwellings?.aoiId === view.aoiId && get().dwellings?.variationId === view.variationId;
  if (!recordsChanged && !setbacksChanged) {
    if (isCurrent()) patch({ dirty: false });
    return;
  }
  const snapshot = { records: view.records, setbacks: view.setbacks };
  // Only what this person changed is sent; the server applies it per dwelling on top of the latest version, so
  // checks saved meanwhile by someone else (this computer or another, through the shared folder) are kept.
  const mine = dwellingDelta(view.saved, snapshot.records);
  const strip = (r: DwellingRecord): DwellingRecord => {
    const { by: _by, at: _at, ...rest } = r;
    return rest;
  };
  if (isCurrent()) patch({ saving: true });
  const job = (async () => {
    try {
      const res = await api<{ version: number; savedAt: string; savedBy: string; label: string; dwellings: DwellingRecord[]; settings: VersionFile['settings']; merged?: boolean }>(
        `/api/aois/${view.aoiId}/variations/${view.variationId}/dwellings`,
        {
          method: 'POST',
          body: {
            basedOn: view.basedOn,
            label: recordsChanged ? 'Check dwellings' : 'Setbacks',
            changed: mine.changed.map(strip),
            removed: mine.removed.map(strip),
            ...(setbacksChanged ? { setbacks: snapshot.setbacks } : {}),
          },
        },
      );
      if (!isCurrent()) return;
      const saved = normaliseDwellings(res.dwellings);
      const savedSetbacks = readSetbacks(res.settings?.setbacks);
      const now = get().dwellings!;
      // Other people's checks that came back with the save join the undo steps, so Undo does not take them back.
      rebaseUndo(dwellingDelta(snapshot.records, saved));
      // Changes made while the save ran stay on top of what is saved.
      const records = applyDwellingDelta(saved, dwellingDelta(snapshot.records, now.records));
      const setbacks = sameSetbacks(now.setbacks, snapshot.setbacks) ? savedSetbacks : now.setbacks;
      const unchanged = sameRecords(records, saved) && sameSetbacks(setbacks, savedSetbacks);
      patch({ basedOn: res.version, saved, savedSetbacks, records, setbacks, saving: false, dirty: !unchanged, message: null }, true);
      if (res.merged) {
        // Someone else's save was merged in (it may also have changed the layout): load the version as saved.
        if (!unchanged) scheduleSave();
        await aoiActions.refresh(view.aoiId);
        return;
      }
      // The open AOI now shows the new version (history and summary), without reloading its land.
      set((s) =>
        s.openAoi?.id === view.aoiId && s.openAoi.version
          ? {
              openAoi: {
                ...s.openAoi,
                version: { ...s.openAoi.version, version: res.version, savedAt: res.savedAt, savedBy: res.savedBy, label: res.label, dwellings: res.dwellings, settings: res.settings },
              },
            }
          : {},
      );
      if (!unchanged) scheduleSave();
      void api<AoiDetail>(`/api/aois/${view.aoiId}`)
        .then((detail) => set((s) => (s.openAoi?.id === view.aoiId ? { openAoi: { ...s.openAoi, detail } } : {})))
        .catch(() => undefined);
    } catch (error) {
      if (!isCurrent()) return;
      const stale = error instanceof ApiFailure && error.status === 409 && error.code === 'stale';
      if (stale) {
        // Others kept saving this AOI at the same moment: nothing is lost, the changes are sent again shortly.
        patch({ saving: false, dirty: true, message: 'Others were saving this AOI at the same moment; your dwelling checks are kept and will be saved again in a few seconds.' });
        scheduleSave();
        return;
      }
      const now = get().dwellings!;
      // Roll back to what is saved; the map redraws at once. Undo steps for the lost changes are dropped.
      undo = [];
      patch(
        {
          records: now.saved,
          setbacks: now.savedSetbacks,
          saving: false,
          dirty: false,
          selection: [],
          undoCount: 0,
          message: `Your latest dwelling changes could not be saved, so they were undone: ${errorText(error)}`,
        },
        true,
      );
    }
  })();
  inFlight = job;
  try {
    await job;
  } finally {
    inFlight = null;
  }
}

// ---------------------------------------------------------------------------------------------
// Following the open AOI.
// ---------------------------------------------------------------------------------------------
useStore.subscribe((s, prev) => {
  if (s.openAoi === prev.openAoi) return;
  const open = s.openAoi;
  const dv = s.dwellings;
  // Leaving an AOI or variation with unsaved changes: save them now (they belong to that version).
  if (dv?.dirty && (open?.id !== dv.aoiId || open?.variationId !== dv.variationId)) void save(dv);
  if (dv && (open?.id !== dv.aoiId || open?.variationId !== dv.variationId)) undo = [];
  if (!open) {
    if (dv) set({ dwellings: null });
    return;
  }
  const version = open.version;
  if (!version) {
    if (dv && (dv.aoiId !== open.id || dv.variationId !== open.variationId)) set({ dwellings: null });
    return;
  }
  const same = dv && dv.aoiId === open.id && dv.variationId === open.variationId && dv.basedOn === version.version;
  if (same) {
    // Same version (for example after our own save): only the boundary may have arrived or changed.
    if (boundaryOf(open) !== boundaryOf(prev.openAoi)) patch({}, true);
    return;
  }
  // A newer version of the same variation (another section saved, or someone else's save arrived through the shared
  // folder): keep working on top of it. Their dwelling checks come in; this person's unsaved changes stay on top.
  if (dv && dv.aoiId === open.id && dv.variationId === open.variationId && version.version > dv.basedOn) {
    const incoming = normaliseDwellings(version.dwellings);
    const incomingSetbacks = readSetbacks(version.settings?.setbacks);
    if (sameRecords(incoming, dv.saved) && sameSetbacks(incomingSetbacks, dv.savedSetbacks)) {
      patch({ basedOn: version.version }, boundaryOf(open) !== boundaryOf(prev.openAoi));
      return;
    }
    rebaseUndo(dwellingDelta(dv.saved, incoming));
    const records = applyDwellingDelta(incoming, dwellingDelta(dv.saved, dv.records));
    const setbacks = sameSetbacks(dv.setbacks, dv.savedSetbacks) ? incomingSetbacks : dv.setbacks;
    const dirty = !sameRecords(records, incoming) || !sameSetbacks(setbacks, incomingSetbacks);
    patch({ basedOn: version.version, saved: incoming, savedSetbacks: incomingSetbacks, records, setbacks, dirty }, true);
    return;
  }
  set({ dwellings: fromVersion(open, version, get().dwellings) });
  void loadCandidates(open);
});

// ---------------------------------------------------------------------------------------------
// Timings, for measuring in the browser console: __webgisVerifyTimings().
// ---------------------------------------------------------------------------------------------
let editStarted = 0;
let flashTimer: ReturnType<typeof setTimeout> | undefined;
let dataSetMs = 0;
let lastWhat = '';
let cameraStarted = 0;
let cameraSeq = 0;
const timings: { what: string; dataMs?: number; frameMs?: number; arriveMs?: number }[] = [];
const keep = (t: (typeof timings)[number]): void => {
  timings.push(t);
  if (timings.length > 200) timings.shift();
};

function startEdit(what: string): void {
  editStarted = performance.now();
  lastWhat = what;
}

/** Asks the map to go to a point (a quick move, about 0.3 s). */
function goTo(center: [number, number], zoom: number | null): void {
  cameraStarted = performance.now();
  patch({ camera: { center, zoom, seq: ++cameraSeq } });
}

/** A change to the records and/or setbacks: remembered for Undo, shown at once, saved in the background. */
function change(p: { records?: DwellingRecord[]; setbacks?: Setbacks }, extra: Partial<DwellingView> = {}): void {
  const dv = get().dwellings;
  if (!dv) return;
  const step = remember(dv);
  patch({ ...p, ...extra, dirty: true, message: null, undoCount: undo.length }, true);
  const now = get().dwellings!;
  step.after = { records: now.records, setbacks: now.setbacks };
  scheduleSave();
}

/** Other people's checks merged in: every undo step includes them, so taking a step back keeps them. */
function rebaseUndo(theirs: DwellingDelta): void {
  if (emptyDelta(theirs)) return;
  const move = (s: { records: DwellingRecord[]; setbacks: Setbacks }) => ({ ...s, records: applyDwellingDelta(s.records, theirs) });
  undo = undo.map((s) => ({ ...move(s), aoiId: s.aoiId, variationId: s.variationId, ...(s.after ? { after: move(s.after) } : {}) }));
}

const byKey = (): Map<string, DwellingView['effective'][number]> => new Map((get().dwellings?.effective ?? []).map((d) => [d.key, d]));

export const dwellingActions = {
  /**
   * Section tiles switch on and off; several can be on the map. The panel shows the controls of the tile
   * clicked last. The map never moves (spec 02 feature 10).
   */
  toggleSection(section: AoiSection): void {
    // A section this state does not offer (catalog/states.json `sections`) never opens, even from an old link or slide.
    if (!sectionOffered(section) && !sectionsOf(get().openAoi).includes(section)) return;
    set((s) => {
      if (!s.openAoi) return {};
      const now = sectionsOf(s.openAoi);
      const on = !now.includes(section);
      const sections = on ? [...now, section] : now.filter((x) => x !== section);
      const focus = on ? section : s.openAoi.focus === section ? (sections.at(-1) ?? null) : (s.openAoi.focus ?? sections.at(-1) ?? null);
      return { openAoi: { ...s.openAoi, sections, focus } };
    });
  },

  /** Switches a section on (if it is off) and brings it to the front of the panel. */
  showSection(section: AoiSection): void {
    if (!sectionsOf(get().openAoi).includes(section)) dwellingActions.toggleSection(section);
    else dwellingActions.focusSection(section);
  },

  /** Brings a section that is on to the front of the panel. */
  focusSection(section: AoiSection): void {
    set((s) => (s.openAoi ? { openAoi: { ...s.openAoi, focus: section } } : {}));
  },

  /** A legend switch: hidden rows stay listed, greyed. */
  toggleRow(row: DwellingRow): void {
    const dv = get().dwellings;
    if (!dv) return;
    patch({ hidden: dv.hidden.includes(row) ? dv.hidden.filter((r) => r !== row) : [...dv.hidden, row] });
  },

  /** A / S / D / F or a card button: the selection if there is one, else the open card. */
  answer(cls: DwellingType): void {
    const dv = get().dwellings;
    if (!dv) return;
    const keys = dv.selection.length ? dv.selection : dv.card ? [dv.card] : [];
    if (!keys.length) return;
    startEdit(`${cls} ×${keys.length}`);
    change({ records: answer(dv.records, byKey(), keys, cls) }, { selection: [] });
  },

  /** Clicking a point: its card opens. */
  clickPoint(key: string, add = false): void {
    const dv = get().dwellings;
    if (!dv) return;
    if (add) {
      const selection = dv.selection.includes(key) ? dv.selection.filter((k) => k !== key) : [...dv.selection, key];
      return patch({ selection });
    }
    patch({ card: key, selection: [] });
  },

  /** A box over empty map: H or N then applies to all of them. */
  select(keys: string[], add = false): void {
    const dv = get().dwellings;
    if (!dv) return;
    patch({ selection: add ? [...new Set([...dv.selection, ...keys])] : keys, card: keys.length === 0 && !add ? null : dv.card });
  },

  closeCard: (): void => patch({ card: null }),

  move(key: string, lon: number, lat: number): void {
    const dv = get().dwellings;
    if (!dv) return;
    startEdit('move');
    change({ records: moveTo(dv.records, byKey(), key, lon, lat) }, { flash: 'Moved and checked' });
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => patch({ flash: null }), 6000);
  },

  /** Double-click empty map: a house there. */
  addAt(lon: number, lat: number): void {
    const dv = get().dwellings;
    if (!dv) return;
    startEdit('add');
    const { records, key } = addByHand(dv.records, lon, lat);
    change({ records }, { card: key, selection: [] });
  },

  /** A point added by hand can be removed. */
  remove(key: string): void {
    const dv = get().dwellings;
    if (!dv) return;
    startEdit('remove');
    change({ records: removeByHand(dv.records, key) }, { card: dv.card === key ? null : dv.card });
  },

  setNote(key: string, note: string): void {
    const dv = get().dwellings;
    if (!dv) return;
    const now = dv.records.find((r) => (r.candidateId ?? r.id) === key)?.note ?? '';
    if (note.trim() === now) return;
    change({ records: setNote(dv.records, byKey(), key, note) });
  },

  /** The setback box on the card: a number is this building's own distance; empty = back to the default. */
  setOwnDistance(key: string, m: number | null): void {
    const dv = get().dwellings;
    const d = byKey().get(key);
    if (!dv || !d) return;
    startEdit('own distance');
    change({ records: setOwnDistance(dv.records, byKey(), key, m, d.exception) });
  },

  /** Inside / nearby distance, a reason or a note, or `null` = back to the default. */
  setException(key: string, exception: DwellingException | null): void {
    const dv = get().dwellings;
    if (!dv) return;
    startEdit('exception');
    change({ records: setException(dv.records, byKey(), key, exception) });
  },

  /** Exceptions list: the map goes to the house and its card opens. */
  goToDwelling(key: string): void {
    const d = byKey().get(key);
    if (!d) return;
    patch({ card: key });
    goTo([d.lon, d.lat], Math.max(get().view.camera?.zoom ?? 0, 15));
  },

  /** Setbacks line: the circles redraw at once; saved as a "Setbacks" version in the background. */
  setSetbacks(p: Partial<Setbacks>): void {
    const dv = get().dwellings;
    if (!dv) return;
    const next = { ...dv.setbacks, ...p };
    if (sameSetbacks(next, dv.setbacks)) return;
    startEdit('setbacks');
    change({ setbacks: next });
  },

  /** Takes back the last change of this session (saved again as a new version if it was saved already). */
  undo(): void {
    const dv = get().dwellings;
    const last = undo.at(-1);
    if (!dv || !last || last.aoiId !== dv.aoiId || last.variationId !== dv.variationId) return;
    undo.pop();
    startEdit('undo');
    const back = stepTo(dv, last.after, last);
    patch({ ...back, dirty: true, message: null, undoCount: undo.length }, true);
    // Redo puts back only what this undo took back.
    if (lastCapture && lastCapture.aoiId === dv.aoiId && lastCapture.variationId === dv.variationId) lastCapture.after = back;
    lastCapture = null;
    scheduleSave();
  },

  dismissMessage: (): void => patch({ message: null }),

  /** Saves now (before a layout edit). Resolves when nothing is waiting. */
  flush: (): Promise<void> => save(),

  /** The map has the latest change (key press to new map data, main thread only). */
  dataSet(): void {
    if (editStarted) dataSetMs = performance.now() - editStarted;
  },

  /** The frame after the change. */
  redrawn(): void {
    if (!editStarted) return;
    keep({ what: lastWhat, dataMs: Math.round(dataSetMs * 10) / 10, frameMs: Math.round((performance.now() - editStarted) * 10) / 10 });
    editStarted = 0;
  },

  /** The map arrived at a requested place (key press to the next building on screen). */
  arrived(seq: number): void {
    if (seq !== cameraSeq || !cameraStarted) return;
    keep({ what: 'map moved', arriveMs: Math.round((performance.now() - cameraStarted) * 10) / 10 });
    cameraStarted = 0;
  },

  timings: () => timings,
};

// For measuring in the browser console: __webgisVerifyTimings()
(globalThis as Record<string, unknown>).__webgisVerifyTimings = dwellingActions.timings;

registerUndo('dwellings', {
  count: () => undo.length,
  undo: () => dwellingActions.undo(),
  capture: (): Snapshot | null => {
    const dv = get().dwellings;
    lastCapture = dv && { aoiId: dv.aoiId, variationId: dv.variationId, records: dv.records, setbacks: dv.setbacks };
    return lastCapture;
  },
  restore: (s) => {
    const dv = get().dwellings;
    const r = s as Snapshot | null;
    if (dv && r && r.aoiId === dv.aoiId && r.variationId === dv.variationId) change(stepTo(dv, r.after, r));
  },
});
