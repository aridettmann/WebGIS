// The AOIs list grouped by state with an owner filter, and the owner choices (owner, 7 Dec 2026). Pure functions, no
// React, so they can be tested on their own. Server side: app/server/src/people.ts.
import { AOI_KINDS, hasKind, readAoiType, type AoiKind } from '@webgis/geometry/aoiType';
import type { AoiOwner, AoiSummary } from './types';

/** A person who has given their name (GET /api/people). */
export interface Person {
  login: string;
  name: string;
}

/** The owner filter: everyone, me, one name, or the AOIs nobody owns yet. */
export type OwnerFilter = { kind: 'everyone' } | { kind: 'me' } | { kind: 'name'; name: string } | { kind: 'none' };

export const OWNER_FILTER_KEY = 'webgis.aois.owner.v1';
export const NO_OWNER = 'No owner yet';

const same = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Words for an owner on a row. */
export const ownerText = (owner: AoiOwner | undefined): string => owner?.name ?? NO_OWNER;

/** Whether this owner is the person using this computer (by Windows login, or by the name they gave). */
export function isMine(owner: AoiOwner | undefined, me: { login: string | null; name: string | null }): boolean {
  if (!owner) return false;
  return same(owner.login, me.login) || same(owner.name, me.name);
}

export function matchesOwner(aoi: Pick<AoiSummary, 'owner'>, filter: OwnerFilter, me: { login: string | null; name: string | null }): boolean {
  switch (filter.kind) {
    case 'everyone':
      return true;
    case 'me':
      return isMine(aoi.owner, me);
    case 'none':
      return !aoi.owner?.name;
    case 'name':
      return same(aoi.owner?.name, filter.name);
  }
}

