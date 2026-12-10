// ACCIONA's own projects from this computer's RenewMap file (GET /api/acciona-projects), read once per session when an
// AOI or the AOIs list needs them, and the badge a linked AOI shows everywhere (owner, 10 Dec 2026: "clear to everyone
// that these are existing acciona developments"). The status always comes from this file, never from the AOI.
import { create } from 'zustand';
import { NO_ACCIONA_FILE, projectBadge, projectFor, readProjectLink, type AccionaFile, type ProjectLink, type ProjectTone } from '@webgis/geometry/accionaProjects';
import { api } from '../api';
import { useStore } from '../state/store';

/** `file` null until it has been read. */
export const useAcciona = create<{ file: AccionaFile | null }>(() => ({ file: null }));

let job: Promise<void> | null = null;
/** Replaceable in tests. */
export let fetchAcciona = (): Promise<AccionaFile> => api<AccionaFile>('/api/acciona-projects');
export function setAccionaFetch(f: typeof fetchAcciona): void {
  fetchAcciona = f;
  job = null;
  useAcciona.setState({ file: null });
}

/** Reads the file once; an older server or a failed read counts as "not on this computer". */
export function loadAcciona(): Promise<void> {
  job ??= fetchAcciona().then(
    (file) => useAcciona.setState({ file: Array.isArray(file?.projects) ? file : NO_ACCIONA_FILE }),
    () => useAcciona.setState({ file: NO_ACCIONA_FILE }),
  );
  return job;
}

export interface Badge {
  text: string;
  tone: ProjectTone;
  /** "Example Wind Farm (RenewMap)": the hover text. */
  name: string;
}

/** The badge of a link (null without one). While the file is still being read it only says "ACCIONA project". */
export function badgeOf(link: unknown, file: AccionaFile | null): Badge | null {
  const l = readProjectLink(link);
  if (!l) return null;
  const project = projectFor(file, l);
  return file ? { ...projectBadge(project), name: project?.name ?? l.name } : { text: 'ACCIONA project', tone: 'unknown', name: l.name };
}

type State = ReturnType<typeof useStore.getState>;
/** One link object per stored link: screens compare by identity, and a new object each time would redraw without end. */
const links = new WeakMap<object, ProjectLink | null>();
function linkFrom(raw: unknown): ProjectLink | null {
  if (!raw || typeof raw !== 'object') return null;
  if (!links.has(raw)) links.set(raw, readProjectLink(raw));
  return links.get(raw)!;
}
/** The open AOI's link: from its details once loaded, else from the list. */
export const openProjectLink = (s: State): ProjectLink | null =>
  s.openAoi ? linkFrom(s.openAoi.detail ? s.openAoi.detail.project : s.aois?.find((a) => a.id === s.openAoi!.id)?.project) : null;

/** The open AOI's badge now (slides, the map's popup). */
export const openBadge = (): Badge | null => badgeOf(openProjectLink(useStore.getState()), useAcciona.getState().file);

// Any AOI with a link needs the file: for the list's badges and the map.
useStore.subscribe((s, prev) => {
  if (job || (s.aois === prev.aois && s.allAois === prev.allAois && s.openAoi === prev.openAoi)) return;
  if (s.openAoi || [...(s.aois ?? []), ...(s.allAois ?? [])].some((a) => a.project)) void loadAcciona();
});
