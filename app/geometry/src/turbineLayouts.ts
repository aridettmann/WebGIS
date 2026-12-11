// Named turbine layouts of one AOI variation (owner, 30 Nov 2026: "Saved layouts to switch"). A variation keeps
// several layouts on the same land ("Layout A", "Layout B", …) and one is active. Each layout has its own turbines and
// its own turbine model (rating, rotor, hub, spacing, minimum distance); land rules, keep-out areas and the wind stay
// with the variation.
//
// Stored shape (docs/aoi-model.md, "Turbine layouts"): the ACTIVE layout lives where it always has, in the version's
// `turbines` and `settings.turbine`, so every reader of those (problems, legend, Grid, Topography, exports, older app
// builds) reads the active layout without change. `turbineLayouts` holds the names, the order, which is active and
// the other layouts' turbines and models:
//
//   "turbineLayouts": { "active": "layout-1",
//                       "list": [ { "id": "layout-1", "name": "Layout A" },
//                                 { "id": "layout-2", "name": "Layout B", "turbines": [...], "turbine": {...} } ] }
//
// A version without `turbineLayouts` reads as one layout "Layout A" holding its turbines (no migration). Pure
// TypeScript, no dependencies beyond turbines.ts. Preliminary prospecting information only.
import { capacityMw, normaliseTurbineModel, normaliseTurbines, type StoredTurbine, type TurbineModel } from './turbines.ts';

export interface TurbineLayout {
  id: string;
  name: string;
  turbines: StoredTurbine[];
  turbine: TurbineModel;
}

/** All layouts of a variation in order, with the active one's id. */
export interface TurbineLayouts {
  active: string;
  layouts: TurbineLayout[];
}

/** One entry as stored: the active one has only its id and name (its turbines and model are the version's own). */
export interface StoredLayoutEntry {
  id: string;
  name: string;
  turbines?: StoredTurbine[];
  turbine?: TurbineModel;
}
export interface StoredLayouts {
  active: string;
  list: StoredLayoutEntry[];
}

export const MAX_LAYOUTS = 12;
export const MAX_LAYOUT_NAME = 40;
export const LAYOUT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The layout a version without `turbineLayouts` has. */
export const FIRST_LAYOUT = { id: 'layout-1', name: 'Layout A' } as const;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A name as typed: spaces tidied, at most 40 characters ('' when empty). */
export const cleanLayoutName = (name: unknown): string => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MAX_LAYOUT_NAME) : '');

const sameName = (a: string, b: string): boolean => a.toLocaleLowerCase('en-AU') === b.toLocaleLowerCase('en-AU');

/** "Layout A", "Layout B", … "Layout Z", then "Layout 27", …: the first not in use. */
export function nextLayoutName(inUse: readonly string[]): string {
  for (let i = 0; ; i++) {
    const name = `Layout ${i < 26 ? String.fromCharCode(65 + i) : i + 1}`;
    if (!inUse.some((n) => sameName(n, name))) return name;
  }
}

/** "layout-2", "layout-3", …: the first not in use. */
export function nextLayoutId(inUse: readonly string[]): string {
  for (let i = 1; ; i++) if (!inUse.includes(`layout-${i}`)) return `layout-${i}`;
}

/** Whether `name` (cleaned) can be used for layout `id`: not empty and not another layout's name. */
export function layoutNameOk(layouts: readonly { id: string; name: string }[], id: string, name: string): boolean {
  const clean = cleanLayoutName(name);
  return clean !== '' && !layouts.some((l) => l.id !== id && sameName(l.name, clean));
}

/**
 * The layouts of a version (any age): the active one filled from the version's `turbines` and `settings.turbine`, the
 * others from `turbineLayouts.list`. Unreadable entries are dropped; a missing or unreadable list, or one whose active
 * id is not in it, still gives the version's own turbines as a layout (named "Layout A" when it has no name).
 */
export function readLayouts(version: { turbines?: unknown; settings?: unknown; turbineLayouts?: unknown } | null | undefined): TurbineLayouts {
  const settings = isObj(version?.settings) ? version.settings : {};
  const activeTurbines = normaliseTurbines(version?.turbines);
  const activeModel = normaliseTurbineModel(settings.turbine);
  const raw = isObj(version?.turbineLayouts) ? version.turbineLayouts : null;
  const ids = new Set<string>();
  const names: string[] = [];
  const entries: Json[] = [];
  if (raw && Array.isArray(raw.list)) {
    for (const e of raw.list) {
      if (entries.length >= MAX_LAYOUTS) break;
      if (!isObj(e) || typeof e.id !== 'string' || !LAYOUT_ID.test(e.id) || ids.has(e.id)) continue;
      ids.add(e.id);
      entries.push(e);
    }
  }
  let active = raw && typeof raw.active === 'string' && ids.has(raw.active) ? raw.active : null;
  const layouts: TurbineLayout[] = [];
  if (active === null) {
    // The version's own turbines are always a layout: first, under the first free id.
    active = ids.has(FIRST_LAYOUT.id) ? nextLayoutId([...ids]) : FIRST_LAYOUT.id;
    ids.add(active);
    const taken = entries.map((e) => cleanLayoutName(e.name)).filter(Boolean);
    const name = taken.some((n) => sameName(n, FIRST_LAYOUT.name)) ? nextLayoutName(taken) : FIRST_LAYOUT.name;
    layouts.push({ id: active, name, turbines: activeTurbines, turbine: activeModel });
    names.push(name);
  }
  const allNames = entries.map((x) => cleanLayoutName(x.name)).filter(Boolean);
  for (const e of entries) {
    const isActive = e.id === active;
    let name = cleanLayoutName(e.name);
    // A missing or repeated name gets the next free "Layout X".
    if (!name || names.some((n) => sameName(n, name))) name = nextLayoutName([...names, ...allNames]);
    names.push(name);
    layouts.push({
      id: e.id as string,
      name,
      turbines: isActive ? activeTurbines : normaliseTurbines(e.turbines),
      turbine: isActive ? activeModel : normaliseTurbineModel(e.turbine),
    });
  }
  return { active, layouts };
}

