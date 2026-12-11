// The open AOI's turbines (section rethink, docs/spec/05-section-rethink.md "Turbines"): follows the open AOI, loads
// the land rule shapes near its boundary, keeps the available land and the turbine problems up to date by
// themselves in a worker (boundary, houses, rules, keep-outs, turbines, model or wind changed), runs "Generate
// layout" / "Fill the free land again" with progress and cancel, and saves every change in the background (about
// 5 s after the last one; at once after generating). A failed save rolls back with a message; Undo takes back the
// last change of this session. No React, no map: the screens read `useStore().turbines` and call `turbineActions`.
import { ruleDataHere, ruleUsableHere, usesVictorianRules } from '../state/states';
import { sendsEpsg } from '../projection';
import { noteChange, registerUndo } from '../state/undo';
import { terrainGrid } from '../terrainGrid';
import { airportBufferShape } from '../reference/airportBuffer';
import { choicesOf, useRunways } from '../airports/runwayActions';
import { withoutChosenAirports } from '@webgis/geometry/runways';
import type { MultiPolygon, Polygon } from 'geojson';
import type { ExclusionReason, RuleSourceFeature } from '@webgis/geometry/land';
import { CATEGORY_RULE_LAYERS, RULE_INFO, existingSize, isCategoryRule, type ExistingSize, type IndexedRuleKey, type LandRuleKey, type RuleSettings } from '@webgis/geometry/rules';
import { WETLAND_SEARCH_M, drawnWetlandSources, effectiveWetlands, normaliseWetlands, wetlandCorridors, wetlandSetbacks, type EffectiveWetland } from '@webgis/geometry/wetlands';
import { ruleSourceBox } from '@webgis/geometry/land';
import type { TerrainGrid } from '@webgis/geometry/terrain';
import { GenerationCancelled, normaliseKeepOuts, normaliseTurbineSettings, normaliseTurbines, type ExistingSpacing, type KeepOut, type StoredTurbine, type TurbineModel, type TurbineSettings, type WindSetting } from '@webgis/geometry/turbines';
import { existingSpacings } from '@webgis/geometry/existingTurbines';
import { activeLayout, addLayout, deleteLayout, importLayout, readLayouts, renameLayout, switchLayout, type TurbineLayouts } from '@webgis/geometry/turbineLayouts';
import { existingKey } from './existingTurbineLoader';
import { api, ApiFailure, errorText } from '../api';
import { aoiActions } from '../aoi/aoiActions';
import type { AoiDetail, VersionFile } from '../aoi/types';
import { candidatesNear } from '../dwellings/dwellingActions';
import { computeEffective, readSetbacks } from '../dwellings/dwellingState';
import { useStore, type OpenAoi } from '../state/store';
import { RuleSourceCache, loadRuleSources } from './ruleSources';
import { TurbineEngineClient, type TurbineWorkerLike } from './turbineClient';
import { accionaShown, shownView } from './shownLayout';
import { showProjectLayout } from './projectLayoutLoader';
import {
  addKeepOut,
  addTurbine,
  circlesOf,
  currentLayouts,
  hasChanges,
  landInput,
  layoutsKey,
  moveTurbine,
  removeKeepOut,
  removeTurbines,
  sameKeepOuts,
  sameTurbines,
  saveBody,
  setKept,
  setRule,
  viewFromVersion,
  type RuleChange,
  type TurbineView,
} from './turbineState';

const set = useStore.setState;
const get = useStore.getState;

/** Save this long after the last change (like dwellings). */
export const SAVE_DELAY_MS = 5000;

export const ruleSourceCache = new RuleSourceCache(async (key, box) => {
  const bbox = box.map((v) => v.toFixed(6)).join(',');
  // Another state's category shapes (Queensland's vegetation, heritage) come from its own land rules index, each
  // naming its layer; Victoria's from the reference layers below.
  if (!isCategoryRule(key) || !usesVictorianRules()) return api<{ version: string | null; features: RuleSourceFeature[] }>(`/api/land-rules/${key}?bbox=${bbox}`);
  // A reference section's layers, read from their sources near the AOI; each feature says its layer.
  const parts = await Promise.all(
    CATEGORY_RULE_LAYERS[key].map(async ({ layerId }) => {
      const r = await api<{ features: RuleSourceFeature[] }>(`/api/reference/${layerId}?bbox=${bbox}`);
      return r.features.map((f) => ({ ...f, a: { ...(f.a ?? {}), layer: layerId } }));
    }),
  );
  return { version: null, features: parts.flat() };
});

const boundaryOf = (open: OpenAoi | null): Polygon | MultiPolygon | null => open?.version?.derived?.boundary ?? null;

