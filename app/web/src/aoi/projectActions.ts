// Linking an AOI to the real ACCIONA project it is (owner, 10 Dec 2026), or unlinking it: saved at once, recorded on the
// server with who and when (projectChanges), shown in the version history, and one step on the AOI's Undo / Redo, like a
// type change (aoi/typeActions.ts). Only the link is saved; status and turbines stay in the RenewMap file.
import { create } from 'zustand';
import { linkOf, type AccionaProject, type ProjectLink } from '@webgis/geometry/accionaProjects';
import { api, errorText } from '../api';
import { actions, useStore } from '../state/store';
import { noteChange, registerUndo } from '../state/undo';
import { openProjectLink } from './accionaProjects';
import { aoiActions } from './aoiActions';

type Link = Pick<ProjectLink, 'source' | 'id' | 'name' | 'company'> | null;
const useProjectUndo = create<{ steps: { aoiId: string; before: Link }[] }>(() => ({ steps: [] }));

const openId = (): string | null => useStore.getState().openAoi?.id ?? null;
const current = (): Link => openProjectLink(useStore.getState());
const bare = (l: Link): Link => l && { source: l.source, id: l.id, name: l.name, company: l.company };

async function send(id: string, project: Link): Promise<boolean> {
  try {
    await api(`/api/aois/${id}`, { method: 'PATCH', body: { project: bare(project) } });
    await aoiActions.refresh(id);
    if (useStore.getState().allAois) void aoiActions.loadAllAois();
    return true;
  } catch (error) {
    actions.setNotice(errorText(error));
    return false;
  }
}

async function change(to: Link): Promise<void> {
  const id = openId();
  if (!id) return;
  const before = bare(current());
  if ((before?.id ?? null) === (to?.id ?? null)) return;
  if (await send(id, to)) {
    useProjectUndo.setState((s) => ({ steps: [...s.steps.filter((x) => x.aoiId === id), { aoiId: id, before }].slice(-50) }));
    noteChange('aoi-project', to ? `ACCIONA project: ${to.name}` : 'ACCIONA project: none');
  }
}

export const projectActions = {
  link: (project: Pick<AccionaProject, 'id' | 'name'>): Promise<void> => change(linkOf(project)),
  unlink: (): Promise<void> => change(null),
};

registerUndo('aoi-project', {
  count: () => useProjectUndo.getState().steps.filter((x) => x.aoiId === openId()).length,
  undo: () => {
    const id = openId();
    const steps = useProjectUndo.getState().steps;
    const last = steps.at(-1);
    if (!id || !last || last.aoiId !== id) return;
    useProjectUndo.setState({ steps: steps.slice(0, -1) });
    void send(id, last.before);
  },
  capture: () => ({ aoiId: openId(), project: bare(current()) }),
  restore: (snap) => {
    const r = snap as { aoiId: string | null; project: Link };
    if (r.aoiId && r.aoiId === openId()) void change(r.project);
  },
});
