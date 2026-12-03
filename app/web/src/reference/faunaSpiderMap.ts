// The bird and bat records that share a spot on screen, on the map (reference/faunaSpider.ts has the maths). Records at
// one place, or closer than one drawing, are filtered out of their layers and drawn once as the spot's most concerning
// species, with a small number badge (how many records) on its top-right corner; resting the pointer on it lists the
// species there. A click spreads that spot's records out round it (a circle, a spiral for many) with a dot at each true
// location and a thin leg to each copy; a click on such a dot (pointer cursor, "Click to fold back"), a click elsewhere,
// Esc, zooming past the grouping or another AOI / section folds it back. A spread-out record's card pages through the
// spot's records (Previous / Next). The drawings use the very layers the records are drawn with (cloned onto a GeoJSON source of the moved
// points), so colours, picked species, dimming and the legend's show / hide carry over. Worked out again (debounced)
// when the map comes to rest and after each layer sync, from the records in the tiles in view. 2D only: in the 3D view
// the records stay as they are.
import { Popup } from 'maplibre-gl';
import type { FilterSpecification, GeoJSONSource, LayerSpecification, Map as MapLibreMap, PointLike } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import { focusOf, useStore } from '../state/store';
import type { Highlight } from '../map/layerSpecs';
import { FAUNA_ICON_MINZOOM, FAUNA_ICON_PX, faunaHoverRadius, faunaIconPx, faunaRing, setFaunaSpidered } from './faunaMapIcons';
import { picksOf } from './faunaPicks';
import { badgeLabel, fanAround, fanReducer, groupSpots, matchesFilter, spotKey, spotSummary, startingAt, type FanEvent, type Spot, type SpotRecord } from './faunaSpider';

const LAYER_ID = 'birds-bats-concern';
const SOURCE = 'fauna-spider';
const PREFIX = 'fauna-spider:';
/** Clones of the records' layers for the numbered birds (the spread-out copies use PREFIX alone). */
const GROUP_PREFIX = `${PREFIX}g:`;
const BADGE = `${PREFIX}badge`;
const LEGS = `${PREFIX}legs`;
const LEG_CASING = `${PREFIX}legs-casing`;
const SPOTS = `${PREFIX}spots`;
const HOVER_RING = `${PREFIX}hover`;
const CLICK_RING = `${PREFIX}clicked`;
const LEGEND_RING = `${PREFIX}legend`;
const BADGE_IMAGE = 'fauna-badge:';
/** Gap (px) between spread-out drawings. */
const GAP = 5;
/** More records than this in view: no grouping (the map stays quick). */
const MAX_RECORDS = 4000;
const SETTLE_MS = 120;
const KIND = '__spider';
const HOVER_COLOR = '#ffd400';
const CLICK_COLOR = '#00b3ff';
const DARK = '#1b1f24';
/** Badge image pixel ratio, height (CSS px) and where it sits: this share of the drawing's box right of and above its centre. */
const BADGE_RATIO = 2;
const BADGE_H = 19;
const BADGE_AT = 0.36;
/** A true-spot dot's radius (px), and under the pointer. */
const DOT_R = 3.5;
const DOT_HOVER_R = 5.5;
/** Species listed in a numbered bird's tooltip (the rest summed up). */
const TIP_MAX = 8;
/** Matches nothing (a ring with nothing to ring). */
const NONE: FilterSpecification = ['==', ['get', '__spider'], '__none'];
/** The map's ring overlays on a tile layer (map/MapController.ts: hover, click, legend hover). */
const OVERLAY_RINGS = ['overlay:hover-point', 'overlay:clicked-point', 'overlay:legendhover-point'];

