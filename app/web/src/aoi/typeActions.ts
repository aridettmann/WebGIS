// Changing an AOI's type (owner, 7 Dec 2026): saved at once, recorded on the server with who and when (typeChanges),
// shown in the version history, and one step on the AOI's Undo / Redo, like an owner change (aoi/ownerActions.ts).
import { create } from 'zustand';
import { aoiTypeLabel, readAoiType, sameAoiType, type AoiType } from '@webgis/geometry/aoiType';
import { api, errorText } from '../api';
import { actions, useStore } from '../state/store';
import { noteChange, registerUndo } from '../state/undo';
import { aoiActions } from './aoiActions';

const useTypeUndo = create<{ steps: { aoiId: string; before: AoiType }[] }>(() => ({ steps: [] }));

const openId = (): string | null => useStore.getState().openAoi?.id ?? null;
const currentType = (): AoiType => {
  const s = useStore.getState();
  return readAoiType(s.openAoi?.detail?.type ?? s.aois?.find((a) => a.id === s.openAoi?.id)?.type);
};

export const typeWords = (t: AoiType): string => `Type: ${aoiTypeLabel(t)}`;

async function send(id: string, type: AoiType): Promise<boolean> {
  try {
    await api(`/api/aois/${id}`, { method: 'PATCH', body: { type } });
    await aoiActions.refresh(id);
    if (useStore.getState().allAois) void aoiActions.loadAllAois();
    return true;
  } catch (error) {
    actions.setNotice(errorText(error));
    return false;
  }
}

export const typeActions = {
  /** Sets the open AOI's type and records one undo step. */
  async change(to: AoiType): Promise<void> {
    const id = openId();
    if (!id) return;
    const before = currentType();
    if (sameAoiType(before, to)) return;
    if (await send(id, to)) {
      useTypeUndo.setState((s) => ({ steps: [...s.steps.filter((x) => x.aoiId === id), { aoiId: id, before }].slice(-50) }));
      noteChange('aoi-type', typeWords(to));
    }
  },
};

registerUndo('aoi-type', {
  count: () => useTypeUndo.getState().steps.filter((x) => x.aoiId === openId()).length,
  undo: () => {
    const id = openId();
    const steps = useTypeUndo.getState().steps;
    const last = steps.at(-1);
    if (!id || !last || last.aoiId !== id) return;
    useTypeUndo.setState({ steps: steps.slice(0, -1) });
    void send(id, last.before);
  },
  capture: () => ({ aoiId: openId(), type: currentType() }),
  restore: (snap) => {
    const r = snap as { aoiId: string | null; type: AoiType };
    if (r.aoiId && r.aoiId === openId()) void typeActions.change(r.type);
  },
});
