// The Wind section's screen state and actions. The wind itself (direction, source, rose) lives in the Turbines
// working copy (`settings.wind`, one source of truth: the spacing ellipses and problems follow at once) and is
// saved by it with the version label "Wind direction". This file keeps the legend switches, the average over the
// AOI, the CSV preview and the map entries for the five wind maps.
import { create } from 'zustand';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { LayerSpecification } from 'maplibre-gl';
import type { WindSetting } from '@webgis/geometry/turbines';
import { roseFromFile, type RoseSector, type WindRose } from '@webgis/geometry/wind';
import { api, errorText } from '../api';
import type { CatalogLayer } from '../catalog/types';
import type { SyncEntry } from '../map/layerSync';
import { sectionsOf, useStore } from '../state/store';
import { turbineActions } from '../turbines/turbineActions';
import { aoiActions } from '../aoi/aoiActions';
import { DEFAULT_WIND_HIDDEN, movedCentre, roseDirection, windMaps, type WindMapKey } from './windState';
import { withState } from '../state/states';
import { createBomAuto, type AutoState } from './bomRose';
import { loadCapabilities, useCapabilities } from '../state/capabilities';
import { noteChange, registerUndo } from '../state/undo';
import { layerTilesBase } from '../state/states';

const get = useStore.getState;

export interface CsvPreview {
  fileName: string;
  sectors: RoseSector[];
  notes: string[];
  heightM?: number | null;
}

export interface WindUi {
  hidden: readonly WindMapKey[];
  /** Average of the mean speed map over the AOI's boundary. */
  average: { key: string; status: 'loading' | 'ready' | 'none' | 'error'; mean: number | null; units: string | null } | null;
  csv: CsvPreview | null;
  csvError: string | null;
  message: string | null;
  /** The Bureau of Meteorology rose is being fetched and saved. */
  bomBusy: boolean;
}

export const useWindUi = create<WindUi>(() => ({ hidden: DEFAULT_WIND_HIDDEN, average: null, csv: null, csvError: null, message: null, bomBusy: false }));

/** The 150 m Bureau of Meteorology rose of an AOI variation, read by our own server from its local file and saved. */
export async function fetchBomRose(aoiId: string, variationId: string, replace = false): Promise<{ dominant: number | null; kept: boolean }> {
  return api(`/api/aois/${aoiId}/variations/${variationId}/wind/bom`, { method: 'POST', body: { replace } });
}
const setUi = useWindUi.setState;

export const bomAuto = createBomAuto({
  post: fetchBomRose,
  flush: () => turbineActions.flush(),
  refresh: (id) => aoiActions.refresh(id),
  report: (message) => setUi({ message }),
});

function autoState(): AutoState {
  const s = get();
  const wind = currentWind(s);
  return {
    moved: movedCentre(wind?.rose, s.openAoi?.version?.derived?.boundary),
    hasTurbines: (s.turbines?.turbines.length ?? 0) > 0,
    capability: useCapabilities.getState().caps?.windRoses ?? (useCapabilities.getState().caps ? false : null),
    aoiId: s.openAoi?.id ?? null,
    variationId: s.openAoi?.variationId ?? null,
    wind,
    sections: sectionsOf(s.openAoi),
    editing: !!s.editor,
    readOnly: !!s.openAoi?.detail?.abandoned || !!s.openAoi?.detail?.variations.find((v) => v.id === s.openAoi?.variationId)?.binned,
  };
}
async function checkBom(): Promise<void> {
  const st = autoState();
  if (st.capability === null && st.aoiId) await loadCapabilities();
  const wasBusy = bomAuto.busy();
  const p = bomAuto.check(autoState());
  if (!wasBusy && bomAuto.busy()) setUi({ bomBusy: true });
  await p;
  if (!bomAuto.busy()) setUi({ bomBusy: false });
}

/** The wind in force: the Turbines working copy when it is this AOI's, else the open version's. */
export function currentWind(s = get()): WindSetting | null {
  const tv = s.turbines;
  if (tv && s.openAoi && tv.aoiId === s.openAoi.id && tv.variationId === s.openAoi.variationId) return tv.settings.wind;
  return null;
}

/** The Wind section is on (and no layout edit). */
export const windOn = (s = get()): boolean => !s.editor && sectionsOf(s.openAoi).includes('wind');

// ---------------------------------------------------------------------------------------------
// Map: one raster source per wind map (the same tiles as the home layer list).
// ---------------------------------------------------------------------------------------------
export const windSourceId = (key: WindMapKey): string => `aoi-wind-${key}`;

export const WIND_SAMPLE = 'aoi-wind-sample';
/** The rose's point. The map also sets it when the rose changes: a source already on the map keeps its first data. */
export const sampleCollection = (sample: [number, number] | null): FeatureCollection => ({
  type: 'FeatureCollection',
  features: sample ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: sample } }] : [],
});

