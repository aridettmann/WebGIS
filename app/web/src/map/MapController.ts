// The MapLibre map: keeps it in step with the store and turns map events into store actions.
// Imperative on purpose, so panning and hovering never re-render React.
import { badgeOf, useAcciona } from '../aoi/accionaProjects';
import { EXISTING_TURBINES_LAYER } from '../turbines/existingTurbines';
import { accionaShown, shownView } from '../turbines/shownLayout';
import { withoutFarm } from '../turbines/turbineMap';
import { RESERVE_TOOLTIP, isReserveFlag } from '../editor/reserves';
import type { FeatureCollection, Geometry } from 'geojson';
import {
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  addProtocol,
  setWorkerUrl,
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type LayerSpecification,
  type MapGeoJSONFeature,
  type MapMouseEvent,
  type PointLike,
  type StyleSpecification,
} from 'maplibre-gl';
// MapLibre finds its worker next to its own file, which bundling breaks, so point at the copied asset.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import { api } from '../api';
import { lookupParcel } from '../qld/qldLive';
import { pendingParcelCard, renderParcelCard } from '../qld/parcelCard';
import { PARCEL_MIN_ZOOM, parcelCardModel } from '../qld/qldServices';
import { aoiActions } from '../aoi/aoiActions';
import type { AoiSummary } from '../aoi/types';
import { AOI_FILL, AOI_SOURCE, LAND_SOURCE, OUTLINES_LINE, OUTLINES_SOURCE, aoiCollection, aoiEntry, bbox, landCollection, landEntries, outlineCollection, outlineEntry } from '../aoi/aoiMap';
import { frontLayerIds, stackAoi } from './drawOrder';
import { ALL, constraintHoverLayers, highlightLayers, isPoint, notPoint } from './highlightLayers';
import { faunaCard } from '../reference/faunaCard';
import { FAUNA_LAYER_ID, faunaEntries, picksOf, useFaunaPicks } from '../reference/faunaPicks';
import { formatHa, propertyText } from '../aoi/AoiRow';
import { AOI_GROUP_ID, flattenNodes, groupKey, idOf, isGroupKey } from '../catalog/tree';
import type { CatalogLayer, CategoryValue } from '../catalog/types';
import { pieceOfProperty, selectedPfis } from '../editor/draft';
import { approxAreaM2 } from '@webgis/geometry/drawing';
import { editorActions } from '../editor/editorActions';
import {
  BUFFER_LAYER_ID,
  EDIT_HOVER,
  EDIT_PROPERTIES_FILL,
  EDIT_PARCEL_TILES_FILL,
  EDIT_PARCEL_HOVER,
  EDIT_PROPERTY_HOVER,
  parcelFilter,
  pfiFilter,
  PARCEL_FIELD,
  PARCEL_LAYER_ID,
  EDIT_SAVED,
  EDIT_SELECTION,
  EDIT_SHAPES_FILL,
  EDIT_SKETCH,
  EDIT_SPLIT,
  EDIT_PARCELS,
  EDIT_PARCELS_FILL,
  parcelsCollection,
  EDIT_SPLIT_FILL,
  PROPERTY_FIELD,
  PROPERTY_LAYER_ID,
  editorEntries,
  hoverCollection,
  savedCollection,
  selectionCollection,
  sketchCollection,
  splitCollection,
} from '../editor/editorMap';
import { isSketching } from '../editor/editorState';
import { dwellingActions } from '../dwellings/dwellingActions';
import { DW_CIRCLES, DW_CROSS_IMAGE, DW_POINTS, circleCollection, circleEntry, pointCollection, pointEntries } from '../dwellings/dwellingMap';
import { dwellingCurrent, dwellingData, dwellingDisplay, dwellingSelection } from '../dwellings/display';
import { cardHost } from '../dwellings/cardHost';
import { indexFor } from '../dwellings/dwellingState';
import { airportBuffer } from '../turbines/turbineActions';
import { turbineCardHost } from '../turbines/turbineCardHost';
import { TurbineInteraction } from '../turbines/turbineInteraction';
import { Turbine3dPart } from '../turbines/turbine3dMap';
import {
  TB_ELLIPSES,
  TB_KEEPOUTS,
  TB_LAND,
  TB_LIMIT_LINE,
  TB_POINTS,
  ellipseCollection,
  keepOutCollection,
  landCollection as turbineLandCollection,
  turbineCollection,
  turbineLowerEntries,
  turbineTopEntries,
  type TurbineDisplay,
} from '../turbines/turbineMap';
import { turbineScreens } from '../turbines/turbineScreens';
import { problemTurbines } from '../turbines/turbineState';
import { TURBINE_ROWS, useTurbineUi, type TurbineUi } from '../turbines/turbineUi';
import { VerifyInteraction } from '../dwellings/verifyInteraction';
import { wetlandActions } from '../wetlands/wetlandActions';
import { wetlandCardHost } from '../wetlands/wetlandCardHost';
import { WetlandMapPart, wetlandDisplay } from '../wetlands/wetlandInteraction';
import { useSketchCursor } from '../editor/sketchCursor';
import { dedupeHits, popupCard, webLink, type FieldRow } from '../identify/identify';
import { boundsIntersect, legendKey, type Bounds, type Presence } from '../legend/legend';
import { SPECIES } from '../legend/categoryTicks';
import { heavyShown } from '../safety/heavy';
import { loadingFinished } from '../safety/startup';
import { StallMonitor, logPerf } from '../safety/stallMonitor';
import type { EditorState } from '../editor/editorState';
import { actions, focusOf, resolveAll, sectionsOf, useStore } from '../state/store';
import { editorLayersOf, editorLayersOn, type ResolvedLayer } from '../state/view';
import { googleEarthUrl } from '../tools/googleEarth';
import { rasterValuesAt, valueLine } from './rasterValues';
import { WIND_SAMPLE, currentWind, sampleCollection, useWindUi, visibleWindLayers, windEntries, windOn } from '../wind/windActions';
import { sectionShown, useSectionLayerUi } from '../sections/sectionLayers';
import { useGrid } from '../grid/gridActions';
import { useLandowners } from '../landowners/landownerActions';
import { LandownerMapPart, landownerParts, landownersOn } from '../landowners/landownerMap';
import { RAP_LABELS, RezLabelPart } from '../reference/rezLabels';
import { clickedProperty, useClickedProperty } from './clickedProperty';
import { isRefSection, useReference } from '../reference/referenceActions';
import { glossaryActions } from '../glossary/glossary';
import { GridMapPart, gridDisplayOn, gridEntries } from '../grid/gridMap';
import { RunwayMapPart, runwayEntries, runwaysOn } from '../airports/runwayMap';
import { runwayCardHost } from '../airports/RunwayCard';
import { AT_LINES, TrackMapPart, trackEntries } from '../tracks/trackMap';
import { trackCardHost } from '../tracks/TrackCard';
import { tracksOn } from '../tracks/trackActions';
import { faunaLegendActions } from '../reference/faunaLegend';
import { faunaHoverRadius } from '../reference/faunaMapIcons';
import { prepareFaunaIcons } from '../reference/faunaMapImages';
import { FaunaSpiderPart } from '../reference/faunaSpiderMap';
import { AIRPORT_BUFFER_LAYER, AP_BUFFER, airportBufferCollection, airportBufferEntry, airportBufferInFront } from '../reference/airportBuffer';
import { gridCardHost } from '../grid/GridSection';
import { TopographyMapPart } from '../topography/topoMap';
import { useHillShade, withHillShade } from './hillShade';
import { sampleWords } from '../wind/windState';
import { basemapById } from './basemaps';
import { currentState } from '../state/states';
import { collectValues, workSignature } from './backgroundWork';
import { STATION_SYMBOL, SYMBOL_IMAGES, SYMBOL_IMAGE_SIZE, baseColor, catalogIdOf, pointerLayerIds, sourceId } from './layerSpecs';
import { TURBINE_RING_RADIUS, siteImage, siteImageIds, turbineImage } from './siteIcons';
import { LayerSync, catalogEntry, type SyncEntry } from './layerSync';
import { STATION_IMAGE_PREFIX, STATION_RING_RADIUS, stationImage } from './stationIcon';
import { featureKey, hasPalette, paletteColor } from './shading';
import { useAddressTarget } from '../tools/AddressSearch';
import { MEASURE, drawMeasure, measureActions, measureEntries, useMeasure } from '../tools/measure';
import { localEntries, localLayerIds, useLocalFiles } from '../localFiles/localFiles';
import { communitiesInView } from './backgroundWork';
import { HIDE, NAMES_FROM_ZOOM, communityKey, isCommunityLayer, plainHidden, type CommunityRow } from '../legend/communities';
import { categoryFilter, type Highlight } from './layerSpecs';
import { KEY_EXPR } from '../legend/communities';
import { registerMapCapture } from '../slides/slides';
import { captureMapPicture } from '../slides/capture';
import { registerCameraReader } from './cameraNow';

/** Upper bound on per-feature colours kept for one layer (each becomes a match branch). */
const PALETTE_LIMIT = 4000;

/** The whole state shown on this page (catalog/states.json; Victoria: 140.96-149.98 E, 39.2-33.98 S as before). */
const stateBounds = (): [[number, number], [number, number]] => currentState().bounds;
/** Starting view before the map can fit the state to its actual size. */
const stateCentre = (): [number, number] => currentState().centre;
/** Room kept for the side panel when fitting (its width can be dragged; ui/PanelResizer.tsx). */
const panelRoom = (): number => (parseInt(getComputedStyle(document.documentElement).getPropertyValue('--panel-width'), 10) || 320) + 40;
const BASEMAP = 'basemap';
const BASEMAP_LABELS = 'basemap-labels';
/** Empty layer that data layers are always inserted below, so highlights stay on top. */
const ANCHOR = 'overlay:anchor';
const HOVER = 'overlay:hover';
const HOVER_STATE = 'overlay:hoverstate';
const LEGEND_HOVER = 'overlay:legendhover';

/** Hover timings for checking speed: open the app with ?perf=1 and read window.__webgisHoverMs in the console. */
const PERF = typeof window !== 'undefined' && /[?&]perf=(1|layers)\b/.test(window.location.search);
/** ?perf=layers: hover the older way (outline layers added per hover), to compare. */
const HOVER_BY_LAYERS = typeof window !== 'undefined' && /[?&]perf=layers\b/.test(window.location.search);
function recordHoverMs(ms: number, how: 'state' | 'layers'): void {
  if (!PERF) return;
  const w = window as unknown as { __webgisHoverMs?: { ms: number; how: string }[] };
  (w.__webgisHoverMs ??= []).push({ ms: Math.round(ms * 100) / 100, how });
}
const CLICKED = 'overlay:clicked';
/** Catalogue layers the terminal station badges are always drawn above. */
const LINES_UNDER_STATIONS = new Set(['substation-outlines', 'transmission-lines', 'transmission-projects']);
const IDENTIFY = 'overlay:identify';
/** The clicked property of the open AOI (map/clickedProperty.ts): its own source and two layers on top. */
const CLICKED_PROPERTY = 'overlay:clickedproperty';
const HOVER_COLOR = '#ffd400';
const IDENTIFY_COLOR = '#00b3ff';
const CLICK_TOLERANCE_PX = 4;
/** Hover outlines wait until the mouse has rested this long, so sweeping across features stays smooth. */
const HOVER_SETTLE_MS = 30;

let protocolAdded = false;

const get = useStore.getState;

function baseStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef0ed' } }],
  };
}

/** One source feature, named so that every tile piece of it can be found again. */
interface Target {
  layerId: string;
  id?: string | number;
  properties: Record<string, unknown>;
}

/** Matches all tile pieces of one feature, so its outline is whole instead of cut at tile edges. */
function featureFilter(target: Target): FilterSpecification {
  const tests = Object.entries(target.properties)
    .filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value))
    .map(([field, value]) => ['==', ['get', field], value]);
  return (tests.length ? ['all', ...tests] : ['==', ['id'], target.id ?? -1]) as FilterSpecification;
}

/** Solid shape for an SDF point symbol, with a margin so halos have room. */
function symbolImage(shape: 'triangle' | 'square' | 'cross'): ImageData {
  const size = SYMBOL_IMAGE_SIZE;
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.canvas.width = ctx.canvas.height = size;
  if (shape === 'cross') {
    ctx.lineWidth = size / 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(size * 0.22, size * 0.22);
    ctx.lineTo(size * 0.78, size * 0.78);
    ctx.moveTo(size * 0.78, size * 0.22);
    ctx.lineTo(size * 0.22, size * 0.78);
    ctx.stroke();
  } else if (shape === 'square') {
    ctx.fillRect(7, 7, size - 14, size - 14);
  } else {
    ctx.beginPath();
    ctx.moveTo(size / 2, 3);
    ctx.lineTo(size - 3, size - 4);
    ctx.lineTo(3, size - 4);
    ctx.closePath();
    ctx.fill();
  }
  return ctx.getImageData(0, 0, size, size);
}

/** Keeps a card clear of the side panel and the open legend; on a narrow map there is no room to avoid them. */
function cardPadding(): { left: number; right: number } {
  if (window.innerWidth < 1000) return { left: 0, right: 0 };
  const legend = document.querySelector('.legend__body');
  return { left: panelRoom(), right: legend ? window.innerWidth - legend.getBoundingClientRect().left + 8 : 0 };
}

