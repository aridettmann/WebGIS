// The open AOI's wetlands (Brolga & wetlands section): loads the wetlands near the boundary and the Brolga records
// and published areas, keeps a working copy of the answers, applies every change at once (the map and the free
// land follow) and saves it in the background like the other sections (about 5 s after the last change, and at
// once when check mode ends); a failed save rolls back with a message; Undo takes back the last change.
// The wetland rule's plain distance and the published Brolga switches live in the AOI's land rules: they are read
// from the Turbines working copy (one source of truth for every rule) and changed through it at once.
import { noteChange, registerUndo } from '../state/undo';
import type { MultiPolygon, Polygon } from 'geojson';
import { ruleSourceBox, type RuleSourceFeature } from '@webgis/geometry/land';
import { normaliseRules, type LandRuleKey, type RuleSettings } from '@webgis/geometry/rules';
import { normaliseWetlands, type Polygon as WPolygon, type WetlandAnswer, type WetlandRecord } from '@webgis/geometry/wetlands';
import { api, ApiFailure, errorText } from '../api';
import { aoiActions } from '../aoi/aoiActions';
import type { AoiDetail, VersionFile } from '../aoi/types';
import { useStore, type OpenAoi } from '../state/store';
import { ruleBox } from '../turbines/ruleSources';
import { ruleSourceCache, turbineActions } from '../turbines/turbineActions';
import { WETLAND_SEARCH_M } from '@webgis/geometry/wetlands';
import {
  EMPTY_REFERENCE,
  addDrawnWetland,
  answerWetlands,
  computeWetlands,
  noteWetland,
  removeDrawnWetland,
  sameWetlands,
  type WetlandReference,
  type WetlandRow,
  type WetlandView,
} from './wetlandState';
import type { WetlandExplain } from './explainMap';

const set = useStore.setState;
const get = useStore.getState;

export const SAVE_DELAY_MS = 5000;
/** The rules this section sets. */
export const WETLAND_RULES = ['wetlands', 'brolgaGoldenPlains', 'brolgaWillatook'] as const;

const boundaryOf = (open: OpenAoi | null): Polygon | MultiPolygon | null => open?.version?.derived?.boundary ?? null;

/** The AOI's land rules now: the Turbines working copy when it is this AOI's, else the open version's. */
export function currentRules(): RuleSettings {
  const s = get();
  const tv = s.turbines;
  if (tv && s.openAoi && tv.aoiId === s.openAoi.id && tv.variationId === s.openAoi.variationId) return tv.settings.rules;
  // Read as the Turbines section and the server read it: the defaults for what the version does not store.
  return normaliseRules((s.openAoi?.version?.settings as { rules?: unknown } | undefined)?.rules);
}

const plainM = (): number => currentRules().wetlands.m ?? 50;

function patch(p: Partial<WetlandView>, recompute = false): void {
  set((s) => {
    const wv = s.wetlands;
    if (!wv) return {};
    const next = { ...wv, ...p };
    if (recompute) next.effective = computeWetlands(boundaryOf(s.openAoi), next.sources, next.records, plainM(), next.reference.breeding);
    return { wetlands: next };
  });
}

function fromVersion(open: OpenAoi, version: VersionFile, previous: WetlandView | null): WetlandView {
  const keep = previous && previous.aoiId === open.id ? previous : null;
  const records = normaliseWetlands((version as { wetlands?: unknown }).wetlands);
  return {
    aoiId: open.id,
    variationId: open.variationId ?? '',
    basedOn: version.version,
    status: keep?.status === 'ready' ? 'ready' : 'loading',
    loadMessage: null,
    sources: keep?.sources ?? [],
    reference: keep?.reference ?? EMPTY_REFERENCE,
    records,
    saved: records,
    effective: computeWetlands(version.derived?.boundary, keep?.sources ?? [], records, plainM()),
    hidden: keep?.hidden ?? [],
    selection: [],
    card: null,
    drawing: null,
    saving: false,
    dirty: false,
    rulesDirty: false,
    message: keep?.message ?? null,
    undoCount: keep ? undo.length : 0,
    camera: null,
  };
}

