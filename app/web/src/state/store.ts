// Application state. `view` is the saved per-user part; everything else lasts one session.
import { readAoiType, sectionsForType } from '@webgis/geometry/aoiType';
import { useEffect, useMemo, useRef } from 'react';
import { create } from 'zustand';
import {
  ancestors,
  defaultOrder,
  flattenLayers,
  groupParents,
  layerParent,
  mergeOrder,
  moveAcross,
  orderParents,
  moveChild,
  type NodeKey,
} from '../catalog/tree';
import { api, errorText } from '../api';
import type { AoiDetail, AoiSummary, LandCollection, VersionFile } from '../aoi/types';
import type { Catalog, CatalogLayer, CategoryValue } from '../catalog/types';
import type { AoiSection, DwellingView } from '../dwellings/dwellingState';
import type { EditorState } from '../editor/editorState';
import type { TurbineView } from '../turbines/turbineState';
import { sectionShown, useSectionLayerUi } from '../sections/sectionLayers';
import type { WetlandView } from '../wetlands/wetlandState';
import type { IdentifyHit } from '../identify/identify';
import type { Presence } from '../legend/legend';
import type { Highlight } from '../map/layerSpecs';
import { heavyShown } from '../safety/heavy';
import { clearView, loadView, saveView } from './persist';
import * as V from './view';
import { withState } from './states';
import type { CommunityRow } from '../legend/communities';

export type Tool = 'none' | 'identify' | 'googleEarth' | 'measure';
export type Tab = 'layers' | 'aois';

export interface IdentifyResult {
  hits: IdentifyHit[];
  index: number;
  /** Shown instead of results when there is nothing to show. */
  message?: string;
}

/** The AOI shown in the panel instead of the layer list. */
export interface OpenAoi {
  id: string;
  /** Variation shown; follows the AOI's active variation. */
  variationId: string | null;
  detail: AoiDetail | null;
  version: VersionFile | null;
  land: LandCollection | null;
  error: string | null;
  /** Opened without zooming the map (after creating it, or when resuming a draft). */
  keepView?: boolean;
  /** Section buttons that are on (several can be); Layout when absent (spec 02 feature 10). */
  sections?: AoiSection[];
  /** The section whose controls the panel shows (the tile clicked last); others that are on shrink to a header. */
  focus?: AoiSection | null;
}

/** The section buttons that are on for an open AOI. */
/** A section that no longer exists (Forestry, 24 Nov 2026) can still be in a remembered place, a link or a slide. */
const GONE = 'forestry' as string;
export const sectionsOf = (open: OpenAoi | null): AoiSection[] => {
  const on = open ? (open.sections ?? ['layout']) : [];
  // Only the sections of the AOI's type (owner, 7 Dec 2026: a Solar AOI has no Turbines); Wind until its details load.
  const allowed: readonly string[] = sectionsForType(readAoiType(open?.detail?.type));
  return on.filter((x) => x !== GONE && allowed.includes(x));
};

/** The section shown in full in the panel. */
export const focusOf = (open: OpenAoi | null): AoiSection | null => {
  const on = sectionsOf(open);
  const f = open?.focus;
  return f && on.includes(f) ? f : (on.at(-1) ?? null);
};

interface AppState {
  catalog: Catalog | null;
  catalogError: string | null;
  view: V.ViewState;

  tab: Tab;
  panelOpen: boolean;
  legendOpen: boolean;
  expandedGroups: string[];
  expandedCategories: string[];
  /** The layer clicked in the list: target for Identify and Edit appearance. */
  selectedLayerId: string | null;
  appearanceLayerId: string | null;
  tool: Tool;
  /** "3 large layers switched on — the map may take a moment" after a group switch (cleared on the next one). */
  groupNotice: string | null;
  /** A map position to move to (a saved view with its position). */
  cameraJump: (V.Camera & { seq: number }) | null;
  lastClick: { lat: number; lng: number } | null;
  identify: IdentifyResult | null;
  presence: Presence;
  /** Native vegetation communities in view, per layer (empty below zoom 10, where the tiles carry no names). */
  communities: Record<string, CommunityRow[]>;
  /** Legend row under the mouse: highlighted on the map. */
  legendHover: Highlight | null;
  /** Legend key of the feature under the mouse. */
  mapHoverKey: string | null;
  /** Legend key of the last clicked feature. */
  legendSelectedKey: string | null;
  loadingLayers: string[];
  categoryUndo: Record<string, CategoryValue[][]>;

