// Which dwellings the map and legend show right now: the editor's preview labels while editing a layout,
// otherwise the open AOI's working copy, as its section buttons and checkboxes say.
import type { EffectiveDwelling } from '@webgis/geometry/dwellings';
import { sectionsOf, type useStore } from '../state/store';
import { NO_DISPLAY, viewDisplay, type DwellingDisplay, type DwellingRow } from './dwellingState';

type State = ReturnType<typeof useStore.getState>;

const NO_ROWS: readonly DwellingRow[] = [];
const EDITOR_ROWS: Record<string, readonly DwellingRow[]> = {
  '11': NO_ROWS,
  '01': ['circles-inside'],
  '10': ['circles-nearby'],
  '00': ['circles-inside', 'circles-nearby'],
};

export function dwellingDisplay(s: State): DwellingDisplay {
  if (s.editor) {
    const hidden = EDITOR_ROWS[`${s.editor.showInternal ? 1 : 0}${s.editor.showExternal ? 1 : 0}`]!;
    return { points: s.editor.showDwellings, circles: true, hidden };
  }
  if (!s.openAoi || !s.dwellings) return NO_DISPLAY;
  return viewDisplay(sectionsOf(s.openAoi), s.dwellings.hidden);
}

/** One shared empty list, so store selectors stay stable. */
const NONE: readonly EffectiveDwelling[] = [];

export function dwellingData(s: State): readonly EffectiveDwelling[] {
  if (s.editor) return s.editor.dwellings ?? NONE;
  return s.openAoi && s.dwellings ? s.dwellings.effective : NONE;
}

/** Points selected by a box. */
export const dwellingSelection = (s: State): readonly string[] => (!s.editor && s.dwellings ? s.dwellings.selection : NO_KEYS);

/** The point with a ring: the one whose card is open. */
export const dwellingCurrent = (s: State): string | null => (s.editor || !s.dwellings ? null : s.dwellings.card);
const NO_KEYS: readonly string[] = [];