// ---------------------------------------------------------------------------------------------
// Loading: index wetlands (shared with the Turbines land through the same cache), records, published areas.
// ---------------------------------------------------------------------------------------------
let loadSeq = 0;

async function reference(key: 'brolgaBreeding' | 'brolgaSightings' | 'brolgaFlocking' | 'brolgaGoldenPlains' | 'brolgaWillatook', box: [number, number, number, number]): Promise<RuleSourceFeature[]> {
  const res = await api<{ features: RuleSourceFeature[] }>(`/api/land-rules/${key}?bbox=${box.map((v) => v.toFixed(6)).join(',')}`);
  return res.features;
}

/** Flocking and published areas are big: drawn 25 km around, so the edge of what was loaded is out of sight (1 degree at most). */
const AREA_VIEW_M = 25_000;
function viewBox(boundary: Parameters<typeof ruleSourceBox>[0], near: [number, number, number, number]): [number, number, number, number] {
  const box = ruleSourceBox(boundary, AREA_VIEW_M);
  return box && box[2] - box[0] <= 1 && box[3] - box[1] <= 1 ? box : near;
}

async function load(open: OpenAoi): Promise<void> {
  const seq = ++loadSeq;
  const boundary = boundaryOf(open);
  const mine = (): boolean => seq === loadSeq && get().wetlands?.aoiId === open.id;
  const rules = currentRules();
  try {
    const box = ruleBox(boundary, rules, 'wetlands');
    const recordBox = ruleSourceBox(boundary, WETLAND_SEARCH_M);
    if (!box || !recordBox) return;
    const around = viewBox(boundary, recordBox);
    const [sources, breeding, sightings, flocking, goldenPlains, willatook, flockingShown, goldenPlainsShown, willatookShown] = await Promise.all([
      ruleSourceCache.get('wetlands', box),
      reference('brolgaBreeding', recordBox),
      reference('brolgaSightings', recordBox),
      reference('brolgaFlocking', recordBox),
      ruleSourceCache.get('brolgaGoldenPlains', ruleBox(boundary, rules, 'brolgaGoldenPlains')!),
      ruleSourceCache.get('brolgaWillatook', ruleBox(boundary, rules, 'brolgaWillatook')!),
      reference('brolgaFlocking', around),
      reference('brolgaGoldenPlains', around),
      reference('brolgaWillatook', around),
    ]);
    if (!mine()) return;
    const ref: WetlandReference = { breeding, sightings, flocking, goldenPlains, willatook, shown: { flocking: flockingShown, goldenPlains: goldenPlainsShown, willatook: willatookShown } };
    patch({ sources, reference: ref, status: 'ready', loadMessage: null }, true);
  } catch (error) {
    if (!mine()) return;
    const unavailable = error instanceof ApiFailure && (error.status === 503 || error.status === 404);
    patch({
      status: unavailable ? 'unavailable' : 'error',
      loadMessage: unavailable
        ? 'Wetlands and Brolga records are not available on this computer yet (the land rules index needs rebuilding, or the server needs a restart).'
        : `Wetlands could not be loaded: ${errorText(error)}`,
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Undo and background saving.
// ---------------------------------------------------------------------------------------------
interface Snapshot {
  aoiId: string;
  variationId: string;
  records: WetlandRecord[];
  rules: Partial<RuleSettings> | null;
}
let undo: Snapshot[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<void> | null = null;
/** The section's rules as last saved (for rollback and to know what to send). */
let savedRules: Pick<RuleSettings, (typeof WETLAND_RULES)[number]> | null = null;

const sectionRules = (r: RuleSettings): Pick<RuleSettings, (typeof WETLAND_RULES)[number]> => ({ wetlands: r.wetlands, brolgaGoldenPlains: r.brolgaGoldenPlains, brolgaWillatook: r.brolgaWillatook });

function scheduleSave(delay = SAVE_DELAY_MS): void {
  clearTimeout(timer);
  timer = setTimeout(() => void save(), delay);
}

function change(records: WetlandRecord[] | null, extra: Partial<WetlandView> = {}): void {
  const wv = get().wetlands;
  if (!wv) return;
  undo.push({ aoiId: wv.aoiId, variationId: wv.variationId, records: wv.records, rules: null });
  if (undo.length > 200) undo.shift();
  noteChange('wetlands', 'Brolga & wetlands: a wetland answer or shape');
  patch({ ...(records ? { records } : {}), ...extra, dirty: true, message: null, undoCount: undo.length }, true);
  scheduleSave();
}

async function save(view: WetlandView | null = get().wetlands): Promise<void> {
  clearTimeout(timer);
  if (inFlight) {
    await inFlight;
    return save(get().wetlands?.aoiId === view?.aoiId ? get().wetlands : view);
  }
  if (!view || !view.dirty) return;
  const isCurrent = (): boolean => get().wetlands?.aoiId === view.aoiId && get().wetlands?.variationId === view.variationId;
  const rulesNow = sectionRules(currentRules());
  const rulesChanged = view.rulesDirty && JSON.stringify(rulesNow) !== JSON.stringify(savedRules);
  const recordsChanged = !sameWetlands(view.records, view.saved);
  if (!rulesChanged && !recordsChanged) {
    if (isCurrent()) patch({ dirty: false, rulesDirty: false });
    return;
  }
  const snapshot = view.records;
  if (isCurrent()) patch({ saving: true });
  const job = (async () => {
    try {
      const res = await api<{ version: number; savedAt: string; savedBy: string; label: string; wetlands: WetlandRecord[]; settings: VersionFile['settings'] }>(
        `/api/aois/${view.aoiId}/variations/${view.variationId}/wetlands`,
        {
          method: 'POST',
          body: {
            basedOn: view.basedOn,
            label: recordsChanged ? 'Check wetlands' : 'Wetland rules',
            wetlands: snapshot.map(({ by: _by, at: _at, ...r }) => r),
            ...(rulesChanged ? { rules: rulesNow } : {}),
          },
        },
      );
      if (!isCurrent()) return;
      const saved = normaliseWetlands(res.wetlands);
      savedRules = rulesNow;
      const now = get().wetlands!;
      const unchanged = sameWetlands(now.records, snapshot) && JSON.stringify(sectionRules(currentRules())) === JSON.stringify(rulesNow);
      patch({ basedOn: res.version, saved, records: sameWetlands(now.records, snapshot) ? saved : now.records, saving: false, dirty: !unchanged, rulesDirty: !unchanged && now.rulesDirty, message: null }, true);
      set((s) =>
        s.openAoi?.id === view.aoiId && s.openAoi.version
          ? { openAoi: { ...s.openAoi, version: { ...s.openAoi.version, version: res.version, savedAt: res.savedAt, savedBy: res.savedBy, label: res.label, wetlands: res.wetlands, settings: res.settings } as VersionFile } }
          : {},
      );
      if (!unchanged) scheduleSave();
      void api<AoiDetail>(`/api/aois/${view.aoiId}`)
        .then((detail) => set((s) => (s.openAoi?.id === view.aoiId ? { openAoi: { ...s.openAoi, detail } } : {})))
        .catch(() => undefined);
    } catch (error) {
      if (!isCurrent()) return;
      const stale = error instanceof ApiFailure && error.status === 409 && error.code === 'stale';
      const now = get().wetlands!;
      undo = [];
      if (savedRules && rulesChanged) turbineActions.adoptRules(savedRules);
      patch(
        {
          records: now.saved,
          saving: false,
          dirty: false,
          rulesDirty: false,
          selection: [],
          undoCount: 0,
          message: stale
            ? 'Someone else saved this AOI meanwhile, so your latest wetland changes were undone. The AOI has been reloaded; please make them again.'
            : `Your latest wetland changes could not be saved, so they were undone: ${errorText(error)}`,
        },
        true,
      );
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
// Following the open AOI (and the rules, which the Turbines copy holds).
// ---------------------------------------------------------------------------------------------
useStore.subscribe((s, prev) => {
  // The plain distance changed (here or in Turbines): setbacks follow.
  if (s.wetlands && s.turbines?.settings.rules !== prev.turbines?.settings.rules && s.turbines?.settings.rules.wetlands !== prev.turbines?.settings.rules.wetlands) patch({}, true);
  if (s.openAoi === prev.openAoi) return;
  const open = s.openAoi;
  const wv = s.wetlands;
  const leaving = wv && (open?.id !== wv.aoiId || open?.variationId !== wv.variationId);
  if (leaving && wv.dirty) void save(wv);
  if (leaving) undo = [];
  if (!open) {
    if (wv) set({ wetlands: null });
    return;
  }
  const version = open.version;
  if (!version) {
    if (leaving) set({ wetlands: null });
    return;
  }
  if (!leaving && wv && wv.basedOn === version.version) {
    if (boundaryOf(open) !== boundaryOf(prev.openAoi)) {
      patch({}, true);
      void load(open);
    }
    return;
  }
  // A newer version with the same answers (saved by another section): keep working on top of it.
  if (!leaving && wv && version.version > wv.basedOn && sameWetlands(normaliseWetlands((version as { wetlands?: unknown }).wetlands), wv.saved)) {
    patch({ basedOn: version.version }, boundaryOf(open) !== boundaryOf(prev.openAoi));
    if (boundaryOf(open) !== boundaryOf(prev.openAoi)) void load(open);
    return;
  }
  const stored = (version.settings as { rules?: unknown } | undefined)?.rules;
  savedRules = sectionRules(stored ? normaliseRules(stored) : currentRules());
  set({ wetlands: fromVersion(open, version, leaving ? null : get().wetlands) });
  void load(open);
});

// ---------------------------------------------------------------------------------------------
// Timings for measuring (__webgisWetlandTimings()).
// ---------------------------------------------------------------------------------------------
const timings: { what: string; ms: number }[] = [];
let cameraSeq = 0;

function goToWetland(key: string): void {
  const w = get().wetlands?.effective.find((x) => x.key === key);
  if (w) patch({ camera: { bbox: w.bbox, center: null, zoom: null, seq: ++cameraSeq } });
}

export const wetlandActions = {
  toggleRow(row: WetlandRow): void {
    const wv = get().wetlands;
    if (!wv) return;
    patch({ hidden: wv.hidden.includes(row) ? wv.hidden.filter((r) => r !== row) : [...wv.hidden, row] });
  },

  /** 1-4: the selection if there is one, else the wetland whose card is open. */
  answer(answer: WetlandAnswer): void {
    const wv = get().wetlands;
    if (!wv) return;
    const keys = wv.selection.length ? wv.selection : wv.card ? [wv.card] : [];
    if (!keys.length) return;
    const t0 = performance.now();
    change(answerWetlands(wv.records, keys, answer), { selection: [] });
    timings.push({ what: `answer ×${keys.length}`, ms: Math.round((performance.now() - t0) * 10) / 10 });
  },

  clickWetland(key: string, add = false): void {
    const wv = get().wetlands;
    if (!wv) return;
    if (add) return patch({ selection: wv.selection.includes(key) ? wv.selection.filter((k) => k !== key) : [...wv.selection, key] });
    patch({ card: key, selection: [] });
  },

  select(keys: string[], add = false): void {
    const wv = get().wetlands;
    if (wv) patch({ selection: add ? [...new Set([...wv.selection, ...keys])] : keys });
  },

  closeCard: (): void => patch({ card: null }),

  setNote(key: string, note: string): void {
    const wv = get().wetlands;
    if (!wv) return;
    const now = wv.records.find((r) => (r.sourceId ?? r.id) === key)?.note ?? '';
    if (note.trim() === now) return;
    change(noteWetland(wv.records, key, note));
  },

  // ---- drawing a wetland (under More) ----
  startDrawing: (): void => patch({ drawing: [], card: null, selection: [] }),
  addCorner(lon: number, lat: number): void {
    const d = get().wetlands?.drawing;
    if (d) patch({ drawing: [...d, [lon, lat]] });
  },
  undoCorner(): void {
    const d = get().wetlands?.drawing;
    if (d?.length) patch({ drawing: d.slice(0, -1) });
  },
  cancelDrawing: (): void => patch({ drawing: null }),
  finishDrawing(geometry: WPolygon): void {
    const wv = get().wetlands;
    if (!wv) return;
    const { records, key } = addDrawnWetland(wv.records, geometry);
    change(records, { drawing: null, card: key });
  },
  removeDrawn(key: string): void {
    const wv = get().wetlands;
    if (wv) change(removeDrawnWetland(wv.records, key), { card: null });
  },

  /** The plain wetland distance or a published Brolga switch: the land follows at once; saved with the wetlands. */
  setRule(key: (typeof WETLAND_RULES)[number], rule: { on?: boolean; m?: number }): void {
    const wv = get().wetlands;
    if (!wv) return;
    const before = currentRules();
    undo.push({ aoiId: wv.aoiId, variationId: wv.variationId, records: wv.records, rules: sectionRules(before) });
    if (undo.length > 200) undo.shift();
    noteChange('wetlands', 'Brolga & wetlands: a distance or switch');
    const t0 = performance.now();
    const next = { ...before[key], ...(rule.on !== undefined ? { on: rule.on } : {}), ...(rule.m !== undefined ? { m: rule.m } : {}) };
    turbineActions.adoptRules({ [key]: next } as Partial<RuleSettings>);
    patch({ dirty: true, rulesDirty: true, message: null, undoCount: undo.length }, true);
    timings.push({ what: `rule ${key}`, ms: Math.round((performance.now() - t0) * 10) / 10 });
    scheduleSave();
  },

  undo(): void {
    const wv = get().wetlands;
    const last = undo.at(-1);
    if (!wv || !last || last.aoiId !== wv.aoiId || last.variationId !== wv.variationId) return;
    undo.pop();
    if (last.rules) turbineActions.adoptRules(last.rules as Partial<RuleSettings>);
    patch({ records: last.records, dirty: true, rulesDirty: wv.rulesDirty || !!last.rules, undoCount: undo.length }, true);
    scheduleSave();
  },

  dismissMessage: (): void => patch({ message: null }),
  /** "How the buffers were worked out": open (closes the card), change, or close (null). */
  setExplain: (explain: WetlandExplain | null): void => patch(explain ? { explain, card: null } : { explain: null }),
  flush: (): Promise<void> => save(),
  goTo: goToWetland,
  timings: () => timings,
};

export type { LandRuleKey };
(globalThis as Record<string, unknown>).__webgisWetlandTimings = wetlandActions.timings;

registerUndo('wetlands', {
  count: () => undo.length,
  undo: () => wetlandActions.undo(),
  capture: (): Snapshot | null => {
    const wv = get().wetlands;
    return wv && { aoiId: wv.aoiId, variationId: wv.variationId, records: wv.records, rules: sectionRules(currentRules()) };
  },
  restore: (s) => {
    const wv = get().wetlands;
    const r = s as Snapshot | null;
    if (!wv || !r || r.aoiId !== wv.aoiId || r.variationId !== wv.variationId) return;
    undo.push({ aoiId: wv.aoiId, variationId: wv.variationId, records: wv.records, rules: sectionRules(currentRules()) });
    if (undo.length > 200) undo.shift();
    noteChange('wetlands', 'Brolga & wetlands: redo');
    if (r.rules) turbineActions.adoptRules(r.rules as Partial<RuleSettings>);
    patch({ records: r.records, dirty: true, rulesDirty: wv.rulesDirty || !!r.rules, message: null, undoCount: undo.length }, true);
    scheduleSave();
  },
});