  /** Signed-in Windows account, from the server. */
  me: string | null;
  /** The name this computer's person gave ("What's your name?"); null until then. `meLoaded`: the answer is in. */
  myName: string | null;
  meLoaded: boolean;
  /** Whether this computer shows the owner's "Team activity" screen (server activity.ts; owner's computer only). */
  teamActivity: boolean;
  /** Everyone who has given their name (owners; GET /api/people). */
  people: { login: string; name: string }[];
  /** Every state's AOIs for the AOIs list (GET /api/aois?all=1); null until loaded or on an older server. */
  allAois: (AoiSummary & { state?: string })[] | null;
  /** AOIs tab, "Show AOI outlines on map": the listed AOIs (every state, after the filters) drawn as thin outlines; null: off. */
  aoiOutlines: (AoiSummary & { state?: string })[] | null;
  /** All AOIs, abandoned included, in list order. */
  aois: AoiSummary[] | null;
  aoisError: string | null;
  openAoi: OpenAoi | null;
  /** AOI under the mouse (list row or map outline). */
  hoverAoiId: string | null;
  /** All AOIs tab: showing the abandoned list. */
  showAbandoned: boolean;
  /** A short message after something failed. */
  notice: string | null;
  /** The Create AOI dialog is open. */
  createOpen: boolean;
  /** Create AOI / Edit layout in progress: the map is in selection mode. */
  editor: EditorState | null;
  /** The open AOI's dwellings (working copy, display choices, Verify). */
  dwellings: DwellingView | null;
  /** The open AOI's turbines, available land and problems (engine: app/web/src/turbines). */
  turbines: TurbineView | null;
  /** The open AOI's wetlands and Brolga records (Brolga & wetlands section). */
  wetlands: WetlandView | null;

  /** Safe start: heavy layers held off for this session after the page did not finish loading last time. */
  safeOff: string[];
  /** The page did not finish loading last time; resolved into `safeOff` once the catalogue is in. */
  safeStartPending: boolean;
  /** The safe-start message is showing. */
  safeNotice: boolean;
  /** The map is struggling: the layer named in the message (shown at most once per layer per session). */
  stallLayerId: string | null;
  /** Layers with tiles that failed to load this session (a quiet note on their row). */
  layerTrouble: string[];
  /** The map's graphics (WebGL) were lost and have not come back yet. */
  graphicsLost: boolean;
  /** Counts up to make the map afresh (its graphics did not come back). */
  mapSeq: number;
}

export const useStore = create<AppState>()(() => ({
  catalog: null,
  catalogError: null,
  // The map always opens on the whole state (owner, 5 Dec 2026: "Default on Victoria, zoom out to a statewide view");
  // the rest of the saved view (layers, ticks, imagery) is kept. The last camera is still saved, but not reopened.
  view: (({ camera: _lastCamera, ...rest }) => rest)(loadView()),
  tab: 'layers',
  panelOpen: true,
  legendOpen: false,
  expandedGroups: [],
  expandedCategories: [],
  selectedLayerId: null,
  appearanceLayerId: null,
  tool: 'none',
  cameraJump: null,
  groupNotice: null,
  lastClick: null,
  identify: null,
  presence: {},
  communities: {},
  legendHover: null,
  mapHoverKey: null,
  legendSelectedKey: null,
  loadingLayers: [],
  categoryUndo: {},
  me: null,
  myName: null,
  meLoaded: false,
  teamActivity: false,
  people: [],
  allAois: null,
  aoiOutlines: null,
  aois: null,
  aoisError: null,
  openAoi: null,
  hoverAoiId: null,
  showAbandoned: false,
  notice: null,
  createOpen: false,
  editor: null,
  dwellings: null,
  turbines: null,
  wetlands: null,
  safeOff: [],
  safeStartPending: false,
  safeNotice: false,
  stallLayerId: null,
  layerTrouble: [],
  graphicsLost: false,
  mapSeq: 0,
}));

