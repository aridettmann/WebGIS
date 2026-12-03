// Next steps (docs/spec/05-section-rethink.md "Next steps (with notes)"): the AOI's notes box and checklist, saving
// by themselves (about 1.5 s after the last change) as a new version "Next steps"; Undo takes back the last change of
// this session. Follows the open AOI; another section's save is taken on top when notes and steps are unchanged.
import { noteChange, registerUndo } from '../state/undo';
import { create } from 'zustand';
import { normaliseNextSteps, normaliseNotes, type NextStep } from '@webgis/geometry/nextsteps';
import { api, ApiFailure, errorText } from '../api';
import { aoiActions } from '../aoi/aoiActions';
import { useStore, type OpenAoi } from '../state/store';

export interface NextStepsView {
  aoiId: string;
  variationId: string;
  basedOn: number;
  notes: string;
  steps: NextStep[];
  saved: { notes: string; steps: NextStep[] };
  dirty: boolean;
  saving: boolean;
  message: string | null;
  undoCount: number;
}

export const useNextSteps = create<{ view: NextStepsView | null }>(() => ({ view: null }));
const set = (view: NextStepsView | null): void => useNextSteps.setState({ view });
const get = (): NextStepsView | null => useNextSteps.getState().view;
const patch = (p: Partial<NextStepsView>): void => {
  const v = get();
  if (v) set({ ...v, ...p });
};

const SAVE_DELAY_MS = 1500;

