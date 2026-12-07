// Changing an AOI's owner (owner, 7 Dec 2026): saved at once, recorded on the server with who and when, and one step
// on the AOI's Undo / Redo like any other change (state/undo.ts). Undo sends the previous owner back (a new recorded
// change; nothing is rewritten).
import { create } from 'zustand';
import { useStore } from '../state/store';
import { noteChange, registerUndo } from '../state/undo';
import { aoiActions } from './aoiActions';
import type { AoiOwner } from './types';

/** An owner to send: a chosen person, or null for "back to the creator". */
export type OwnerSnap = { name: string; login: string | null } | null;

/** What to send to put an owner back as it was. */
export const snapOf = (owner: AoiOwner | undefined): OwnerSnap => (owner?.set && owner.name ? { name: owner.name, login: owner.login } : null);

const useOwnerUndo = create<{ steps: { aoiId: string; before: OwnerSnap }[] }>(() => ({ steps: [] }));

const openId = (): string | null => useStore.getState().openAoi?.id ?? null;
const currentOwner = (): AoiOwner | undefined => {
  const s = useStore.getState();
  return s.openAoi?.detail?.owner ?? s.aois?.find((a) => a.id === s.openAoi?.id)?.owner;
};

export const ownerWords = (to: OwnerSnap, creator?: string | null): string => `Owner: ${to?.name ?? creator ?? 'the creator'}`;

export const ownerActions = {
  /** Sets the open AOI's owner and records one undo step. */
  async change(to: OwnerSnap): Promise<void> {
    const id = openId();
    if (!id) return;
    const before = snapOf(currentOwner());
    if (await aoiActions.setOwner(id, to)) {
      useOwnerUndo.setState((s) => ({ steps: [...s.steps.filter((x) => x.aoiId === id), { aoiId: id, before }].slice(-50) }));
      noteChange('owner', ownerWords(to));
    }
  },
};

registerUndo('owner', {
  count: () => useOwnerUndo.getState().steps.filter((x) => x.aoiId === openId()).length,
  undo: () => {
    const id = openId();
    const steps = useOwnerUndo.getState().steps;
    const last = steps.at(-1);
    if (!id || !last || last.aoiId !== id) return;
    useOwnerUndo.setState({ steps: steps.slice(0, -1) });
    void aoiActions.setOwner(id, last.before);
  },
  capture: () => ({ aoiId: openId(), owner: snapOf(currentOwner()) }),
  restore: (snap) => {
    const r = snap as { aoiId: string | null; owner: OwnerSnap };
    if (r.aoiId && r.aoiId === openId()) void ownerActions.change(r.owner);
  },
});