const set = useStore.setState;
let homePending = false;
const get = useStore.getState;
const updateView = (fn: (view: V.ViewState) => V.ViewState): void => set((s) => ({ view: fn(s.view) }));
const withMergedOrder = (view: V.ViewState, catalog: Catalog): V.ViewState => ({ ...view, order: mergeOrder(view.order, defaultOrder(catalog)) });
const toggleIn = (list: string[], id: string): string[] =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id];


export const actions = {
  /** The home map's fixed selection (on opening on home); waits for the catalogue when it is not there yet. */
  showHomeLayers(): void {
    const { catalog, openAoi } = get();
    if (openAoi) return;
    if (!catalog) {
      homePending = true;
      return;
    }
    homePending = false;
    updateView((v) => V.homeStartView(v, catalog));
  },

  async loadCatalog(): Promise<void> {
    try {
      const body = await api<Catalog>(withState('/api/catalog'));
      updateView((v) => withMergedOrder(V.applyOpenRules(v, body), body));
      if (homePending && !get().openAoi) {
        homePending = false;
        updateView((v) => V.homeStartView(v, body));
      }
      set({ catalog: body, catalogError: null });
      if (get().safeStartPending) {
        // Hold off the heavy layers the saved view would show; the saved choices themselves are kept.
        const safeOff = heavyShown(resolveAll(body, get().view)).map((r) => r.layer.id);
        set({ safeStartPending: false, safeOff, safeNotice: safeOff.length > 0 });
      }
    } catch (error) {
      set({ catalogError: errorText(error) });
    }
  },

  setLayerTicked(id: string, ticked: boolean): void {
    if (get().safeOff.includes(id)) {
      set((s) => {
        const safeOff = s.safeOff.filter((x) => x !== id);
        return { safeOff, safeNotice: s.safeNotice && safeOff.length > 0 };
      });
    }
    if (!ticked && get().stallLayerId === id) set({ stallLayerId: null });
    updateView((v) => {
      const r = resolveAll(get().catalog, v).find((x) => x.layer.id === id);
      return r ? V.setLayerTicked(v, r, ticked) : v;
    });
  },
  /** A group's tick box: every layer inside on (or, when all are on, off); a note when large layers came on. */
  toggleGroup(groupId: string): void {
    const { catalog, view } = get();
    const inside = resolveAll(catalog, view).filter((r) => r.groups.includes(groupId));
    const next = V.toggleGroup(view, groupId, inside);
    const turnedOn = resolveAll(catalog, next).filter((r) => r.groups.includes(groupId) && r.shown && !inside.find((x) => x.layer.id === r.layer.id)?.shown);
    const heavy = heavyShown(turnedOn).length;
    const on = new Set(turnedOn.map((r) => r.layer.id));
    set((s) => {
      const safeOff = s.safeOff.filter((x) => !on.has(x));
      return {
        view: next,
        safeOff,
        safeNotice: s.safeNotice && safeOff.length > 0,
        groupNotice: heavy ? `${heavy} large layer${heavy === 1 ? '' : 's'} switched on — the map may take a moment.` : null,
      };
    });
  },
  clearGroupNotice: () => set({ groupNotice: null }),
  /** The quiet "all" / "none" on a group row: select every layer in the group (and show it), or none. */
  selectGroupLayers(groupId: string, on: boolean): void {
    const { catalog, view } = get();
    const inside = resolveAll(catalog, view).filter((r) => r.groups.includes(groupId));
    updateView((v) => V.setGroupLayers(v, inside, on, groupId));
  },
  setOpacity: (id: string, opacity: number | undefined) => updateView((v) => V.setOpacity(v, id, opacity)),
  setColor: (id: string, color: string | undefined) => updateView((v) => V.setColor(v, id, color)),
  setCategoryColor: (layer: CatalogLayer, value: CategoryValue | null, color: string | undefined) => updateView((v) => V.setCategoryColor(v, layer, value, color)),
  setEditorLayer: (aoiId: string | null | undefined, layerId: string, on: boolean | null) => updateView((v) => V.setEditorLayer(v, aoiId, layerId, on)),
  resetLook: (id: string) => updateView((v) => V.resetLook(v, id)),
  /** A click on a layer (not its tick box): it is highlighted and its look opens; a second click closes it. */
  clickLayer: (id: string) =>
    set(get().appearanceLayerId === id ? { selectedLayerId: null, appearanceLayerId: null } : { selectedLayerId: id, appearanceLayerId: id }),

  setHiddenCategories(id: string, hidden: CategoryValue[]): void {
    const previous = get().view.layers[id]?.hiddenCategories ?? [];
    set((s) => ({ categoryUndo: { ...s.categoryUndo, [id]: [...(s.categoryUndo[id] ?? []), previous] } }));
    updateView((v) => V.setHiddenCategories(v, id, hidden));
  },
  /** Every layer's hidden categories at once (one map update): an AOI's own legend ticks for this session. */
  replaceHiddenCategories(all: Record<string, CategoryValue[]>): void {
    updateView((v) => {
      let next = v;
      const ids = new Set([...Object.keys(all), ...Object.keys(v.layers).filter((id) => (v.layers[id]?.hiddenCategories?.length ?? 0) > 0)]);
      for (const id of ids) next = V.setHiddenCategories(next, id, all[id] ?? []);
      return next;
    });
  },
  undoCategories(id: string): void {
    const stack = get().categoryUndo[id] ?? [];
    const previous = stack.at(-1);
    if (!previous) return;
    set((s) => ({ categoryUndo: { ...s.categoryUndo, [id]: stack.slice(0, -1) } }));
    updateView((v) => V.setHiddenCategories(v, id, previous));
  },

  /** Moves a layer or sub-group to `toIndex` among its siblings under `parent`. */
  moveNode(parent: string, key: NodeKey, toIndex: number): void {
    updateView((v) => (v.order ? { ...v, order: moveChild(v.order, parent, key, toIndex) } : v));
  },
  /** A layer dragged into another group (groups stay in their own parent). */
  moveNodeTo(from: string, to: string, key: NodeKey, toIndex: number): void {
    updateView((v) => (v.order ? { ...v, order: moveAcross(v.order, from, to, key, toIndex) } : v));
  },
  /** Shows a saved view: its layer choices replace the current ones (layers added since keep their defaults). */
  applySavedView(saved: V.ViewState): void {
    const { catalog } = get();
    const camera = saved.camera ?? get().view.camera;
    const next: V.ViewState = { ...V.emptyView(), ...saved, camera };
    set({
      view: catalog ? withMergedOrder(V.applyOpenRules(next, catalog), catalog) : next,
      categoryUndo: {},
      safeOff: [],
      safeNotice: false,
      cameraJump: saved.camera ? { ...saved.camera, seq: (get().cameraJump?.seq ?? 0) + 1 } : get().cameraJump,
    });
  },
  /** "Reset order": the catalogue's list order again; ticks, transparency and colours are kept. */
  resetOrder(): void {
    const { catalog } = get();
    if (catalog) updateView((v) => ({ ...v, order: defaultOrder(catalog) }));
  },

  setCamera: (camera: V.Camera) => updateView((v) => ({ ...v, camera })),
  setBasemap: (basemapId: string) => updateView((v) => ({ ...v, basemapId })),
  setIdentifyScope: (identifyScope: V.IdentifyScope) => updateView((v) => ({ ...v, identifyScope })),
  /** The "Satellite imagery" row: ticked shows the chosen basemap, unticked shows the plain background. */
  setBasemapOn: (on: boolean) => updateView((v) => ({ ...v, basemapOff: !on })),

  /** Back to the default state on first open (spec 01, feature 19). */
  resetView(): void {
    clearView();
    const { catalog } = get();
    const fresh = V.emptyView();
    set({
      view: catalog ? V.homeStartView({ ...V.applyOpenRules(fresh, catalog), order: defaultOrder(catalog) }, catalog) : fresh,
      expandedGroups: [],
      expandedCategories: [],
      categoryUndo: {},
      safeOff: [],
      safeNotice: false,
    });
  },

  setTab: (tab: Tab) => set({ tab }),
  togglePanel: () => set((s) => ({ panelOpen: !s.panelOpen })),
  setLegendOpen: (legendOpen: boolean) => set({ legendOpen }),
  toggleGroupExpanded: (id: string) => set((s) => ({ expandedGroups: toggleIn(s.expandedGroups, id) })),
  toggleCategoriesExpanded: (id: string) =>
    set((s) => ({ expandedCategories: toggleIn(s.expandedCategories, id) })),
  selectLayer: (selectedLayerId: string | null) => set({ selectedLayerId }),
  openAppearance: (appearanceLayerId: string | null) => set({ appearanceLayerId }),
  setTool: (tool: Tool) => set({ tool, identify: null }),
  setLastClick: (lastClick: AppState['lastClick']) => set({ lastClick }),
  setIdentify: (identify: IdentifyResult | null) => set({ identify }),
  stepIdentify(delta: number): void {
    const result = get().identify;
    if (!result || result.hits.length === 0) return;
    const index = (result.index + delta + result.hits.length) % result.hits.length;
    set({ identify: { ...result, index } });
  },
  setPresence: (presence: Presence) => set({ presence }),
  setCommunities: (communities: Record<string, CommunityRow[]>) => set({ communities }),
  setLegendHover: (legendHover: Highlight | null) => set({ legendHover }),
  setMapHoverKey: (mapHoverKey: string | null) => set({ mapHoverKey }),
  /** Clicking a feature opens the legend at its row; clicking empty map clears it. */
  selectLegendKey: (legendSelectedKey: string | null) =>
    set((s) => ({ legendSelectedKey, legendOpen: legendSelectedKey ? true : s.legendOpen })),
  setLoadingLayers: (loadingLayers: string[]) => set({ loadingLayers }),
  setNotice: (notice: string | null) => set({ notice }),

  /** Start without the heavy layers (the page did not finish loading last time). */
  startSafely: () => set({ safeStartPending: true }),
  /** "Restore my layers": draws the held-off layers again. */
  restoreSafeOff: () => set({ safeOff: [], safeNotice: false }),
  /** Closes the message; the layers stay off until ticked again. */
  dismissSafeStart: () => set({ safeNotice: false }),
  warnStall: (stallLayerId: string) => set({ stallLayerId }),
  dismissStall: () => set({ stallLayerId: null }),
  addLayerTrouble(id: string): void {
    if (!get().layerTrouble.includes(id)) set((s) => ({ layerTrouble: [...s.layerTrouble, id] }));
  },
  setGraphicsLost: (graphicsLost: boolean) => set({ graphicsLost }),
  redrawMap: () => set((s) => ({ graphicsLost: false, mapSeq: s.mapSeq + 1 })),
};