/** The stored form: the active entry keeps only its id and name. */
export function storeLayouts(l: TurbineLayouts): StoredLayouts {
  return {
    active: l.active,
    list: l.layouts.map((x) => (x.id === l.active ? { id: x.id, name: x.name } : { id: x.id, name: x.name, turbines: x.turbines, turbine: x.turbine })),
  };
}

/** The active layout. */
export const activeLayout = (l: TurbineLayouts): TurbineLayout => l.layouts.find((x) => x.id === l.active) ?? l.layouts[0]!;

/** One button of the picker: "Layout A · 62 · 434 MW". */
export function layoutLabel(layout: Pick<TurbineLayout, 'name' | 'turbines' | 'turbine'>): string {
  const mw = capacityMw(layout.turbines.length, layout.turbine);
  return `${layout.name} · ${layout.turbines.length.toLocaleString('en-AU')} · ${mw.toLocaleString('en-AU', { maximumFractionDigits: mw >= 100 ? 0 : 1 })} MW`;
}

// ---------------------------------------------------------------------------------------------
// Changes (each returns a new value; the caller saves). `current` is the active layout as being edited now (its
// turbines and model), since the working copy keeps those outside the list.
// ---------------------------------------------------------------------------------------------
const withCurrent = (l: TurbineLayouts, current: Pick<TurbineLayout, 'turbines' | 'turbine'>): TurbineLayout[] =>
  l.layouts.map((x) => (x.id === l.active ? { ...x, turbines: current.turbines, turbine: current.turbine } : x));

/** "+ New layout": a copy of the active layout (turbines and model), named "Layout B", "C", …, made active. */
export function addLayout(l: TurbineLayouts, current: Pick<TurbineLayout, 'turbines' | 'turbine'>): TurbineLayouts | null {
  if (l.layouts.length >= MAX_LAYOUTS) return null;
  const id = nextLayoutId(l.layouts.map((x) => x.id));
  const name = nextLayoutName(l.layouts.map((x) => x.name));
  return { active: id, layouts: [...withCurrent(l, current), { id, name, turbines: current.turbines, turbine: current.turbine }] };
}

/** `name`, or "name 2", "name 3", … when another layout has it. */
function freeLayoutName(inUse: readonly string[], name: string): string {
  const clean = cleanLayoutName(name);
  if (!clean) return nextLayoutName(inUse);
  for (let i = 1; ; i++) {
    const tail = i === 1 ? '' : ` ${i}`;
    const tried = clean.slice(0, MAX_LAYOUT_NAME - tail.length).trimEnd() + tail;
    if (!inUse.some((n) => sameName(n, tried))) return tried;
  }
}

/**
 * A layout from a file, made active: a new one beside the others, or in the active layout's place when that one has
 * no turbines yet. Null when there is no room for another.
 */
export function importLayout(l: TurbineLayouts, current: Pick<TurbineLayout, 'turbines' | 'turbine'>, name: string, entry: Pick<TurbineLayout, 'turbines' | 'turbine'>): TurbineLayouts | null {
  if (current.turbines.length === 0) {
    const free = freeLayoutName(l.layouts.filter((x) => x.id !== l.active).map((x) => x.name), name);
    return { active: l.active, layouts: l.layouts.map((x) => (x.id === l.active ? { id: x.id, name: free, ...entry } : x)) };
  }
  if (l.layouts.length >= MAX_LAYOUTS) return null;
  const id = nextLayoutId(l.layouts.map((x) => x.id));
  return { active: id, layouts: [...withCurrent(l, current), { id, name: freeLayoutName(l.layouts.map((x) => x.name), name), ...entry }] };
}

/** Makes another layout active (the active one's current turbines and model are kept in the list). */
export function switchLayout(l: TurbineLayouts, current: Pick<TurbineLayout, 'turbines' | 'turbine'>, id: string): TurbineLayouts | null {
  if (id === l.active || !l.layouts.some((x) => x.id === id)) return null;
  return { active: id, layouts: withCurrent(l, current) };
}

/** A new name; null when empty, unchanged or another layout's name. */
export function renameLayout(l: TurbineLayouts, id: string, name: string): TurbineLayouts | null {
  const clean = cleanLayoutName(name);
  const target = l.layouts.find((x) => x.id === id);
  if (!target || clean === target.name || !layoutNameOk(l.layouts, id, clean)) return null;
  return { active: l.active, layouts: l.layouts.map((x) => (x.id === id ? { ...x, name: clean } : x)) };
}

/** Removes a layout (never the last one). Removing the active one makes its neighbour (the one before, else after) active. */
export function deleteLayout(l: TurbineLayouts, current: Pick<TurbineLayout, 'turbines' | 'turbine'>, id: string): TurbineLayouts | null {
  const i = l.layouts.findIndex((x) => x.id === id);
  if (i < 0 || l.layouts.length <= 1) return null;
  const all = withCurrent(l, current);
  const layouts = all.filter((x) => x.id !== id);
  const active = id === l.active ? (all[i - 1] ?? all[i + 1])!.id : l.active;
  return { active, layouts };
}