/** A card's rows; a value that is only a web address becomes a link. */
function fieldList(rows: readonly FieldRow[]): HTMLDListElement {
  const list = document.createElement('dl');
  for (const row of rows) {
    list.appendChild(document.createElement('dt')).textContent = row.label;
    const dd = list.appendChild(document.createElement('dd'));
    const link = webLink(row.value);
    if (!link) {
      dd.textContent = row.value;
      continue;
    }
    const a = dd.appendChild(document.createElement('a'));
    a.href = link.href;
    a.title = link.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = link.text;
  }
  return list;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

type State = ReturnType<typeof get>;

/** What the Turbines section draws: only with the section on, an AOI open and no layout edit. */
/** The Dwellings section is in front (its edits are live on the map). */
const dwellingsInFront = (s: State): boolean => !s.editor && !!s.dwellings && sectionsOf(s.openAoi).includes('dwellings') && focusOf(s.openAoi) === 'dwellings';

function turbineDisplay(s: State, u: TurbineUi): TurbineDisplay {
  // Available land (Solar / Battery AOIs) shows the same free land and limits, without turbines to edit.
  const sections = s.editor || !s.turbines ? [] : sectionsOf(s.openAoi);
  // Access tracks on its own shows the turbines it leads to, and nothing else of Turbines.
  if (sections.includes('tracks') && !sections.includes('turbines') && !sections.includes('land')) return { on: true, hidden: TURBINE_ROWS.filter((r) => r !== 'turbines'), limitsHidden: [], dragging: false, drawing: false, plain: true };
  const on = sections.includes('turbines') || sections.includes('land');
  // A linked AOI's real turbines (the ACCIONA layout) are looked at, not edited: clicks only open cards.
  const edits = on && u.edit && !accionaShown(s.turbines);
  return { on, hidden: u.hidden, limitsHidden: u.limitsHidden, dragging: edits, drawing: edits && !!u.drawing };
}

/** Clicks and drags edit the section in front, unless a map tool (Measure, Identify, Google Earth) has them. */
const editsDwellings = (s: State): boolean => s.tool === 'none' && dwellingsInFront(s);
const editsTurbines = (s: State, u: TurbineUi): boolean => s.tool === 'none' && turbineDisplay(s, u).dragging;

export class MapController {
  private readonly map: MapLibreMap;
  private readonly layers: LayerSync;
  private readonly popup = new Popup({ maxWidth: '300px', className: 'feature-popup', closeOnClick: false });
  private unsubscribe: () => void = () => undefined;
  private syncFrame = 0;
  private readonly palettes = new Map<string, Map<string, string>>();
  private hoverTimer: ReturnType<typeof setTimeout> | undefined;
  private hoverPoint: PointLike | null = null;
  private hoverSignature = '';
  /** The AOI the map last zoomed to, so it zooms once per opening. */
  private fittedAoiId: string | null = null;
  private loading = new Set<string>();
  /** Property last prefetched under the resting mouse in selection mode. */
  private prefetchKey = '';
  /** Background work (legend presence, per-feature colours): current run and what the last full run was for. */
  private workToken = 0;
  private workTimer: ReturnType<typeof setTimeout> | undefined;
  private lastWork = '';
  private stallMonitor: StallMonitor | null = null;
  private retrySync = false;
  /** Mouse position while drawing (lon/lat), and the frame that redraws the rubber band. */
  private sketchCursor: [number, number] | null = null;
  private sketchFrame = 0;
  /** Dwellings: card on click; in check mode box selection, dragging and adding points. */
  private verify: VerifyInteraction | null = null;
  /** The dwelling card beside its point (its content is rendered by React into `cardHost()`). */
  private readonly cardPopup = new Popup({ maxWidth: '320px', className: 'dwelling-card', closeOnClick: false, offset: 14, focusAfterOpen: false });
  /** Turbines: cards on click; in edit mode selection, dragging, adding and drawing keep-out areas. */
  private turbines: TurbineInteraction | null = null;
  /** The Turbines section's 3D view (turbines/turbine3dMap.ts). */
  private turbine3d: Turbine3dPart | null = null;
  private readonly turbineCardPopup = new Popup({ maxWidth: '320px', className: 'dwelling-card', closeOnClick: false, offset: 14, focusAfterOpen: false });
  private placingTurbineCard = false;
  private unsubscribeUi: () => void = () => undefined;
  private unsubscribeWind: () => void = () => undefined;
  private unsubscribeShade: () => void = () => undefined;
  private unsubscribeSections: () => void = () => undefined;
  private unsubscribePicks: () => void = () => undefined;
  private unsubscribeGrid: () => void = () => undefined;
  private unsubscribeReference: () => void = () => undefined;
  /** Grid: proposed substations, routes, cards and drawing. */
  private grid: GridMapPart | null = null;
  /** Topography: contours, view from a point and the 3D view (topography/topoMap.ts). */
  private topo: TopographyMapPart | null = null;
  /** Bird and bat records sharing a spot: one numbered bird, spread out on click (reference/faunaSpiderMap.ts). */
  private spider: FaunaSpiderPart | null = null;
  /** Airports: runways, their surfaces and the turbine's zone, and the runway card. */
  private runways: RunwayMapPart | null = null;
  /** Access tracks: the tracks, entrances, crossings and problems, and their card. */
  private tracks: TrackMapPart | null = null;
  /** Landowners: property colours, owner outlines and names, clicks and dropped titles. */
  private landowners: LandownerMapPart | null = null;
  /** Renewable Energy Zone names while the REZ layer is drawn (reference/rezLabels.ts). */
  private rezLabels: RezLabelPart | null = null;
  /** Registered Aboriginal Party (Traditional Owner) names while their layer is drawn (same part, reference/rezLabels.ts). */
  private rapLabels: RezLabelPart | null = null;
  private unsubscribeLandowners: () => void = () => undefined;
  private unsubscribeAddress: () => void = () => undefined;
  private unsubscribeMeasure: () => void = () => undefined;
  private unsubscribeLocal: () => void = () => undefined;
  private unsubscribeClickedProperty: () => void = () => undefined;
  private addressMarker: Marker | null = null;
  /** Brolga & wetlands: data, cards on click, Shift+drag selection, keys and drawing a wetland. */
  private wetlands: WetlandMapPart | null = null;
  private readonly wetlandCardPopup = new Popup({ maxWidth: '340px', className: 'dwelling-card', closeOnClick: false, offset: 10, focusAfterOpen: false, anchor: 'bottom' });
  private placingWetlandCard = false;
  private dwellingFrame = 0;

  constructor(container: HTMLElement) {
    if (!protocolAdded) {
      addProtocol('pmtiles', new Protocol({ metadata: true }).tile);
      setWorkerUrl(workerUrl);
      protocolAdded = true;
    }
    const camera = get().view.camera;
    this.map = new MapLibreMap({
      container,
      style: baseStyle(),
      center: camera?.center ?? stateCentre(),
      zoom: camera?.zoom ?? 5.5,
      maxZoom: 22,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      attributionControl: { compact: true },
    });
    this.layers = new LayerSync(this.map, ANCHOR);
    this.map.touchZoomRotate.disableRotation();
    this.map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    this.map.on('load', () => {
      const b = this.map.getBounds();
      faunaLegendActions.viewMoved([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], false);
      this.onLoad();
    });
  }

  destroy(): void {
    if (this.parcelTimer) clearTimeout(this.parcelTimer);
    this.parcelAbort?.abort();
    this.unsubscribe();
    registerCameraReader(null);
    cancelAnimationFrame(this.syncFrame);
    cancelAnimationFrame(this.sketchFrame);
    cancelAnimationFrame(this.dwellingFrame);
    this.verify?.destroy();
    this.cardPopup.remove();
    this.turbines?.destroy();
    this.turbine3d?.destroy();
    this.turbineCardPopup.remove();
    this.wetlands?.destroy();
    this.wetlandCardPopup.remove();
    this.unsubscribeUi();
    this.unsubscribeWind();
    this.unsubscribeShade();
    this.unsubscribeSections();
    this.unsubscribePicks();
    this.unsubscribeGrid();
    this.unsubscribeLandowners();
    this.unsubscribeAddress();
    this.unsubscribeMeasure();
    this.unsubscribeLocal();
    this.unsubscribeClickedProperty();
    this.addressMarker?.remove();
    this.landowners?.destroy();
    this.rezLabels?.destroy();
    this.rapLabels?.destroy();
    this.unsubscribeReference();
    this.grid?.destroy();
    this.topo?.destroy();
    this.spider?.destroy();
    this.runways?.destroy();
    this.tracks?.destroy();
    clearTimeout(this.hoverTimer);
    clearTimeout(this.workTimer);
    this.stallMonitor?.destroy();
    this.map.remove();
  }

  private onLoad(): void {
    const map = this.map;
    map.addImage(SYMBOL_IMAGES.triangle!, symbolImage('triangle'), { sdf: true });
    map.addImage(SYMBOL_IMAGES.square!, symbolImage('square'), { sdf: true });
    const turbine = turbineImage();
    map.addImage(SYMBOL_IMAGES.turbine!, turbine.image, { sdf: true, pixelRatio: turbine.pixelRatio });
    map.addImage(DW_CROSS_IMAGE, symbolImage('cross'), { sdf: true });
    map.addSource(ANCHOR, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: ANCHOR, type: 'line', source: ANCHOR });
    this.popup.on('close', () => {
      this.setHighlight(CLICKED, IDENTIFY_COLOR, true, null);
      if (useClickedProperty.getState().card) clickedProperty.clear(); // a Layout card's property
    });
    this.addClickedPropertyLayers();
    if (!get().view.camera) this.fitState();
    this.setBasemap();
    this.sync();

    this.verify = new VerifyInteraction(map);
    // A section already in front before the map finished loading (state restored, quick clicks) edits too.
    this.verify.setActive(editsDwellings(get()));
    // For checking in the browser console: where a dwelling is on screen (CSS pixels in the map).
    (globalThis as Record<string, unknown>).__webgisDwellingScreen = (key: string) => {
      const d = get().dwellings?.effective.find((x) => x.key === key);
      return d ? map.project([d.lon, d.lat]) : null;
    };
    this.cardPopup.setDOMContent(cardHost());
    this.cardPopup.on('close', () => {
      if (get().dwellings?.card && !this.placingCard) dwellingActions.closeCard();
    });
    this.turbines = new TurbineInteraction(map);
    this.turbines.setActive(editsTurbines(get(), useTurbineUi.getState()));
    this.turbine3d = new Turbine3dPart(map);
    // For checking in the browser console: where a turbine, or any lon/lat, is on screen; and the turbine ids.
    (globalThis as Record<string, unknown>).__webgisTurbineScreen = (id: string) => {
      const t = shownView(get().turbines)?.turbines.find((x) => x.id === id);
      return t ? map.project([t.lon, t.lat]) : null;
    };
    (globalThis as Record<string, unknown>).__webgisScreen = (lon: number, lat: number) => map.project([lon, lat]);
    (globalThis as Record<string, unknown>).__webgisModes = () => ({ dwellings: this.verify?.isActive ?? null, turbines: this.turbines?.isActive ?? null, inFront: dwellingsInFront(get()) });
    (globalThis as Record<string, unknown>).__webgisTurbines = () => ({
      turbines: get().turbines?.turbines.map((t) => [t.id, t.lon, t.lat, t.kept]),
      problems: get().turbines?.problems.map((p) => [p.turbineId, p.kind]),
      land: get().turbines?.land.status,
      ui: useTurbineUi.getState(),
    });
    this.wetlands = new WetlandMapPart(map);
    this.wetlandCardPopup.setDOMContent(wetlandCardHost());
    this.wetlandCardPopup.on('close', () => {
      if (get().wetlands?.card && !this.placingWetlandCard) wetlandActions.closeCard();
    });
    this.turbineCardPopup.setDOMContent(turbineCardHost());
    this.turbineCardPopup.on('close', () => {
      if (useTurbineUi.getState().card && !this.placingTurbineCard) turbineScreens.closeCard();
    });
    this.grid = new GridMapPart(map, gridCardHost());
    this.runways = new RunwayMapPart(map, runwayCardHost(), () => {
      cancelAnimationFrame(this.syncFrame);
      this.syncFrame = requestAnimationFrame(() => this.sync());
    });
    this.tracks = new TrackMapPart(map, trackCardHost(), () => {
      cancelAnimationFrame(this.syncFrame);
      this.syncFrame = requestAnimationFrame(() => this.sync());
    });
    this.landowners = new LandownerMapPart(map);
    this.rezLabels = new RezLabelPart(map);
    this.rapLabels = new RezLabelPart(map, RAP_LABELS);
    this.spider = new FaunaSpiderPart(map, ANCHOR);
    this.topo = new TopographyMapPart(map, () => {
      cancelAnimationFrame(this.syncFrame);
      this.syncFrame = requestAnimationFrame(() => this.sync());
    });
    // Slides: "Add this view" takes the map's picture (slides/capture.ts: up to 3200 px wide with title, legend, scale
    // bar, north arrow and the preliminary line; null when the map could not be read).
    registerCameraReader(() => {
      const c = map.getCenter();
      return { center: [+c.lng.toFixed(6), +c.lat.toFixed(6)], zoom: +map.getZoom().toFixed(2) };
    });
    registerMapCapture((info) => captureMapPicture(map, info, this.underPanel(), { add: () => this.captureImagery(true), remove: () => this.captureImagery(false) }));
    // ?perf=1 / ?perf=layers: the map is reachable from the console for checks (queryRenderedFeatures).
    if (PERF) (window as unknown as { __webgisMap?: MapLibreMap }).__webgisMap = map;
    // Measure tool: redrawn once a frame while the pointer moves.
    let measureFrame = 0;
    this.unsubscribeMeasure = useMeasure.subscribe(() => {
      cancelAnimationFrame(measureFrame);
      measureFrame = requestAnimationFrame(() => drawMeasure(map));
    });
    // Address search: fly to the chosen address and drop a temporary marker (gone with the next search or a click on it).
    this.unsubscribeAddress = useAddressTarget.subscribe((a, prev) => {
      if (!a.target || a.target.seq === prev.target?.seq) return;
      this.addressMarker?.remove();
      const el = document.createElement('div');
      el.className = 'address-marker';
      el.title = `${a.target.label} (click to remove)`;
      el.addEventListener('click', () => {
        this.addressMarker?.remove();
        this.addressMarker = null;
      });
      this.addressMarker = new Marker({ element: el, anchor: 'bottom' }).setLngLat([a.target.lon, a.target.lat]).addTo(map);
      map.flyTo({ center: [a.target.lon, a.target.lat], zoom: Math.max(map.getZoom(), 16), duration: 900 });
    });
    this.unsubscribeLandowners = useLandowners.subscribe((l, prev) => {
      if (l.data !== prev.data || l.colourBy !== prev.colourBy) {
        cancelAnimationFrame(this.syncFrame);
        this.syncFrame = requestAnimationFrame(() => {
          this.sync();
          this.landowners?.redraw();
        });
      } else if (l.selected !== prev.selected) this.landowners?.redraw();
      if (l.frame && l.frame.seq !== prev.frame?.seq) this.fitBox(l.frame.box); // Get titles: a row's name clicked
      // A property page opened from a list lights its property (and brings it on screen); closing the page clears it.
      if (l.selected !== prev.selected) {
        if (l.selected && useClickedProperty.getState().pfi !== l.selected) clickedProperty.show(l.selected, { reveal: true });
        else if (!l.selected) clickedProperty.clearIf(prev.selected);
      }
      if (l.data !== prev.data) this.drawClickedProperty(false);
    });
    this.unsubscribeClickedProperty = useClickedProperty.subscribe((c, prev) => {
      if (c.seq !== prev.seq) this.drawClickedProperty(c.reveal);
    });
    // Files added from this computer: drawn, hidden, framed, and taken off the map when removed.
    this.unsubscribeLocal = useLocalFiles.subscribe((l, prev) => {
      if (l.frame && l.frame.seq !== prev.frame?.seq) this.fitBox(l.frame.box);
      if (l.files === prev.files) return;
      for (const gone of prev.files.filter((f) => !l.files.some((x) => x.id === f.id))) {
        for (const id of localLayerIds(gone.id)) if (this.map.getLayer(id)) this.map.removeLayer(id);
        if (this.map.getSource(gone.id)) this.map.removeSource(gone.id);
        this.layers.forget(gone.id, localLayerIds(gone.id));
      }
      cancelAnimationFrame(this.syncFrame);
      this.syncFrame = requestAnimationFrame(() => this.sync());
    });
    this.unsubscribeReference = useReference.subscribe((r, prev) => {
      if (r.frame && r.frame.seq !== prev.frame?.seq) this.fitBox(r.frame.box);
    });
    this.unsubscribeGrid = useGrid.subscribe((g, prev) => {
      if (!!g.view?.drawing !== !!prev.view?.drawing || !!g.view !== !!prev.view) {
        cancelAnimationFrame(this.syncFrame);
        this.syncFrame = requestAnimationFrame(() => this.sync());
      }
      this.grid?.draw(g.view, prev.view);
    });
    this.unsubscribeSections = useSectionLayerUi.subscribe(() => {
      cancelAnimationFrame(this.syncFrame);
      this.syncFrame = requestAnimationFrame(() => this.sync());
      this.backgroundWork(true);
    });
    this.unsubscribePicks = useFaunaPicks.subscribe((p, prev) => {
      if (p.pending !== prev.pending || p.key !== prev.key) {
        cancelAnimationFrame(this.syncFrame);
        this.syncFrame = requestAnimationFrame(() => this.sync());
      }
    });
    this.unsubscribeShade = useHillShade.subscribe(() => {
      cancelAnimationFrame(this.syncFrame);
      this.syncFrame = requestAnimationFrame(() => this.sync());
    });
    this.unsubscribeWind = useWindUi.subscribe((u, prev) => {
      if (u.hidden !== prev.hidden) {
        cancelAnimationFrame(this.syncFrame);
        this.syncFrame = requestAnimationFrame(() => this.sync());
      }
    });
    this.unsubscribeUi = useTurbineUi.subscribe((u, prev) => {
      const s = get();
      if (!same(turbineDisplay(s, u), turbineDisplay(s, prev))) {
        cancelAnimationFrame(this.syncFrame);
        this.syncFrame = requestAnimationFrame(() => this.sync());
      }
      if (u.edit !== prev.edit || u.drawing === null !== (prev.drawing === null)) this.turbines?.setActive(editsTurbines(s, u));
      if (u.selection !== prev.selection || u.card !== prev.card) this.drawTurbinePoints();
      if (u.card !== prev.card) this.placeTurbineCard();
      if (u.camera && u.camera.seq !== prev.camera?.seq) this.map.easeTo({ center: u.camera.center, zoom: u.camera.zoom ?? this.map.getZoom(), duration: 300 });
    });
    map.on('click', this.onClick);
    map.on('dblclick', this.onDoubleClick);
    map.on('mousemove', this.onMouseMove);
    map.on('mouseout', () => {
      clearTimeout(this.hoverTimer);
      if (this.sketchCursor) {
        this.sketchCursor = null;
        this.drawSketch();
      }
      this.setHover(null, null);
      if (get().hoverAoiId) useStore.setState({ hoverAoiId: null });
    });
    map.on('moveend', () => {
      // The home legend's bird and bat species follow the view (reference/faunaLegend.ts).
      const b = map.getBounds();
      faunaLegendActions.viewMoved([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], !get().openAoi && !!this.resolved().find((r) => r.layer.id === FAUNA_LAYER_ID)?.shown);
      const c = map.getCenter();
      actions.setCamera({ center: [+c.lng.toFixed(6), +c.lat.toFixed(6)], zoom: +map.getZoom().toFixed(2) });
    });
    map.on('sourcedataloading', (e) => {
      if (!e.sourceId.startsWith('src:') || this.loading.has(e.sourceId)) return;
      this.loading.add(e.sourceId);
      actions.setLoadingLayers([...this.loading].map((id) => id.slice(4)));
    });
    map.on('idle', () => {
      loadingFinished();
      if (this.loading.size) {
        this.loading.clear();
        actions.setLoadingLayers([]);
      }
      this.backgroundWork(false);
    });
    // Background work never runs while the map moves: a run in progress is abandoned.
    map.on('movestart', () => {
      this.workToken++;
      clearTimeout(this.workTimer);
    });
    // One bad tile or layer must not break the rest: a quiet note on that layer's row.
    map.on('error', (e) => {
      const sourceId = (e as { sourceId?: unknown }).sourceId;
      console.warn('Map error', sourceId ?? '', e.error);
      if (typeof sourceId === 'string' && sourceId.startsWith('src:')) actions.addLayerTrouble(sourceId.slice(4));
    });
    map.on('webglcontextlost', () => actions.setGraphicsLost(true));
    map.on('webglcontextrestored', () => actions.setGraphicsLost(false));
    this.stallMonitor = new StallMonitor(map, () =>
      get().editor ? [] : heavyShown(this.resolved(), map.getZoom()).map((r) => r.layer.id),
    );

    this.unsubscribe = useStore.subscribe((s, prev) => {
      if (
        s.catalog !== prev.catalog ||
        s.view.layers !== prev.view.layers ||
        s.safeOff !== prev.safeOff ||
        s.view.groupsOff !== prev.view.groupsOff ||
        s.view.order !== prev.view.order ||
        s.view.aoisHidden !== prev.view.aoisHidden ||
        (s.tool === 'measure') !== (prev.tool === 'measure') ||
        s.hoverAoiId !== prev.hoverAoiId ||
        s.aoiOutlines !== prev.aoiOutlines ||
        s.openAoi !== prev.openAoi ||
        s.editor?.showProperties !== prev.editor?.showProperties ||
        s.editor?.showBuffers !== prev.editor?.showBuffers ||
        s.view.editorLayers !== prev.view.editorLayers ||
        s.editor?.showParcels !== prev.editor?.showParcels ||
        s.editor?.selectBy !== prev.editor?.selectBy ||
        s.editor?.colourBySize !== prev.editor?.colourBySize ||
        (s.editor === null) !== (prev.editor === null) ||
        !same(dwellingDisplay(s), dwellingDisplay(prev)) ||
        !same(turbineDisplay(s, useTurbineUi.getState()), turbineDisplay(prev, useTurbineUi.getState())) ||
        !same(wetlandDisplay(s), wetlandDisplay(prev))
      ) {
        cancelAnimationFrame(this.syncFrame);
        this.syncFrame = requestAnimationFrame(() => this.sync());
      }
      if (s.view.basemapId !== prev.view.basemapId || s.view.basemapOff !== prev.view.basemapOff) this.setBasemap();
      if (s.legendHover !== prev.legendHover) this.drawLegendHover(s.legendHover);
      if (s.cameraJump && s.cameraJump !== prev.cameraJump) map.flyTo({ center: s.cameraJump.center, zoom: s.cameraJump.zoom, duration: 800 });
      if (s.aois !== prev.aois) this.setData(AOI_SOURCE, aoiCollection(s.aois ?? []));
      if (s.aoiOutlines !== prev.aoiOutlines || s.openAoi?.id !== prev.openAoi?.id) this.setData(OUTLINES_SOURCE, outlineCollection(s.aoiOutlines, s.openAoi?.id ?? null));
      this.onEditorChange(s.editor, prev.editor);
      this.onDwellingsChange(s, prev);
      this.onTurbinesChange(s, prev);
      if (s.wetlands !== prev.wetlands || s.turbines !== prev.turbines || s.openAoi !== prev.openAoi || s.editor !== prev.editor) {
        this.wetlands?.onStore(s, prev);
        if (s.wetlands?.card !== prev.wetlands?.card || s.wetlands?.effective !== prev.wetlands?.effective || s.openAoi !== prev.openAoi || (s.editor === null) !== (prev.editor === null)) this.placeWetlandCard();
      }
      if (s.openAoi?.version !== prev.openAoi?.version || s.openAoi?.land !== prev.openAoi?.land) {
        this.setData(LAND_SOURCE, landCollection(s.openAoi?.version ?? null, s.openAoi?.land ?? null));
      }
      if (s.openAoi?.version && s.openAoi.id !== this.fittedAoiId) {
        if (s.openAoi.keepView || s.editor) this.fittedAoiId = s.openAoi.id;
        else this.fitAoi(s.openAoi.id, s.openAoi.version.derived?.boundary);
      }
      if (!s.openAoi) this.fittedAoiId = null;
      if (!s.view.camera && prev.view.camera) this.fitState();
      if (s.identify !== prev.identify) {
        this.setHighlight(IDENTIFY, IDENTIFY_COLOR, true, s.identify?.hits[s.identify.index] ?? null);
      }
      // Dwellings in front: editing is always on (no separate mode), with or without the queue.
      const verifying = editsDwellings(s);
      const wasVerifying = editsDwellings(prev);
      if (
        s.tool !== prev.tool ||
        (s.editor === null) !== (prev.editor === null) ||
        s.editor?.tool !== prev.editor?.tool ||
        verifying !== wasVerifying ||
        !accionaShown(s.turbines) !== !accionaShown(prev.turbines)
      ) {
        // Drawing and splitting use a cross-hair; double-click then finishes a shape instead of zooming.
        const drawing = (!!s.editor && s.editor.tool !== 'select') || s.tool === 'measure';
        map.getCanvas().style.cursor = s.tool !== 'none' || drawing ? 'crosshair' : s.editor ? 'pointer' : '';
        if (s.tool !== 'measure' && prev.tool === 'measure') measureActions.clear();
        // Dwellings in front take over Shift+drags (box select), point drags and double-clicks (add a house).
        const cursor = map.getCanvas().style.cursor;
        this.verify?.setActive(verifying);
        this.turbines?.setActive(editsTurbines(s, useTurbineUi.getState()));
        map.getCanvas().style.cursor = cursor;
        if (drawing || this.verify?.isActive || this.turbines?.isActive) map.doubleClickZoom.disable();
        else map.doubleClickZoom.enable();
        this.popup.remove();
      }
      if (s.legendOpen !== prev.legendOpen || s.expandedCategories !== prev.expandedCategories) this.backgroundWork(true);
    });
  }

  /** Fits the whole state beside the layer panel; skipped while the map has no usable size. */
  private fitState(): void {
    const { width, height } = this.map.getContainer().getBoundingClientRect();
    const left = width > panelRoom() + 360 ? panelRoom() : 16;
    if (width - left < 100 || height < 100) return;
    this.map.fitBounds(stateBounds(), { padding: { top: 40, bottom: 40, right: 40, left }, animate: false });
  }

  private resolved(): ResolvedLayer[] {
    const s = get();
    return resolveAll(s.catalog, s.view, s.safeOff, sectionShown(sectionsOf(s.openAoi), !!s.editor, useSectionLayerUi.getState().switched, editorLayersOn(s.view, s.editor?.draft.aoiId), focusOf(s.openAoi)));
  }

  /** The list as the map draws it: catalogue layers and the AOI group in list order, the open AOI on top. */
  private sync(): void {
    const s = get();
    if (!s.view.order) return;
    const resolved = new Map(this.resolved().map((r) => [r.layer.id, r]));
    const aois = s.aois ?? [];
    const visibleAois = aois.filter((a) => !a.abandoned && !s.view.aoisHidden?.includes(a.id)).map((a) => a.id);
    const editor = s.editor;
    const origin = window.location.origin;
    const aoiColor = editor?.draft.aoiId ? aois.find((a) => a.id === editor.draft.aoiId)?.color : undefined;
    // Selection mode draws its own layers on top and hides the rest (the saved layer choices are untouched).
    const display = dwellingDisplay(s);
    const tDisplay = turbineDisplay(s, useTurbineUi.getState());
    // Turbines and dwelling points on top of everything; setback circles under the editor's outline; free land,
    // keep-outs and spacing ellipses above the AOI's land.
    // The section in front draws above the AOI's property fills, under its lines (drawOrder.ts).
    const focus = s.openAoi && !editor ? focusOf(s.openAoi) : null;
    const frontIds = frontLayerIds(focus, useSectionLayerUi.getState().switched);
    const lo = landownerParts(landownersOn(), useLandowners.getState().colourBy);
    const land = s.openAoi
      ? landEntries(landCollection(s.openAoi.version, s.openAoi.land), aois.find((a) => a.id === s.openAoi!.id)?.color ?? IDENTIFY_COLOR, !editor, sectionsOf(s.openAoi).includes('layout'))
      : null;
    const wind = windEntries(windOn(s), useWindUi.getState().hidden, s.catalog?.layers ?? [], origin, currentWind(s)?.rose?.samplePoint ?? null);
    const wetLower = this.wetlands?.lowerEntries(s) ?? [];
    // Bird and bat species picked in the open AOI stand out; the other records are dimmed (reference/faunaPicks.ts).
    const picks = s.openAoi && !editor ? picksOf(s.openAoi) : [];
    // A linked AOI's real turbines are drawn as its layout: the same farm is left out of the RenewMap turbine layer.
    const ownFarm = editor ? null : (accionaShown(s.turbines)?.project.name ?? null);
    const entryOf = (r: ResolvedLayer): SyncEntry[] => {
      const made = faunaEntries(r, picks, (x) => catalogEntry(x, null, this.palettes.get(x.layer.id), origin));
      return ownFarm && r.layer.id === EXISTING_TURBINES_LAYER ? made.map((e) => withoutFarm(e, ownFarm)) : made;
    };
    const frontCatalogue: SyncEntry[] = [];
    const apColor = resolved.get(AIRPORT_BUFFER_LAYER)?.layer.style?.color ?? '#00a3c4';
    const apShown = airportBufferInFront(focus, frontIds);
    let apListed = false;
    for (const key of flattenNodes(s.view.order)) {
      if (isGroupKey(key) || !frontIds.has(idOf(key))) continue;
      const r = resolved.get(idOf(key));
      // Airports: the AOI's own buffer distance, worked out here, instead of the fixed 5 km tiles.
      if (r && r.layer.id === AIRPORT_BUFFER_LAYER && apShown) {
        frontCatalogue.push(airportBufferEntry(true, apColor));
        apListed = true;
      } else if (r) frontCatalogue.push(...entryOf(r));
    }
    // Hidden, but listed, with Airports behind or off (reference/airportBuffer.ts airportBufferInFront).
    if (!apListed) frontCatalogue.push(airportBufferEntry(false, apColor));
    // Layers added to the layout editor's list: drawn above its colours and under its lines (editorMap.ts), in list order.
    const added = new Set(editor ? Object.keys(editorLayersOf(s.view, editor.draft.aoiId)) : []);
    const addedEntries = flattenNodes(s.view.order).flatMap((key) => {
      const r = !isGroupKey(key) && added.has(idOf(key)) ? resolved.get(idOf(key)) : undefined;
      return r ? [catalogEntry({ ...r, shown: r.layer.built && editorLayersOf(s.view, editor?.draft.aoiId)[r.layer.id] === true }, null, this.palettes.get(r.layer.id), origin)] : [];
    });
    // The AOIs tab's "Show AOI outlines on map": thin outlines at the top of the home list (aoiMap.ts outlineEntry).
    const outlinesShown = !editor && (s.aoiOutlines?.length ?? 0) > 0;
    const homeList: SyncEntry[] = [outlineEntry(s.aoiOutlines, s.openAoi?.id ?? null, outlinesShown, s.hoverAoiId)];
    for (const key of flattenNodes(s.view.order)) {
      if (!isGroupKey(key) && frontIds.has(idOf(key))) continue; // drawn with the section in front
      if (focus === 'airports' && !isGroupKey(key) && idOf(key) === AIRPORT_BUFFER_LAYER) continue; // the section draws the AOI's own buffer
      if (key === groupKey(AOI_GROUP_ID)) {
        const shown = !editor && !s.view.groupsOff.includes(AOI_GROUP_ID) && visibleAois.length > 0;
        homeList.push(aoiEntry(aois, visibleAois, shown, s.hoverAoiId));
      } else if (!isGroupKey(key)) {
        const r = resolved.get(idOf(key));
        if (!r || added.has(r.layer.id) || (editor && r.layer.id === BUFFER_LAYER_ID)) continue;
        homeList.push(...(editor ? [catalogEntry({ ...r, shown: false }, null, this.palettes.get(r.layer.id), origin)] : entryOf(r)));
      }
    }
    const buffers = resolved.get(BUFFER_LAYER_ID);
    // The Topography heat map: over the other sections' shading while Topography is in front, else under the AOI outline.
    const heat = this.topo?.heatEntries() ?? [];
    // The spacing ellipses go above every section's and the home list's fills: under a planning overlay they were
    // unrecognisable faint curves (owner QA, 30 Nov 2026). The rest of the turbine shapes stay low.
    const turbineLower = turbineLowerEntries(tDisplay);
    const ellipses = turbineLower.filter((e) => e.id === TB_ELLIPSES);
    let entries: SyncEntry[] = stackAoi({
      top: [
        ...measureEntries(s.tool === 'measure'),
        ...(this.topo?.sightEntries() ?? []),
        ...localEntries(useLocalFiles.getState().files),
        ...trackEntries(tracksOn(s)).filter((e) => e.id !== AT_LINES),
        ...turbineTopEntries(tDisplay),
        ...pointEntries(display, dwellingsInFront(s)),
        ...(this.wetlands?.topEntries(s) ?? []),
        ...gridEntries(gridDisplayOn(), gridDisplayOn() && !!useGrid.getState().view?.drawing),
        ...runwayEntries(runwaysOn()),
        ...trackEntries(tracksOn(s)).filter((e) => e.id === AT_LINES),
        ...ellipses,
        ...editorEntries(editor, resolved.get(PROPERTY_LAYER_ID)?.layer, editor ? selectedPfis(editor.draft.pieces) : [], aoiColor, origin, {
          parcels: resolved.get(PARCEL_LAYER_ID)?.layer,
          added: addedEntries,
        }),
      ],
      front: [circleEntry(display), ...(focus === 'wetlands' ? wetLower : []), ...(focus === 'wind' ? wind : []), ...(focus === 'topography' ? heat : []), ...frontCatalogue],
      middle: [
        ...(focus === 'wetlands' ? [] : wetLower),
        ...turbineLower.filter((e) => e.id !== TB_ELLIPSES),
        ...(editor && buffers ? [catalogEntry({ ...buffers, shown: buffers.layer.built && editor.showBuffers }, null, this.palettes.get(BUFFER_LAYER_ID), origin)] : []),
        ...(focus === 'wind' ? [] : wind),
      ],
      homeList,
      layout: [...(land ? [land.lines] : []), ...(this.topo?.contourEntries() ?? []), lo.groups, lo.lines, ...(focus === 'topography' ? [] : heat), lo.fill, ...(land ? [land.fill] : [])],
    });
    // Terminal station badges above the lines and substation outlines, whatever the list or the section in front puts
    // first (owner, 26 Nov 2026).
    const station = entries.findIndex((e) => e.id === 'terminal-stations');
    const firstLine = entries.findIndex((e) => LINES_UNDER_STATIONS.has(e.id));
    if (station > firstLine && firstLine >= 0) entries.splice(firstLine, 0, ...entries.splice(station, 1));
    // Hill shading just above each wind map that is on (map/hillShade.ts).
    const windIds = new Set((s.catalog?.layers ?? []).filter((l) => l.group === 'wind-maps' && l.kind === 'raster').map((l) => l.id));
    entries = withHillShade(entries, (id) => windIds.has(id) || id.startsWith('aoi-wind-'), origin, useHillShade.getState().on);
    try {
      // The editor's own sources are created (empty) the first time they are shown; a session that started
      // before that (a draft resumed while the map was still loading, a tool layer shown for the first time)
      // gets its data as soon as the source exists.
      const editorSources = [EDIT_SELECTION, EDIT_SAVED, EDIT_SKETCH, EDIT_SPLIT, EDIT_HOVER, EDIT_PARCELS];
      const dwellingSources = [DW_POINTS, DW_CIRCLES];
      const turbineSources = [TB_POINTS, TB_LAND, TB_KEEPOUTS, TB_ELLIPSES, AP_BUFFER];
      const wetlandSources = [...WetlandMapPart.SOURCES, ...GridMapPart.SOURCES, ...LandownerMapPart.SOURCES, ...TopographyMapPart.SOURCES, ...RunwayMapPart.SOURCES, ...TrackMapPart.SOURCES, MEASURE];
      const before = [...editorSources, ...dwellingSources, ...turbineSources, ...wetlandSources].filter((id) => this.map.getSource(id));
      this.addBadgeImages(entries);
      // Bird and bat drawings: drawn once when the layer is first shown, then added whenever the map lacks them.
      prepareFaunaIcons(this.map, entries, () => {
        cancelAnimationFrame(this.syncFrame);
        this.syncFrame = requestAnimationFrame(() => this.sync());
      });
      this.layers.sync(entries);
      this.spider?.refresh();
      this.grid?.shown(gridDisplayOn());
      const created = editorSources.filter((id) => !before.includes(id) && this.map.getSource(id));
      if (created.length && editor) this.fillEditorSources(created);
      if (dwellingSources.some((id) => !before.includes(id) && this.map.getSource(id))) this.drawDwellings(true);
      if (turbineSources.some((id) => !before.includes(id) && this.map.getSource(id))) this.drawTurbines(get(), null);
      if (wetlandSources.some((id) => !before.includes(id) && this.map.getSource(id))) {
        this.wetlands?.redraw();
        this.grid?.redraw();
        this.runways?.redraw();
        this.tracks?.redraw(true);
        this.landowners?.redraw();
        this.topo?.redraw();
        drawMeasure(this.map);
      }
    } catch (error) {
      // The map was not ready for a change (or one layer was refused): keep the rest working and try again
      // once the map reports its style is ready.
      console.warn('Map layers could not be updated yet', error);
      if (!this.retrySync) {
        this.retrySync = true;
        this.map.once('styledata', () => {
          this.retrySync = false;
          this.sync();
        });
      }
    }
  }

  /** Selection changes are drawn straight away (not on the next frame), so a click shows at once. */
  private onEditorChange(editor: EditorState | null, prev: EditorState | null): void {
    if (editor === prev) return;
    if (editor?.draft.pieces !== prev?.draft.pieces) {
      cancelAnimationFrame(this.syncFrame);
      // This runs inside a store update: a map that is rebuilding its style (MapLibre restarts its tile
      // workers and reloads the style) must not make the click itself fail, so retry on the next frame.
      try {
        this.sync();
      } catch {
        this.syncFrame = requestAnimationFrame(() => this.sync());
      }
    }
    // Drawing, splitting and the hovered "other land" row add or show their own layers: bring the layers up
    // to date first (synchronously, so the data below lands on a source that exists).
    if (editor?.tool !== prev?.tool || !!editor?.hoverKey !== !!prev?.hoverKey) {
      cancelAnimationFrame(this.syncFrame);
      try {
        this.sync();
      } catch {
        this.syncFrame = requestAnimationFrame(() => this.sync());
      }
    }
    if (
      editor?.draft.pieces !== prev?.draft.pieces ||
      editor?.derived !== prev?.derived ||
      editor?.splitShapes !== prev?.splitShapes ||
      (editor === null) !== (prev === null)
    ) {
      this.setData(EDIT_SELECTION, selectionCollection(editor));
    }
    if (editor?.sketch !== prev?.sketch || editor?.tool !== prev?.tool || editor?.split !== prev?.split) {
      if (!isSketching(editor)) {
        this.sketchCursor = null;
        useSketchCursor.setState({ cursor: null });
      }
      this.drawSketch();
    }
    if (editor?.split !== prev?.split || editor?.tool !== prev?.tool) {
      const step = editor?.split;
      const target = step && step.stage !== 'pick' && step.stage !== 'choose' ? editorActions.shapeOf(step.pfi) : null;
      this.setData(EDIT_SPLIT, splitCollection(editor, target));
    }
    if (editor?.parcels !== prev?.parcels) this.setData(EDIT_PARCELS, parcelsCollection(editor));
    if (editor?.hoverKey !== prev?.hoverKey || (editor?.hoverKey && editor.draft.pieces !== prev?.draft.pieces)) {
      this.setData(EDIT_HOVER, hoverCollection(editor));
    }
    if (editor?.base !== prev?.base) this.setData(EDIT_SAVED, savedCollection(editor));
    if (!editor) this.prefetchKey = '';
  }

  /** Dwelling points and circles follow every change at once (labels, classes, setbacks, selection). */
  private onDwellingsChange(s: State, prev: State): void {
    const data = dwellingData(s);
    const dataChanged = data !== dwellingData(prev) || (s.editor === null) !== (prev.editor === null);
    const selectionChanged = !same(dwellingSelection(s), dwellingSelection(prev)) || dwellingCurrent(s) !== dwellingCurrent(prev);
    if (dataChanged || selectionChanged) this.drawDwellings(dataChanged);
    // A requested move (check mode, an exception row): quick, not a slow animation.
    const camera = s.dwellings?.camera;
    if (camera && camera.seq !== prev.dwellings?.camera?.seq) {
      const seq = camera.seq;
      this.map.once('moveend', () => dwellingActions.arrived(seq));
      this.map.easeTo({ center: camera.center, zoom: camera.zoom ?? this.map.getZoom(), duration: 300 });
    }
    // The card follows its dwelling (and closes when the dwelling or the Dwellings section goes).
    if (dataChanged || s.dwellings?.card !== prev.dwellings?.card || s.openAoi !== prev.openAoi || (s.editor === null) !== (prev.editor === null)) this.placeCard(s);
  }

  private placingCard = false;

  /** Turbine points, free land, keep-outs and ellipses follow the engine's working copy. */
  private onTurbinesChange(s: State, prev: State): void {
    if (s.turbines === prev.turbines && (s.editor === null) === (prev.editor === null)) return;
    this.drawTurbines(s, prev);
    if (shownView(s.turbines)?.turbines !== shownView(prev.turbines)?.turbines || s.openAoi !== prev.openAoi) this.placeTurbineCard();
    // Its real turbines come on or go off screen: the same farm's points in the RenewMap layer (sync).
    if (accionaShown(s.turbines)?.key !== accionaShown(prev.turbines)?.key) {
      cancelAnimationFrame(this.syncFrame);
      this.syncFrame = requestAnimationFrame(() => this.sync());
    }
  }

  private drawTurbines(s: State, prev: State | null): void {
    const tv = shownView(s.turbines);
    const was = shownView(prev?.turbines);
    if (!prev || tv?.turbines !== was?.turbines || tv?.problems !== was?.problems) this.drawTurbinePoints();
    if (!prev || tv?.land.summary !== was?.land.summary) this.setData(TB_LAND, turbineLandCollection(tv?.land.summary ?? null));
    if (!prev || tv?.keepOuts !== was?.keepOuts) this.setData(TB_KEEPOUTS, keepOutCollection(tv?.keepOuts ?? []));
    this.setData(AP_BUFFER, airportBufferCollection(airportBuffer(s)));
    if (!prev || tv?.settings !== was?.settings) this.setData(WIND_SAMPLE, sampleCollection(currentWind(s)?.rose?.samplePoint ?? null));
    if (!prev || tv?.turbines !== was?.turbines || tv?.settings !== was?.settings || tv?.existing !== was?.existing) {
      this.setData(TB_ELLIPSES, tv ? ellipseCollection(tv.turbines, tv.settings.turbine, tv.settings.wind, tv.existing?.list, tv.settings.rules) : { type: 'FeatureCollection', features: [] });
    }
  }

  private drawTurbinePoints(): void {
    const tv = shownView(get().turbines);
    const u = useTurbineUi.getState();
    const current = u.card?.kind === 'turbine' ? u.card.id : null;
    this.setData(TB_POINTS, turbineCollection(tv?.turbines ?? [], new Set(problemTurbines(tv?.problems ?? []).keys()), u.selection, current));
  }

  /** The turbine card beside its turbine, keep-out area or spot. */
  private placeTurbineCard(): void {
    const s = get();
    const card = useTurbineUi.getState().card;
    let at: [number, number] | null = null;
    if (card && !s.editor && sectionsOf(s.openAoi).includes('turbines')) {
      if (card.kind === 'turbine') {
        const t = shownView(s.turbines)?.turbines.find((x) => x.id === card.id);
        if (t) at = [t.lon, t.lat];
      } else at = [card.lon, card.lat];
    }
    this.placingTurbineCard = true;
    try {
      if (!at) this.turbineCardPopup.remove();
      else {
        this.turbineCardPopup.setLngLat(at);
        if (!this.turbineCardPopup.isOpen()) this.turbineCardPopup.addTo(this.map);
      }
    } finally {
      this.placingTurbineCard = false;
    }
  }

  /** The wetland card above its wetland (not in check mode: the panel has the answers there). */
  private placeWetlandCard(): void {
    const s = get();
    const wv = s.wetlands;
    const w = wv?.card && !s.editor && sectionsOf(s.openAoi).includes('wetlands') ? wv.effective.find((x) => x.key === wv.card) : undefined;
    this.placingWetlandCard = true;
    try {
      if (!w) this.wetlandCardPopup.remove();
      else {
        this.wetlandCardPopup.setLngLat([(w.bbox[0] + w.bbox[2]) / 2, w.bbox[3]]);
        if (!this.wetlandCardPopup.isOpen()) this.wetlandCardPopup.addTo(this.map);
      }
    } finally {
      this.placingWetlandCard = false;
    }
  }

  private placeCard(s: State): void {
    const key = s.editor ? null : (s.dwellings?.card ?? null);
    const d = key && sectionsOf(s.openAoi).includes('dwellings') ? s.dwellings?.effective.find((x) => x.key === key) : undefined;
    this.placingCard = true;
    try {
      if (!d) this.cardPopup.remove();
      else {
        this.cardPopup.setLngLat([d.lon, d.lat]);
        if (!this.cardPopup.isOpen()) this.cardPopup.addTo(this.map);
      }
    } finally {
      this.placingCard = false;
    }
  }

  private drawDwellings(circles: boolean): void {
    const s = get();
    const data = dwellingData(s);
    this.setData(DW_POINTS, pointCollection(data, dwellingSelection(s), dwellingCurrent(s)));
    if (circles) this.setData(DW_CIRCLES, circleCollection(data));
    dwellingActions.dataSet();
    // Measured from the key press to the frame that shows the change.
    cancelAnimationFrame(this.dwellingFrame);
    this.dwellingFrame = requestAnimationFrame(() => dwellingActions.redrawn());
  }

  private fillEditorSources(ids: string[]): void {
    const editor = get().editor;
    for (const id of ids) {
      if (id === EDIT_SELECTION) this.setData(id, selectionCollection(editor));
      else if (id === EDIT_SAVED) this.setData(id, savedCollection(editor));
      else if (id === EDIT_SKETCH) this.setData(id, sketchCollection(editor, this.sketchCursor));
      else if (id === EDIT_HOVER) this.setData(id, hoverCollection(editor));
      else if (id === EDIT_PARCELS) this.setData(id, parcelsCollection(editor));
      else if (id === EDIT_SPLIT) {
        const step = editor?.split;
        const target = step && step.stage !== 'pick' && step.stage !== 'choose' ? editorActions.shapeOf(step.pfi) : null;
        this.setData(id, splitCollection(editor, target));
      }
    }
  }

  /** The area or line being drawn, with the rubber band to the mouse. */
  private drawSketch(): void {
    cancelAnimationFrame(this.sketchFrame);
    this.setData(EDIT_SKETCH, sketchCollection(get().editor, this.sketchCursor));
  }

  private setData(source: string, data: FeatureCollection): void {
    (this.map.getSource(source) as GeoJSONSource | undefined)?.setData(data);
  }

  // ---- The clicked property (map/clickedProperty.ts) --------------------------------------------
  private addClickedPropertyLayers(): void {
    const map = this.map;
    map.addSource(CLICKED_PROPERTY, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    // A dark casing under a bright line: shows on imagery and on every fill colour; apart from hover yellow.
    map.addLayer({ id: `${CLICKED_PROPERTY}-casing`, type: 'line', source: CLICKED_PROPERTY, layout: { 'line-join': 'round' }, paint: { 'line-color': '#10141a', 'line-width': 8, 'line-opacity': 0.85 } });
    map.addLayer({ id: `${CLICKED_PROPERTY}-line`, type: 'line', source: CLICKED_PROPERTY, layout: { 'line-join': 'round' }, paint: { 'line-color': '#00e5ff', 'line-width': 3.5 } });
  }

  private showClickedProperty(on: boolean): void {
    for (const id of [`${CLICKED_PROPERTY}-casing`, `${CLICKED_PROPERTY}-line`]) if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }

  /** Draws the clicked property's outline above everything; from a list it brings an off-screen property into view. */
  private drawClickedProperty(reveal: boolean): void {
    const map = this.map;
    if (!map.getSource(CLICKED_PROPERTY)) return;
    const pfi = useClickedProperty.getState().pfi;
    const s = get();
    const lo = useLandowners.getState().data;
    const fromLandowners = pfi && lo?.aoiId === s.openAoi?.id ? lo?.geometry.features.filter((f) => String(f.id) === pfi) : [];
    const features = pfi
      ? fromLandowners?.length
        ? fromLandowners
        : landCollection(s.openAoi?.version ?? null, s.openAoi?.land ?? null).features.filter((f) => String((f.properties as { pfi?: unknown } | null)?.pfi ?? '') === pfi)
      : [];
    this.setData(CLICKED_PROPERTY, { type: 'FeatureCollection', features: features.map((f) => ({ type: 'Feature', properties: {}, geometry: f.geometry })) });
    if (!features.length) return;
    this.setHighlight(CLICKED, IDENTIFY_COLOR, true, null); // one highlight at a time
    for (const id of [`${CLICKED_PROPERTY}-casing`, `${CLICKED_PROPERTY}-line`]) map.moveLayer(id);
    if (!reveal) return;
    const box = bbox({ type: 'GeometryCollection', geometries: features.map((f) => f.geometry) } as Geometry);
    if (!box) return;
    // On screen means clear of the side panel too.
    const { width, height } = map.getContainer().getBoundingClientRect();
    const a = map.project([box[0], box[3]]);
    const b = map.project([box[2], box[1]]);
    const inView = a.x >= this.underPanel() && a.y >= 0 && b.x <= width && b.y <= height;
    if (!inView) this.fitBox(box);
  }

  /** A lon/lat box framed beside the panel (Airports: the AOI and the nearest airport; a Regional context row). */
  private fitBox(box: [number, number, number, number]): void {
    const { width } = this.map.getContainer().getBoundingClientRect();
    const left = width > panelRoom() + 360 ? panelRoom() + 40 : 40;
    this.map.fitBounds(box, { padding: { top: 60, bottom: 60, right: 60, left }, maxZoom: 14, duration: 600 });
  }

  /** Opening an AOI zooms to it, leaving room for the panel. */
  private fitAoi(id: string, boundary: Geometry | null | undefined): void {
    this.fittedAoiId = id;
    const box = bbox(boundary);
    if (!box) return;
    const { width } = this.map.getContainer().getBoundingClientRect();
    const left = width > panelRoom() + 360 ? panelRoom() + 40 : 40;
    this.map.fitBounds(box, { padding: { top: 60, bottom: 60, right: 60, left }, maxZoom: 15, duration: 600 });
  }

  /** CSS pixels of the map hidden under the side panel (left out of slide pictures). */
  private underPanel(): number {
    const panel = document.querySelector('.panel')?.getBoundingClientRect();
    const box = this.map.getContainer().getBoundingClientRect();
    return panel ? Math.max(0, Math.min(panel.right - box.left, box.width / 2)) : 0;
  }

  /**
   * While a slide picture is taken: the same imagery from one zoom closer in (four tiles where the screen uses one), and
   * Google's labels on their own so they keep their size. Same providers as the screen; taken away again afterwards.
   */
  private captureImagery(on: boolean): void {
    const map = this.map;
    this.showClickedProperty(!on); // the clicked property stays out of slide pictures
    for (const id of ['capture:labels', 'capture:imagery']) {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }
    const { basemapId, basemapOff } = get().view;
    const basemap = basemapById(basemapId);
    if (!on || basemapOff || !basemap.tiles || !map.getLayer(BASEMAP)) return;
    const order = map.getLayersOrder();
    const above = order[order.indexOf(BASEMAP) + 1];
    const add = (id: string, tiles: string, tileSize: number): void => {
      map.addSource(id, { type: 'raster', tiles: [tiles], tileSize, ...(basemap.maxzoom ? { maxzoom: basemap.maxzoom } : {}) });
      map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-fade-duration': 0 } }, above);
    };
    add('capture:imagery', basemap.capture?.imagery ?? basemap.tiles, 128);
    if (basemap.capture) add('capture:labels', basemap.capture.labels, 256);
  }

  /** The chosen imagery, or the plain background when the imagery row is unticked. */
  private setBasemap(): void {
    const map = this.map;
    if (map.getLayer(BASEMAP)) map.removeLayer(BASEMAP);
    if (map.getSource(BASEMAP)) map.removeSource(BASEMAP);
    const { basemapId, basemapOff } = get().view;
    const basemap = basemapById(basemapId);
    for (const id of [BASEMAP_LABELS]) {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }
    if (basemapOff || !basemap.tiles) return;
    map.addSource(BASEMAP, {
      type: 'raster',
      // Double-density tiles still cover 256 screen pixels, so imagery is sharp on high-resolution screens.
      tiles: [basemap.tiles + (window.devicePixelRatio > 1 ? (basemap.retinaSuffix ?? '') : '')],
      tileSize: 256,
      maxzoom: basemap.maxzoom,
      attribution: basemap.attribution,
    });
    // Directly above the background, below every data layer.
    map.addLayer({ id: BASEMAP, type: 'raster', source: BASEMAP }, map.getLayersOrder()[1]);
    if (basemap.overlay) {
      // Names over the imagery, still below every data layer.
      map.addSource(BASEMAP_LABELS, { type: 'raster', tiles: [basemap.overlay], tileSize: 256, maxzoom: 23 });
      map.addLayer({ id: BASEMAP_LABELS, type: 'raster', source: BASEMAP_LABELS }, map.getLayersOrder()[2]);
    }
  }

  /**
   * Terminal station and project site badges (map/stationIcon.ts, map/siteIcons.ts): one image per colour, added before the layer that uses it.
   * A tile laid out while its image is missing never shows its stations, so this does not wait for MapLibre to ask.
   */
  private addBadgeImages(entries: readonly SyncEntry[]): void {
    for (const e of entries) {
      for (const spec of e.specs) {
        const id = spec.type === 'symbol' ? spec.layout?.['icon-image'] : undefined;
        for (const site of siteImageIds(id)) {
          if (this.map.hasImage(site)) continue;
          const badge = siteImage(site);
          this.map.addImage(site, badge.image, { pixelRatio: badge.pixelRatio });
        }
        if (typeof id !== 'string' || !id.startsWith(STATION_IMAGE_PREFIX) || this.map.hasImage(id)) continue;
        const { image, pixelRatio } = stationImage(id.slice(STATION_IMAGE_PREFIX.length));
        this.map.addImage(id, image, { pixelRatio });
      }
    }
  }

  /** Outlines one whole feature (or clears the outline) for hover, click or Identify. */
  private setHighlight(kind: string, color: string, casing: boolean, target: Target | null): void {
    const map = this.map;
    for (const id of map.getLayersOrder()) if (id.startsWith(`${kind}-`)) map.removeLayer(id);
    // A fanned-out bird or bat record gets its click ring on its fanned copy (its ring at the true spot has no radius).
    if (kind === CLICKED) this.spider?.setClicked(target?.layerId === FAUNA_LAYER_ID ? ((target.properties.record_id as string | number | undefined) ?? null) : null);
    const layer = target && get().catalog?.layers.find((l) => l.id === target.layerId);
    if (!target || !layer || !map.getSource(sourceId(layer.id))) return;
    // A station badge is larger than a dot: its ring goes round the badge (map/stationIcon.ts).
    // Bird and bat drawings: round the disc (reference/faunaMapIcons.ts).
    const symbol = layer.style?.symbol;
    const radius = symbol === STATION_SYMBOL ? (STATION_RING_RADIUS as ExpressionSpecification) : symbol === 'turbine' ? (TURBINE_RING_RADIUS as ExpressionSpecification) : faunaHoverRadius(layer.id);
    highlightLayers(kind, color, casing, sourceId(layer.id), layer.source.sourceLayer, featureFilter(target), radius).forEach((spec) =>
      map.addLayer(spec),
    );
  }

  /**
   * The pointer on a legend row (or a status heading): that row's features light up in the same yellow outline as
   * hovering the map (two small overlay layers, filtered to the row; nothing when the layer is off).
   */
  private drawLegendHover(h: Highlight | null): void {
    const map = this.map;
    for (const id of map.getLayersOrder()) if (id.startsWith(`${LEGEND_HOVER}-`)) map.removeLayer(id);
    if (!h) return;
    if (h.source) {
      if (!map.getSource(h.source)) return;
      const feature = h.filter ?? ALL;
      // A land constraint is a big patchy area: it gets a yellow wash (just above
      // the constraints, under houses and turbines) and a white-cased outline on top, so it stands out over satellite.
      if (h.area) {
        const order = map.getLayersOrder();
        const at = order.indexOf(TB_LIMIT_LINE);
        const before = at >= 0 ? order[at + 1] : undefined;
        constraintHoverLayers(LEGEND_HOVER, HOVER_COLOR, h.source, feature).forEach((spec) => map.addLayer(spec, before));
      }
      highlightLayers(LEGEND_HOVER, HOVER_COLOR, h.area ?? false, h.source, undefined, feature).forEach((spec) => map.addLayer(spec));
      return;
    }
    const r = this.resolved().find((x) => x.layer.id === h.layerId);
    if (!r || !r.shown || r.layer.kind === 'raster' || !map.getSource(sourceId(r.layer.id))) return;
    const field = r.layer.style?.categories?.field;
    const v = h.value;
    const test: FilterSpecification = h.filter ? h.filter :
      v === undefined || !field ? ALL : typeof v === 'string' && v.startsWith(HIDE) ? ['==', KEY_EXPR, v.slice(HIDE.length)] : ['==', ['get', field], v];
    const hidden = categoryFilter(r);
    highlightLayers(LEGEND_HOVER, HOVER_COLOR, false, sourceId(r.layer.id), r.layer.source.sourceLayer, hidden ? (['all', test, hidden] as FilterSpecification) : test, faunaHoverRadius(r.layer.id)).forEach((spec) =>
      map.addLayer(r.layer.displayMinzoom ?? r.layer.minzoom ? { ...spec, minzoom: r.layer.displayMinzoom ?? r.layer.minzoom ?? 0 } : spec),
    );
  }

  /** Shown vector layers that are drawn at this zoom. */
  private queryable(resolved = this.resolved()): ResolvedLayer[] {
    const zoom = this.map.getZoom();
    return resolved.filter(
      (r) =>
        r.shown &&
        r.layer.kind !== 'raster' &&
        this.layers.has(r.layer.id) &&
        zoom >= (r.layer.displayMinzoom ?? r.layer.minzoom ?? 0),
    );
  }

  private query(geometry: PointLike | [PointLike, PointLike], layers: ResolvedLayer[]): MapGeoJSONFeature[] {
    if (layers.length === 0) return [];
    return this.map.queryRenderedFeatures(geometry, { layers: layers.flatMap((r) => pointerLayerIds(r.layer)) });
  }

  /**
   * After the map settles: colours for keys seen in loaded tiles (shadeBy / colorByHash / communityShade)
   * and legend presence (category values in view, or simply "in view" for other layers).
   * Bounded so it cannot freeze the page (docs/dev/performance.md): skipped when nothing it depends on
   * changed, one layer per task, each layer's tiles read once, abandoned as soon as the map moves.
   * `force` reruns it even when nothing changed (the legend was just opened).
   */
  private backgroundWork(force: boolean): void {
    const s = get();
    const legend = s.legendOpen || s.expandedCategories.length > 0;
    const b = this.map.getBounds();
    const view: Bounds = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    const signature = workSignature({
      structure: this.layers.structure,
      view,
      zoom: this.map.getZoom(),
      legend,
      expanded: s.expandedCategories,
    });
    if (!force && signature === this.lastWork) return;
    const token = ++this.workToken;
    clearTimeout(this.workTimer);

    const resolved = this.resolved();
    const presence: Presence = {};
    const communities: Record<string, CommunityRow[]> = {};
    const jobs: ResolvedLayer[] = [];
    for (const r of this.queryable(resolved)) {
      const field = r.layer.style?.categories?.field;
      const palette = hasPalette(r.layer) && (this.palettes.get(r.layer.id)?.size ?? 0) < PALETTE_LIMIT;
      if (palette || (legend && field)) jobs.push(r);
      if (legend && !field && (!r.layer.bounds || boundsIntersect(r.layer.bounds, view))) presence[r.layer.id] = true;
    }
    for (const r of resolved) {
      if (legend && r.shown && r.layer.kind === 'raster' && (!r.layer.bounds || boundsIntersect(r.layer.bounds, view))) {
        presence[r.layer.id] = true;
      }
    }

    let recoloured = false;
    const step = (i: number): void => {
      if (token !== this.workToken || this.map.isMoving()) return;
      if (i === jobs.length) {
        this.lastWork = signature;
        if (legend && !same(presence, get().presence)) actions.setPresence(presence);
        if (legend && !same(communities, get().communities)) actions.setCommunities(communities);
        if (recoloured) this.sync();
        return;
      }
      const started = performance.now();
      const r = jobs[i]!;
      const features = this.map.querySourceFeatures(sourceId(r.layer.id), { sourceLayer: r.layer.source.sourceLayer });
      if (hasPalette(r.layer)) {
        const palette = this.palettes.get(r.layer.id) ?? new Map<string, string>();
        this.palettes.set(r.layer.id, palette);
        for (const f of features) {
          if (palette.size >= PALETTE_LIMIT) break;
          const key = featureKey(r.layer, f.properties);
          if (palette.has(key)) continue;
          palette.set(key, paletteColor(r.layer, f.properties, baseColor(r)));
          recoloured = true;
        }
      }
      const field = r.layer.style?.categories?.field;
      if (legend && field) {
        const values = new Set<CategoryValue>();
        collectValues(features, field, plainHidden(r.hiddenCategories), view, values);
        if (values.size) presence[r.layer.id] = [...values];
      }
      if (legend && isCommunityLayer(r.layer)) {
        communities[r.layer.id] = this.map.getZoom() >= NAMES_FROM_ZOOM ? communitiesInView(features, view, (p) => this.palettes.get(r.layer.id)?.get(featureKey(r.layer, p)) ?? paletteColor(r.layer, p, baseColor(r))) : [];
      }
      logPerf(`background ${r.layer.id} (${features.length} features)`, performance.now() - started);
      this.workTimer = setTimeout(() => step(i + 1), 0);
    };
    this.workTimer = setTimeout(() => step(0), 0);
  }

  /** The AOI outlines layer when it is on the map and switched on. */
  private aoiLayer(): string[] {
    return this.map.getLayer(AOI_FILL) && this.map.getLayoutProperty(AOI_FILL, 'visibility') !== 'none' ? [AOI_FILL] : [];
  }

  /** The AOIs tab's outline within a few pixels of `point` (a thin line is hard to hit exactly), or null. */
  private outlineAt(at: PointLike): string | null {
    const point = Array.isArray(at) ? { x: at[0], y: at[1] } : at;
    if (!this.map.getLayer(OUTLINES_LINE) || this.map.getLayoutProperty(OUTLINES_LINE, 'visibility') === 'none') return null;
    const r = 4;
    const hit = this.map.queryRenderedFeatures([[point.x - r, point.y - r], [point.x + r, point.y + r]], { layers: [OUTLINES_LINE] })[0];
    return hit ? String(hit.properties.id) : null;
  }

  /** Details of a clicked AOI, with a button to open it (an outline never opens an AOI by itself). */
  private aoiPopup(e: MapMouseEvent, id: string): void {
    const s = get();
    const here = currentState().id;
    // An outline from the AOIs tab can be another state's AOI: its button opens that state's map with it.
    const aoi: (AoiSummary & { state?: string }) | undefined = s.aois?.find((a) => a.id === id) ?? s.aoiOutlines?.find((a) => a.id === id);
    if (!aoi) return;
    const elsewhere = aoi.state && aoi.state !== here ? aoi.state : null;
    const derived = aoi.active?.derived;
    const variations = aoi.variations.filter((v) => !v.binned).length;
    const rows: [string, string][] = [
      ['Area', formatHa(derived?.areaHa)],
      ['Properties', propertyText(derived?.propertyCount, derived?.hasOtherLand)],
      ['Variations', String(variations)],
    ];
    const content = document.createElement('div');
    const title = content.appendChild(document.createElement('div'));
    title.className = 'feature-popup__title';
    title.textContent = aoi.name;
    const badge = badgeOf(aoi.project, useAcciona.getState().file);
    if (badge) {
      const line = content.appendChild(document.createElement('p'));
      line.className = `project-badge project-badge--${badge.tone}`;
      line.textContent = badge.text;
    }
    const list = content.appendChild(document.createElement('dl'));
    for (const [label, value] of rows.filter(([, v]) => v)) {
      list.appendChild(document.createElement('dt')).textContent = label;
      list.appendChild(document.createElement('dd')).textContent = value;
    }
    const button = content.appendChild(document.createElement('button'));
    button.className = 'button button--primary feature-popup__action';
    button.textContent = 'Open AOI';
    button.addEventListener('click', () => {
      this.popup.remove();
      if (elsewhere) aoiActions.openInState(elsewhere, id);
      else aoiActions.open(id);
    });
    this.setHighlight(CLICKED, IDENTIFY_COLOR, true, null);
    actions.selectLegendKey(null);
    this.popup.setLngLat(e.lngLat).setDOMContent(content).addTo(this.map);
  }

  /** A click that highlights no property clears the clicked property (an empty place, or something else clicked). */
  private readonly onClick = (e: MapMouseEvent): void => {
    const before = useClickedProperty.getState().seq;
    this.handleClick(e);
    if (useClickedProperty.getState().seq === before) clickedProperty.clear();
  };

  private handleClick(e: MapMouseEvent): void {
    const { tool } = get();
    // One card at a time: a new click closes the small info cards first.
    this.wetlands?.closeInfo();
    if (this.verify?.isActive && tool === 'none') return; // check mode handles its own clicks
    if (this.turbines?.isActive && tool === 'none') return; // so does Edit turbines
    // Bird and bat records sharing a spot (reference/faunaSpiderMap.ts), before any section's own clicks: a numbered
    // bird spreads its records out; a spread-out record opens its card (Previous / Next through the spot); a dot the
    // legs come from folds it back. Elsewhere: folded back.
    const fauna = tool === 'none' && !get().editor ? this.spider?.click(e.point) : this.spider?.close('clickElsewhere');
    if (fauna) {
      if (fauna.records) this.faunaPopup(e, fauna.records as unknown as MapGeoJSONFeature[]);
      else this.popup.remove();
      return;
    }
    // Dwellings shown by another section in front: a click on a point still names it (its card), without editing.
    if (tool === 'none' && !get().editor && get().dwellings && sectionsOf(get().openAoi).includes('dwellings') && focusOf(get().openAoi) === 'dwellings') {
      const key = this.verify?.keyAt(e.point);
      if (key) {
        this.popup.remove();
        dwellingActions.clickPoint(key);
        return;
      }
    }
    // With Grid in front: substations, routes, existing lines and stations; corners while drawing a route.
    // With Landowners in front: a property opens its page.
    if (tool === 'none' && !get().editor && this.landowners?.click(e)) {
      this.popup.remove();
      return;
    }
    if (tool === 'none' && !get().editor && this.grid?.click(e)) {
      this.popup.remove();
      return;
    }
    // With Topography in front: the click is the point to look from.
    if (tool === 'none' && !get().editor && this.topo?.click(e)) {
      this.popup.remove();
      return;
    }
    // With Airports in front: a runway, or a spot to ask how tall a turbine could be.
    if (tool === 'none' && !get().editor && this.runways?.click(e)) {
      this.popup.remove();
      return;
    }
    // With Access tracks in front: a track, an entrance, a problem, or the place for a new point.
    if (tool === 'none' && !get().editor && this.tracks?.click(e)) {
      this.popup.remove();
      return;
    }
    // With Layout in front: a property (or other land) of the AOI opens its card.
    if (tool === 'none' && !get().editor && focusOf(get().openAoi) === 'layout' && this.layoutCard(e)) return;
    // With Wind in front: the rose's sample point says where and when; elsewhere the wind maps' values.
    const sample = focusOf(get().openAoi) === 'wind' ? currentWind()?.rose : null;
    if (tool === 'none' && !get().editor && sample?.samplePoint) {
      const p = this.map.project(sample.samplePoint);
      if (Math.hypot(p.x - e.point.x, p.y - e.point.y) <= 10) {
        const content = document.createElement('div');
        content.className = 'dw-card';
        content.appendChild(document.createElement('p')).textContent = `Wind rose sample point (${sample.sourceName})`;
        content.appendChild(document.createElement('p')).textContent = sampleWords(sample) ?? '';
        this.popup.setLngLat(sample.samplePoint).setDOMContent(content).addTo(this.map);
        return;
      }
    }
    if (tool === 'none' && !get().editor && focusOf(get().openAoi) === 'wind' && visibleWindLayers().length) {
      this.popup.remove();
      void this.valuePopup(e.lngLat.lng, e.lngLat.lat, visibleWindLayers());
      return;
    }
    // With Brolga & wetlands in front: a corner of the wetland being drawn, a wetland's card, a record or a published area.
    if (tool === 'none' && !get().editor && focusOf(get().openAoi) === 'wetlands' && this.wetlands?.click(e)) {
      this.popup.remove();
      return;
    }
    // With Turbines on: a turbine or keep-out card, or "Why can't I put one here?" for land inside the AOI.
    if (tool === 'none' && !get().editor && get().turbines && sectionsOf(get().openAoi).includes('turbines') && focusOf(get().openAoi) === 'turbines') {
      const inside = indexFor(get().openAoi?.version?.derived?.boundary)?.place(e.lngLat.lng, e.lngLat.lat, 0).internal ?? false;
      if ((inside || this.turbines?.turbineAt(e.point) || this.turbines?.keepOutAt(e.point)) && this.turbines?.click(e)) {
        this.popup.remove();
        return;
      }
    }
    if (tool === 'measure') {
      measureActions.add([e.lngLat.lng, e.lngLat.lat]);
      return;
    }
    actions.setLastClick({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    if (tool === 'googleEarth') {
      window.open(googleEarthUrl(e.lngLat.lat, e.lngLat.lng), '_blank', 'noopener');
      actions.setTool('none');
    } else if (tool === 'identify') {
      this.identify(e);
    } else if (get().editor) {
      this.editorClick(e);
    } else {
      this.plainClick(e);
    }
  }

  private identify(e: MapMouseEvent): void {
    const s = get();
    const resolved = this.resolved();
    let targets: ResolvedLayer[];
    if ((s.view.identifyScope ?? 'all') === 'highlighted') {
      const r = resolved.find((x) => x.layer.id === s.selectedLayerId);
      const message = !r
        ? 'Click a layer name in the list to highlight it, then click the map again.'
        : !r.shown
          ? `“${r.layer.name}” is switched off. Tick it to identify its features.`
          : r.layer.kind === 'raster' && !r.layer.values
            ? `Values can’t be read from “${r.layer.name}” yet.`
            : null;
      if (message) return actions.setIdentify({ hits: [], index: 0, message });
      targets = this.queryable([r!]);
    } else {
      targets = this.queryable(resolved);
    }
    // Raster maps with a value grid (wind maps): the original cell value is added as a hit.
    const rasters = (s.view.identifyScope ?? 'all') === 'highlighted'
      ? resolved.filter((r) => r.layer.id === s.selectedLayerId && r.layer.values).map((r) => r.layer)
      : resolved.filter((r) => r.shown && r.layer.values).map((r) => r.layer);
    const { x, y } = e.point;
    const t = CLICK_TOLERANCE_PX;
    const features = this.query(
      [
        [x - t, y - t],
        [x + t, y + t],
      ],
      targets,
    );
    const hits = dedupeHits(
      features.map((f) => ({ layerId: catalogIdOf(f.layer.id), id: f.id, properties: f.properties, geometry: f.geometry })),
    );
    actions.setIdentify({ hits, index: 0, message: hits.length || rasters.length ? undefined : 'Nothing found at this spot.' });
    if (!rasters.length) return;
    const { lng, lat } = e.lngLat;
    void rasterValuesAt(rasters, lng, lat).then((values) => {
      const extra = values.map((v) => ({
        layerId: v.layerId,
        properties: { Value: v.value === null ? 'no value here' : v.value, Measure: v.measure, Units: v.units ?? '' },
        geometry: { type: 'Point' as const, coordinates: [lng, lat] },
      }));
      const now = get().identify;
      if (now?.hits !== hits) return; // another click since
      const all = [...hits, ...extra];
      actions.setIdentify({ hits: all, index: 0, message: all.length ? undefined : 'Nothing found at this spot.' });
    });
  }

  /** Layout in front: a property of the AOI (area, property number, Edit layout) or other land (its area). */
  private layoutCard(e: MapMouseEvent): boolean {
    const id = `${LAND_SOURCE}::fill`;
    if (!this.map.getLayer(id) || this.map.getLayoutProperty(id, 'visibility') === 'none') return false;
    const hit = this.map.queryRenderedFeatures(e.point, { layers: [id] })[0];
    if (!hit) return false;
    const p = hit.properties as { piece?: string; pfi?: string; propnum?: string; areaHa?: number };
    const geom = hit.geometry as { type: string; coordinates: number[][][] | number[][][][] };
    const polys = (geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates) as number[][][][];
    const measured = polys.reduce((sum, rings) => sum + approxAreaM2(rings[0] as [number, number][]) - rings.slice(1).reduce((h, r) => h + approxAreaM2(r as [number, number][]), 0), 0) / 10_000;
    const ha = typeof p.areaHa === 'number' && p.areaHa >= 0 ? p.areaHa : measured;
    const content = document.createElement('div');
    content.className = 'dw-card';
    const title = content.appendChild(document.createElement('p'));
    title.className = 'dw-card__what';
    title.textContent = p.piece === 'property' ? `Property${p.propnum ? ` ${p.propnum}` : ''}` : p.piece === 'split' ? 'Part of a property (split)' : 'Other land';
    const rows = [formatHa(ha), p.pfi ? `Property PFI ${p.pfi}` : null].filter(Boolean) as string[];
    if (p.pfi) void this.appendAddresses(content, String(p.pfi));
    for (const r of rows) {
      const line = content.appendChild(document.createElement('p'));
      line.className = 'dw-card__where';
      line.textContent = r;
    }
    if (p.piece === 'property' || p.piece === 'split') {
      const button = content.appendChild(document.createElement('button'));
      button.className = 'button button--small';
      button.textContent = 'Edit layout';
      button.addEventListener('click', () => {
        this.popup.remove();
        void dwellingActions.flush().then(() => {
          const latest = get().openAoi;
          if (latest) editorActions.startEdit(latest);
        });
      });
    }
    this.setHighlight(CLICKED, IDENTIFY_COLOR, true, null);
    this.popup.setLngLat(e.lngLat).setDOMContent(content).addTo(this.map);
    if (p.pfi) clickedProperty.show(String(p.pfi), { card: true }); // after addTo: opening the card closes the last one
    return true;
  }

  /** A small box with the original values of the raster maps that are on, at the clicked point. */
  private async valuePopup(lon: number, lat: number, layers: CatalogLayer[]): Promise<void> {
    const values = await rasterValuesAt(layers, lon, lat);
    if (!values.length) return;
    const content = document.createElement('div');
    const title = content.appendChild(document.createElement('div'));
    title.className = 'feature-popup__title';
    title.textContent = values.length === 1 ? values[0]!.name : 'Map values here';
    const list = content.appendChild(document.createElement('dl'));
    for (const v of values) {
      list.appendChild(document.createElement('dt')).textContent = v.measure;
      list.appendChild(document.createElement('dd')).textContent = valueLine(v).slice(v.measure.length + 2);
    }
    this.popup.setLngLat([lon, lat]).setDOMContent(content).addTo(this.map);
  }

  /** A feature of a file added from this computer: its attributes (text only). */
  private localClick(e: MapMouseEvent): boolean {
    const files = useLocalFiles.getState().files.filter((f) => f.visible);
    const ids = files.flatMap((f) => localLayerIds(f.id)).filter((id) => this.map.getLayer(id));
    if (!ids.length) return false;
    const hit = this.map.queryRenderedFeatures(e.point, { layers: ids })[0];
    if (!hit) return false;
    const file = files.find((f) => hit.layer.id.startsWith(`${f.id}::`));
    const content = document.createElement('div');
    const h = content.appendChild(document.createElement('div'));
    h.className = 'feature-popup__title';
    h.textContent = file?.name ?? 'Local file';
    const note = content.appendChild(document.createElement('p'));
    note.className = 'dw-card__where';
    note.textContent = 'From a file on this computer (not saved anywhere)';
    const list = content.appendChild(document.createElement('dl'));
    for (const [k, v] of Object.entries(hit.properties ?? {}).slice(0, 40)) {
      list.appendChild(document.createElement('dt')).textContent = k;
      list.appendChild(document.createElement('dd')).textContent = v === null || v === undefined ? '' : String(v).slice(0, 300);
    }
    this.popup.setLngLat(e.lngLat).setDOMContent(content).addTo(this.map);
    return true;
  }

  /** Vicmap Address: the street addresses at a property, added to a card when the address index is here. */
  private async appendAddresses(content: HTMLElement, pfi: string): Promise<void> {
    try {
      const r = await api<{ addresses: Record<string, string[]> }>(`/api/addresses/at?pfis=${encodeURIComponent(pfi)}`);
      const list = r.addresses[pfi];
      if (!list?.length) return;
      const p = document.createElement('p');
      p.className = 'dw-card__where';
      p.textContent = list.length === 1 ? list[0]! : `${list[0]} (+${list.length - 1} more)`;
      p.title = list.join('\n');
      content.insertBefore(p, content.children[1] ?? null);
    } catch {
      // no address index here: nothing to add
    }
  }

  /** Plain click: outlines the topmost painted feature, shows its details and opens the legend at its row. */
  private plainClick(e: MapMouseEvent): void {
    if (this.localClick(e)) return;
    const layers = this.queryable();
    const byId = new Map(layers.map((r) => [r.layer.id, r]));
    const ids = [...this.aoiLayer(), ...layers.flatMap((r) => pointerLayerIds(r.layer))];
    const features = ids.length ? this.map.queryRenderedFeatures(e.point, { layers: ids }) : [];
    const outline = this.outlineAt(e.point);
    if (outline) return this.aoiPopup(e, outline);
    const painted = features.find((f) => f.layer.id === AOI_FILL || isPainted(byId.get(catalogIdOf(f.layer.id))!, f.properties));
    if (painted?.layer.id === AOI_FILL) return this.aoiPopup(e, String(painted.properties.id));
    if (!painted) {
      actions.selectLegendKey(null);
      this.popup.remove();
      // Queensland: what is at this point, asked live of the state's parcel service (one request per click, debounced).
      if (currentState().locator === 'qld' && this.map.getZoom() >= PARCEL_MIN_ZOOM) {
        const card = pendingParcelCard();
        this.popup.setLngLat(e.lngLat).setDOMContent(card).addTo(this.map);
        this.liveParcel(card, e.lngLat.lng, e.lngLat.lat);
        return;
      }
      // Raster maps with readable values (wind maps) that are on: their original cell values at this point.
      const home = this.resolved().filter((r) => r.shown && r.layer.values).map((r) => r.layer);
      const shownRasters = [...visibleWindLayers(), ...home.filter((l) => !visibleWindLayers().some((w) => w.id === l.id))];
      if (shownRasters.length) void this.valuePopup(e.lngLat.lng, e.lngLat.lat, shownRasters);
      return;
    }
    const top = byId.get(catalogIdOf(painted.layer.id))!;
    if (top.layer.id === FAUNA_LAYER_ID) {
      // Every record of the layer under the pointer, the one on top first (many share one survey point).
      const here = new Map<string, MapGeoJSONFeature>();
      for (const f of features) {
        const id = String(f.properties.record_id);
        if (catalogIdOf(f.layer.id) === FAUNA_LAYER_ID && isPainted(top, f.properties) && !here.has(id)) here.set(id, f);
      }
      return this.faunaPopup(e, [...here.values()]);
    }
    const field = top.layer.style?.categories?.field;
    actions.selectLegendKey(legendKey(top.layer.id, field ? (painted.properties[field] as CategoryValue) : undefined));

    // Native vegetation: the card names the community first (its own name heads the card; the rest follow).
    const community = isCommunityLayer(top.layer) && painted.properties.evc_name ? String(painted.properties.evc_name) : null;
    const card = popupCard(top.layer, painted.properties, community ? ['evc_name'] : []);
    this.setHighlight(CLICKED, IDENTIFY_COLOR, true, { layerId: top.layer.id, id: painted.id, properties: painted.properties });
    const content = document.createElement('div');
    const title = content.appendChild(document.createElement('div'));
    title.className = 'feature-popup__title';
    title.textContent = community ?? card.title ?? top.layer.name;
    if (community || card.title) {
      const sub = content.appendChild(document.createElement('p'));
      sub.className = community ? 'dw-card__where' : 'feature-popup__layer';
      sub.textContent = community ? 'Vegetation community (EVC, 2005 mapping) — not a plant species' : top.layer.name;
    }
    this.popup.setPadding(cardPadding());
    const list = content.appendChild(fieldList(card.main));
    if (card.more.length) {
      const more = content.appendChild(document.createElement('details'));
      more.className = 'feature-popup__more';
      more.appendChild(document.createElement('summary')).textContent = 'More details';
      more.appendChild(fieldList(card.more));
      // The card grew or shrank: let the map place it again so it stays in view.
      more.addEventListener('toggle', () => this.popup.setLngLat(this.popup.getLngLat()));
    }
    const propPfi = top.layer.id === 'properties' ? (painted.properties.prop_pfi ?? painted.properties.pfi) : null;
    if (propPfi) void this.appendAddresses(content, String(propPfi));
    // Every card: where the layer came from and how current it is.
    const about = content.appendChild(document.createElement('button'));
    about.className = 'link-button feature-popup__about';
    about.textContent = 'About this layer';
    about.addEventListener('click', () => glossaryActions.open(top.layer.id));
    // A reference section in front: a polygon category can be shown alone or hidden from the card.
    const value = field ? (painted.properties[field] as CategoryValue) : undefined;
    if (isRefSection(focusOf(get().openAoi)) && field && value !== undefined && top.layer.kind === 'fill') {
      const cat = top.layer.style?.categories?.values.find((c) => c.value === value);
      list.appendChild(document.createElement('dt')).textContent = 'Category';
      list.appendChild(document.createElement('dd')).textContent = cat?.label ?? String(value);
      const all = top.layer.style?.categories?.values.map((c) => c.value) ?? [];
      const buttons = content.appendChild(document.createElement('div'));
      buttons.className = 'feature-popup__actions';
      const add = (label: string, run: () => void): void => {
        const b = buttons.appendChild(document.createElement('button'));
        b.className = 'button button--small';
        b.textContent = label;
        b.addEventListener('click', () => {
          run();
          this.popup.remove();
        });
      };
      add('Only this category', () => actions.setHiddenCategories(top.layer.id, all.filter((v) => v !== value)));
      add('Hide this category', () => actions.setHiddenCategories(top.layer.id, [...new Set([...top.hiddenCategories, value])]));
    }
    // Queensland: the offline parcel outline also gets the live lot, tenure, council and links under its fields.
    if (currentState().locator === 'qld' && top.layer.id === 'qld-cadastre') {
      const live = content.appendChild(pendingParcelCard());
      live.className = 'dw-card qld-live';
      this.popup.setLngLat(e.lngLat).setDOMContent(content).addTo(this.map);
      this.liveParcel(live, e.lngLat.lng, e.lngLat.lat);
      return;
    }
    this.popup.setLngLat(e.lngLat).setDOMContent(content).addTo(this.map);
  }

  private parcelTimer: ReturnType<typeof setTimeout> | null = null;
  private parcelAbort: AbortController | null = null;

  /** Fills a live property card: waits a moment (a double click asks once), drops the answer of an older click. */
  private liveParcel(card: HTMLElement, lon: number, lat: number): void {
    if (this.parcelTimer) clearTimeout(this.parcelTimer);
    this.parcelAbort?.abort();
    const ctl = new AbortController();
    this.parcelAbort = ctl;
    this.parcelTimer = setTimeout(() => {
      void lookupParcel(lon, lat, ctl.signal).then((answer) => {
        if (ctl.signal.aborted) return;
        renderParcelCard(card, parcelCardModel(answer));
      });
    }, 200);
  }

  /** A bird or bat record's card; with several records at the point, Previous and Next go through them. */
  private faunaPopup(e: MapMouseEvent, records: MapGeoJSONFeature[]): void {
    let at = 0;
    const content = document.createElement('div');
    const draw = (): void => {
      const { id, properties } = records[at]!;
      const card = faunaCard(properties);
      content.replaceChildren();
      const title = content.appendChild(document.createElement('div'));
      title.className = 'feature-popup__title';
      title.textContent = card.title;
      const sub = content.appendChild(document.createElement('p'));
      sub.className = 'dw-card__where';
      sub.textContent = card.sub;
      const list = content.appendChild(document.createElement('dl'));
      for (const row of card.rows) {
        list.appendChild(document.createElement('dt')).textContent = row.label;
        list.appendChild(document.createElement('dd')).textContent = row.value;
      }
      if (records.length > 1) {
        const nav = content.appendChild(document.createElement('div'));
        nav.className = 'feature-popup__actions fauna-card__nav';
        const step = (label: string, by: number): void => {
          const b = nav.appendChild(document.createElement('button'));
          b.className = 'button button--small';
          b.textContent = label;
          b.addEventListener('click', () => {
            at = (at + by + records.length) % records.length;
            draw();
          });
        };
        step('Previous', -1);
        nav.appendChild(document.createElement('span')).textContent = `${at + 1} of ${records.length} here`;
        step('Next', 1);
      }
      const about = content.appendChild(document.createElement('button'));
      about.className = 'link-button feature-popup__about';
      about.textContent = 'About this layer';
      about.addEventListener('click', () => glossaryActions.open(FAUNA_LAYER_ID));
      this.setHighlight(CLICKED, IDENTIFY_COLOR, true, { layerId: FAUNA_LAYER_ID, id, properties });
      actions.selectLegendKey(null); // the legend stays as it is: opened, it would cover the card
    };
    draw();
    this.popup.setPadding({ left: panelRoom() }); // clear of the left panel
    this.popup.setLngLat(e.lngLat).setDOMContent(content).addTo(this.map);
  }

  /** The property (or stored old property shape) under a point in selection mode. */
  private propertyAt(point: PointLike): string | null {
    return this.propertyHit(point)?.pfi ?? null;
  }

  /** The property under a point and its tile `flag` (a Queensland reserve is 'reserve'; editor/reserves.ts). */
  private propertyHit(point: PointLike): { pfi: string; flag: unknown } | null {
    const ids = [EDIT_PROPERTIES_FILL, EDIT_SHAPES_FILL].filter((id) => this.map.getLayer(id));
    for (const f of ids.length ? this.map.queryRenderedFeatures(point, { layers: ids }) : []) {
      const tile = f.layer.id === EDIT_PROPERTIES_FILL;
      const pfi = tile ? f.properties[PROPERTY_FIELD] : f.properties.pfi;
      if (pfi !== undefined && pfi !== null && pfi !== '') return { pfi: String(pfi), flag: tile ? f.properties.flag : undefined };
    }
    return null;
  }

  /** The stored "other land" area (old unexplained land or a drawn area) under a point. */
  private otherLandAt(point: PointLike): string | null {
    if (!this.map.getLayer(EDIT_SHAPES_FILL)) return null;
    const f = this.map.queryRenderedFeatures(point, { layers: [EDIT_SHAPES_FILL] }).find((x) => x.properties.kind === 'other');
    return f ? String(f.properties.key) : null;
  }

  /**
   * Selection mode. Choosing: a click adds or removes the property under the mouse, or, where no property is
   * under it, removes the "other land" area there. Drawing: a click places a point. Splitting: a click picks
   * the property, then places points of the cut line, then chooses the side to keep.
   */
  private editorClick(e: MapMouseEvent): void {
    const editor = get().editor;
    if (!editor) return;
    if (isSketching(editor)) {
      const pts = editor.sketch;
      const px = (p: number[] | undefined): { x: number; y: number } | null => (p ? this.map.project([p[0]!, p[1]!]) : null);
      const near = (p: { x: number; y: number } | null, r: number): boolean => !!p && Math.hypot(p.x - e.point.x, p.y - e.point.y) <= r;
      editorActions.sketchClick([e.lngLat.lng, e.lngLat.lat], near(px(pts[0]), 9), near(px(pts[pts.length - 1]), 4));
      return;
    }
    if (editor.tool === 'parcels') {
      if (editor.parcels?.stage === 'pick') {
        const hit = this.propertyHit(e.point);
        void editorActions.pickParcelsProperty(hit?.pfi ?? null, hit?.flag);
      }
      else if (editor.parcels?.stage === 'choose' && this.map.getLayer(EDIT_PARCELS_FILL)) {
        const id = this.map.queryRenderedFeatures(e.point, { layers: [EDIT_PARCELS_FILL] })[0]?.properties.parcelPfi;
        if (id !== undefined && id !== null) editorActions.toggleParcel(String(id));
      }
      return;
    }
    if (editor.tool === 'split') {
      if (editor.split?.stage === 'pick') editorActions.pickSplitProperty(this.propertyAt(e.point));
      else if (editor.split?.stage === 'choose' && this.map.getLayer(EDIT_SPLIT_FILL)) {
        const side = this.map.queryRenderedFeatures(e.point, { layers: [EDIT_SPLIT_FILL] })[0]?.properties.side;
        if (side === 'left' || side === 'right') editorActions.chooseSplitSide(side);
      }
      return;
    }
    if (editor.selectBy === 'parcel') {
      // Parcel mode: the parcel under the click, and the property it belongs to (its parcels come from the server).
      const parcel = this.map.getLayer(EDIT_PARCEL_TILES_FILL) ? this.map.queryRenderedFeatures(e.point, { layers: [EDIT_PARCEL_TILES_FILL] })[0]?.properties[PARCEL_FIELD] : undefined;
      if (parcel !== undefined && parcel !== null) {
        const hit = this.propertyHit(e.point);
        return void editorActions.clickParcel(hit?.pfi ?? null, String(parcel), hit?.flag);
      }
    }
    const hit = this.propertyHit(e.point);
    if (hit) return editorActions.clickProperty(hit.pfi, hit.flag);
    const other = this.otherLandAt(e.point);
    if (other) editorActions.removePiece(other);
  }

  /** Double-click while drawing finishes the area or the cut line (and does not zoom). */
  private readonly onDoubleClick = (e: MapMouseEvent): void => {
    if (get().tool === 'measure') {
      e.preventDefault();
      measureActions.finish();
      return;
    }
    const editor = get().editor;
    if (!editor || editor.tool === 'select') return;
    e.preventDefault();
    if (isSketching(editor)) editorActions.finishSketch();
  };

  /** Each move restarts the timer; the current outline stays until the mouse rests. */
  private readonly onMouseMove = (e: MapMouseEvent): void => {
    if (get().tool === 'measure' && useMeasure.getState().points.length && !useMeasure.getState().done) {
      measureActions.setCursor([e.lngLat.lng, e.lngLat.lat]);
    }
    if (isSketching(get().editor)) {
      // The rubber band follows the mouse, redrawn at most once a frame.
      this.sketchCursor = [e.lngLat.lng, e.lngLat.lat];
      cancelAnimationFrame(this.sketchFrame);
      this.sketchFrame = requestAnimationFrame(() => {
        this.setData(EDIT_SKETCH, sketchCollection(get().editor, this.sketchCursor));
        useSketchCursor.setState({ cursor: this.sketchCursor });
      });
    }
    this.hoverPoint = e.point;
    clearTimeout(this.hoverTimer);
    // No hover work at all while the map is being dragged or zoomed.
    if (!this.map.isMoving()) this.hoverTimer = setTimeout(this.hover, HOVER_SETTLE_MS);
  };

  /** Once the mouse rests: outlines the categorised feature under it and highlights its legend row. */
  private readonly hover = (): void => {
    if (this.map.isMoving()) return;
    const editor = get().editor;
    if (!editor && this.map.getCanvas().classList.contains('is-reserve')) {
      this.map.getCanvas().classList.remove('is-reserve');
      this.map.getCanvas().removeAttribute('title');
    }
    if (editor) {
      const hit = this.hoverPoint ? this.propertyHit(this.hoverPoint) : null;
      const pfi = hit?.pfi ?? null;
      // A Queensland reserve: a plain tooltip and a "not allowed" pointer, as it cannot be part of an AOI.
      const reserve = isReserveFlag(hit?.flag) && !pieceOfProperty(editor.draft, hit!.pfi);
      const canvas = this.map.getCanvas();
      if (reserve) canvas.title = RESERVE_TOOLTIP;
      else if (canvas.title === RESERVE_TOOLTIP) canvas.removeAttribute('title');
      canvas.classList.toggle('is-reserve', reserve);
      if (pfi && pfi !== this.prefetchKey) {
        this.prefetchKey = pfi;
        editorActions.prefetch(pfi);
      }
      // The property (or, in Parcel mode, the parcel) a click would add or remove lights up.
      const choosing = editor.tool === 'select';
      if (this.map.getLayer(EDIT_PROPERTY_HOVER)) this.map.setFilter(EDIT_PROPERTY_HOVER, pfiFilter(choosing && editor.selectBy === 'property' && pfi && !reserve ? [pfi] : []));
      if (this.map.getLayer(EDIT_PARCEL_HOVER)) {
        const parcel = choosing && editor.selectBy === 'parcel' && this.hoverPoint && this.map.getLayer(EDIT_PARCEL_TILES_FILL)
          ? this.map.queryRenderedFeatures(this.hoverPoint, { layers: [EDIT_PARCEL_TILES_FILL] })[0]?.properties[PARCEL_FIELD]
          : undefined;
        this.map.setFilter(EDIT_PARCEL_HOVER, parcelFilter(parcel === undefined || parcel === null ? [] : [String(parcel)]));
      }
      return;
    }
    // A numbered bird (its species listed beside it) or a spread-out record: its ring, its (top) species' legend row lit.
    const over = this.hoverPoint ? (this.spider?.hover(this.hoverPoint) ?? null) : null;
    const one = over?.properties;
    if (over && one) {
      this.setHover(null, null);
      this.hoverSignature = over.signature;
      if (get().hoverAoiId) useStore.setState({ hoverAoiId: null });
      if (one.species) actions.setMapHoverKey(legendKey(FAUNA_LAYER_ID, SPECIES + String(one.species)));
      return;
    }
    const layers = this.queryable().filter((r) => r.layer.style?.categories);
    const ids = [...this.aoiLayer(), ...layers.flatMap((r) => pointerLayerIds(r.layer))];
    const feature = this.hoverPoint && ids.length ? this.map.queryRenderedFeatures(this.hoverPoint, { layers: ids })[0] : undefined;
    const outline = this.hoverPoint ? this.outlineAt(this.hoverPoint) : null;
    const aoiId = outline ?? (feature?.layer.id === AOI_FILL ? String(feature.properties.id) : null);
    if (get().hoverAoiId !== aoiId) useStore.setState({ hoverAoiId: aoiId });
    if (!feature || aoiId) return this.setHover(null, null);
    const layerId = catalogIdOf(feature.layer.id);
    const hovered = layers.find((r) => r.layer.id === layerId)!.layer;
    const field = hovered.style!.categories!.field;
    // Native vegetation with names (zoom 10+): the hovered community's row lights up.
    const value = isCommunityLayer(hovered) && feature.properties.evc_name ? HIDE + communityKey(feature.properties) : (feature.properties[field] as CategoryValue);
    // Bird and bat records: the hovered record's species (owner, 24 Nov 2026).
    this.setHover(legendKey(layerId, hovered.id === FAUNA_LAYER_ID && feature.properties.species ? SPECIES + String(feature.properties.species) : value), feature);
  };

  private setHover(key: string | null, feature: MapGeoJSONFeature | null): void {
    const signature = feature ? `${feature.layer.id}|${feature.id ?? JSON.stringify(feature.properties)}` : '';
    if (signature === this.hoverSignature) return;
    this.hoverSignature = signature;
    const t0 = performance.now();
    if (key !== get().mapHoverKey) actions.setMapHoverKey(key);
    // Features with an id (all tile layers built by tools/build_tiles.py): the outline is a feature-state on two
    // layers added once per layer, so a hover only changes the state of two features (no layers added or
    // removed, no style rebuilt). Features without an id keep the older way (outline layers filtered to it).
    const layer = feature && get().catalog?.layers.find((l) => l.id === catalogIdOf(feature.layer.id));
    const prev = this.hoverState;
    if (prev) {
      try {
        this.map.setFeatureState(prev, { hover: false });
      } catch {
        // the source was removed
      }
      this.hoverState = null;
    }
    if (!HOVER_BY_LAYERS && feature && layer && feature.id !== undefined && feature.id !== null && this.map.getSource(sourceId(layer.id))) {
      this.setHighlight(HOVER, HOVER_COLOR, false, null);
      this.ensureHoverLayers(layer.id, layer.source.sourceLayer);
      this.hoverState = { source: sourceId(layer.id), sourceLayer: layer.source.sourceLayer, id: feature.id };
      this.map.setFeatureState(this.hoverState, { hover: true });
    } else {
      this.setHighlight(HOVER, HOVER_COLOR, false, feature ? { layerId: catalogIdOf(feature.layer.id), id: feature.id, properties: feature.properties } : null);
    }
    recordHoverMs(performance.now() - t0, this.hoverState ? 'state' : 'layers');
  }

  private hoverState: { source: string; sourceLayer: string; id: string | number } | null = null;

  /** The two hover outline layers of a tile layer (on top of everything), drawn only where feature-state hover is set. */
  private ensureHoverLayers(layerId: string, sourceLayer: string): void {
    const on: ExpressionSpecification = ['boolean', ['feature-state', 'hover'], false];
    const line = `${HOVER_STATE}-${layerId}-line`;
    const point = `${HOVER_STATE}-${layerId}-point`;
    const source = sourceId(layerId);
    if (!this.map.getLayer(line)) {
      this.map.addLayer({ id: line, type: 'line', source, 'source-layer': sourceLayer, filter: notPoint, paint: { 'line-color': HOVER_COLOR, 'line-width': 3, 'line-opacity': ['case', on, 1, 0] } } as LayerSpecification);
    } else this.map.moveLayer(line);
    if (!this.map.getLayer(point)) {
      this.map.addLayer({ id: point, type: 'circle', source, 'source-layer': sourceLayer, filter: isPoint, paint: { 'circle-radius': faunaHoverRadius(layerId) ?? 9, 'circle-opacity': 0, 'circle-stroke-color': HOVER_COLOR, 'circle-stroke-width': 3, 'circle-stroke-opacity': ['case', on, 1, 0] } } as LayerSpecification);
    } else this.map.moveLayer(point);
  }
}

/** Whether a feature's fill is visible at all: fully transparent interiors do not block clicks. */
function isPainted(r: ResolvedLayer, properties: Record<string, unknown>): boolean {
  if (r.layer.kind !== 'fill') return r.opacity > 0;
  const categories = r.layer.style?.categories;
  const fixed = categories?.values.find((c) => c.value === properties[categories.field])?.fillOpacity;
  return (fixed ?? r.opacity) > 0;
}