type Props = Record<string, unknown>;
type Loose = { id: string; type: string; source?: string; 'source-layer'?: string; filter?: unknown; layout?: Record<string, unknown>; paint?: Record<string, unknown> };
type Rec = { props: Props; lngLat: [number, number] };
type Hovered = { kind: 'record'; id: string | number } | { kind: 'group'; group: number } | { kind: 'dot'; at: number } | null;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** What a click on the map did to the records drawn here. */
export type SpiderClick =
  /** A numbered bird: its records spread out (nothing else should happen). */
  | { opened: true; records?: undefined }
  /** A dot the legs come from: the spread folded back (nothing else should happen). */
  | { folded: true; opened?: undefined; records?: undefined }
  /** A spread-out record: its card, paging through the spot's records from it. */
  | { opened?: undefined; folded?: undefined; records: { id: undefined; properties: Props }[] };

/** The pointer on a drawing drawn here: its (or its spot's top) record, and a signature for the map's hover. */
export interface SpiderHover {
  properties: Props;
  signature: string;
}

type Hit = { kind: 'record'; properties: Props } | { kind: 'dot'; at: number } | { kind: 'group'; group: number };

export class FaunaSpiderPart {
  private readonly map: MapLibreMap;
  private readonly anchor: string;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private dirty = true;
  /** Original layer id -> its filter as the layer sync set it, and the filter last set here. */
  private readonly base = new Map<string, unknown>();
  private readonly applied = new Map<string, string>();
  private cloneSignature = '';
  private dataSignature = '';
  private groupIds: string[] = [];
  private fanIds: string[] = [];
  /** The last layout: records in view, their spots of two or more, the spots' keys, and the spacing (px). */
  private records: Rec[] = [];
  private spots: Spot[] = [];
  private keys: string[] = [];
  private spacing = 38;
  /** Records drawn here (left out of their own layers), and the spot each is in. */
  private ids: (string | number)[] = [];
  private readonly spotOf = new Map<string | number, number>();
  /** The spot spread out (its key), its records (spot order), and where each true-spot dot of it is. */
  private open: string | null = null;
  private fanned: Props[] = [];
  private dots: [number, number][] = [];
  /** Whether the pointer cursor is set here (over a drawing drawn here). */
  private pointer = false;
  private hovered: Hovered = null;
  private clicked: string | number | null = null;
  private readonly tip = new Popup({ closeButton: false, closeOnClick: false, className: 'dwelling-card fauna-tip', offset: 23, focusAfterOpen: false, maxWidth: '280px' });
  private tipFor: string | null = null;
  private readonly unsubscribe: () => void;

  constructor(map: MapLibreMap, anchor: string) {
    this.map = map;
    this.anchor = anchor;
    map.on('moveend', this.schedule);
    map.on('idle', this.onIdle);
    map.on('sourcedata', this.onSourceData);
    map.on('movestart', this.onMoveStart);
    map.on('mouseout', this.onMouseOut);
    window.addEventListener('keydown', this.onKey);
    this.unsubscribe = useStore.subscribe((s, prev) => {
      if (s.legendHover !== prev.legendHover) this.drawRings();
      const a = s.openAoi;
      const b = prev.openAoi;
      if (a?.id !== b?.id || a?.variationId !== b?.variationId || focusOf(a) !== focusOf(b)) this.close('context');
    });
  }

  destroy(): void {
    clearTimeout(this.timer);
    this.map.off('moveend', this.schedule);
    this.map.off('idle', this.onIdle);
    this.map.off('sourcedata', this.onSourceData);
    this.map.off('movestart', this.onMoveStart);
    this.map.off('mouseout', this.onMouseOut);
    this.setPointer(false);
    window.removeEventListener('keydown', this.onKey);
    this.tip.remove();
    this.unsubscribe();
  }

  /** After each layer sync: the records' layers may have changed (shown, ticks, picks). */
  refresh(): void {
    this.dirty = true;
    this.schedule();
  }

