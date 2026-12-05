// The per-user view state that is saved between sessions, and the pure rules that change it.
import type { TreeOrder } from '../catalog/tree';
import type { Catalog, CatalogLayer, CategoryValue } from '../catalog/types';
import { currentState } from './states';

export type IdentifyScope = 'highlighted' | 'all';

export interface LayerPrefs {
  visible?: boolean;
  /** 0 = fully transparent, 1 = fully solid (fill only for polygons). */
  opacity?: number;
  /** Colour override for single-colour layers. */
  color?: string;
  /** Colour overrides of a layer's categories, by category value (as text). */
  categoryColors?: Record<string, string>;
  hiddenCategories?: CategoryValue[];
}

export interface Camera {
  center: [number, number];
  zoom: number;
}

export interface ViewState {
  layers: Record<string, LayerPrefs>;
  /** Groups whose checkbox is off: their ticked descendants are kept but not drawn. */
  groupsOff: string[];
  order?: TreeOrder;
  camera?: Camera;
  basemapId?: string;
  identifyScope?: IdentifyScope;
  /** AOIs whose tick box is off. */
  aoisHidden?: string[];
  /** Background imagery switched off (plain background). */
  basemapOff?: boolean;
  /** Layout editor: the layers added to its "On the map" list, per AOI ('new' while creating one): layer id -> ticked. */
  editorLayers?: Record<string, Record<string, boolean>>;
  /** Layers the catalogue moved to another group, already moved once in this remembered list. */
  movedOnce?: string[];
}

export const emptyView = (): ViewState => ({ layers: {}, groupsOff: [] });

export interface ResolvedLayer {
  layer: CatalogLayer;
  /** The layer's own tick box. */
  ticked: boolean;
  /** Group ids from the layer's parent up to the root. */
  groups: string[];
  /** Actually drawn: ticked, every enclosing group on, and tiles built. */
  shown: boolean;
  opacity: number;
  color: string | undefined;
  hiddenCategories: CategoryValue[];
}

export function defaultOpacity(layer: CatalogLayer): number {
  const style = layer.style ?? {};
  const own = { fill: style.fillOpacity, line: style.lineOpacity, raster: style.opacity, circle: undefined }[layer.kind];
  return own ?? layer.defaultOpacity ?? (layer.kind === 'fill' ? 0.7 : 1);
}

/** The layer with the user's category colours in its style (one object per layer and choice, so it stays stable). */
const recolouredLayers = new WeakMap<CatalogLayer, { key: string; layer: CatalogLayer }>();
export function withCategoryColors(layer: CatalogLayer, colors: Record<string, string> | undefined): CatalogLayer {
  const categories = layer.style?.categories;
  if (!categories || !colors || Object.keys(colors).length === 0) return layer;
  const key = JSON.stringify(colors);
  const cached = recolouredLayers.get(layer);
  if (cached?.key === key) return cached.layer;
  const values = categories.values.map((c) => {
    const color = colors[String(c.value)];
    if (!color) return c;
    const next = { ...c, color };
    delete next.outline;
    return next;
  });
  const next: CatalogLayer = { ...layer, style: { ...layer.style, categories: { ...categories, values } } };
  recolouredLayers.set(layer, { key, layer: next });
  return next;
}

export function resolveLayer(layer: CatalogLayer, view: ViewState, groups: string[] = layer.group ? [layer.group] : []): ResolvedLayer {
  const prefs = view.layers[layer.id] ?? {};
  const ticked = layer.built && (prefs.visible ?? layer.defaultVisible ?? false);
  return {
    layer: withCategoryColors(layer, prefs.categoryColors),
    ticked,
    groups,
    shown: ticked && !groups.some((g) => view.groupsOff.includes(g)),
    opacity: prefs.opacity ?? defaultOpacity(layer),
    color: prefs.color ?? layer.style?.color,
    hiddenCategories: prefs.hiddenCategories ?? [],
  };
}

