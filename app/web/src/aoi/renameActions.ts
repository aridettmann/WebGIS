// Renaming an AOI or one of its variations (owner, 10 Dec 2026): saved at once and, for the open AOI, one step on its
// Undo / Redo, like an owner or type change (aoi/typeActions.ts). An AOI renamed from a list while it is not open has
// no Undo to go on; rename it again instead.
import { create } from 'zustand';
import { useStore } from '../state/store';
import { noteChange, registerUndo } from '../state/undo';
import { aoiActions } from './aoiActions';

/** What was renamed: the AOI (`variationId` null) or one variation of it. */
interface Target {
  aoiId: string;
  variationId: string | null;
}

const useRenameUndo = create<{ steps: (Target & { before: string })[] }>(() => ({ steps: [] }));

const openId = (): string | null => useStore.getState().openAoi?.id ?? null;

function nameNow({ aoiId, variationId }: Target): string | null {
  const s = useStore.getState();
  const aoi = (s.openAoi?.id === aoiId ? s.openAoi.detail : null) ?? s.aois?.find((a) => a.id === aoiId);
  if (!aoi) return null;
  return variationId === null ? aoi.name : (aoi.variations.find((v) => v.id === variationId)?.name ?? null);
}

const send = (t: Target, name: string): Promise<boolean> => (t.variationId === null ? aoiActions.rename(t.aoiId, name) : aoiActions.renameVariation(t.aoiId, t.variationId, name));

async function change(t: Target, to: string): Promise<boolean> {
  const before = nameNow(t);
  const name = to.trim();
  if (name === before) return true;
  if (!(await send(t, name))) return false;
  if (before !== null && openId() === t.aoiId) {
    useRenameUndo.setState((s) => ({ steps: [...s.steps.filter((x) => x.aoiId === t.aoiId), { ...t, before }].slice(-50) }));
    noteChange('rename', `Rename to ${name}`);
  }
  return true;
}

/** Both answer false when the save was refused (a notice says why); nothing changes then. */
export const renameActions = {
  aoi: (aoiId: string, name: string): Promise<boolean> => change({ aoiId, variationId: null }, name),
  variation: (aoiId: string, variationId: string, name: string): Promise<boolean> => change({ aoiId, variationId }, name),
};

registerUndo('rename', {
  count: () => useRenameUndo.getState().steps.filter((x) => x.aoiId === openId()).length,
  undo: () => {
    const steps = useRenameUndo.getState().steps;
    const last = steps.at(-1);
    if (!last || last.aoiId !== openId()) return;
    useRenameUndo.setState({ steps: steps.slice(0, -1) });
    void send(last, last.before);
  },
  // Taken just before an undo: the name that undo is about to take back.
  capture: () => {
    const last = useRenameUndo.getState().steps.at(-1);
    return last ? { aoiId: last.aoiId, variationId: last.variationId, name: nameNow(last) } : null;
  },
  restore: (snap) => {
    const r = snap as (Target & { name: string | null }) | null;
    if (r?.name && r.aoiId === openId()) void change(r, r.name);
  },
});