/** The open AOI's airport buffer as the land rule draws it (null while off, or before its shapes have loaded). */
export function airportBuffer(s = get()): MultiPolygon | null {
  const tv = s.turbines;
  if (!tv || !s.openAoi || tv.aoiId !== s.openAoi.id || tv.variationId !== s.openAoi.variationId) return null;
  const rule = tv.settings.rules.airports;
  if (!rule.on) return null;
  return airportBufferShape(roundBufferSources(s.openAoi), rule.m ?? RULE_INFO.airports.defaultM, boundaryOf(s.openAoi));
}

/** The airport points and runway middles that keep their round buffer (runways with a chosen size lose theirs). */
let roundMemo: { src: unknown; choices: unknown; value: RuleSourceFeature[] | undefined } | null = null;
function roundBufferSources(open: OpenAoi | null): RuleSourceFeature[] | undefined {
  const choices = choicesOf(open);
  if (!roundMemo || roundMemo.src !== sources.airports || roundMemo.choices !== choices) {
    roundMemo = { src: sources.airports, choices, value: sources.airports && Object.keys(choices).length ? withoutChosenAirports(sources.airports, choices) : sources.airports };
  }
  return roundMemo.value;
}

/** The ground elevations near the open AOI, when loaded (Airports' runway card and 3D view). */
export const currentTerrain = (): TerrainGrid | null | undefined => terrain;

function patch(p: Partial<TurbineView>): void {
  set((s) => (s.turbines ? { turbines: { ...s.turbines, ...p } } : {}));
}

// ---------------------------------------------------------------------------------------------
// The worker and what it is fed.
// ---------------------------------------------------------------------------------------------
let client: TurbineEngineClient | null = null;
let clientFor: string | null = null;
/** Rule shapes for the open AOI as they arrive. */
let sources: Partial<Record<IndexedRuleKey, RuleSourceFeature[]>> = {};
/**
 * Ground elevations around the open AOI for "Steep ground or valley" (loaded when the rule is on): undefined while
 * not loaded, null when this computer has none.
 */
let terrain: TerrainGrid | null | undefined;
let terrainBoundary: unknown = null;

const fromB64 = (s: string): Float32Array => {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
};

/** Loads the elevations near the AOI once per boundary (only while the terrain rule is on). */
function loadTerrain(open: OpenAoi): void {
  const boundary = boundaryOf(open);
  if (!boundary || terrainBoundary === boundary) return;
  terrainBoundary = boundary;
  terrain = undefined;
  const aoiId = open.id;
  void terrainGrid(boundary)
    .then((r) => {
      if (terrainBoundary !== boundary || get().turbines?.aoiId !== aoiId) return;
      terrain = { id: r.id, x0: r.x0, y0: r.y0, step: r.step, cols: r.cols, rows: r.rows, z: fromB64(r.z), wind: r.wind ? fromB64(r.wind) : null };
      runLand();
    })
    .catch((error: unknown) => {
      if (terrainBoundary !== boundary || get().turbines?.aoiId !== aoiId) return;
      terrain = null;
      runLand();
      if (!(error instanceof ApiFailure && error.code === 'no-elevation')) {
        const tv = get().turbines;
        if (tv) patch({ land: { ...tv.land, message: `Ground elevations could not be loaded, so steep ground and valleys are not left out: ${errorText(error)}` } });
      }
    });
}

/** House circles for the open AOI (from the Dwellings section when it is loaded, else worked out here). */
let ownEffective: ReturnType<typeof computeEffective> | null = null;

/** Replaceable in tests (no Worker there). */
export let makeWorker: () => TurbineWorkerLike | null = () => {
  try {
    return sendsEpsg(new Worker(new URL('./turbineWorker.ts', import.meta.url), { type: 'module' })) as unknown as TurbineWorkerLike;
  } catch {
    return null;
  }
};
export function setWorkerFactory(factory: () => TurbineWorkerLike | null): void {
  makeWorker = factory;
}

function ensureClient(key: string): TurbineEngineClient | null {
  if (client && clientFor === key) return client;
  client?.terminate();
  client = null;
  clientFor = key;
  const worker = makeWorker();
  if (!worker) return null;
  client = new TurbineEngineClient(worker);
  client.onLand = (land, problems) => {
    patch({ land: { status: land.waitingFor.length ? 'loading' : 'ready', message: get().turbines?.land.message ?? null, summary: land }, ...(problems ? { problems } : {}) });
  };
  client.onProblems = (problems) => patch({ problems });
  client.onError = (message) => patch({ land: { ...(get().turbines?.land ?? { summary: null }), status: 'error', message: `The available land could not be worked out: ${message}` } });
  return client;
}

function circles(): ReturnType<typeof circlesOf> {
  const s = get();
  const dv = s.dwellings;
  const tv = s.turbines;
  if (dv && tv && dv.aoiId === tv.aoiId && dv.variationId === tv.variationId && dv.status === 'ready') return circlesOf(dv.effective);
  return ownEffective ? circlesOf(ownEffective) : [];
}

