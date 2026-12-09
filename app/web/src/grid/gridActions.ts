// The Grid section's working copy (docs/spec/05-section-rethink.md "Grid"): proposed substations and connection
// routes of the open AOI, the route distance for house counts, the headline worked out from the transmission lines
// and terminal stations near the AOI, and the route cards' numbers (length, properties crossed, houses near), kept
// up to date by themselves. Changes apply at once, save in the background (label "Grid"), Undo takes them back.
// The transmission rule's distance and switch live in the Turbines working copy and change through it.
import { noteChange, registerUndo } from '../state/undo';
import { stationWord } from '../sections/sectionLayers';
import { create } from 'zustand';
import type { MultiPolygon, Polygon } from 'geojson';
import {
  DEFAULT_GRID,
  gridHeadline,
  nearestLine,
  nearestPoint,
  nextSubstationName,
  normaliseGridSettings,
  normaliseRoutes,
  normaliseSubstations,
  pointsNearRoute,
  routeLengthKm,
  type ConnectionRoute,
  type GridSettings,
  type ProposedSubstation,
} from '@webgis/geometry/grid';
import { candidateClass, mayBeHouse, normaliseDwellings } from '@webgis/geometry/dwellings';
import { bearingDeg, defaultLayout, faceTarget, normaliseAngle, okCustomSize, optionOf, type LayoutOptionId, type SubstationLayout } from '@webgis/geometry/substationLayout';
import type { RuleSettings } from '@webgis/geometry/rules';
import { api, ApiFailure, errorText } from '../api';
import { aoiActions } from '../aoi/aoiActions';
import type { VersionFile } from '../aoi/types';
import { focusOf, sectionsOf, useStore, type OpenAoi } from '../state/store';
import { turbineActions } from '../turbines/turbineActions';

const get = useStore.getState;
export const SAVE_DELAY_MS = 5000;
const SEARCH_DEG = 0.39; // about 35-43 km around the AOI's box (the land rules bbox limit is 1°)
export const SEARCH_KM = 35;

export type GridCard =
  | { kind: 'substation'; id: string; rename?: boolean }
  | { kind: 'route'; id: string }
  | { kind: 'info'; lon: number; lat: number; title: string; rows: string[] };

export interface RouteStats {
  lengthKm: number;
  properties: number | null;
  houses: number | null;
}

export interface GridView {
  aoiId: string;
  variationId: string;
  basedOn: number;
  substations: ProposedSubstation[];
  routes: ConnectionRoute[];
  settings: GridSettings;
  saved: { substations: ProposedSubstation[]; routes: ConnectionRoute[]; settings: GridSettings };
  headline: { status: 'loading' | 'ready' | 'error'; text: string };
  stats: Record<string, RouteStats>;
  card: GridCard | null;
  drawing: number[][] | null;
  /** "Add a substation": the next map click puts one there. */
  placing: boolean;
  dirty: boolean;
  saving: boolean;
  rulesDirty: boolean;
  message: string | null;
  undoCount: number;
}

export const useGrid = create<{ view: GridView | null }>(() => ({ view: null }));
const view = (): GridView | null => useGrid.getState().view;
const patch = (p: Partial<GridView>): void => {
  const v = view();
  if (v) useGrid.setState({ view: { ...v, ...p } });
};

const boundaryOf = (open: OpenAoi | null): Polygon | MultiPolygon | null => open?.version?.derived?.boundary ?? null;

function boxOf(g: Polygon | MultiPolygon): [number, number, number, number] {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const rings = g.type === 'Polygon' ? g.coordinates : g.coordinates.flat();
  for (const r of rings)
    for (const [x, y] of r) {
      b[0] = Math.min(b[0], x!);
      b[1] = Math.min(b[1], y!);
      b[2] = Math.max(b[2], x!);
      b[3] = Math.max(b[3], y!);
    }
  return b;
}
const grownBox = (b: [number, number, number, number], d: number, cap: number): string => {
  const cx = (b[0] + b[2]) / 2;
  const cy = (b[1] + b[3]) / 2;
  const hw = Math.min(cap / 2, (b[2] - b[0]) / 2 + d);
  const hh = Math.min(cap / 2, (b[3] - b[1]) / 2 + d);
  return [cx - hw, cy - hh, cx + hw, cy + hh].map((v) => v.toFixed(6)).join(',');
};