// ---------------------------------------------------------------------------------------------
// Layers while an AOI is open (owner, 21 Nov 2026): each opening starts with every group's master off and Property
// boundaries off (view.ts aoiStartView); the home map's ticks are kept aside and put back when the AOI is closed, so
// ticks made inside an AOI never reach the home map. Reloads and share links behave the same (the home ticks are
// what is saved while an AOI is open).
// ---------------------------------------------------------------------------------------------
let homeTicks: V.HomeTicks | null = null;
let aoiViewFor: string | null = null;
/** For tests: forget which AOI the layers were set up for. */
export function resetAoiLayers(): void {
  homeTicks = null;
  aoiViewFor = null;
}
/** The view that is saved: the home map's ticks while an AOI is open. */
export const savedViewOf = (view: V.ViewState): V.ViewState => (homeTicks ? V.withHomeTicks(view, homeTicks) : view);

useStore.subscribe((state, previous) => {
  const id = state.openAoi?.id ?? null;
  if (id === (previous.openAoi?.id ?? null) && state.catalog === previous.catalog) return;
  if (id && state.catalog && id !== aoiViewFor) {
    // A fresh opening (from the home map, another AOI, a link or a reload): all groups off again.
    if (!homeTicks) homeTicks = V.homeTicksOf(state.view);
    aoiViewFor = id;
    set({ view: V.aoiStartView(state.view, state.catalog) });
  } else if (!id && homeTicks) {
    // Back on the home map: its fixed selection (view.ts HOME_LAYERS), over the ticks it had before.
    const home = homeTicks;
    homeTicks = null;
    aoiViewFor = null;
    const back = V.withHomeTicks(get().view, home);
    set({ view: state.catalog ? V.homeStartView(back, state.catalog) : back });
  }
});

