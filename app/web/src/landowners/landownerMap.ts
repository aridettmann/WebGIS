// Landowners on the map: the AOI's properties coloured by owner (one outline per owner group with its name inside,
// shrinking to fit), by title status, or by contact status (spec 04 features 2-3 and 13). Owner names are HTML labels
// (no web fonts are fetched). With Landowners in front a click opens a property's page, and a PDF or zip dropped on
// a property attaches itself. Display geometry is derived; saved property geometry is never changed.
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { Marker, type GeoJSONSource, type Map as MapLibreMap, type MapMouseEvent } from 'maplibre-gl';
import { groupOutline } from '@webgis/geometry/land';
import { CONTACT_COLOURS } from '@webgis/geometry/titles';
import type { SyncEntry } from '../map/layerSync';
import { focusOf, sectionsOf, useStore } from '../state/store';
import { landownerActions, useLandowners, type ColourBy, type LandownerData, type PropertyRow } from './landownerActions';
import { clickedProperty } from '../map/clickedProperty';
import { PICK_COLOURS, PICK_EDGE, neededParcels, pickStatus } from './getTitlesPick';

export const LO_PROPS = 'aoi-landowner-properties';
export const LO_FILL = `${LO_PROPS}::fill`;
export const LO_GROUPS = 'aoi-landowner-groups';

export const TITLE_COLOURS = {
  full: { color: '#2e9d4f', label: 'Every parcel has a title' },
  partial: { color: '#f2a516', label: 'Some parcels have a title' },
  none: { color: '#d64545', label: 'No title yet' },
  conflict: { color: '#8e4fc9', label: 'Titles disagree about the owner' },
} as const;

import { OWNER_PALETTE, PROPERTY_FILL_OPACITY, UNKNOWN_OWNER } from './landownerColours';
export { OWNER_PALETTE, PROPERTY_FILL_OPACITY, UNKNOWN_OWNER };

const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });
const vis = (on: boolean): 'visible' | 'none' => (on ? 'visible' : 'none');

export function titleColour(p: PropertyRow): string {
  return p.owners.conflict ? TITLE_COLOURS.conflict.color : TITLE_COLOURS[p.owners.titleStatus].color;
}

export interface OwnerGroup {
  key: string;
  names: string[];
  pfis: string[];
  color: string;
  outline: MultiPolygon | null;
  label: [number, number] | null;
  clearM: number;
  conflict: boolean;
  basis: string;
}

/** Owner groups: properties whose complete owner set is the same (the research key says so). */
export function ownerGroups(data: LandownerData | null): OwnerGroup[] {
  if (!data) return [];
  const geom = new Map(data.geometry.features.map((f) => [String(f.id ?? (f.properties as { pfi: string }).pfi), f.geometry as Polygon | MultiPolygon]));
  const groups = new Map<string, { names: string[]; pfis: string[]; conflict: boolean; basis: string }>();
  for (const p of data.properties) {
    if (!p.owners.owners.length) continue;
    const g = groups.get(p.researchKey) ?? { names: p.owners.owners, pfis: [], conflict: false, basis: p.owners.basis };
    g.pfis.push(p.pfi);
    g.conflict ||= p.owners.conflict;
    groups.set(p.researchKey, g);
  }
  const keys = [...groups.keys()].sort();
  return keys.map((key, i) => {
    const g = groups.get(key)!;
    const { outline, label, clearM } = groupOutline(g.pfis.map((pfi) => geom.get(pfi)).filter((x): x is Polygon | MultiPolygon => !!x), 50);
    return { key, names: g.names, pfis: g.pfis, color: OWNER_PALETTE[i % OWNER_PALETTE.length]!, outline, label, clearM, conflict: g.conflict, basis: g.basis };
  });
}

/** The landowner entries split for drawing: fills (with the source), property lines, and the owner group outlines. */
export function landownerParts(on: boolean, colourBy: ColourBy): { fill: SyncEntry; lines: SyncEntry; groups: SyncEntry } {
  const [props, groups] = landownerEntries(on, colourBy) as [SyncEntry, SyncEntry];
  return {
    fill: { ...props, specs: props.specs.filter((x) => x.type === 'fill') },
    lines: { id: `${LO_PROPS}::lines`, shown: props.shown, specs: props.specs.filter((x) => x.type !== 'fill') },
    groups,
  };
}