/** Per-wetland setbacks: the Brolga & wetlands working copy when it is this AOI's and loaded, else the saved answers. */
let wetlandMemo: { key: unknown[]; effective: EffectiveWetland[] } | null = null;
/** Brolga breeding records near the open AOI (for the "suggested breeding wetland" default). */
let breedingRecords: RuleSourceFeature[] = [];

function wetlandPart(tv: TurbineView): { setbacks: Record<string, { m: number; label: string }>; drawn: RuleSourceFeature[]; corridors: { a: string; b: string; m: number }[] } | undefined {
  const s = get();
  if (!sources.wetlands) return undefined;
  const wv = s.wetlands;
  const mine = wv && wv.aoiId === tv.aoiId && wv.variationId === tv.variationId;
  const records = mine ? wv.records : normaliseWetlands((s.openAoi?.version as { wetlands?: unknown } | undefined)?.wetlands);
  const boundary = boundaryOf(s.openAoi);
  const m = tv.settings.rules.wetlands.m ?? 50;
  let effective: EffectiveWetland[];
  if (mine && wv.status === 'ready' && wv.sources === sources.wetlands) effective = wv.effective;
  else {
    const key = [boundary, sources.wetlands, records, m, breedingRecords];
    if (!wetlandMemo || wetlandMemo.key.some((v, i) => v !== key[i])) wetlandMemo = { key, effective: effectiveWetlands(boundary, sources.wetlands, records, m, WETLAND_SEARCH_M, breedingRecords) };
    effective = wetlandMemo.effective;
  }
  return { setbacks: wetlandSetbacks(effective), drawn: drawnWetlandSources(records) as RuleSourceFeature[], corridors: wetlandCorridors(effective) };
}

/**
 * The existing wind farms' turbines near the open AOI with their ellipses, for the "Existing turbines' spacing" rule
 * (sized by the rule's rotor diameters, at least this AOI's minimum, and turned to its wind, as drawn): null while they are being read (the rule
 * waits), [] when none or unreadable. Kept while the list, model and wind are the same.
 */
let existingMemo: { list: unknown; model: TurbineModel; wind: WindSetting; size: ExistingSize; value: ExistingSpacing[] } | null = null;
function existingInput(s: ReturnType<typeof get>, tv: TurbineView): ExistingSpacing[] | null {
  const ex = tv.existing;
  const k = s.openAoi ? existingKey(s.openAoi.id, boundaryOf(s.openAoi)) : null;
  if (!k) return [];
  if (!ex || ex.key !== k.key || ex.status === 'loading') return null;
  if (ex.status === 'error') return [];
  const { turbine: model, wind } = tv.settings;
  const size = existingSize(tv.settings.rules);
  if (!existingMemo || existingMemo.list !== ex.list || JSON.stringify([existingMemo.model, existingMemo.wind.fromDeg, existingMemo.size]) !== JSON.stringify([model, wind.fromDeg, size])) {
    existingMemo = { list: ex.list, model, wind, size, value: existingSpacings(ex.list, model, wind, size) };
  }
  return existingMemo.value;
}

/** Works the land out again (the worker recomputes only what changed). */
function runLand(): void {
  const s = get();
  const tv = s.turbines;
  if (!tv || !client) return;
  if (tv.settings.rules.terrain?.on && s.openAoi) loadTerrain(s.openAoi); // once per boundary (Undo can switch it on)
  // Runways with a chosen size (Airports): their surfaces join the airports rule, checked against this turbine's tip.
  // With the ACCIONA layout on screen: its machine, and its own turbines are not a neighbour's (shownLayout.ts).
  const shown = shownView(tv);
  const choices = choicesOf(s.openAoi);
  const runways = Object.keys(choices).length ? { runways: { choices, turbine: { hubM: shown.settings.turbine.hubM, rotorM: shown.settings.turbine.rotorM } } } : {};
  if (runways.runways && s.openAoi) loadTerrain(s.openAoi);
  const existingTurbines = existingInput(s, shown);
  client.updateLand({ ...landInput(boundaryOf(s.openAoi), tv, sources, circles(), wetlandPart(tv), terrain), ...runways, existingTurbines });
  if (tv.land.status === 'ready') patch({ land: { ...tv.land, status: 'updating' } });
}

function sendTurbines(): void {
  const tv = get().turbines;
  if (!tv || !client) return;
  client.setTurbines({ turbines: tv.turbines, model: tv.settings.turbine, wind: tv.settings.wind });
}

let loadSeq = 0;

