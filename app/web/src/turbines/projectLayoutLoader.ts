// Keeps `turbines.project` right for the open AOI: its link to a real ACCIONA project, the project's turbines from this
// computer's RenewMap file, and whether that layout is the one on screen. A linked AOI opens on the ACCIONA layout;
// picking one of the AOI's own layouts is remembered for the session only. Nothing is ever saved from here.
// Imported for its effect by turbineActions.
import { projectFor, projectLayout, type AccionaProject, type ProjectLayout } from '@webgis/geometry/accionaProjects';
import type { TurbineModel } from '@webgis/geometry/turbines';
import { loadAcciona, openProjectLink, useAcciona } from '../aoi/accionaProjects';
import { useStore } from '../state/store';
import type { ProjectView } from './shownLayout';

type State = ReturnType<typeof useStore.getState>;

/** AOIs (id|project) where the user picked one of the AOI's own layouts this session. */
const ownPicked = new Set<string>();

let memo: { project: AccionaProject; boundary: unknown; model: string; layout: ProjectLayout | null } | null = null;
function layoutFor(project: AccionaProject, boundary: Parameters<typeof projectLayout>[1], model: TurbineModel): ProjectLayout | null {
  // The AOI's own machine only fills what RenewMap lacks.
  const key = JSON.stringify([model.ratingMw, model.rotorM, model.hubM, model.minM]);
  if (memo?.project !== project || memo.boundary !== boundary || memo.model !== key) memo = { project, boundary, model: key, layout: projectLayout(project, boundary, model) };
  return memo.layout;
}

/** What the open AOI's project is now; null without a link. */
function projectNow(s: State): ProjectView | null {
  const tv = s.turbines;
  const link = tv && s.openAoi?.id === tv.aoiId ? openProjectLink(s) : null;
  if (!tv || !link) return null;
  const key = `${tv.aoiId}|${link.id}`;
  const file = useAcciona.getState().file;
  const base: ProjectView = { key, status: 'loading', name: link.name, shown: false, project: null, date: file?.date ?? null, layout: null };
  if (!file) return base;
  if (!file.available) return { ...base, status: 'missing' };
  const project = projectFor(file, link);
  if (!project) return { ...base, status: 'gone' };
  const layout = layoutFor(project, s.openAoi?.version?.derived?.boundary ?? null, tv.settings.turbine);
  return { ...base, name: project.name, project, layout, status: layout ? 'ready' : 'none', shown: !!layout && !ownPicked.has(key) };
}

const same = (a: ProjectView | undefined, b: ProjectView | null): boolean =>
  (!a && !b) || (!!a && !!b && a.key === b.key && a.status === b.status && a.shown === b.shown && a.name === b.name && a.layout === b.layout && a.project === b.project && a.date === b.date);

export function syncProject(s: State = useStore.getState()): void {
  const tv = s.turbines;
  if (!tv) return;
  const next = projectNow(s);
  if (next?.status === 'loading') void loadAcciona();
  if (same(tv.project, next)) return;
  const { project: _old, ...rest } = tv;
  useStore.setState({ turbines: next ? { ...rest, project: next } : rest });
}

/** "ACCIONA layout (RenewMap)", or the AOI's own layouts, on screen. */
export function showProjectLayout(on: boolean): void {
  const key = useStore.getState().turbines?.project?.key;
  if (!key) return;
  if (on) ownPicked.delete(key);
  else ownPicked.add(key);
  syncProject();
}

/** For tests. */
export const resetProjectLayout = (): void => {
  ownPicked.clear();
  memo = null;
};

useStore.subscribe((s, prev) => {
  if (s.turbines !== prev.turbines || s.openAoi !== prev.openAoi || s.aois !== prev.aois) syncProject(s);
});
useAcciona.subscribe(() => syncProject());
