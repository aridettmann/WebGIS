// The AOIs list's groups (owner, 10 Dec 2026: "groups that are all hidden under drop downs by default"): which are open,
// and which AOI was opened last, so coming back to the list shows it. Kept in this tab's session storage: it outlives the
// page reload that opening another state's AOI needs, and a fresh start has every group closed.
import { create } from 'zustand';
import { useStore } from '../state/store';

export const OPEN_GROUPS_KEY = 'webgis.aois.openGroups.v1';

export interface GroupsState {
  /** The groups the user left open. */
  open: string[];
  /**
   * While a filter chosen in this session is on, every group with a match is open except these; null otherwise.
   * `open` is left alone meanwhile, so clearing the filter puts the list back as it was.
   */
  closedInFilter: string[] | null;
  /** The AOI opened since the list last showed: its group opens and its row is scrolled to. */
  lastOpened: string | null;
}

const session = (): Storage | null => {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
};
const strings = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null);

export function readGroups(text: string | null | undefined): Pick<GroupsState, 'open' | 'closedInFilter'> {
  try {
    const v = JSON.parse(text ?? '') as Partial<GroupsState> | null;
    return { open: strings(v?.open) ?? [], closedInFilter: strings(v?.closedInFilter) };
  } catch {
    return { open: [], closedInFilter: null };
  }
}

const saved = (): string | null => {
  try {
    return session()?.getItem(OPEN_GROUPS_KEY) ?? null;
  } catch {
    return null;
  }
};

export const useGroups = create<GroupsState>(() => ({ ...readGroups(saved()), lastOpened: null }));

useGroups.subscribe(({ open, closedInFilter }, prev) => {
  if (open === prev.open && closedInFilter === prev.closedInFilter) return;
  try {
    session()?.setItem(OPEN_GROUPS_KEY, JSON.stringify({ open, closedInFilter }));
  } catch {
    // storage blocked: the choice lasts until the page closes
  }
});

// Every way into an AOI (the list, the map, a link, Create AOI, an imported file) goes through the store's openAoi.
useStore.subscribe((s, prev) => {
  if (s.openAoi && s.openAoi.id !== prev.openAoi?.id) useGroups.setState({ lastOpened: s.openAoi.id });
});

const without = (list: readonly string[], id: string): string[] => list.filter((x) => x !== id);

/** Whether a group is open; `filtered` = an Owner or Type filter is on. */
export const isGroupOpen = (s: GroupsState, id: string, filtered: boolean): boolean =>
  filtered && s.closedInFilter ? !s.closedInFilter.includes(id) : s.open.includes(id);

export const groupActions = {
  toggle(id: string, filtered: boolean): void {
    const s = useGroups.getState();
    const open = isGroupOpen(s, id, filtered);
    if (filtered && s.closedInFilter) useGroups.setState({ closedInFilter: open ? [...s.closedInFilter, id] : without(s.closedInFilter, id) });
    else useGroups.setState({ open: open ? without(s.open, id) : [...s.open, id] });
  },
  /** Opens the group of the AOI just opened or created; it stays open once a filter is cleared too. */
  show(id: string): void {
    const s = useGroups.getState();
    useGroups.setState({ open: [...without(s.open, id), id], closedInFilter: s.closedInFilter && without(s.closedInFilter, id) });
  },
  /** The user chose a filter: the groups with matches open; with none left on, the list is as it was. */
  filterChanged: (filtered: boolean): void => useGroups.setState({ closedInFilter: filtered ? [] : null }),
  seen: (): void => useGroups.setState({ lastOpened: null }),
};