async function load(open: OpenAoi): Promise<void> {
  const seq = ++loadSeq;
  const boundary = boundaryOf(open);
  const version = open.version;
  if (!version) return;
  const settings = normaliseTurbineSettings(version.settings, ruleDataHere());
  const mine = (): boolean => seq === loadSeq && get().turbines?.aoiId === open.id;
  const failed: IndexedRuleKey[] = [];
  if ((get().turbines?.settings.rules.terrain ?? settings.rules.terrain).on) loadTerrain(open);
  // Brolga breeding records near the AOI (the suggested-breeding default of the wetlands rule).
  const recordBox = ruleSourceBox(boundary, WETLAND_SEARCH_M);
  if (recordBox)
    void api<{ features: RuleSourceFeature[] }>(`/api/land-rules/brolgaBreeding?bbox=${recordBox.map((v) => v.toFixed(6)).join(',')}`)
      .then((r) => {
        if (!mine()) return;
        breedingRecords = r.features;
        runLand();
      })
      .catch(() => undefined);
  // House circles: the Dwellings section's when loaded; otherwise candidates near the boundary plus the records.
  void candidatesNear(boundary)
    .then((candidates) => {
      if (!mine()) return;
      ownEffective = computeEffective(boundary, candidates, version.dwellings ?? [], readSetbacks(version.settings?.setbacks));
      runLand();
    })
    .catch(() => undefined); // without the dwelling index the land is worked out without houses (the Dwellings section says why)
  // The working copy's rules when it is this AOI's: a rule just switched on in "What limits the land" (Queensland's
  // vegetation and heritage) is not saved yet, but its shapes are needed now.
  const working = get().turbines;
  await loadRuleSources(
    ruleSourceCache,
    boundary,
    working && working.aoiId === open.id ? working.settings.rules : settings.rules,
    (key, features) => {
      if (!mine()) return;
      sources = { ...sources, [key]: features };
      runLand();
    },
    (key) => {
      if (!mine()) return;
      // Left out (as if it had no shapes) so the rest of the land still appears; the message says so.
      failed.push(key);
      sources = { ...sources, [key]: [] };
      runLand();
    },
  );
  if (!mine() || failed.length === 0) return;
  const tv = get().turbines!;
  patch({
    land: {
      ...tv.land,
      message: `These land rules could not be loaded, so the land shown leaves them out: ${failed.map((k) => RULE_INFO[k].name.toLowerCase()).join(', ')}. (The land rules index may not be built yet, or the server needs a restart.)`,
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Undo (this session) and background saving.
// ---------------------------------------------------------------------------------------------
interface Snapshot {
  aoiId: string;
  variationId: string;
  turbines: StoredTurbine[];
  keepOuts: KeepOut[];
  settings: TurbineSettings;
  layouts: TurbineLayouts;
}
let undo: Snapshot[] = [];
const UNDO_LIMIT = 200;
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<void> | null = null;

function scheduleSave(delay = SAVE_DELAY_MS): void {
  clearTimeout(timer);
  timer = setTimeout(() => void save(), delay);
}

/**
 * A change: remembered for Undo, shown at once (land and problems follow by themselves), saved in the background.
 * `words` name it in the AOI's Undo when the version label is too general ("Turbines: switch to Layout B").
 */
function change(p: Partial<Pick<TurbineView, 'turbines' | 'keepOuts' | 'settings' | 'layouts'>>, label: string, saveNow = false, words?: string): void {
  const tv = get().turbines;
  if (!tv) return;
  undo.push({ aoiId: tv.aoiId, variationId: tv.variationId, turbines: tv.turbines, keepOuts: tv.keepOuts, settings: tv.settings, layouts: tv.layouts });
  if (undo.length > UNDO_LIMIT) undo.shift();
  noteChange('turbines', words ?? (label.includes(':') ? label : label.startsWith('Wind ') ? `Wind: ${label.slice(5).toLowerCase()}` : `Turbines: ${label.toLowerCase()}`));
  patch({ ...p, dirty: true, message: null, undoCount: undo.length, pendingLabel: strongerLabel(tv.pendingLabel, label) });
  if (p.turbines || p.settings) sendTurbines();
  if (p.keepOuts || p.settings) runLand();
  scheduleSave(saveNow ? 0 : SAVE_DELAY_MS);
}

/** One version per batch: its label names the biggest change in it. */
const LABEL_ORDER = ['Turbine layouts', 'Generate layout', 'Land rules', 'Turbine model', 'Wind direction', 'Edit turbines'];
const strongerLabel = (a: string | null, b: string): string => (a && LABEL_ORDER.indexOf(a) < LABEL_ORDER.indexOf(b) ? a : b);

/** Saves the working copy (the current one by default) if it differs from what is saved. */
async function save(view: TurbineView | null = get().turbines): Promise<void> {
  clearTimeout(timer);
  if (inFlight) {
    await inFlight;
    return save(get().turbines?.aoiId === view?.aoiId ? get().turbines : view);
  }
  if (!view || !view.dirty) return;
  const isCurrent = (): boolean => get().turbines?.aoiId === view.aoiId && get().turbines?.variationId === view.variationId;
  if (!hasChanges(view)) {
    if (isCurrent()) patch({ dirty: false, pendingLabel: null });
    return;
  }
  const snapshot = { turbines: view.turbines, keepOuts: view.keepOuts, settings: view.settings, layouts: view.layouts };
  if (isCurrent()) patch({ saving: true });
  const job = (async () => {
    try {
      const res = await api<{ version: number; savedAt: string; savedBy: string; label: string; turbines: StoredTurbine[]; keepOuts: KeepOut[]; turbineLayouts?: unknown; settings: VersionFile['settings'] }>(
        `/api/aois/${view.aoiId}/variations/${view.variationId}/turbines`,
        { method: 'POST', body: saveBody(view, view.pendingLabel ?? 'Edit turbines') },
      );
      if (!isCurrent()) return;
      const now = get().turbines!;
      const savedCopy = { turbines: normaliseTurbines(res.turbines), keepOuts: normaliseKeepOuts(res.keepOuts), settings: normaliseTurbineSettings(res.settings), layouts: readLayouts(res) };
      const unchanged = now.turbines === snapshot.turbines && now.keepOuts === snapshot.keepOuts && now.settings === snapshot.settings && now.layouts === snapshot.layouts;
      patch({
        basedOn: res.version,
        saved: savedCopy,
        // Who and when come back from the server; changes made meanwhile are kept.
        ...(unchanged ? { turbines: savedCopy.turbines, keepOuts: savedCopy.keepOuts, layouts: savedCopy.layouts } : {}),
        saving: false,
        dirty: !unchanged,
        pendingLabel: unchanged ? null : now.pendingLabel,
        message: null,
      });
      // The open AOI now shows the new version (history and summary), without reloading its land.
      set((s) =>
        s.openAoi?.id === view.aoiId && s.openAoi.version
          ? { openAoi: { ...s.openAoi, version: { ...s.openAoi.version, version: res.version, savedAt: res.savedAt, savedBy: res.savedBy, label: res.label, turbines: res.turbines, keepOuts: res.keepOuts, ...(res.turbineLayouts !== undefined ? { turbineLayouts: res.turbineLayouts } : {}), settings: res.settings } } }
          : {},
      );
      if (!unchanged) scheduleSave();
      void api<AoiDetail>(`/api/aois/${view.aoiId}`)
        .then((detail) => set((s) => (s.openAoi?.id === view.aoiId ? { openAoi: { ...s.openAoi, detail } } : {})))
        .catch(() => undefined);
    } catch (error) {
      if (!isCurrent()) return;
      const stale = error instanceof ApiFailure && error.status === 409 && error.code === 'stale';
      const now = get().turbines!;
      undo = [];
      patch({
        turbines: now.saved.turbines,
        keepOuts: now.saved.keepOuts,
        settings: now.saved.settings,
        layouts: now.saved.layouts,
        saving: false,
        dirty: false,
        pendingLabel: null,
        undoCount: 0,
        message: stale
          ? 'Someone else saved this AOI meanwhile, so your latest turbine changes were undone. The AOI has been reloaded; please make them again.'
          : `Your latest turbine changes could not be saved, so they were undone: ${errorText(error)}`,
      });
      sendTurbines();
      runLand();
      if (stale) await aoiActions.refresh(view.aoiId);
    }
  })();
  inFlight = job;
  try {
    await job;
  } finally {
    inFlight = null;
  }
}

// ---------------------------------------------------------------------------------------------
// Following the open AOI and the dwellings.
// ---------------------------------------------------------------------------------------------
useStore.subscribe((s, prev) => {
  if (s.openAoi !== prev.openAoi) follow(s.openAoi, prev.openAoi);
  else if (s.dwellings !== prev.dwellings && s.dwellings?.effective !== prev.dwellings?.effective && s.turbines && s.dwellings?.aoiId === s.turbines.aoiId) runLand();
  // A wetland answer, a drawn wetland or the wetlands arriving: the per-wetland setbacks follow.
  if (s.openAoi === prev.openAoi && s.wetlands !== prev.wetlands && s.wetlands?.effective !== prev.wetlands?.effective && s.turbines && s.wetlands?.aoiId === s.turbines.aoiId) runLand();
  // The existing wind farms' turbines near the AOI arriving (existingTurbineLoader): "Existing turbines' spacing".
  if (s.openAoi === prev.openAoi && s.turbines && s.turbines.existing !== prev.turbines?.existing && s.turbines.aoiId === prev.turbines?.aoiId) runLand();
  // The ACCIONA layout came on screen or left it: whose turbines count as neighbours changes.
  else if (s.openAoi === prev.openAoi && s.turbines && accionaShown(s.turbines)?.layout !== accionaShown(prev.turbines)?.layout) runLand();
});

/** The layout on screen can be edited: one of the AOI's own, not the read-only ACCIONA layout. */
const editable = (): TurbineView | null => {
  const tv = get().turbines;
  return tv && !accionaShown(tv) ? tv : null;
};

// A runway size chosen, changed or taken back in Airports: the land follows at once.
useRunways.subscribe((r, prev) => {
  if (r.pending !== prev.pending && get().turbines) runLand();
});

/** Whether a version holds exactly the turbines, keep-outs and turbine settings this copy was saved with. */
function sameAsSaved(tv: TurbineView, version: VersionFile): boolean {
  const s = normaliseTurbineSettings(version.settings, ruleDataHere());
  return (
    sameTurbines(normaliseTurbines(version.turbines), tv.saved.turbines) &&
    sameKeepOuts(normaliseKeepOuts(version.keepOuts), tv.saved.keepOuts) &&
    JSON.stringify(s) === JSON.stringify(tv.saved.settings) &&
    layoutsKey(readLayouts(version)) === layoutsKey(tv.saved.layouts)
  );
}

function follow(open: OpenAoi | null, prevOpen: OpenAoi | null): void {
  const tv = get().turbines;
  const leaving = tv && (open?.id !== tv.aoiId || open?.variationId !== tv.variationId);
  if (leaving && tv.dirty) void save(tv);
  if (leaving) {
    undo = [];
    sources = {};
    breedingRecords = [];
    ownEffective = null;
    terrain = undefined;
    terrainBoundary = null;
    client?.terminate();
    client = null;
    clientFor = null;
  }
  if (!open || !open.version) {
    if (tv && leaving) set({ turbines: null });
    return;
  }
  const version = open.version;
  const same = tv && !leaving && tv.basedOn === version.version;
  if (same) {
    // Same version (after our own save, or the boundary arriving): the land follows a new boundary.
    if (boundaryOf(open) !== boundaryOf(prevOpen)) {
      void load(open);
      runLand();
    }
    return;
  }
  // A newer version whose turbines, keep-outs and turbine settings are what this copy was based on (saved by
  // another section, for example Dwellings): keep working on top of it, unsaved changes included.
  if (tv && !leaving && version.version > tv.basedOn && sameAsSaved(tv, version)) {
    patch({ basedOn: version.version });
    if (boundaryOf(open) !== boundaryOf(prevOpen)) {
      void load(open);
      runLand();
    }
    return;
  }
  // A version saved elsewhere with other turbines (or a layout edit): reload the working copy, keep the worker.
  set({ turbines: viewFromVersion(open.id, open.variationId ?? '', version, leaving ? null : tv) });
  if (!ensureClient(`${open.id}/${open.variationId}`)) {
    patch({ land: { status: 'unavailable', message: 'The available land cannot be worked out in this browser.', summary: null } });
    return;
  }
  sendTurbines();
  runLand();
  if (leaving || !tv || boundaryOf(open) !== boundaryOf(prevOpen)) void load(open);
}

// ---------------------------------------------------------------------------------------------
// What the screens call.
// ---------------------------------------------------------------------------------------------
export const turbineActions = {
  /** "Generate layout" / "Fill the free land again": kept turbines stay; the others are replaced. Saved at once. */
  async generate(): Promise<void> {
    const tv = editable();
    if (!tv || !client || tv.generation) return;
    if (tv.land.status !== 'ready' && tv.land.status !== 'updating') {
      patch({ message: 'The available land is still being worked out. Try again in a moment.' });
      return;
    }
    patch({ generation: { fraction: 0, message: 'Starting' }, message: null });
    try {
      const { result, problems } = await client.generate(
        { turbines: tv.turbines, model: tv.settings.turbine, wind: tv.settings.wind },
        (p) => patch({ generation: p }),
      );
      if (get().turbines?.aoiId !== tv.aoiId) return;
      patch({ generation: null });
      change({ turbines: result.turbines }, 'Generate layout', true);
      // The search is counted in moves, so a layout can be repeated; only its time limit (a very slow moment) cuts it short.
      patch({ problems, ...(result.stoppedEarly ? { message: 'The search for more turbines took too long on this computer and was stopped. This is the best layout it had found; filling again may place a few more.' } : {}) });
    } catch (error) {
      if (get().turbines?.aoiId !== tv.aoiId) return;
      patch({ generation: null, message: error instanceof GenerationCancelled ? null : `The layout could not be generated: ${(error as Error).message}` });
    }
  },

  /** Stops a running generation; nothing changes. */
  cancelGenerate(): void {
    client?.cancel();
  },

  /** "Why can't I put one here?": the rules covering a point, in words (["Outside the AOI"] outside). */
  async whyExcluded(lon: number, lat: number): Promise<ExclusionReason[]> {
    return client ? client.why(lon, lat) : [];
  },

  addTurbine(lon: number, lat: number): void {
    const tv = editable();
    if (tv) change({ turbines: addTurbine(tv.turbines, lon, lat) }, 'Edit turbines');
  },
  moveTurbine(id: string, lon: number, lat: number): void {
    const tv = editable();
    if (tv) change({ turbines: moveTurbine(tv.turbines, id, lon, lat) }, 'Edit turbines');
  },
  removeTurbines(ids: string[]): void {
    const tv = editable();
    if (tv && ids.length) change({ turbines: removeTurbines(tv.turbines, ids) }, 'Edit turbines');
  },
  /** "Kept when refilling - release" (kept: false), or keep again. */
  setKept(ids: string[], kept: boolean): void {
    const tv = editable();
    if (tv && ids.length) change({ turbines: setKept(tv.turbines, ids, kept) }, 'Edit turbines');
  },
  /** "Unlock all turbines": every turbine of this layout may be placed again by the next fill; none moves now. */
  releaseAll(): void {
    const tv = editable();
    if (!tv || tv.generation) return;
    const ids = tv.turbines.filter((t) => t.kept).map((t) => t.id);
    if (ids.length) change({ turbines: setKept(tv.turbines, ids, false) }, 'Edit turbines', false, `Turbines: release ${ids.length} kept`);
  },
  addKeepOut(geometry: Polygon): void {
    const tv = get().turbines;
    if (tv) change({ keepOuts: addKeepOut(tv.keepOuts, geometry as unknown as KeepOut['geometry']) }, 'Edit turbines');
  },
  removeKeepOut(id: string): void {
    const tv = get().turbines;
    if (tv) change({ keepOuts: removeKeepOut(tv.keepOuts, id) }, 'Edit turbines');
  },
  /** A rule's switch or distance (the roll-up's switches; distances are set in the section they belong to). */
  setRule(key: LandRuleKey, rule: RuleChange, label = 'Land rules'): void {
    const tv = get().turbines;
    if (!tv) return;
    // A rule built on Victorian data cannot be switched on in a state without that data (Queensland), unless the
    // state has its own data for it (catalog/states.json "stateRules").
    if (rule.on && !ruleUsableHere(key)) return;
    const rules = setRule(tv.settings.rules, key, rule);
    // Steep ground or valley switched on: its elevations load first (the land waits for them).
    if (key === 'terrain' && rules.terrain.on && get().openAoi) loadTerrain(get().openAoi!);
    change({ settings: { ...tv.settings, rules } }, label);
    // A longer distance may need shapes from further out; a category rule switched on loads its shapes then.
    const open = get().openAoi;
    if (open && (rule.m !== undefined || (isCategoryRule(key) && rule.on))) void load(open);
  },
  /**
   * Rules set and saved by another section (Brolga & wetlands): taken into the working copy and into what this copy
   * counts as saved, so the land follows at once and Turbines neither saves them again nor reloads over them.
   */
  adoptRules(partial: Partial<RuleSettings>): void {
    const tv = get().turbines;
    if (!tv) return;
    const rules = { ...tv.settings.rules, ...partial };
    patch({ settings: { ...tv.settings, rules }, saved: { ...tv.saved, settings: { ...tv.saved.settings, rules: { ...tv.saved.settings.rules, ...partial } } } });
    runLand();
    const open = get().openAoi;
    if (open && Object.values(partial).some((r) => r && (r as { m?: number }).m !== undefined)) void load(open);
  },
  setTurbineModel(model: TurbineModel): void {
    const tv = get().turbines;
    if (tv) change({ settings: { ...tv.settings, turbine: model } }, 'Turbine model');
  },
  setWind(wind: WindSetting): void {
    const tv = get().turbines;
    if (tv) change({ settings: { ...tv.settings, wind } }, 'Wind direction');
  },
  /** Undo / redo of a wind source switch the server made (Bureau rose): the wind setting back, saved as a new version; no step of its own. */
  putWind(wind: WindSetting): void {
    const tv = get().turbines;
    if (!tv) return;
    patch({ settings: { ...tv.settings, wind }, dirty: true, message: null, pendingLabel: tv.pendingLabel ?? 'Wind direction' });
    sendTurbines();
    scheduleSave();
  },
  // ---- named layouts (owner, 30 Nov 2026): each saved at once as one version, each undoable ----------------------
  /** "+ New layout": a copy of the active layout (turbines and model), named "Layout B", "C", …, made active. */
  newLayout(): void {
    const tv = get().turbines;
    if (!tv || tv.generation) return;
    // From the ACCIONA layout: the AOI's own layouts come on screen. Its first one, still empty, is the new layout.
    if (accionaShown(tv)) {
      showProjectLayout(false);
      if (tv.layouts.layouts.length === 1 && tv.turbines.length === 0) return;
    }
    const layouts = addLayout(tv.layouts, { turbines: tv.turbines, turbine: tv.settings.turbine });
    if (layouts) change({ layouts }, 'Turbine layouts', true, `Turbines: new layout (${activeLayout(layouts).name})`);
  },
  /**
   * A layout read from a file (layoutImport.ts), made active: beside the others, or in place of one with no turbines.
   * It uses the AOI's present machine, its turbines stay put when the land is filled, and its spacing ellipses are a
   * guide only. Returns its name, or null when there is no room for another layout.
   */
  importLayout(name: string, turbines: StoredTurbine[]): string | null {
    if (!get().turbines || get().turbines!.generation) return null;
    const shown = !!accionaShown(get().turbines!);
    const tv = get().turbines!;
    const layouts = importLayout(tv.layouts, { turbines: tv.turbines, turbine: tv.settings.turbine }, name, { turbines, turbine: { ...tv.settings.turbine, guideSpacing: true } });
    if (!layouts) return null;
    if (shown) showProjectLayout(false);
    const next = activeLayout(layouts);
    change({ layouts, turbines: next.turbines, settings: { ...tv.settings, turbine: next.turbine } }, 'Turbine layouts', true, `Turbines: import ${next.name}`);
    return next.name;
  },
  /** The read-only ACCIONA layout (RenewMap) of a linked AOI on screen, or the AOI's own layouts; nothing is saved. */
  showAcciona(on: boolean): void {
    if (get().turbines?.generation) return;
    showProjectLayout(on);
  },
  /** Makes another layout drive the map, problems, legend, Grid, Topography and exports. */
  switchLayout(id: string): void {
    const tv = get().turbines;
    if (!tv || tv.generation) return;
    const layouts = switchLayout(tv.layouts, { turbines: tv.turbines, turbine: tv.settings.turbine }, id);
    if (!layouts) return;
    const next = activeLayout(layouts);
    change({ layouts, turbines: next.turbines, settings: { ...tv.settings, turbine: next.turbine } }, 'Turbine layouts', true, `Turbines: switch to ${next.name}`);
  },
  /** A new name; false when it is empty or another layout's name (nothing changes then). */
  renameLayout(id: string, name: string): boolean {
    const tv = get().turbines;
    if (!tv) return false;
    const before = tv.layouts.layouts.find((l) => l.id === id);
    const layouts = renameLayout(tv.layouts, id, name);
    if (!layouts) return before?.name === name.trim();
    change({ layouts }, 'Turbine layouts', true, `Turbines: rename ${before?.name ?? 'layout'} to ${layouts.layouts.find((l) => l.id === id)!.name}`);
    return true;
  },
  /** Removes a layout (never the last one; Ctrl+Z brings it back). Removing the active one switches to its neighbour. */
  deleteLayout(id: string): void {
    const tv = get().turbines;
    if (!tv || tv.generation) return;
    const gone = tv.layouts.layouts.find((l) => l.id === id);
    const layouts = deleteLayout(tv.layouts, { turbines: tv.turbines, turbine: tv.settings.turbine }, id);
    if (!layouts || !gone) return;
    const next = activeLayout(layouts);
    const switched = layouts.active !== tv.layouts.active ? { turbines: next.turbines, settings: { ...tv.settings, turbine: next.turbine } } : {};
    change({ layouts, ...switched }, 'Turbine layouts', true, `Turbines: delete ${gone.name}`);
  },
  /** Every layout with its turbines and model as they are now (the picker's counts and MW). */
  layouts(): TurbineLayouts | null {
    const tv = get().turbines;
    return tv ? currentLayouts(tv) : null;
  },
  /** Takes back the last change of this session (also one already saved: the earlier state is saved again). */
  undo(): void {
    const tv = get().turbines;
    const last = undo.at(-1);
    if (!tv || !last || last.aoiId !== tv.aoiId || last.variationId !== tv.variationId) return;
    undo.pop();
    patch({ turbines: last.turbines, keepOuts: last.keepOuts, settings: last.settings, layouts: last.layouts, dirty: true, undoCount: undo.length, pendingLabel: tv.pendingLabel ?? (layoutsKey(last.layouts) !== layoutsKey(tv.layouts) ? 'Turbine layouts' : 'Edit turbines') });
    sendTurbines();
    runLand();
    scheduleSave();
  },
  /** Saves now (before leaving, or before another save of this AOI). */
  flush(): Promise<void> {
    return save();
  },
};

/** For tests: forget the session state. */
export function resetTurbineSession(): void {
  client?.terminate();
  client = null;
  clientFor = null;
  sources = {};
  ownEffective = null;
  terrain = undefined;
  terrainBoundary = null;
  undo = [];
  clearTimeout(timer);
}

registerUndo('turbines', {
  count: () => undo.length,
  undo: () => turbineActions.undo(),
  capture: (): Snapshot | null => {
    const tv = get().turbines;
    return tv && { aoiId: tv.aoiId, variationId: tv.variationId, turbines: tv.turbines, keepOuts: tv.keepOuts, settings: tv.settings, layouts: tv.layouts };
  },
  restore: (s) => {
    const tv = get().turbines;
    const r = s as Snapshot | null;
    if (tv && r && r.aoiId === tv.aoiId && r.variationId === tv.variationId) change({ turbines: r.turbines, keepOuts: r.keepOuts, settings: r.settings, layouts: r.layouts ?? tv.layouts }, r.layouts && layoutsKey(r.layouts) !== layoutsKey(tv.layouts) ? 'Turbine layouts' : 'Edit turbines');
  },
});