// A legend row's yellow highlight belongs to the AOI (and variation) it was hovered on: opening another one, or going
// back to All AOIs, clears it so it does not stay lit on the new map until another row is hovered (owner QA, 30 Nov 2026).
useStore.subscribe((state, previous) => {
  if (!state.legendHover) return;
  const same = (state.openAoi?.id ?? null) === (previous.openAoi?.id ?? null) && (state.openAoi?.variationId ?? null) === (previous.openAoi?.variationId ?? null);
  if (!same) set({ legendHover: null });
});

/**
 * A list of legend rows that leaves the screen (section closed, layer unticked, panel switched) takes its row's
 * highlight with it; `owns` says which highlights are this list's (owner QA, 30 Nov 2026).
 */
export function useLegendHoverCleanup(owns: (h: Highlight) => boolean): void {
  const ref = useRef(owns);
  ref.current = owns;
  useEffect(
    () => () => {
      const h = get().legendHover;
      if (h && ref.current(h)) set({ legendHover: null });
    },
    [],
  );
}

// Save the per-user view whenever it changes (once the catalogue has been merged in).
useStore.subscribe((state, previous) => {
  if (state.view !== previous.view && state.catalog) saveView(savedViewOf(state.view));
});

/**
 * Every catalogue layer resolved against the user's view, depth-first from the top of the list down.
 * Layers in `heldOff` (safe start) show as unticked and are not drawn, without changing the saved view.
 */