export function windEntries(on: boolean, hidden: readonly WindMapKey[], layers: readonly CatalogLayer[], origin: string, sample: [number, number] | null = null): SyncEntry[] {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const out: SyncEntry[] = [];
  // Where the rose was sampled: a small dark ring with a white dot (click it for where and when).
  const showSample = on && !!sample;
  out.push({
    id: WIND_SAMPLE,
    shown: showSample,
    source: { id: WIND_SAMPLE, spec: { type: 'geojson', data: sampleCollection(sample) } },
    specs: [{ id: `${WIND_SAMPLE}::point`, type: 'circle', source: WIND_SAMPLE, layout: { visibility: showSample ? 'visible' : 'none' }, paint: { 'circle-radius': 6, 'circle-color': '#ffffff', 'circle-stroke-color': '#c2255c', 'circle-stroke-width': 3 } }],
  });
  for (const m of windMaps(layers)) {
    const layer = byId.get(m.layerId);
    if (!layer?.built) continue;
    const shown = on && !hidden.includes(m.key);
    const id = windSourceId(m.key);
    const spec: LayerSpecification = {
      id: `${id}::raster`,
      type: 'raster',
      source: id,
      layout: { visibility: shown ? 'visible' : 'none' },
      // Blended between cells: square cell edges looked jagged, above all tilted in 3D (owner, 26 Nov 2026).
      paint: { 'raster-opacity': 0.75, 'raster-resampling': 'linear' },
    };
    out.push({ id, shown, source: { id, spec: { type: 'raster', url: `pmtiles://${origin}${layerTilesBase(layer.source)}${encodeURIComponent(layer.source.file)}`, tileSize: 256 } }, specs: [spec] });
  }
  return out;
}

/** Wind map layers visible now (for the click card). */
export function visibleWindLayers(): CatalogLayer[] {
  const s = get();
  if (!windOn(s)) return [];
  const hidden = useWindUi.getState().hidden;
  const byId = new Map((s.catalog?.layers ?? []).map((l) => [l.id, l]));
  return windMaps(s.catalog?.layers ?? []).filter((m) => !hidden.includes(m.key)).map((m) => byId.get(m.layerId)).filter((l): l is CatalogLayer => !!l?.built && !!l.values);
}

// ---------------------------------------------------------------------------------------------
// Average over the AOI (mean speed map), fetched once per boundary.
// ---------------------------------------------------------------------------------------------
let averageSeq = 0;
async function loadAverage(aoiId: string, boundary: Polygon | MultiPolygon, layerId: string): Promise<void> {
  const key = `${aoiId}|${JSON.stringify(boundary).length}|${JSON.stringify(boundary).slice(0, 80)}`;
  if (useWindUi.getState().average?.key === key) return;
  const seq = ++averageSeq;
  setUi({ average: { key, status: 'loading', mean: null, units: null } });
  try {
    const r = await api<{ mean: number | null; units: string | null }>(withState(`/api/raster-values/${layerId}/average`), { method: 'POST', body: { geometry: boundary } });
    if (seq !== averageSeq) return;
    setUi({ average: { key, status: r.mean === null ? 'none' : 'ready', mean: r.mean, units: r.units } });
  } catch {
    if (seq === averageSeq) setUi({ average: { key, status: 'error', mean: null, units: null } });
  }
}

useStore.subscribe((s, prev) => {
  if (s.openAoi === prev.openAoi && s.catalog === prev.catalog) return;
  const boundary = s.openAoi?.version?.derived?.boundary;
  const meanId = windMaps(s.catalog?.layers ?? [])[0]!.layerId;
  const built = s.catalog?.layers.some((l) => l.id === meanId && l.built && l.values);
  if (s.openAoi && boundary && built && sectionsOf(s.openAoi).includes('wind')) void loadAverage(s.openAoi.id, boundary, meanId);
  if (!s.openAoi && prev.openAoi) setUi({ csv: null, csvError: null, message: null });
});

// The automatic Bureau of Meteorology rose: looked at whenever the open AOI, its sections or the wind change.
useStore.subscribe((s, prev) => {
  if (s.openAoi === prev.openAoi && s.turbines === prev.turbines && s.editor === prev.editor) return;
  void checkBom();
});
useCapabilities.subscribe(() => void checkBom());

/** The wind before each Bureau switch (the server makes that change, so the turbines' own steps do not hold it). */
interface WindStep {
  aoiId: string;
  variationId: string;
  wind: WindSetting;
}
const windUndo: WindStep[] = [];
const sameAoi = (w: WindStep | null | undefined, s = get()): boolean => !!w && w.aoiId === s.openAoi?.id && w.variationId === s.openAoi?.variationId;