  /**
   * A click on the map (plain clicking, no tool or editor): a numbered bird spreads out, a true-spot dot folds it back,
   * a spread-out record gives the spot's records for the card (that record first); anything else folds the spread spot
   * back and returns null.
   */
  click(point: PointLike): SpiderClick | null {
    const h = this.hitAt(point);
    if (h?.kind === 'group') {
      this.apply({ type: 'clickSpot', key: this.keys[h.group]! });
      return { opened: true };
    }
    if (h?.kind === 'dot') {
      this.apply({ type: 'clickCentre' });
      return { folded: true };
    }
    if (h?.kind === 'record') {
      this.apply({ type: 'clickRecord' });
      const at = this.fanned.findIndex((p) => p.record_id === h.properties.record_id);
      const records = at < 0 ? [h.properties] : startingAt(this.fanned, at);
      return { records: records.map((properties) => ({ id: undefined, properties })) };
    }
    this.close('clickElsewhere');
    return null;
  }

  /** Folds the spread spot back (Esc, another AOI or section, a click with a tool). */
  close(type: 'escape' | 'context' | 'clickElsewhere' = 'escape'): null {
    if (this.open !== null) this.apply({ type });
    return null;
  }

  /** The pointer at rest: rings the drawing under it (and lists a numbered bird's species); null when it is on none of them. */
  hover(point: PointLike): SpiderHover | null {
    const h = this.hitAt(point);
    if (h?.kind === 'record') {
      const id = h.properties.record_id as string | number;
      this.setHovered({ kind: 'record', id });
      this.hideTip();
      this.setPointer(true);
      return { properties: h.properties, signature: `spider|${String(id)}` };
    }
    if (h?.kind === 'group') {
      this.setHovered({ kind: 'group', group: h.group });
      this.showTip(h.group);
      this.setPointer(true);
      return { properties: this.records[this.spots[h.group]!.top]!.props, signature: `spider-spot|${this.keys[h.group]!}` };
    }
    if (h?.kind === 'dot') {
      this.setHovered({ kind: 'dot', at: h.at });
      this.showDotTip(h.at);
      this.setPointer(true);
      // No species: the dot stands for the whole spot.
      return { properties: {}, signature: `spider-dot|${this.open ?? ''}|${h.at}` };
    }
    this.setHovered(null);
    this.hideTip();
    this.setPointer(false);
    return null;
  }

  /** A pointer cursor over a drawing drawn here, only in place of the map's plain one (a tool's cross-hair stays). */
  private setPointer(on: boolean): void {
    const style = this.map.getCanvas().style;
    if (on && !this.pointer && style.cursor === '') {
      style.cursor = 'pointer';
      this.pointer = true;
    } else if (!on && this.pointer) {
      if (style.cursor === 'pointer') style.cursor = '';
      this.pointer = false;
    }
  }

  /** The clicked record (its card is open): its click ring on its spread-out copy, or round its numbered bird. */
  setClicked(recordId: string | number | null): void {
    if (recordId === this.clicked) return;
    this.clicked = recordId;
    this.drawRings();
  }

  /** The spot spread out just now (its key; null: none). For checks in the browser console. */
  get openSpot(): string | null {
    return this.open;
  }

  private apply(event: FanEvent): void {
    const next = fanReducer(this.open, event);
    if (next === this.open) return;
    this.open = next;
    this.hideTip();
    try {
      this.render();
    } catch (error) {
      console.warn('Bird and bat records could not be spread out', error);
    }
  }

  private readonly onMouseOut = (): void => {
    this.hideTip();
    this.setPointer(false);
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') this.close('escape');
  };

  private readonly onMoveStart = (): void => {
    clearTimeout(this.timer);
    this.hideTip();
  };