/** The AOI's land rules now (the Turbines copy when it is this AOI's). */
export function currentRules(): RuleSettings | null {
  const s = get();
  const tv = s.turbines;
  if (tv && s.openAoi && tv.aoiId === s.openAoi.id && tv.variationId === s.openAoi.variationId) return tv.settings.rules;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Following the open AOI.
// ---------------------------------------------------------------------------------------------
function fromVersion(open: OpenAoi, version: VersionFile): GridView {
  const v = version as VersionFile & { substations?: unknown; routes?: unknown; settings?: { grid?: unknown } };
  const substations = normaliseSubstations(v.substations);
  const routes = normaliseRoutes(v.routes);
  const settings = normaliseGridSettings(v.settings?.grid);
  const keep = view();
  return {
    aoiId: open.id,
    variationId: open.variationId ?? '',
    basedOn: version.version,
    substations,
    routes,
    settings,
    saved: { substations, routes, settings },
    headline: keep && keep.aoiId === open.id ? keep.headline : { status: 'loading', text: 'Working out the nearest line and station…' },
    stats: keep && keep.aoiId === open.id ? keep.stats : {},
    card: null,
    drawing: null,
    placing: false,
    dirty: false,
    saving: false,
    rulesDirty: false,
    message: null,
    undoCount: 0,
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const content = (v: Pick<GridView, 'substations' | 'routes' | 'settings'>): string =>
  JSON.stringify([v.substations.map((s) => [s.id, s.name, s.lon, s.lat, s.layout ?? null]), v.routes.map((r) => [r.id, r.name, r.coordinates]), v.settings]);

/** Terminal stations near the open AOI (from the headline's search), for "Face the connection". */
let stationsNear: { name: string; lon: number; lat: number }[] = [];
let headlineSeq = 0;
async function loadHeadline(open: OpenAoi): Promise<void> {
  const boundary = boundaryOf(open);
  if (!boundary) return;
  const seq = ++headlineSeq;
  const b = boxOf(boundary);
  try {
    const [lines, stations] = await Promise.all([
      api<{ features: { id: string; g: { type: string; coordinates: unknown }; a?: { kv?: number; name?: string } }[] }>(`/api/land-rules/transmission?bbox=${grownBox(b, SEARCH_DEG, 0.999)}`),
      api<{ features: { id: string; g: { type: string; coordinates: unknown }; a: { name?: string } }[] }>(`/api/reference/terminal-stations?bbox=${grownBox(b, SEARCH_DEG, 1.99)}`),
    ]);
    if (seq !== headlineSeq || view()?.aoiId !== open.id) return;
    stationsNear = stations.features.flatMap((f) => (f.g?.type === 'Point' ? [{ name: `${(f.a?.name ?? '').trim() || (stationWord() === 'substation' ? 'Unnamed' : 'Terminal')} ${stationWord()}`, lon: (f.g.coordinates as number[])[0]!, lat: (f.g.coordinates as number[])[1]! }] : []));
    const line = nearestLine(boundary, lines.features);
    const station = nearestPoint(boundary, stations.features);
    patch({ headline: { status: 'ready', text: gridHeadline(line, station ? { name: station.item.a.name ?? null, m: station.m } : null, SEARCH_KM, stationWord()) } });
  } catch (error) {
    if (seq === headlineSeq) patch({ headline: { status: 'error', text: `The nearest line could not be worked out: ${errorText(error)}` } });
  }
}

useGrid.subscribe(() => undefined);
useStore.subscribe((s, prev) => {
  if (s.openAoi === prev.openAoi) return;
  const open = s.openAoi;
  const v = view();
  const leaving = v && (open?.id !== v.aoiId || open?.variationId !== v.variationId);
  if (leaving && v.dirty) void save(v);
  if (leaving) {
    undo = [];
    stationsNear = [];
  }
  if (!open?.version) {
    if (leaving) useGrid.setState({ view: null });
    return;
  }
  if (!leaving && v && v.basedOn === open.version.version) {
    if (boundaryOf(open) !== boundaryOf(prev.openAoi)) void loadHeadline(open);
    return;
  }
  // A newer version saved by another section with the same grid: keep working on top of it.
  const nv = open.version as VersionFile & { substations?: unknown; routes?: unknown; settings?: { grid?: unknown } };
  if (!leaving && v && open.version.version > v.basedOn && same(content({ substations: normaliseSubstations(nv.substations), routes: normaliseRoutes(nv.routes), settings: normaliseGridSettings(nv.settings?.grid) }), content(v.saved))) {
    patch({ basedOn: open.version.version });
    return;
  }
  useGrid.setState({ view: fromVersion(open, open.version) });
  void loadHeadline(open);
  refreshStats();
});

// ---------------------------------------------------------------------------------------------
// Route numbers (kept up to date by themselves).
// ---------------------------------------------------------------------------------------------
const statsKey = (r: ConnectionRoute, m: number): string => JSON.stringify([r.coordinates, m]);
const statsFor = new Map<string, RouteStats>();

function refreshStats(): void {
  const v = view();
  if (!v) return;
  const next: Record<string, RouteStats> = {};
  for (const r of v.routes) {
    const key = statsKey(r, v.settings.routeM);
    next[r.id] = statsFor.get(key) ?? { lengthKm: routeLengthKm(r.coordinates), properties: null, houses: null };
    if (!statsFor.has(key)) void loadStats(r, v.settings.routeM, key);
  }
  patch({ stats: next });
}

async function loadStats(r: ConnectionRoute, m: number, key: string): Promise<void> {
  const v = view();
  if (!v) return;
  const lons = r.coordinates.map((c) => c[0]);
  const lats = r.coordinates.map((c) => c[1]);
  const pad = m / 90_000 + 0.002;
  const box = [Math.min(...lons) - pad, Math.min(...lats) - pad, Math.max(...lons) + pad, Math.max(...lats) + pad];
  const base: RouteStats = { lengthKm: routeLengthKm(r.coordinates), properties: null, houses: null };
  try {
    const crossed = await api<{ count: number }>('/api/land/crossed', { method: 'POST', body: { coordinates: r.coordinates } });
    base.properties = crossed.count;
  } catch {
    /* left unknown */
  }
  try {
    if (box[2]! - box[0]! < 1 && box[3]! - box[1]! < 1) {
      const c = await api<{ candidates: { id: string; lon: number; lat: number; hint?: string }[] }>(`/api/dwelling-candidates?bbox=${box.map((x) => x!.toFixed(6)).join(',')}`);
      const records = normaliseDwellings((get().openAoi?.version as { dwellings?: unknown } | undefined)?.dwellings);
      const byCandidate = new Map(records.filter((x) => x.candidateId).map((x) => [x.candidateId!, x]));
      const points = [
        ...c.candidates.filter((p) => mayBeHouse(byCandidate.get(p.id)?.class ?? candidateClass(p))).map((p) => {
          const rec = byCandidate.get(p.id);
          return rec ? { lon: rec.lon, lat: rec.lat } : p;
        }),
        ...records.filter((x) => x.candidateId === null && mayBeHouse(x.class)),
      ];
      base.houses = pointsNearRoute(r.coordinates, points, m);
    }
  } catch {
    /* left unknown */
  }
  statsFor.set(key, base);
  const now = view();
  if (now?.routes.some((x) => x.id === r.id)) patch({ stats: { ...now.stats, [r.id]: base } });
}

// ---------------------------------------------------------------------------------------------
// Changes, undo and saving.
// ---------------------------------------------------------------------------------------------
type Snap = Pick<GridView, 'substations' | 'routes' | 'settings'> & { aoiId: string; rules: RuleSettings['transmission'] | null };
let undo: Snap[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<void> | null = null;

function scheduleSave(delay = SAVE_DELAY_MS): void {
  clearTimeout(timer);
  timer = setTimeout(() => void save(), delay);
}

function change(p: Partial<Pick<GridView, 'substations' | 'routes' | 'settings' | 'card' | 'drawing'>>): void {
  const v = view();
  if (!v) return;
  undo.push({ aoiId: v.aoiId, substations: v.substations, routes: v.routes, settings: v.settings, rules: null });
  if (undo.length > 200) undo.shift();
  noteChange('grid', p.substations ? 'Grid: substations' : p.routes ? 'Grid: routes' : 'Grid: a change');
  patch({ ...p, dirty: true, message: null, undoCount: undo.length });
  if (p.routes || p.settings) refreshStats();
  scheduleSave();
}

async function save(v: GridView | null = view()): Promise<void> {
  clearTimeout(timer);
  if (inFlight) {
    await inFlight;
    return save(view()?.aoiId === v?.aoiId ? view() : v);
  }
  if (!v || !v.dirty) return;
  const isCurrent = (): boolean => view()?.aoiId === v.aoiId && view()?.variationId === v.variationId;
  const rules = currentRules();
  const changed = content(v) !== content(v.saved);
  if (!changed && !v.rulesDirty) {
    if (isCurrent()) patch({ dirty: false });
    return;
  }
  if (isCurrent()) patch({ saving: true });
  const snapshot = content(v);
  const job = (async () => {
    try {
      const res = await api<{ version: number; savedAt: string; savedBy: string; label: string; substations: unknown; routes: unknown; settings: VersionFile['settings'] }>(
        `/api/aois/${v.aoiId}/variations/${v.variationId}/grid`,
        {
          method: 'POST',
          body: {
            basedOn: v.basedOn,
            label: 'Grid',
            substations: v.substations.map(({ by: _b, at: _a, ...x }) => x),
            routes: v.routes.map(({ by: _b, at: _a, ...x }) => x),
            grid: v.settings,
            ...(v.rulesDirty && rules ? { rules: { transmission: rules.transmission } } : {}),
          },
        },
      );
      if (!isCurrent()) return;
      const saved = { substations: normaliseSubstations(res.substations), routes: normaliseRoutes(res.routes), settings: v.settings };
      const now = view()!;
      const unchanged = content(now) === snapshot;
      patch({ basedOn: res.version, saved, ...(unchanged ? { substations: saved.substations, routes: saved.routes } : {}), saving: false, dirty: !unchanged, rulesDirty: false });
      useStore.setState((s) =>
        s.openAoi?.id === v.aoiId && s.openAoi.version
          ? { openAoi: { ...s.openAoi, version: { ...s.openAoi.version, version: res.version, savedAt: res.savedAt, savedBy: res.savedBy, label: res.label, substations: res.substations, routes: res.routes, settings: res.settings } as VersionFile } }
          : {},
      );
      if (!unchanged) scheduleSave();
    } catch (error) {
      if (!isCurrent()) return;
      const stale = error instanceof ApiFailure && error.status === 409 && error.code === 'stale';
      const now = view()!;
      undo = [];
      patch({
        ...now.saved,
        saving: false,
        dirty: false,
        rulesDirty: false,
        undoCount: 0,
        card: null,
        message: stale
          ? 'Someone else saved this AOI meanwhile, so your latest grid changes were undone. The AOI has been reloaded; please make them again.'
          : `Your latest grid changes could not be saved, so they were undone: ${errorText(error)}`,
      });
      if (stale) await aoiActions.refresh(v.aoiId);
    }
  })();
  inFlight = job;
  try {
    await job;
  } finally {
    inFlight = null;
  }
}

const newId = (prefix: string): string => {
  const b = new Uint8Array(5);
  globalThis.crypto.getRandomValues(b);
  return `${prefix}-${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
};
const r7 = (x: number): number => Math.round(x * 1e7) / 1e7;
const withLayout = (s: ProposedSubstation, layout: SubstationLayout | undefined): ProposedSubstation => {
  const { layout: _old, ...rest } = s;
  return layout ? { ...rest, layout } : rest;
};

export const gridActions = {
  /** Double-click: a proposed substation, its card open with the name ready to type. */
  addSubstation(lon: number, lat: number): void {
    const v = view();
    if (!v) return;
    const s: ProposedSubstation = { id: newId('ss'), name: nextSubstationName(v.substations), lon: r7(lon), lat: r7(lat), layout: defaultLayout() };
    change({ substations: [...v.substations, s], card: { kind: 'substation', id: s.id, rename: true } });
  },
  moveSubstation(id: string, lon: number, lat: number): void {
    const v = view();
    if (v) change({ substations: v.substations.map((s) => (s.id === id ? { ...s, lon: r7(lon), lat: r7(lat) } : s)) });
  },
  renameSubstation(id: string, name: string): void {
    const v = view();
    const n = name.trim().slice(0, 80);
    if (!v || !n || v.substations.find((s) => s.id === id)?.name === n) return;
    change({ substations: v.substations.map((s) => (s.id === id ? { ...s, name: n } : s)) });
  },
  /** The layout option (null: no layout, the substation is a point). Custom starts from the current size. */
  setLayoutOption(id: string, option: LayoutOptionId | null): void {
    const v = view();
    const s = v?.substations.find((x) => x.id === id);
    if (!v || !s || (s.layout?.option ?? null) === option) return;
    let layout: SubstationLayout | undefined;
    if (option) {
      const angle = s.layout?.angle ?? 0;
      const now = optionOf(s.layout ?? defaultLayout());
      layout = option === 'custom' ? { option, angle, lengthM: now.lengthM, widthM: now.widthM } : { option, angle };
    }
    change({ substations: v.substations.map((x) => (x.id === id ? withLayout(x, layout) : x)) });
  },
  /** A custom layout's size (metres, 20-500 each). */
  setCustomSize(id: string, size: { lengthM?: number; widthM?: number }): void {
    const v = view();
    const s = v?.substations.find((x) => x.id === id);
    if (!v || s?.layout?.option !== 'custom') return;
    const lengthM = Math.round(size.lengthM ?? s.layout.lengthM ?? 120);
    const widthM = Math.round(size.widthM ?? s.layout.widthM ?? 100);
    if (!okCustomSize(lengthM) || !okCustomSize(widthM) || (lengthM === s.layout.lengthM && widthM === s.layout.widthM)) return;
    change({ substations: v.substations.map((x) => (x.id === id ? withLayout(x, { ...s.layout!, lengthM, widthM }) : x)) });
  },
  /** Which way the HV side faces (degrees clockwise from north). */
  setAngle(id: string, angle: number): void {
    const v = view();
    const s = v?.substations.find((x) => x.id === id);
    if (!v || !s?.layout) return;
    const a = normaliseAngle(angle);
    if (a !== s.layout.angle) change({ substations: v.substations.map((x) => (x.id === id ? withLayout(x, { ...s.layout!, angle: a }) : x)) });
  },
  /** What "Face the connection" would face (null: nothing to face). */
  faceTargetOf(id: string): { lon: number; lat: number; what: string } | null {
    const v = view();
    const s = v?.substations.find((x) => x.id === id);
    return v && s ? faceTarget(s, v.routes, v.substations, stationsNear) : null;
  },
  /** Turns the HV side toward the connection; the words for what it now faces, or null when there is nothing. */
  faceConnection(id: string): string | null {
    const v = view();
    const s = v?.substations.find((x) => x.id === id);
    const t = gridActions.faceTargetOf(id);
    if (!v || !s?.layout || !t) return null;
    gridActions.setAngle(id, bearingDeg([s.lon, s.lat], [t.lon, t.lat]));
    return t.what;
  },
  /** "Add a substation": the next map click (with Grid in front) puts one there. */
  startPlacing: (): void => patch({ placing: true, drawing: null, card: null }),
  stopPlacing(): void {
    if (view()?.placing) patch({ placing: false });
  },
  /** The click while placing: the substation goes there (as a double-click does). False when not placing. */
  placeSubstation(lon: number, lat: number): boolean {
    if (!view()?.placing) return false;
    patch({ placing: false });
    gridActions.addSubstation(lon, lat);
    return true;
  },
  removeSubstation(id: string): void {
    const v = view();
    if (v) change({ substations: v.substations.filter((s) => s.id !== id), card: null });
  },
  // ---- routes ----
  startRoute: (): void => patch({ drawing: [], placing: false, card: null }),
  addCorner(lon: number, lat: number): void {
    const d = view()?.drawing;
    if (d) patch({ drawing: [...d, [lon, lat]] });
  },
  undoCorner(): void {
    const d = view()?.drawing;
    if (d?.length) patch({ drawing: d.slice(0, -1) });
  },
  cancelRoute: (): void => patch({ drawing: null }),
  finishRoute(): string | null {
    const v = view();
    const d = v?.drawing;
    if (!v || !d) return null;
    if (d.length < 2) return 'A route needs at least two corners.';
    const n = v.routes.length + 1;
    const r: ConnectionRoute = { id: newId('rt'), name: `Connection route ${n}`, coordinates: d.map((p) => [r7(p[0]!), r7(p[1]!)] as [number, number]) };
    change({ routes: [...v.routes, r], drawing: null, card: { kind: 'route', id: r.id } });
    return null;
  },
  renameRoute(id: string, name: string): void {
    const v = view();
    const n = name.trim().slice(0, 80);
    if (!v || !n || v.routes.find((r) => r.id === id)?.name === n) return;
    change({ routes: v.routes.map((r) => (r.id === id ? { ...r, name: n } : r)) });
  },
  removeRoute(id: string): void {
    const v = view();
    if (v) change({ routes: v.routes.filter((r) => r.id !== id), card: null });
  },
  setRouteDistance(m: number): void {
    const v = view();
    if (v && m !== v.settings.routeM) change({ settings: { ...v.settings, routeM: Math.max(0, Math.min(5000, Math.round(m))) } });
  },
  /** The transmission rule (switch or distance): the land follows at once; saved with the next Grid save. */
  setTransmission(rule: { on?: boolean; m?: number }): void {
    const v = view();
    const rules = currentRules();
    if (!v || !rules) return;
    undo.push({ aoiId: v.aoiId, substations: v.substations, routes: v.routes, settings: v.settings, rules: rules.transmission });
    noteChange('grid', 'Grid: transmission line distance');
    turbineActions.adoptRules({ transmission: { ...rules.transmission, ...rule } });
    patch({ dirty: true, rulesDirty: true, undoCount: undo.length });
    scheduleSave();
  },
  openCard: (card: GridCard | null): void => patch({ card }),
  closeCard: (): void => patch({ card: null }),
  undo(): void {
    const v = view();
    const last = undo.at(-1);
    if (!v || !last || last.aoiId !== v.aoiId) return;
    undo.pop();
    if (last.rules) turbineActions.adoptRules({ transmission: last.rules });
    patch({ substations: last.substations, routes: last.routes, settings: last.settings, dirty: true, rulesDirty: v.rulesDirty || !!last.rules, undoCount: undo.length });
    refreshStats();
    scheduleSave();
  },
  dismissMessage: (): void => patch({ message: null }),
  flush: (): Promise<void> => save(),
};

/** Grid is on (and no layout edit). */
export const gridOn = (s = get()): boolean => !s.editor && sectionsOf(s.openAoi).includes('grid');

// Leaving the section (another one in front, Grid off, a layout edit) stops "Add a substation".
useStore.subscribe((s) => {
  if (view()?.placing && (!gridOn(s) || focusOf(s.openAoi) !== 'grid')) gridActions.stopPlacing();
});
export { DEFAULT_GRID };

registerUndo('grid', {
  count: () => undo.length,
  undo: () => gridActions.undo(),
  capture: (): Snap | null => {
    const v = view();
    return v && { aoiId: v.aoiId, substations: v.substations, routes: v.routes, settings: v.settings, rules: currentRules()?.transmission ?? null };
  },
  restore: (s) => {
    const v = view();
    const r = s as Snap | null;
    if (!v || !r || r.aoiId !== v.aoiId) return;
    undo.push({ aoiId: v.aoiId, substations: v.substations, routes: v.routes, settings: v.settings, rules: currentRules()?.transmission ?? null });
    if (undo.length > 200) undo.shift();
    noteChange('grid', 'Grid: redo');
    if (r.rules) turbineActions.adoptRules({ transmission: r.rules });
    patch({ substations: r.substations, routes: r.routes, settings: r.settings, dirty: true, rulesDirty: v.rulesDirty || !!r.rules, message: null, undoCount: undo.length });
    refreshStats();
    scheduleSave();
  },
});
