// Tick boxes in the category legends (owner, 23 Nov 2026: "select and deselect all the overlays"): each row, each
// heading ("Endangered", "Probable concern") and the whole layer can be shown or hidden. Everything is written into
// the layer's one hidden-categories list (the home layer list's ticks and saved views use the same list), as one
// update per click. Rows below a heading are written as prefixed entries: native vegetation communities "evc:<key>"
// (legend/communities.ts), bird and bat species "sp:<species>". Pure, so it can be tested.
import type { CategoryValue } from '../catalog/types';
import { HIDE, ONLY } from './communities';

/** A bird or bat species hidden on its own. */
export const SPECIES = 'sp:';

const isEntry = (v: CategoryValue): v is string => typeof v === 'string' && (v.startsWith(HIDE) || v.startsWith(ONLY) || v.startsWith(SPECIES));

/** Whether a row is shown: its heading is not hidden, and neither is the row. */
export function rowShown(hidden: readonly CategoryValue[], value: CategoryValue, groupValue?: CategoryValue): boolean {
  if (groupValue !== undefined && hidden.includes(groupValue)) return false;
  return !hidden.includes(value);
}

/**
 * One row ticked or unticked. `siblings` are the rows listed under the same heading: unticking under a heading that is
 * hidden as a whole cannot happen; ticking one there shows the heading again with only that row ticked.
 */
export function toggleRow(hidden: readonly CategoryValue[], value: CategoryValue, groupValue: CategoryValue | undefined, siblings: readonly CategoryValue[]): CategoryValue[] {
  if (groupValue !== undefined && hidden.includes(groupValue)) {
    const rest = hidden.filter((v) => v !== groupValue && !siblings.includes(v));
    return [...rest, ...siblings.filter((s) => s !== value)];
  }
  return hidden.includes(value) ? hidden.filter((v) => v !== value) : [...hidden, value];
}

/** A heading's "all" (on) or "none" (off): the heading's value, and its rows' own entries cleared. */
export function setGroup(hidden: readonly CategoryValue[], groupValue: CategoryValue, rows: readonly CategoryValue[], on: boolean): CategoryValue[] {
  const rest = hidden.filter((v) => v !== groupValue && !rows.includes(v));
  return on ? rest : [...rest, groupValue];
}

/** The layer's "all" (nothing hidden) or "none" (every category hidden; row entries cleared). */
export function setLayer(hidden: readonly CategoryValue[], values: readonly CategoryValue[], on: boolean): CategoryValue[] {
  return on ? hidden.filter((v) => !isEntry(v) && !values.includes(v)) : [...values];
}
