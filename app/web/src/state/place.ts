// Where the user was (owner, 22 Nov 2026: "if I reload the page, make sure I stay on the page that I was on"): the open
// AOI and variation, the section tiles that are on and the one in front, and whether the panel shows All AOIs or
// Layers, kept in this browser. The map position and background are already kept with the view. A link in the address
// bar (#aoi=…) always wins; an AOI that no longer exists falls back to the home map without an error. An unfinished
// layout edit is never restored: the AOI comes back with a plain line that the edit was not kept.
import type { AoiSection } from '../dwellings/dwellingState';
import { useStore, type Tab } from './store';
import { stateKey } from './states';

/** Victoria's key; another state's place is kept under `webgis.place.<state>` (state/states.ts). */
export const PLACE_KEY = 'webgis.place';

export interface Place {
  aoiId: string | null;
  variationId: string | null;
  sections: AoiSection[];
  focus: AoiSection | null;
  tab: Tab;
  /** A layout edit was in progress (it is not restored). */
  editing: boolean;
}

export function readPlace(store: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): Place | null {
  try {
    const raw = store?.getItem(stateKey(PLACE_KEY));
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<Place>;
    if (typeof p !== 'object' || p === null) return null;
    return {
      aoiId: typeof p.aoiId === 'string' ? p.aoiId : null,
      variationId: typeof p.variationId === 'string' ? p.variationId : null,
      sections: Array.isArray(p.sections) ? (p.sections.filter((x) => typeof x === 'string') as AoiSection[]) : [],
      focus: typeof p.focus === 'string' ? (p.focus as AoiSection) : null,
      tab: p.tab === 'aois' ? 'aois' : 'layers',
      editing: p.editing === true,
    };
  } catch {
    return null;
  }
}

/**
 * What to do on start: follow the link in the address bar, restore the stored place (only when its AOI still exists),
 * or stay on the home map.
 */
export function startPlace(hash: string, stored: Place | null, aoiIds: readonly string[]): { kind: 'link' } | { kind: 'place'; place: Place } | { kind: 'home'; tab: Tab } {
  if (/[#&]aoi=/.test(hash) || hash.startsWith('aoi=')) return { kind: 'link' };
  if (!stored) return { kind: 'home', tab: 'layers' };
  if (stored.aoiId && aoiIds.includes(stored.aoiId)) return { kind: 'place', place: stored };
  return { kind: 'home', tab: stored.aoiId ? 'layers' : stored.tab };
}

let restoring = true;

/** Keeps the place up to date (after the start has been dealt with). */
export function watchPlace(store: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): () => void {
  return useStore.subscribe((s, prev) => {
    if (restoring) return;
    if (s.openAoi === prev.openAoi && s.tab === prev.tab && s.editor === prev.editor) return;
    const place: Place = {
      aoiId: s.openAoi?.id ?? null,
      variationId: s.openAoi?.variationId ?? null,
      sections: s.openAoi?.sections ?? [],
      focus: s.openAoi?.focus ?? null,
      tab: s.tab,
      editing: !!s.editor,
    };
    try {
      store?.setItem(stateKey(PLACE_KEY), JSON.stringify(place));
    } catch {
      // storage blocked or full: the place is simply not remembered
    }
  });
}

/** Called once the start is dealt with (from then on changes are remembered). */
export const placeRestored = (): void => {
  restoring = false;
};