  private readonly schedule = (): void => {
    this.dirty = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), SETTLE_MS);
  };

  private readonly onIdle = (): void => {
    if (this.dirty) this.schedule();
  };

  private readonly onSourceData = (e: { sourceId?: string; tile?: unknown }): void => {
    if (e.sourceId === `src:${LAYER_ID}` && e.tile) this.dirty = true;
  };

  private run(): void {
    if (this.map.isMoving()) return;
    this.dirty = false;
    try {
      this.layout();
    } catch (error) {
      console.warn('Bird and bat records could not be grouped', error);
    }
  }

  /** The drawing drawn here under a point, if any. */
  private hitAt(point: PointLike): Hit | null {
    if (!this.ids.length || !this.map.getSource(SOURCE)) return null;
    const layers = [...this.fanIds, ...this.groupIds, BADGE, SPOTS].filter((id) => this.map.getLayer(id));
    if (!layers.length) return null;
    const p = Array.isArray(point) ? { x: point[0], y: point[1] } : point;
    const box: [PointLike, PointLike] = [
      [p.x - 2, p.y - 2],
      [p.x + 2, p.y + 2],
    ];
    const features = this.map.queryRenderedFeatures(box, { layers });
    const icon = features.find((f) => f.properties[KIND] === 'icon');
    if (icon) return { kind: 'record', properties: own(icon.properties) };
    const dot = features.find((f) => f.properties[KIND] === 'spot');
    if (dot && this.dots[Number(dot.properties.at)]) return { kind: 'dot', at: Number(dot.properties.at) };
    // (The spot just spread out may still be in the last frame drawn.)
    const group = features.find((f) => f.properties[KIND] === 'group' && this.keys[Number(f.properties.__group)] !== this.open);
    const k = group ? Number(group.properties.__group) : -1;
    return this.spots[k] ? { kind: 'group', group: k } : null;
  }

  private setHovered(h: Hovered): void {
    if (same(h, this.hovered)) return;
    this.hovered = h;
    this.drawRings();
  }

  /** The species at a numbered bird, beside it (no pointer events, so it never gets in the way). */
  private showTip(k: number): void {
    const key = this.keys[k]!;
    if (this.tipFor === key && this.tip.isOpen()) return;
    const spot = this.spots[k]!;
    const content = document.createElement('div');
    content.className = 'dw-card';
    content.title = spotSummary(spot.species, spot.species.length);
    const line = (className: string, text: string): HTMLElement => {
      const p = content.appendChild(document.createElement('p'));
      p.className = className;
      p.style.margin = '1px 0';
      p.textContent = text;
      return p;
    };
    line('dw-card__what', `${spot.members.length} records here`);
    for (const s of spot.species.slice(0, TIP_MAX)) line('dw-card__where', s.count > 1 ? `${s.name} ×${s.count}` : s.name);
    const more = spot.species.slice(TIP_MAX);
    if (more.length) line('dw-card__where', `and ${more.length} more species (${more.reduce((n, s) => n + s.count, 0)} records)`);
    line('dw-card__where', 'Click to spread them out').style.fontStyle = 'italic';
    this.tip.setLngLat(this.records[spot.centre]!.lngLat).setDOMContent(content).addTo(this.map);
    const el = this.tip.getElement();
    if (el) el.style.pointerEvents = 'none';
    this.tipFor = key;
  }

  /** "Click to fold back" beside a true-spot dot of the spread-out spot. */
  private showDotTip(at: number): void {
    const key = `${this.open ?? ''}#${at}`;
    if (this.tipFor === key && this.tip.isOpen()) return;
    const content = document.createElement('div');
    content.className = 'dw-card';
    const p = content.appendChild(document.createElement('p'));
    p.className = 'dw-card__where';
    p.style.margin = '1px 0';
    p.style.fontStyle = 'italic';
    p.textContent = 'Click to fold back';
    this.tip.setLngLat(this.dots[at]!).setDOMContent(content).addTo(this.map);
    const el = this.tip.getElement();
    if (el) el.style.pointerEvents = 'none';
    this.tipFor = key;
  }

  private readonly hideTip = (): void => {
    if (this.tipFor === null) return;
    this.tipFor = null;
    this.tip.remove();
  };

  /** The records' own layers on the map, bottom to top (circles, silhouettes, drawings; the picked entry too). */
  private originals(): Loose[] {
    return this.map
      .getLayersOrder()
      .filter((id) => id === LAYER_ID || id.startsWith(`${LAYER_ID}::`))
      .map((id) => (this.map.getLayer(id) as unknown as { serialize(): Loose } | undefined)?.serialize())
      .filter((s): s is Loose => !!s && s.source === `src:${LAYER_ID}`);
  }

  private layout(): void {
    const map = this.map;
    const specs = this.originals();
    // The filter each original has from the layer sync (it replaces ours whenever its own changes).
    for (const s of specs) {
      if (this.applied.get(s.id) !== JSON.stringify(s.filter ?? null)) this.base.set(s.id, s.filter ?? null);
    }
    const shown = specs.filter((s) => s.layout?.visibility !== 'none');
    const flat = !map.getTerrain() && map.getPitch() < 1;
    const zoom = map.getZoom();
    const hasArt = shown.some((s) => s.id.endsWith('::art'));
    if (!flat || zoom < FAUNA_ICON_MINZOOM || !hasArt) return this.clear(specs);

    // Records in the tiles in view that the layers would draw (by the filters the layer sync set, not ours).
    const circles = shown.filter((s) => s.type === 'circle');
    const filters = circles.map((s) => this.base.get(s.id) ?? null);
    const filter = filters.some((f) => f === null) ? undefined : (['any', ...filters] as FilterSpecification);
    const sourceLayer = circles[0]?.['source-layer'];
    const features = map.querySourceFeatures(`src:${LAYER_ID}`, { ...(sourceLayer ? { sourceLayer } : {}), ...(filter ? { filter } : {}) });
    const { width, height } = map.getCanvas().getBoundingClientRect();
    const margin = 60;
    const seen = new Set<unknown>();
    const records: (Rec & { x: number; y: number })[] = [];
    for (const f of features) {
      if (f.geometry.type !== 'Point') continue;
      const id = f.properties.record_id;
      if (id === undefined || id === null || seen.has(id)) continue;
      seen.add(id);
      const [lng, lat] = f.geometry.coordinates as [number, number];
      const p = map.project([lng, lat]);
      if (p.x < -margin || p.y < -margin || p.x > width + margin || p.y > height + margin) continue;
      records.push({ props: f.properties, lngLat: [lng, lat], x: p.x, y: p.y });
      if (records.length > MAX_RECORDS) return this.clear(specs);
    }
    // Stable order (tiles come back in any order), so the spots do not reshuffle on every move.
    records.sort((a, b) => String(a.props.record_id).localeCompare(String(b.props.record_id)));
    const picks = new Set(picksOf(useStore.getState().openAoi));
    const onScreen: SpotRecord[] = records.map((r) => ({
      x: r.x,
      y: r.y,
      id: String(r.props.record_id),
      species: String(r.props.species ?? ''),
      name: String(r.props.comm_name ?? r.props.sci_name ?? r.props.species ?? ''),
      concern: r.props.concern,
      picked: picks.has(String(r.props.species ?? '')),
    }));
    this.spacing = faunaIconPx(zoom, shown.some((s) => s.id.includes('::picked'))) + GAP;
    const spots = groupSpots(onScreen, this.spacing).filter((s) => s.members.length > 1);
    if (!spots.length) return this.clear(specs);
    this.records = records;
    this.spots = spots;
    this.keys = spots.map((s) => spotKey(onScreen, s.members));
    this.ids = spots.flatMap((s) => s.members.map((i) => records[i]!.props.record_id as string | number));
    this.spotOf.clear();
    spots.forEach((s, k) => s.members.forEach((i) => this.spotOf.set(records[i]!.props.record_id as string | number, k)));
    this.open = fanReducer(this.open, { type: 'layout', keys: this.keys });
    if (this.tipFor !== null && !this.keys.includes(this.tipFor.split('#')[0]!)) this.hideTip();
    setFaunaSpidered(this.ids);
    this.render(specs);
  }

  /** The numbered birds and the spread-out spot from the last layout, drawn; the originals without their records. */
  private render(specs: readonly Loose[] = this.originals()): void {
    const map = this.map;
    if (!this.spots.length) return;
    const out: Feature[] = [];
    const counts = new Set<string>();
    this.dots = [];
    this.fanned = [];
    this.spots.forEach((spot, k) => {
      if (this.keys[k] !== this.open) {
        const top = this.records[spot.top]!;
        const label = badgeLabel(spot.members.length);
        counts.add(label);
        out.push({
          type: 'Feature',
          properties: { ...top.props, [KIND]: 'group', __group: k, __badge: BADGE_IMAGE + label },
          geometry: { type: 'Point', coordinates: this.records[spot.centre]!.lngLat },
        });
        return;
      }
      // Spread out round the numbered bird's place, in today's pixels (the map may have moved since the layout).
      const members = spot.members.map((i) => this.records[i]!);
      this.fanned = members.map((r) => r.props);
      const points = members.map((r) => map.project(r.lngLat));
      const at = new Map<string, number>();
      for (const p of fanAround(points, points.map((_, j) => j), points[0]!, this.spacing)) {
        const r = members[p.index]!;
        const to = map.unproject([p.to.x, p.to.y]);
        out.push({ type: 'Feature', properties: { [KIND]: 'leg' }, geometry: { type: 'LineString', coordinates: [r.lngLat, [to.lng, to.lat]] } });
        out.push({ type: 'Feature', properties: { ...r.props, [KIND]: 'icon', __group: k }, geometry: { type: 'Point', coordinates: [to.lng, to.lat] } });
        const where = r.lngLat.join(',');
        if (!at.has(where)) {
          at.set(where, this.dots.length);
          out.push({ type: 'Feature', properties: { [KIND]: 'spot', at: this.dots.length }, geometry: { type: 'Point', coordinates: r.lngLat } });
          this.dots.push(r.lngLat);
        }
      }
    });
    for (const label of counts) {
      const id = BADGE_IMAGE + label;
      if (!map.hasImage(id)) {
        const image = badgeImage(label);
        if (image) map.addImage(id, image, { pixelRatio: BADGE_RATIO });
      }
    }
    const data: FeatureCollection = { type: 'FeatureCollection', features: out };
    const signature = JSON.stringify(data);
    if (!map.getSource(SOURCE)) map.addSource(SOURCE, { type: 'geojson', data });
    else if (signature !== this.dataSignature) (map.getSource(SOURCE) as GeoJSONSource).setData(data);
    this.dataSignature = signature;
    this.drawClones(specs);
    this.hideOriginals(specs, this.ids);
    this.drawRings();
    this.refreshOverlayRings();
  }

  /** The map's own hover / click / legend rings drawn before the spots changed: none at a grouped record's true spot. */
  private refreshOverlayRings(): void {
    for (const id of OVERLAY_RINGS) {
      const layer = this.map.getLayer(id) as unknown as { source?: string } | undefined;
      if (layer?.source === `src:${LAYER_ID}`) this.map.setPaintProperty(id, 'circle-radius', faunaHoverRadius(LAYER_ID));
    }
  }

  /** The originals without the grouped records (or as the layer sync set them when `ids` is empty). */
  private hideOriginals(specs: readonly Loose[], ids: readonly (string | number)[]): void {
    for (const s of specs) {
      const base = this.base.get(s.id) ?? null;
      const next = ids.length ? (['all', ...(base ? [base] : []), ['!', ['in', ['get', 'record_id'], ['literal', [...ids]]]]] as unknown as FilterSpecification) : (base as FilterSpecification | null);
      const json = JSON.stringify(next ?? null);
      if (this.applied.get(s.id) === json && same(s.filter ?? null, next ?? null)) continue;
      this.map.setFilter(s.id, next ?? null);
      this.applied.set(s.id, json);
    }
  }

  /**
   * Copies of the records' layers: the numbered birds; above them the legs, true-spot dots and the spread-out copies;
   * then the rings and the numbered birds' badges; all just under the overlays.
   */
  private drawClones(specs: readonly Loose[]): void {
    const map = this.map;
    const cloneOf = (s: Loose, prefix: string, kind: string): LayerSpecification => {
      const { 'source-layer': _layer, ...rest } = s;
      const base = this.base.get(s.id) ?? null;
      const is: unknown = ['==', ['get', KIND], kind];
      return { ...rest, id: prefix + s.id, source: SOURCE, filter: base ? ['all', is, base] : is } as unknown as LayerSpecification;
    };
    const groups = specs.map((s) => cloneOf(s, GROUP_PREFIX, 'group'));
    const fans = specs.map((s) => cloneOf(s, PREFIX, 'icon'));
    const signature = JSON.stringify([groups, fans]);
    const ours = [...groups.map((c) => c.id), LEG_CASING, LEGS, SPOTS, ...fans.map((c) => c.id), LEGEND_RING, HOVER_RING, CLICK_RING, BADGE];
    if (signature !== this.cloneSignature || ours.some((id) => !map.getLayer(id))) {
      for (const id of [...this.groupIds, ...this.fanIds]) if (map.getLayer(id)) map.removeLayer(id);
      this.groupIds = groups.map((c) => c.id);
      this.fanIds = fans.map((c) => c.id);
      this.cloneSignature = signature;
      const ring = (id: string, color: string, width: number): LayerSpecification => ({
        id,
        type: 'circle',
        source: SOURCE,
        filter: NONE,
        paint: { 'circle-radius': faunaRing(), 'circle-opacity': 0, 'circle-stroke-color': color, 'circle-stroke-width': width },
      });
      const [[z0, p0], [z1, p1]] = FAUNA_ICON_PX as [readonly [number, number], readonly [number, number]];
      const all: LayerSpecification[] = [
        ...groups,
        // Dark legs with a pale casing, readable over light fields and dark imagery alike.
        { id: LEG_CASING, type: 'line', source: SOURCE, filter: ['==', ['get', KIND], 'leg'], paint: { 'line-color': '#ffffff', 'line-width': 3, 'line-opacity': 0.7 } },
        { id: LEGS, type: 'line', source: SOURCE, filter: ['==', ['get', KIND], 'leg'], paint: { 'line-color': DARK, 'line-width': 1.2, 'line-opacity': 0.9 } },
        { id: SPOTS, type: 'circle', source: SOURCE, filter: ['==', ['get', KIND], 'spot'], paint: { 'circle-radius': DOT_R, 'circle-color': DARK, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 } },
        ...fans,
        ring(LEGEND_RING, HOVER_COLOR, 3),
        ring(HOVER_RING, HOVER_COLOR, 3),
        ring(CLICK_RING, CLICK_COLOR, 3),
        // The count on the drawing's top-right corner (above the rings, so a ring never hides it).
        {
          id: BADGE,
          type: 'symbol',
          source: SOURCE,
          filter: ['==', ['get', KIND], 'group'],
          layout: { 'icon-image': ['get', '__badge'], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
          paint: { 'icon-translate': ['interpolate', ['linear'], ['zoom'], z0, ['literal', [p0 * BADGE_AT, -p0 * BADGE_AT]], z1, ['literal', [p1 * BADGE_AT, -p1 * BADGE_AT]]] },
        } as unknown as LayerSpecification,
      ];
      for (const spec of all) {
        if (map.getLayer(spec.id)) map.removeLayer(spec.id);
        map.addLayer(spec, map.getLayer(this.anchor) ? this.anchor : undefined);
      }
      return;
    }
    // Still just under the overlays (a layer sync moves its own layers up to there).
    const order = map.getLayersOrder();
    const at = order.indexOf(this.anchor);
    if (at >= 0 && order.slice(at - ours.length, at).join('|') !== ours.join('|')) for (const id of ours) map.moveLayer(id, this.anchor);
  }

  private drawRings(): void {
    const map = this.map;
    if (!map.getLayer(HOVER_RING)) return;
    const icon: unknown = ['==', ['get', KIND], 'icon'];
    const group = (ks: readonly number[]): unknown => ['all', ['==', ['get', KIND], 'group'], ['in', ['get', '__group'], ['literal', [...ks]]]];
    const openK = this.keys.indexOf(this.open ?? '\u0000');
    // A record's ring: on its spread-out copy, else round the numbered bird it is in.
    const record = (id: string | number | null): FilterSpecification => {
      const k = id === null ? undefined : this.spotOf.get(id);
      if (k === undefined) return NONE;
      return (k === openK ? ['all', icon, ['==', ['get', 'record_id'], id]] : group([k])) as FilterSpecification;
    };
    const h = this.hovered;
    map.setFilter(HOVER_RING, h?.kind === 'record' ? record(h.id) : h?.kind === 'group' ? (group([h.group]) as FilterSpecification) : NONE);
    map.setFilter(CLICK_RING, record(this.clicked));
    // The dot under the pointer grows (a click on it folds the spread back).
    map.setPaintProperty(SPOTS, 'circle-radius', h?.kind === 'dot' ? ['case', ['==', ['get', 'at'], h.at], DOT_HOVER_R, DOT_R] : DOT_R);
    const lit: Highlight | null = useStore.getState().legendHover;
    let legend: FilterSpecification = NONE;
    if (lit?.layerId === LAYER_ID && !lit.source) {
      const test = lit.filter ?? (lit.value === undefined ? null : ['==', ['get', 'concern'], lit.value]);
      // Numbered birds light when any record of theirs matches (the drawing may show another species).
      const ks = this.spots.flatMap((s, k) => (k !== openK && (!test || s.members.some((i) => matchesFilter(test, this.records[i]!.props))) ? [k] : []));
      legend = ['any', test ? ['all', icon, test] : icon, group(ks)] as FilterSpecification;
    }
    map.setFilter(LEGEND_RING, legend);
  }

  /** Nothing grouped: the originals as the layer sync set them, the copies empty, nothing spread out. */
  private clear(specs: readonly Loose[]): void {
    this.open = null;
    this.hideTip();
    if (!this.ids.length && !this.dataSignature) return;
    this.ids = [];
    this.records = [];
    this.spots = [];
    this.keys = [];
    this.dots = [];
    this.fanned = [];
    this.spotOf.clear();
    setFaunaSpidered([]);
    this.hideOriginals(specs, []);
    this.refreshOverlayRings();
    const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
    (this.map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(empty);
    this.dataSignature = '';
  }
}

/** A spread-out copy's properties without the spider's own. */
function own(properties: Props): Props {
  const out: Props = {};
  for (const [k, v] of Object.entries(properties)) if (k !== KIND && k !== '__group') out[k] = v;
  return out;
}

/** The count badge: a dark rounded tag with a white outline and the number in white bold (2x pixels). */
function badgeImage(label: string): ImageData | null {
  // Read back once: a canvas kept in memory (no GPU read-back stall).
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const r = BADGE_RATIO;
  const font = `bold ${12.5 * r}px system-ui, -apple-system, "Segoe UI", Arial, sans-serif`;
  ctx.font = font;
  const h = BADGE_H * r;
  const w = Math.max(h, Math.ceil(ctx.measureText(label).width) + 10 * r);
  ctx.canvas.width = w;
  ctx.canvas.height = h;
  const line = 1.5 * r;
  const rad = (h - line) / 2;
  ctx.beginPath();
  ctx.roundRect(line / 2, line / 2, w - line, h - line, rad);
  ctx.fillStyle = DARK;
  ctx.fill();
  ctx.lineWidth = line;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.font = font;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, w / 2, h / 2 + 0.5 * r);
  return ctx.getImageData(0, 0, w, h);
}