export function landownerEntries(on: boolean, colourBy: ColourBy): SyncEntry[] {
  const outline = on && colourBy === 'owner';
  return [
    {
      id: LO_PROPS,
      shown: on,
      // promoteId: the pfi is the feature id, so hovering (Get titles) only changes a feature-state.
      source: { id: LO_PROPS, spec: { type: 'geojson', data: empty(), promoteId: 'pfi' } },
      specs: [
        { id: LO_FILL, type: 'fill', source: LO_PROPS, layout: { visibility: vis(on) }, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['coalesce', ['get', 'op'], PROPERTY_FILL_OPACITY] } },
        // A crisp white edge on every property, so same-coloured neighbours still read apart.
        { id: `${LO_PROPS}::line`, type: 'line', source: LO_PROPS, layout: { visibility: vis(on), 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 1.2, 'line-opacity': 0.9 } },
        // Get titles: a property not ticked has a dashed edge in the tick colour; the hovered one (map or list) a yellow edge.
        { id: `${LO_PROPS}::unticked`, type: 'line', source: LO_PROPS, filter: ['==', ['get', 'pick'], 'unticked'], layout: { visibility: vis(on), 'line-join': 'round' }, paint: { 'line-color': PICK_EDGE, 'line-width': 2, 'line-dasharray': [2, 1.5] } },
        { id: `${LO_PROPS}::hover`, type: 'line', source: LO_PROPS, layout: { visibility: vis(on), 'line-join': 'round' }, paint: { 'line-color': '#ffd400', 'line-width': 3.5, 'line-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 1, 0] } },
      ],
    },
    {
      id: LO_GROUPS,
      shown: outline,
      source: { id: LO_GROUPS, spec: { type: 'geojson', data: empty() } },
      specs: [
        // Each owner's land: a dark line on a white halo round the group (the fill carries the owner's colour).
        { id: `${LO_GROUPS}::halo`, type: 'line', source: LO_GROUPS, layout: { visibility: vis(outline), 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 5, 'line-opacity': 0.9 } },
        { id: `${LO_GROUPS}::line`, type: 'line', source: LO_GROUPS, layout: { visibility: vis(outline), 'line-join': 'round' }, paint: { 'line-color': '#1f2328', 'line-width': 2 } },
      ],
    },
  ];
}

const get = useStore.getState;
export const landownersOn = (): boolean => !get().editor && !!useLandowners.getState().data && sectionsOf(get().openAoi).includes('landowners');
export const landownersInFront = (): boolean => landownersOn() && focusOf(get().openAoi) === 'landowners';

export class LandownerMapPart {
  private readonly map: MapLibreMap;
  private groups: OwnerGroup[] = [];
  private groupsFor: LandownerData | null = null;
  private markers: { marker: Marker; el: HTMLDivElement; group: OwnerGroup }[] = [];
  private readonly container: HTMLElement;
  /** Get titles: a badge per offered property with the number of titles it needs. */
  private badges: { marker: Marker; el: HTMLDivElement; pfi: string; clearM: number }[] = [];
  private badgeSpots = new Map<string, { label: [number, number]; clearM: number }>();
  private badgeSpotsFor: LandownerData | null = null;
  private hovered: string | null = null;
  private hoverFrame = 0;
  private readonly unsubscribe: () => void;

  static readonly SOURCES = [LO_PROPS, LO_GROUPS];

  constructor(map: MapLibreMap) {
    this.map = map;
    this.container = map.getContainer();
    map.on('zoom', this.sizeLabels);
    map.on('zoom', this.sizeBadges);
    map.on('mousemove', this.onMove);
    map.on('mouseout', this.onOut);
    this.container.addEventListener('dragover', this.onDragOver);
    this.container.addEventListener('drop', this.onDrop);
    this.unsubscribe = useLandowners.subscribe((l, prev) => {
      if (l.getTitles !== prev.getTitles) this.redraw();
      if (l.hoverPfi !== prev.hoverPfi) this.showHover(l.hoverPfi);
    });
  }

  destroy(): void {
    this.map.off('zoom', this.sizeLabels);
    this.map.off('zoom', this.sizeBadges);
    this.map.off('mousemove', this.onMove);
    this.map.off('mouseout', this.onOut);
    this.container.removeEventListener('dragover', this.onDragOver);
    this.container.removeEventListener('drop', this.onDrop);
    cancelAnimationFrame(this.hoverFrame);
    this.unsubscribe();
    this.clearMarkers();
    this.clearBadges();
  }

  private setData(id: string, data: FeatureCollection): void {
    (this.map.getSource(id) as GeoJSONSource | undefined)?.setData(data);
  }

  redraw(): void {
    const s = useLandowners.getState();
    const on = landownersOn();
    const data = on ? s.data : null;
    if (data !== this.groupsFor) {
      this.groupsFor = data;
      this.groups = ownerGroups(data);
    }
    const colourOf = (p: PropertyRow): string =>
      s.colourBy === 'title' ? titleColour(p) : s.colourBy === 'contact' ? CONTACT_COLOURS[p.contactColour].color : (this.groups.find((g) => g.key === p.researchKey && p.owners.owners.length)?.color ?? UNKNOWN_OWNER);
    const rows = new Map((data?.properties ?? []).map((p) => [p.pfi, p]));
    // Get titles open: the map is the picker (ticked, not ticked, titles held), whatever the legend's colouring.
    const ticked = s.getTitles ? new Set(s.getTitles) : null;
    this.setData(LO_PROPS, {
      type: 'FeatureCollection',
      features: (data?.geometry.features ?? []).map((f) => {
        const p = rows.get(String(f.id));
        const pick = ticked && p ? pickStatus(p, ticked) : null;
        const look = pick ? { color: PICK_COLOURS[pick].color, op: PICK_COLOURS[pick].opacity, pick } : { color: p ? colourOf(p) : UNKNOWN_OWNER };
        return { ...f, properties: { pfi: String(f.id), ...look, selected: s.selected === String(f.id) } } as Feature;
      }),
    });
    if (this.hovered) this.showHover(this.hovered);
    this.placeBadges(ticked ? data : null);
    this.setData(LO_GROUPS, {
      type: 'FeatureCollection',
      features: this.groups.filter((g) => g.outline).map((g) => ({ type: 'Feature', properties: { key: g.key, color: g.color, confirmedOnly: g.basis === 'user-confirmed' }, geometry: g.outline! })),
    });
    this.placeLabels(on && s.colourBy === 'owner' && !ticked);
  }

  private clearMarkers(): void {
    for (const m of this.markers) m.marker.remove();
    this.markers = [];
  }

  private placeLabels(show: boolean): void {
    this.clearMarkers();
    if (!show) return;
    for (const g of this.groups) {
      if (!g.label) continue;
      const el = document.createElement('div');
      el.className = 'owner-label';
      el.style.color = g.color;
      el.textContent = g.names.length > 2 ? `${g.names[0]} + ${g.names.length - 1}` : g.names.join(' & ');
      if (g.basis === 'user-confirmed') el.textContent += ' (not registry-verified)';
      if (g.conflict) el.textContent += ' (titles disagree)';
      const marker = new Marker({ element: el, anchor: 'center' }).setLngLat(g.label).addTo(this.map);
      this.markers.push({ marker, el, group: g });
    }
    this.sizeLabels();
  }

  /** Each name sits inside its outline: about 12 px, smaller (down to 7 px) when the outline is small on screen. */
  private readonly sizeLabels = (): void => {
    if (!this.markers.length) return;
    const lat = this.map.getCenter().lat;
    const metresPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** this.map.getZoom();
    for (const { el, group } of this.markers) {
      const widthPx = (2 * group.clearM) / metresPerPx;
      const chars = Math.max(4, (el.textContent ?? '').length);
      const size = Math.max(7, Math.min(12, (widthPx * 0.9) / (chars * 0.58)));
      el.style.fontSize = `${size.toFixed(1)}px`;
      el.style.maxWidth = `${Math.max(40, widthPx * 0.95)}px`;
    }
  };

  /** With Landowners in front: a property opens its page (and is outlined); while Get titles is open a click ticks or unticks it. */
  click(e: MapMouseEvent): boolean {
    if (!landownersInFront() || !this.map.getLayer(LO_FILL)) return false;
    const hit = this.map.queryRenderedFeatures(e.point, { layers: [LO_FILL] })[0];
    if (!hit) return false;
    const pfi = String(hit.properties.pfi);
    clickedProperty.show(pfi); // the clicked property is outlined (it never ticks by itself; Get titles ticks below)
    const s = useLandowners.getState();
    if (s.getTitles) {
      const row = s.data?.properties.find((p) => p.pfi === pfi);
      if (row && row.owners.titleStatus !== 'full') landownerActions.tick(pfi, !s.getTitles.includes(pfi));
      return true;
    }
    void landownerActions.select(pfi);
    return true;
  }

  // ---- Get titles: hover both ways and the title-count badges -----------------------------------
  /** The pointer resting on a property lights its row (Get titles only; nothing while the map moves). */
  private readonly onMove = (e: MapMouseEvent): void => {
    if (!useLandowners.getState().getTitles) return;
    cancelAnimationFrame(this.hoverFrame);
    const point = e.point;
    this.hoverFrame = requestAnimationFrame(() => {
      if (this.map.isMoving() || !this.map.getLayer(LO_FILL) || !landownersInFront()) return;
      const hit = this.map.queryRenderedFeatures(point, { layers: [LO_FILL] })[0];
      landownerActions.hover(hit ? String(hit.properties.pfi) : null, 'map');
    });
  };

  private readonly onOut = (): void => {
    if (useLandowners.getState().hoverFrom === 'map') landownerActions.hover(null, 'map');
  };

  private showHover(pfi: string | null): void {
    if (!this.map.getSource(LO_PROPS)) return;
    if (this.hovered && this.hovered !== pfi) {
      try {
        this.map.setFeatureState({ source: LO_PROPS, id: this.hovered }, { hover: false });
      } catch {
        // the source was replaced
      }
    }
    this.hovered = pfi;
    if (pfi) this.map.setFeatureState({ source: LO_PROPS, id: pfi }, { hover: true });
    this.sizeBadges();
  }

  private clearBadges(): void {
    for (const b of this.badges) b.marker.remove();
    this.badges = [];
  }

  private placeBadges(data: LandownerData | null): void {
    this.clearBadges();
    if (!data) return;
    if (data !== this.badgeSpotsFor) {
      this.badgeSpotsFor = data;
      this.badgeSpots = new Map();
      for (const f of data.geometry.features) {
        const { label, clearM } = groupOutline([f.geometry as Polygon | MultiPolygon], 0);
        if (label) this.badgeSpots.set(String(f.id), { label, clearM });
      }
    }
    for (const p of data.properties) {
      const spot = this.badgeSpots.get(p.pfi);
      const need = neededParcels(p);
      if (!spot || p.owners.titleStatus === 'full' || !need) continue;
      const el = document.createElement('div');
      el.className = 'title-badge';
      el.textContent = String(need);
      el.title = `${need} ${need === 1 ? 'title' : 'titles'} to get`;
      const marker = new Marker({ element: el, anchor: 'center' }).setLngLat(spot.label).addTo(this.map);
      this.badges.push({ marker, el, pfi: p.pfi, clearM: spot.clearM });
    }
    this.sizeBadges();
  }

  /** A badge shows when its property is wide enough on screen to hold it, or when the property is hovered. */
  private readonly sizeBadges = (): void => {
    if (!this.badges.length) return;
    const lat = this.map.getCenter().lat;
    const metresPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** this.map.getZoom();
    for (const b of this.badges) {
      const fits = (2 * b.clearM) / metresPerPx >= 26;
      b.el.style.display = fits || b.pfi === this.hovered ? '' : 'none';
      b.el.classList.toggle('is-hovered', b.pfi === this.hovered);
    }
  };

  private readonly onDragOver = (e: DragEvent): void => {
    if (!landownersOn() || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  /** A title PDF (or the zip from Terrain) dropped on a property attaches itself. */
  private readonly onDrop = (e: DragEvent): void => {
    if (!landownersOn() || !e.dataTransfer?.files.length) return;
    e.preventDefault();
    const rect = this.container.getBoundingClientRect();
    const point: [number, number] = [e.clientX - rect.left, e.clientY - rect.top];
    const files = [...e.dataTransfer.files];
    const hit = this.map.getLayer(LO_FILL) ? this.map.queryRenderedFeatures(point, { layers: [LO_FILL] })[0] : undefined;
    if (hit) void landownerActions.uploadTitles(String(hit.properties.pfi), files);
    else void landownerActions.importDocuments(files);
  };
}