function patchLayer(view: ViewState, id: string, patch: LayerPrefs): ViewState {
  const next = { ...view.layers[id], ...patch };
  for (const key of Object.keys(next) as (keyof LayerPrefs)[]) {
    if (next[key] === undefined) delete next[key];
  }
  return { ...view, layers: { ...view.layers, [id]: next } };
}

/** Ticking a layer inside switched-off groups switches those groups back on (as QGIS does). */
export function setLayerTicked(view: ViewState, r: ResolvedLayer, ticked: boolean): ViewState {
  const next = patchLayer(view, r.layer.id, { visible: ticked });
  return ticked ? { ...next, groupsOff: next.groupsOff.filter((g) => !r.groups.includes(g)) } : next;
}

export type GroupCheck = 'on' | 'mixed' | 'off' | 'empty';

/**
 * The group box is a master switch over the layers selected in it (owner, 21 Nov 2026, replacing the morning's
 * "whole group on/off"): each layer's own tick means "selected" and keeps its tick whatever the group box does. The
 * box shows ticked when the group is switched on and at least one layer in it (at any depth) is selected; otherwise
 * empty. No mixed state. 'empty' (box disabled) only when the group has no layer with tiles.
 */
export function groupCheck(groupId: string, descendants: ResolvedLayer[], view: ViewState): GroupCheck {
  const buildable = descendants.filter((l) => l.layer.built);
  if (buildable.length === 0) return 'empty';
  return !view.groupsOff.includes(groupId) && buildable.some((l) => l.ticked) ? 'on' : 'off';
}

/** Selects every layer of the group (with tiles; sub-groups included) or none; "all" also switches the group on. */
export function setGroupLayers(view: ViewState, descendants: ResolvedLayer[], on: boolean, groupId?: string): ViewState {
  const buildable = descendants.filter((l) => l.layer.built);
  const next = buildable.reduce((v, l) => patchLayer(v, l.layer.id, { visible: on }), view);
  if (!on || !groupId) return next;
  // Selecting all draws them: the group, the groups around it and the sub-groups inside it are switched on.
  const around = new Set([groupId, ...buildable.flatMap((l) => l.groups)]);
  return { ...next, groupsOff: next.groupsOff.filter((g) => !around.has(g)) };
}

/**
 * One click on a group's box. Nothing selected in it: every layer is selected and the group switched on (an empty
 * group is never a dead click). Otherwise the group is switched off (layers keep their ticks) or back on (exactly the
 * selected layers come back; the groups around it are switched on too, so the click is never wasted).
 */
export function toggleGroup(view: ViewState, groupId: string, descendants: ResolvedLayer[]): ViewState {
  const buildable = descendants.filter((l) => l.layer.built);
  if (!buildable.some((l) => l.ticked)) return setGroupLayers(view, descendants, true, groupId);
  if (view.groupsOff.includes(groupId)) {
    const around = new Set([groupId, ...(buildable[0]?.groups.slice(buildable[0].groups.indexOf(groupId)) ?? [])]);
    return { ...view, groupsOff: view.groupsOff.filter((g) => !around.has(g)) };
  }
  return { ...view, groupsOff: [...view.groupsOff, groupId] };
}

/** `undefined` returns the layer to its catalogue default. */
export const setOpacity = (view: ViewState, id: string, opacity: number | undefined): ViewState =>
  patchLayer(view, id, { opacity });

export const setColor = (view: ViewState, id: string, color: string | undefined): ViewState =>
  patchLayer(view, id, { color });

/** One category's colour, every category's (`value` null), or with no colour the catalogue's again. */
export function setCategoryColor(view: ViewState, layer: CatalogLayer, value: CategoryValue | null, color: string | undefined): ViewState {
  const next: Record<string, string> = value === null ? {} : { ...view.layers[layer.id]?.categoryColors };
  const values = value === null ? (layer.style?.categories?.values ?? []).map((c) => c.value) : [value];
  for (const v of values) {
    if (color) next[String(v)] = color;
    else delete next[String(v)];
  }
  return patchLayer(view, layer.id, { categoryColors: Object.keys(next).length ? next : undefined });
}