registerUndo('wind', {
  count: () => windUndo.filter((w) => sameAoi(w)).length,
  undo: () => {
    const last = windUndo.at(-1);
    if (!sameAoi(last) || !currentWind()) return;
    windUndo.pop();
    turbineActions.putWind(last!.wind);
  },
  capture: (): WindStep | null => {
    const s = get();
    const w = currentWind(s);
    return w && s.openAoi?.variationId ? { aoiId: s.openAoi.id, variationId: s.openAoi.variationId, wind: w } : null;
  },
  restore: (snap) => {
    const r = snap as WindStep | null;
    const now = currentWind();
    if (!r || !now || !sameAoi(r)) return;
    windUndo.push({ ...r, wind: now });
    noteChange('wind', 'Wind: redo');
    turbineActions.putWind(r.wind);
  },
});

// ---------------------------------------------------------------------------------------------
// What the screens call.
// ---------------------------------------------------------------------------------------------
export const windActions = {
  toggleMap(key: WindMapKey): void {
    const h = useWindUi.getState().hidden;
    setUi({ hidden: h.includes(key) ? h.filter((k) => k !== key) : [...h, key] });
  },

  /** Typed or dragged on the rose: set by hand (the rose stays, shown as the atlas value). */
  setDirection(deg: number): void {
    const w = currentWind();
    if (!w) return;
    const fromDeg = Math.round((((deg % 360) + 360) % 360) * 10) / 10;
    if (fromDeg === w.fromDeg && w.source === 'manual') return;
    turbineActions.setWind({ ...w, fromDeg, source: 'manual' });
  },

  /** "Back to the atlas value": the rose's top direction again. */
  backToRose(): void {
    const w = currentWind();
    const top = roseDirection(w?.rose);
    if (!w || !w.rose || top === null) return;
    turbineActions.setWind({ ...w, fromDeg: top, source: w.rose.source });
  },

  async readCsv(file: File): Promise<void> {
    setUi({ csv: null, csvError: null });
    let text: string;
    try {
      if (file.size > 200_000) throw new Error('The file is larger than expected for a wind rose (200 kB at most).');
      text = await file.text();
    } catch (error) {
      return setUi({ csvError: errorText(error) });
    }
    const r = roseFromFile(text, file.name);
    if ('error' in r) setUi({ csvError: r.error });
    else setUi({ csv: { fileName: file.name.slice(0, 120), sectors: r.sectors, notes: r.notes, heightM: r.heightM } });
  },

  cancelCsv: (): void => setUi({ csv: null, csvError: null }),

  /** Makes the previewed CSV rose the active one; its top direction sets the rows (a tie keeps the direction). */
  useCsv(): void {
    const w = currentWind();
    const csv = useWindUi.getState().csv;
    if (!w || !csv) return;
    const rose: WindRose = { kind: 'frequency', source: 'csv', sourceName: csv.fileName, heightM: csv.heightM ?? null, period: null, samplePoint: null, capturedAt: new Date().toISOString(), sectors: csv.sectors };
    const top = roseDirection(rose);
    turbineActions.setWind({ fromDeg: top ?? w.fromDeg, source: top === null ? w.source : 'csv', rose });
    setUi({ csv: null, csvError: null, message: top === null ? 'Two directions tie for the top share, so the turbine rows keep their direction.' : null });
  },

  dismissMessage: (): void => setUi({ message: null }),

  /** "Use the Bureau of Meteorology rose instead" (an AOI holding a rose from another source). */
  async useBomRose(): Promise<void> {
    const open = get().openAoi;
    if (!open?.variationId) return;
    const before = currentWind();
    setUi({ bomBusy: true, message: null });
    await bomAuto.switchTo(open.id, open.variationId);
    setUi({ bomBusy: false });
    // The switch is saved by the server; Undo puts the earlier rose back (saved again as a new version).
    if (before && String(currentWind()?.rose?.source) + currentWind()?.rose?.samplePoint !== String(before.rose?.source) + before.rose?.samplePoint) {
      windUndo.push({ aoiId: open.id, variationId: open.variationId, wind: before });
      noteChange('wind', 'Wind: the Bureau of Meteorology rose');
    }
  },
};

// For checking in the browser console.
(globalThis as Record<string, unknown>).__webgisWind = () => {
  const s = get();
  return { turbines: s.turbines && { aoiId: s.turbines.aoiId, variationId: s.turbines.variationId, wind: s.turbines.settings.wind.fromDeg }, open: s.openAoi && { id: s.openAoi.id, variationId: s.openAoi.variationId, version: s.openAoi.version?.version }, ui: useWindUi.getState() };
};