/** A new step id ("ns-" and 12 hex digits). */
function newStepId(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return `ns-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<void> | null = null;
let undo: { notes: string; steps: NextStep[] }[] = [];

const same = (a: { notes: string; steps: NextStep[] }, b: { notes: string; steps: NextStep[] }): boolean =>
  a.notes === b.notes && JSON.stringify(a.steps.map(({ by: _b, at: _a, ...s }) => s)) === JSON.stringify(b.steps.map(({ by: _b, at: _a, ...s }) => s));

function fromVersion(open: OpenAoi): NextStepsView | null {
  const v = open.version as unknown as { version: number; notes?: unknown; nextSteps?: unknown } | null;
  if (!v || !open.variationId) return null;
  const notes = normaliseNotes(v.notes);
  const steps = normaliseNextSteps(v.nextSteps);
  return { aoiId: open.id, variationId: open.variationId, basedOn: v.version, notes, steps, saved: { notes, steps }, dirty: false, saving: false, message: null, undoCount: 0 };
}

function follow(open: OpenAoi | null): void {
  const v = get();
  const leaving = v && (open?.id !== v.aoiId || open?.variationId !== v.variationId);
  if (leaving && v.dirty) void save(v);
  if (leaving) undo = [];
  if (!open?.version) {
    if (leaving || !open) set(null);
    return;
  }
  const version = open.version as unknown as { version: number; notes?: unknown; nextSteps?: unknown };
  if (v && !leaving) {
    if (version.version === v.basedOn) return;
    const incoming = { notes: normaliseNotes(version.notes), steps: normaliseNextSteps(version.nextSteps) };
    // Saved by another section with the same notes and steps: keep working on top of it.
    if (same(incoming, v.saved)) {
      patch({ basedOn: version.version, saved: incoming });
      return;
    }
  }
  set(fromVersion(open));
}

useStore.subscribe((s, prev) => {
  if (s.openAoi !== prev.openAoi) follow(s.openAoi);
});

async function save(view: NextStepsView | null = get()): Promise<void> {
  clearTimeout(timer);
  if (inFlight) {
    await inFlight;
    return save(get()?.aoiId === view?.aoiId ? get() : view);
  }
  if (!view || !view.dirty) return;
  const sent = { notes: view.notes, steps: view.steps };
  const isCurrent = (): boolean => get()?.aoiId === view.aoiId && get()?.variationId === view.variationId;
  if (isCurrent()) patch({ saving: true });
  inFlight = (async () => {
    try {
      const res = await api<{ version: number; savedAt: string; savedBy: string; label: string; notes: string; nextSteps: NextStep[] }>(
        `/api/aois/${view.aoiId}/variations/${view.variationId}/next-steps`,
        { method: 'POST', body: { basedOn: view.basedOn, notes: sent.notes, nextSteps: sent.steps.map(({ by: _b, at: _a, ...s }) => s) } },
      );
      if (!isCurrent()) return;
      const now = get()!;
      const unchanged = now.notes === sent.notes && now.steps === sent.steps;
      const saved = { notes: res.notes, steps: normaliseNextSteps(res.nextSteps) };
      patch({ basedOn: res.version, saved, ...(unchanged ? { steps: saved.steps } : {}), dirty: !unchanged, saving: false, message: null });
      useStore.setState((s) =>
        s.openAoi?.id === view.aoiId && s.openAoi.version
          ? { openAoi: { ...s.openAoi, version: { ...s.openAoi.version, version: res.version, savedAt: res.savedAt, savedBy: res.savedBy, label: res.label, notes: res.notes, nextSteps: res.nextSteps } as never } }
          : {},
      );
      if (!unchanged) schedule();
    } catch (error) {
      if (!isCurrent()) return;
      const stale = error instanceof ApiFailure && error.status === 409;
      const now = get()!;
      undo = [];
      patch({
        notes: now.saved.notes,
        steps: now.saved.steps,
        saving: false,
        dirty: false,
        undoCount: 0,
        message: stale ? 'Someone else saved this AOI meanwhile, so your latest next steps were undone. The AOI has been reloaded; please make them again.' : `Your latest change could not be saved, so it was undone: ${errorText(error)}`,
      });
      if (stale) await aoiActions.refresh(view.aoiId);
    }
  })();
  try {
    await inFlight;
  } finally {
    inFlight = null;
  }
}

function schedule(): void {
  clearTimeout(timer);
  timer = setTimeout(() => void save(), SAVE_DELAY_MS);
}

function change(p: Partial<Pick<NextStepsView, 'notes' | 'steps'>>, remember = true): void {
  const v = get();
  if (!v) return;
  if (remember) {
    undo.push({ notes: v.notes, steps: v.steps });
    if (undo.length > 200) undo.shift();
    noteChange('nextsteps', p.steps ? 'Next steps: the checklist' : 'Next steps: the notes');
  }
  patch({ ...p, dirty: true, message: null, undoCount: undo.length });
  schedule();
}

/** Typing in the notes box: one Undo step per pause, not per key. */
let notesTyping: ReturnType<typeof setTimeout> | undefined;

export const nextStepsActions = {
  setNotes(notes: string): void {
    const v = get();
    if (!v) return;
    const first = notesTyping === undefined;
    clearTimeout(notesTyping);
    notesTyping = setTimeout(() => (notesTyping = undefined), 1200);
    change({ notes }, first);
  },
  add(text: string): void {
    const v = get();
    const t = text.replace(/\s+/g, ' ').trim();
    if (!v || !t) return;
    const open = v.steps.filter((s) => !s.done);
    const done = v.steps.filter((s) => s.done);
    change({ steps: [...open, { id: newStepId(), text: t.slice(0, 300), detail: '', done: false }, ...done] });
  },
  edit(id: string, p: Partial<Pick<NextStep, 'text' | 'detail' | 'done'>>): void {
    const v = get();
    if (!v) return;
    change({ steps: v.steps.map((s) => (s.id === id ? { ...s, ...p, text: (p.text ?? s.text).slice(0, 300) || s.text } : s)) });
  },
  remove(id: string): void {
    const v = get();
    if (v) change({ steps: v.steps.filter((s) => s.id !== id) });
  },
  /** Drag to reorder: `id` goes before `before` (null: to the end of its list). */
  move(id: string, before: string | null): void {
    const v = get();
    if (!v || id === before) return;
    const moving = v.steps.find((s) => s.id === id);
    if (!moving) return;
    const rest = v.steps.filter((s) => s.id !== id);
    const at = before ? rest.findIndex((s) => s.id === before) : rest.length;
    rest.splice(at < 0 ? rest.length : at, 0, moving);
    change({ steps: rest });
  },
  undo(): void {
    const v = get();
    const last = undo.pop();
    if (!v || !last) return;
    patch({ notes: last.notes, steps: last.steps, dirty: true, undoCount: undo.length });
    schedule();
  },
  dismiss(): void {
    patch({ message: null });
  },
  flush: (): Promise<void> => save(),
};

/** For tests. */
export function resetNextSteps(): void {
  clearTimeout(timer);
  undo = [];
  set(null);
}

registerUndo('nextsteps', {
  count: () => undo.length,
  undo: () => nextStepsActions.undo(),
  capture: () => {
    const v = get();
    return v && { aoiId: v.aoiId, variationId: v.variationId, notes: v.notes, steps: v.steps };
  },
  restore: (s) => {
    const v = get();
    const r = s as { aoiId: string; variationId: string; notes: string; steps: NextStep[] } | null;
    if (v && r && r.aoiId === v.aoiId && r.variationId === v.variationId) change({ notes: r.notes, steps: r.steps });
  },
});