/** Transparency and colours back to the catalogue's; ticks and hidden categories are kept. */
export const resetLook = (view: ViewState, id: string): ViewState =>
  patchLayer(view, id, { opacity: undefined, color: undefined, categoryColors: undefined });

export const setHiddenCategories = (view: ViewState, id: string, hidden: CategoryValue[]): ViewState =>
  patchLayer(view, id, { hiddenCategories: hidden.length ? hidden : undefined });

// ---------------------------------------------------------------------------------------------
// Layers in the layout editor (owner, 24 Nov 2026: "let me add layers in to the check boxes and get rid of HVP by default
// except on that one AOI"): each person's own list per AOI, starting empty except for the AOIs named in
// editorStartLayers.local.json next to this file (this computer's own, not in git): { "aoi-…": { "hvp-forestry": true } }.
// ---------------------------------------------------------------------------------------------
const LOCAL_START_LAYERS = import.meta.glob<Record<string, Record<string, boolean>>>('./editorStartLayers.local.json', { eager: true, import: 'default' });
export const EDITOR_START_LAYERS: Record<string, Readonly<Record<string, boolean>>> = { ...Object.values(LOCAL_START_LAYERS)[0] };
const NO_EDITOR_LAYERS: Readonly<Record<string, boolean>> = {};
export const editorLayersOf = (view: ViewState, aoiId: string | null | undefined): Readonly<Record<string, boolean>> =>
  view.editorLayers?.[aoiId ?? 'new'] ?? EDITOR_START_LAYERS[aoiId ?? 'new'] ?? NO_EDITOR_LAYERS;
/** The added layers that are ticked. */
export const editorLayersOn = (view: ViewState, aoiId: string | null | undefined): string[] =>
  Object.entries(editorLayersOf(view, aoiId)).filter(([, on]) => on).map(([id]) => id);
/** Adds a layer (ticked), ticks or unticks it, or with `null` takes it off the list. */
export function setEditorLayer(view: ViewState, aoiId: string | null | undefined, layerId: string, on: boolean | null): ViewState {
  const list = { ...editorLayersOf(view, aoiId) };
  if (on === null) delete list[layerId];
  else list[layerId] = on;
  return { ...view, editorLayers: { ...view.editorLayers, [aoiId ?? 'new']: list } };
}

/** Layers the catalogue moved to another group (the remembered list would keep them in the old one): layer id -> old group. */
const MOVED: Record<string, string> = { 'hvp-forestry': 'other' }; // to Local files (owner, 24 Nov 2026)

/** Takes a moved layer out of its old group in the remembered list, once: it can still be dragged back there by hand. */
export function followMoves(view: ViewState): ViewState {
  const todo = Object.keys(MOVED).filter((id) => !view.movedOnce?.includes(id));
  if (!todo.length) return view;
  const children = { ...view.order?.children };
  for (const id of todo) {
    const from = children[MOVED[id]!];
    if (Array.isArray(from)) children[MOVED[id]!] = from.filter((k) => k !== `l:${id}`);
  }
  return { ...view, ...(view.order?.children ? { order: { children } } : {}), movedOnce: [...(view.movedOnce ?? []), ...todo] };
}

/** Applied on every open: layers the catalogue says must always start off are switched off. */
export function applyOpenRules(view: ViewState, catalog: Catalog): ViewState {
  return catalog.layers
    .filter((l) => l.forceOffOnOpen)
    .reduce((v, l) => patchLayer(v, l.id, { visible: false }), followMoves(view));
}

