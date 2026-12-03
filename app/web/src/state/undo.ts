// One undo for the open AOI (owner, 22 Nov 2026: "any change that we have can be reversed"). Each kind of change keeps
// its own step list (dwellings, wetlands, turbines and settings, wind, grid, next steps, species picks, slides,
// landowner research); every new step is also noted here in the order the changes were made, so Ctrl+Z (or the
// header's Undo) takes back the most recent change whatever section it was in, and Ctrl+Shift+Z / Ctrl+Y (or Redo)
// puts it back. A new change clears Redo. Taking back a saved change saves a new version with the earlier content
// (history is never rewritten). Never while typing in a box (the box's own undo wins).
import { create } from 'zustand';

export interface UndoSource {
  /** Steps it can take back now. */
  count(): number;
  undo(): void;
  /** What it holds now (taken just before an undo, so Redo can put it back). */
  capture?(): unknown;
  /** Puts back what capture() returned, as a new change (it records its own undo step through noteChange). */
  restore?(snapshot: unknown): void;
}

interface Step {
  source: string;
  label: string;
}
interface UndoState {
  /** Most recent last: which source took a step, and words for it. */
  steps: Step[];
  /** What Undo took back, most recent last (cleared by a new change). */
  redo: (Step & { snapshot: unknown })[];
}
export const useUndo = create<UndoState>(() => ({ steps: [], redo: [] }));

const sources = new Map<string, UndoSource>();
/** While a redo runs: the words its re-recorded step keeps. */
let redoing: string | null = null;
/** While an undo runs: changes it causes are not new steps. */
let undoing = false;

export function registerUndo(name: string, source: UndoSource): void {
  sources.set(name, source);
}

/** A change that can be taken back was made (call where the source records its own step). */
export function noteChange(source: string, label: string): void {
  if (undoing) return;
  const step = { source, label: redoing ?? label };
  useUndo.setState((s) => ({ steps: [...s.steps, step].slice(-300), redo: redoing ? s.redo : [] }));
}

/**
 * The steps that can still be taken back. Every source notes each step it records and takes back its newest, so a
 * source's newest `count()` notes are its live ones; notes beyond that (dropped after a refused save, or the oldest
 * past a section's limit) are skipped without changing the order of the rest.
 */
function live(): Step[] {
  const steps = useUndo.getState().steps;
  const left = new Map([...sources].map(([k, v]) => [k, v.count()]));
  const out: Step[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i]!;
    const n = left.get(s.source) ?? 0;
    if (n <= 0) continue;
    left.set(s.source, n - 1);
    out.unshift(s);
  }
  return out;
}

/** Words for the header ("Turbines: moved a turbine"), or null when there is nothing to take back. */
export function nextUndo(): string | null {
  return live().at(-1)?.label ?? null;
}

/** Words for the header's Redo, or null. */
export function nextRedo(): string | null {
  return useUndo.getState().redo.at(-1)?.label ?? null;
}

export function undoLast(): boolean {
  const last = live().at(-1);
  if (!last) return false;
  const src = sources.get(last.source)!;
  const before = src.count();
  const snapshot = src.capture?.();
  undoing = true;
  try {
    src.undo();
  } finally {
    undoing = false;
  }
  const { steps, redo } = useUndo.getState();
  if (src.count() < before) {
    const i = steps.lastIndexOf(last);
    useUndo.setState({ steps: [...steps.slice(0, i), ...steps.slice(i + 1)], redo: src.restore ? [...redo, { ...last, snapshot }] : redo });
  } else {
    // The section could not take it back (it changed underneath, e.g. another variation): its notes drop cleanly,
    // the rest keep their order.
    useUndo.setState({ steps: steps.filter((s) => s.source !== last.source) });
  }
  return true;
}

export function redoLast(): boolean {
  const r = useUndo.getState().redo.at(-1);
  if (!r) return false;
  useUndo.setState((s) => ({ redo: s.redo.slice(0, -1) }));
  redoing = r.label;
  try {
    sources.get(r.source)?.restore?.(r.snapshot);
  } finally {
    redoing = null;
  }
  return true;
}

/** Leaving an AOI starts a fresh history. */
export const clearUndo = (): void => useUndo.setState({ steps: [], redo: [] });

type KeyLike = { key: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean };

/** Whether a key press is Ctrl+Z / Cmd+Z (not Shift, not Alt). */
export const isUndoKey = (e: KeyLike): boolean => (!!e.ctrlKey || !!e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z';

/** Ctrl+Shift+Z / Cmd+Shift+Z, or Ctrl+Y. */
export const isRedoKey = (e: KeyLike): boolean =>
  (!!e.ctrlKey || !!e.metaKey) && !e.altKey && ((!!e.shiftKey && e.key.toLowerCase() === 'z') || (!e.shiftKey && e.key.toLowerCase() === 'y'));