/** The names the filter offers: every owner name on the AOIs, A to Z (case ignored, first spelling kept). */
export function ownerNames(aois: readonly Pick<AoiSummary, 'owner'>[]): string[] {
  const seen = new Map<string, string>();
  for (const a of aois) {
    const n = a.owner?.name?.trim();
    if (n && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
  }
  return [...seen.values()].sort((x, y) => x.localeCompare(y, 'en-AU'));
}

/** The filter as text for browser storage, and back (anything unreadable is Everyone). */
export const filterToText = (f: OwnerFilter): string => (f.kind === 'name' ? `name:${f.name}` : f.kind);
export function filterFromText(text: string | null | undefined): OwnerFilter {
  if (text === 'me' || text === 'none') return { kind: text };
  if (text?.startsWith('name:') && text.length > 5) return { kind: 'name', name: text.slice(5) };
  return { kind: 'everyone' };
}

/** A stored filter for a name no AOI has any more (or "none" with every AOI owned) shows everyone. */
export function effectiveFilter(f: OwnerFilter, aois: readonly Pick<AoiSummary, 'owner'>[]): OwnerFilter {
  if (f.kind === 'name' && !ownerNames(aois).some((n) => same(n, f.name))) return { kind: 'everyone' };
  if (f.kind === 'none' && !aois.some((a) => !a.owner?.name)) return { kind: 'everyone' };
  return f;
}

export interface StateRef {
  id: string;
  name: string;
  private?: boolean;
}

type ListedAoi = AoiSummary & { state?: string };

export interface ListGroup {
  /** The state's id, or ACCIONA_GROUP. */
  id: string;
  title: string;
  aois: ListedAoi[];
}

export const ACCIONA_GROUP = 'acciona';
const FIRST_STATES = ['vic', 'nsw', 'qld'];
const stateOf = (a: ListedAoi): string => a.state || 'vic';

/** The group an AOI is listed in: a real ACCIONA project only under "Existing projects", any other under its state. */
export const listGroupOf = (a: ListedAoi): string => (a.project ? ACCIONA_GROUP : stateOf(a));

/**
 * The AOIs list's groups (owner, 10 Dec 2026): Victoria, New South Wales, Queensland, any other state in the states
 * list's order (one it does not know last, under its id), then "Existing projects", sorted by state and then name, and
 * after them the private ones (the Automated Siting Study).
 * Only groups with AOIs; a state's keep the usual order (by number, then name). No `state` = Victoria.
 */
export function groupForList(aois: readonly ListedAoi[], states: readonly StateRef[], compare: (a: AoiSummary, b: AoiSummary) => number): ListGroup[] {
  const order = (id: string): number => {
    const first = FIRST_STATES.indexOf(id);
    if (first >= 0) return first;
    const i = states.findIndex((s) => s.id === id);
    return i < 0 ? Infinity : FIRST_STATES.length + i;
  };
  const isPrivate = (id: string): number => (states.find((s) => s.id === id)?.private ? 1 : 0);
  const byState = (x: string, y: string): number => isPrivate(x) - isPrivate(y) || (order(x) === order(y) ? x.localeCompare(y) : order(x) - order(y));
  const groups = new Map<string, ListedAoi[]>();
  for (const a of aois) {
    if (a.abandoned) continue;
    const id = listGroupOf(a);
    groups.set(id, [...(groups.get(id) ?? []), a]);
  }
  const projects = groups.get(ACCIONA_GROUP) ?? [];
  groups.delete(ACCIONA_GROUP);
  const out: ListGroup[] = [...groups.keys()]
    .sort(byState)
    .map((id) => ({ id, title: stateHeading(states.find((s) => s.id === id) ?? { id, name: id.toUpperCase() }), aois: groups.get(id)!.sort(compare) }));
  if (projects.length) {
    const sorted = projects.sort((a, b) => byState(stateOf(a), stateOf(b)) || a.name.localeCompare(b.name, 'en-AU', { numeric: true }));
    const firstPrivate = out.findIndex((g) => states.find((s) => s.id === g.id)?.private);
    out.splice(firstPrivate < 0 ? out.length : firstPrivate, 0, { id: ACCIONA_GROUP, title: 'Existing projects', aois: sorted });
  }
  return out;
}

/** A heading's words: "Victoria", or "Automated Siting Study (private)". */
export const stateHeading = (s: StateRef): string => (s.private ? `${s.name} (private)` : s.name);

/**
 * The AOIs list's rows: the open state's AOIs from its own list (always fresh after a save) and every other state's
 * from the all-states list. Without the all-states list (still loading, or an older server) just the open state.
 */
export function listForAllStates(current: readonly AoiSummary[], all: readonly (AoiSummary & { state?: string })[] | null, currentState: string): (AoiSummary & { state: string })[] {
  const mine = current.map((a) => ({ ...a, state: a.state || currentState }));
  // Victoria's own list also holds the other states' AOIs (each with its state): those are not listed twice.
  const have = new Set(mine.map((a) => a.id));
  const others = (all ?? []).filter((a) => (a.state || 'vic') !== currentState && !have.has(a.id)).map((a) => ({ ...a, state: a.state || 'vic' }));
  return [...mine, ...others];
}

/** What the Owner dropdown offers: everyone who has given their name and every owner on the AOIs, A to Z. */
export function ownerChoices(people: readonly Person[], aois: readonly Pick<AoiSummary, 'owner'>[], current?: AoiOwner): { name: string; login: string | null }[] {
  const out = new Map<string, { name: string; login: string | null }>();
  const add = (name: string | null | undefined, login: string | null | undefined): void => {
    const n = name?.trim();
    if (!n) return;
    const key = n.toLowerCase();
    const had = out.get(key);
    if (!had || (!had.login && login)) out.set(key, { name: n, login: login ?? null });
  };
  for (const p of people) add(p.name, p.login);
  for (const a of aois) add(a.owner?.name, a.owner?.login);
  if (current) add(current.name, current.login);
  return [...out.values()].sort((x, y) => x.name.localeCompare(y.name, 'en-AU'));
}

/** A typed name for "Someone else…": a person already known under that name keeps their login. */
export function ownerFromTyped(text: string, choices: readonly { name: string; login: string | null }[]): { name: string; login: string | null } | null {
  const name = text.trim().replace(/\s+/g, ' ');
  if (!name) return null;
  return choices.find((c) => same(c.name, name)) ?? { name, login: null };
}

// ---- Type filter (owner, 7 Dec 2026): Everyone / Wind / Solar / Battery; a hybrid counts for each of its kinds. ----
export const TYPE_FILTER_KEY = 'webgis.aois.type.v1';
export type TypeFilter = 'all' | AoiKind;

export const typeFilterFromText = (text: string | null | undefined): TypeFilter => (text && (AOI_KINDS as readonly string[]).includes(text) ? (text as AoiKind) : 'all');

export const matchesType = (aoi: Pick<AoiSummary, 'type'>, filter: TypeFilter): boolean => filter === 'all' || hasKind(readAoiType(aoi.type), filter);

/** The rows the list shows for the Owner and Type filters (every state's; the map outlines follow the same choice). */
export function filterList<T extends Pick<AoiSummary, 'owner' | 'type'>>(rows: readonly T[], owner: OwnerFilter, type: TypeFilter, me: { login: string | null; name: string | null }): T[] {
  return rows.filter((a) => matchesOwner(a, owner, me) && matchesType(a, type));
}

// ---- "Show AOI outlines on map" (owner, 7 Dec 2026): off unless ticked; the choice is kept in this browser. ----
export const OUTLINES_KEY = 'webgis.aois.outlines.v1';
export const outlinesFromText = (text: string | null | undefined): boolean => text === '1';
export const outlinesToText = (on: boolean): string => (on ? '1' : '0');