// ---------------------------------------------------------------------------------------------
// Opening an AOI (owner, 21 Nov 2026): every group's master tick box starts off, and so does Property boundaries;
// the selection inside each group is kept (ticking a group on shows the same layers again). The background imagery
// and everything the AOI's sections draw are untouched. Back on the home map its ticks come back exactly.
// ---------------------------------------------------------------------------------------------
export const PROPERTY_BOUNDARIES_ID = 'properties';
/** The parts of the view the home map gets back when the AOI is closed. */
export type HomeTicks = Pick<ViewState, 'layers' | 'groupsOff' | 'aoisHidden'>;
export const homeTicksOf = (view: ViewState): HomeTicks => ({ layers: view.layers, groupsOff: view.groupsOff, aoisHidden: view.aoisHidden });

/** The view an AOI opens with: every top-level group's master off, Property boundaries off. */
export function aoiStartView(view: ViewState, catalog: Pick<Catalog, 'groups'>): ViewState {
  const top = catalog.groups.filter((g) => !g.parent).map((g) => g.id);
  const next = patchLayer(view, PROPERTY_BOUNDARIES_ID, { visible: false });
  return { ...next, groupsOff: [...new Set([...view.groupsOff, ...top])] };
}

/** The home map's ticks put back over the current view (order, imagery, camera and the rest stay as they are). */
/** Colours and transparency are one choice everywhere: a change made inside an AOI is kept on the home map. */
function withLooks(layers: ViewState['layers'], from: ViewState['layers']): ViewState['layers'] {
  const out = { ...layers };
  for (const id of new Set([...Object.keys(layers), ...Object.keys(from)])) {
    const { opacity, color, categoryColors } = from[id] ?? {};
    const prefs: LayerPrefs = { ...layers[id], opacity, color, categoryColors };
    for (const key of Object.keys(prefs) as (keyof LayerPrefs)[]) if (prefs[key] === undefined) delete prefs[key];
    if (id in layers || Object.keys(prefs).length) out[id] = prefs;
  }
  return out;
}

export const withHomeTicks = (view: ViewState, home: HomeTicks): ViewState => {
  const out: ViewState = { ...view, layers: withLooks(home.layers, view.layers), groupsOff: home.groupsOff };
  if (home.aoisHidden) out.aoisHidden = home.aoisHidden;
  else delete out.aoisHidden;
  return out;
};

// ---------------------------------------------------------------------------------------------
// The home map's fixed selection (owner, 22 Nov 2026): whenever the home map is shown (the app opening on home, every
// return from an AOI, Reset to defaults) these layers are on with their groups, the satellite background is on, and
// every other group's master tick box is off (the AOIs' group and Property boundaries too). Ticks inside other groups
// are kept, so ticking a group back on shows what it showed before. One constant, by layer id.
// ---------------------------------------------------------------------------------------------
export const HOME_LAYERS = ['substation-outlines', 'terminal-stations', 'transmission-lines', 'transmission-projects', 'wind-turbines', 'energy-projects'] as const;

/** `homeLayers`: a state's own home selection (a private state's study layers, state/states.ts) instead of HOME_LAYERS. */
export function homeStartView(view: ViewState, catalog: Pick<Catalog, 'groups' | 'layers'>, homeLayers: readonly string[] = currentState().homeLayers ?? HOME_LAYERS): ViewState {
  const parent = new Map(catalog.groups.map((g) => [g.id, g.parent ?? null]));
  const home = new Set<string>(homeLayers);
  const homeGroups = new Set<string>();
  for (const l of catalog.layers) {
    if (!home.has(l.id) || !l.group) continue;
    for (let g: string | null = l.group; g; g = parent.get(g) ?? null) homeGroups.add(g);
  }
  let next: ViewState = { ...view, basemapOff: false };
  for (const l of catalog.layers) {
    if (home.has(l.id)) next = patchLayer(next, l.id, { visible: true });
    else if (l.id === PROPERTY_BOUNDARIES_ID || (l.group && homeGroups.has(l.group))) next = patchLayer(next, l.id, { visible: false });
  }
  return { ...next, groupsOff: catalog.groups.map((g) => g.id).filter((g) => !homeGroups.has(g)) };
}