export function resolveAll(
  catalog: Catalog | null,
  view: V.ViewState,
  heldOff: readonly string[] = [],
  /** Layers the open AOI's sections show (sections/sectionLayers.ts): drawn whatever the home ticks say. */
  sectionOn: ReadonlyMap<string, boolean> = new Map(),
): V.ResolvedLayer[] {
  if (!catalog || !view.order) return [];
  const parents = groupParents(catalog);
  const placed = orderParents(view.order);
  const byId = new Map(catalog.layers.map((l) => [l.id, l]));
  return flattenLayers(view.order).flatMap((id) => {
    const l = byId.get(id);
    if (!l) return [];
    const r = V.resolveLayer(l, view, ancestors(placed.get(id) ?? layerParent(l, parents), parents));
    if (sectionOn.get(id) && l.built) return [{ ...r, shown: true }];
    return [heldOff.includes(id) ? { ...r, ticked: false, shown: false } : r];
  });
}

export function useResolvedLayers(): V.ResolvedLayer[] {
  const catalog = useStore((s) => s.catalog);
  const view = useStore((s) => s.view);
  const safeOff = useStore((s) => s.safeOff);
  // A string, so the selector's answer is stable between renders.
  const sections = useStore((s) => sectionsOf(s.openAoi).join(','));
  const editing = useStore((s) => !!s.editor);
  const editedAoi = useStore((s) => s.editor?.draft.aoiId ?? null);
  const switched = useSectionLayerUi((u) => u.switched);
  const focus = useStore((s) => focusOf(s.openAoi));
  return useMemo(
    () => resolveAll(catalog, view, safeOff, sectionShown(sections ? (sections.split(',') as AoiSection[]) : [], editing, switched, V.editorLayersOn(view, editedAoi), focus)),
    [catalog, view, safeOff, sections, editing, editedAoi, switched, focus],
  );
}
