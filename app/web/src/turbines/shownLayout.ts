// Which turbines the screens show for the open AOI. Usually the variation's own layout. For an AOI linked to a real
// ACCIONA project (owner, 10 Dec 2026) it is the project's RenewMap layout: read-only, worked out from this computer's
// RenewMap file, never copied into the AOI and never saved. `shownView` gives every reader (map, 3D, legend, slides,
// Topography, next steps, land) the same answer; the working copy itself (`turbines`, `settings`, `layouts`) is left
// alone, so nothing here can be saved, refilled or lost. Pure. Preliminary prospecting information only.
import { otherProjects } from '@webgis/geometry/existingTurbines';
import type { AccionaProject, ProjectLayout } from '@webgis/geometry/accionaProjects';
import type { TurbineProblem, TurbineSettings } from '@webgis/geometry/turbines';
import type { ExistingTurbines } from './existingTurbines';
import type { TurbineView } from './turbineState';

/** The ACCIONA project of the open AOI, as the Turbines section needs it (projectLayoutLoader.ts). */
export interface ProjectView {
  /** AOI and project this is for. */
  key: string;
  /**
   * loading: the RenewMap file is being read; missing: not on this computer; gone: the file does not have this
   * project; none: the project has no turbine positions (a solar farm, a battery); ready: `layout` holds them.
   */
  status: 'loading' | 'missing' | 'gone' | 'none' | 'ready';
  /** As stored in the link (the project's own name once it is known). */
  name: string;
  /** The ACCIONA layout is the one on screen (else one of the AOI's own layouts). */
  shown: boolean;
  project: AccionaProject | null;
  /** The day of the RenewMap file. */
  date: string | null;
  layout: ProjectLayout | null;
}

/** The project layout on screen, or null when the AOI's own layout is. */
export const accionaShown = (tv: Pick<TurbineView, 'project'> | null | undefined): (ProjectView & { layout: ProjectLayout; project: AccionaProject }) | null =>
  tv?.project?.shown && tv.project.layout && tv.project.project ? (tv.project as ProjectView & { layout: ProjectLayout; project: AccionaProject }) : null;

const NO_PROBLEMS: TurbineProblem[] = [];
const views = new WeakMap<TurbineView, TurbineView>();
const settingsFor = new WeakMap<TurbineSettings, { layout: ProjectLayout; value: TurbineSettings }>();
const existingFor = new WeakMap<ExistingTurbines, { id: string; value: ExistingTurbines }>();

/**
 * The working copy as shown: itself, or with the ACCIONA layout's turbines and machine, no problems (a real wind farm is
 * not checked against prospecting setbacks), and its own turbines taken off the neighbours' list. The parts keep their
 * identity while nothing changed, so the map redraws only what did.
 */
export function shownView(tv: TurbineView): TurbineView;
export function shownView(tv: TurbineView | null | undefined): TurbineView | null;
export function shownView(tv: TurbineView | null | undefined): TurbineView | null {
  const real = accionaShown(tv);
  if (!tv || !real) return tv ?? null;
  const made = views.get(tv);
  if (made) return made;
  let s = settingsFor.get(tv.settings);
  if (s?.layout !== real.layout) {
    s = { layout: real.layout, value: { ...tv.settings, turbine: real.layout.model } };
    settingsFor.set(tv.settings, s);
  }
  let existing = tv.existing;
  if (existing) {
    let e = existingFor.get(existing);
    if (e?.id !== real.project.id) {
      e = { id: real.project.id, value: { ...existing, list: otherProjects(existing.list, real.project.id) } };
      existingFor.set(existing, e);
    }
    existing = e.value;
  }
  const out: TurbineView = { ...tv, turbines: real.layout.turbines, settings: s.value, problems: NO_PROBLEMS, ...(existing ? { existing } : {}) };
  views.set(tv, out);
  return out;
}
