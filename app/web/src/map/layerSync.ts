// Keeps MapLibre's data layers equal to an ordered list of entries: added on first show,
// updated in place, and stacked so that list order is draw order (top of list on top).
import type { FilterSpecification, LayerSpecification, SourceSpecification } from 'maplibre-gl';
import type { ResolvedLayer } from '../state/view';
import { layerSpecs, sourceId, sourceSpec, type Highlight } from './layerSpecs';
import type { Palette } from './shading';

/** One row of the list as the map draws it: its source (if it brings one) and its layers, bottom to top. */
export interface SyncEntry {
  id: string;
  shown: boolean;
  source?: { id: string; spec: SourceSpecification };
  specs: LayerSpecification[];
}

/** The parts of a MapLibre map the sync needs (a fake implements it in tests). */
export interface SyncTarget {
  getSource(id: string): unknown;
  addSource(id: string, spec: SourceSpecification): void;
  addLayer(spec: LayerSpecification, beforeId?: string): void;
  moveLayer(id: string, beforeId?: string): void;
  getLayersOrder(): string[];
  setPaintProperty(id: string, name: string, value: unknown): void;
  setLayoutProperty(id: string, name: string, value: unknown): void;
  setFilter(id: string, filter: FilterSpecification | null): void;
}

/** A catalogue layer as a sync entry. */
export const catalogEntry = (
  r: ResolvedLayer,
  highlight: Highlight | null,
  palette: Palette | undefined,
  origin: string,
): SyncEntry => ({
  id: r.layer.id,
  shown: r.shown,
  source: { id: sourceId(r.layer.id), spec: sourceSpec(r.layer, origin) },
  specs: layerSpecs(r, highlight, palette),
});

type Props = Record<string, unknown>;
const part = (spec: LayerSpecification, key: 'paint' | 'layout'): Props =>
  ((spec as unknown as Record<string, Props | undefined>)[key] ?? {}) as Props;
const filterOf = (spec: LayerSpecification): FilterSpecification | undefined =>
  'filter' in spec ? spec.filter : undefined;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export class LayerSync {
  /** MapLibre layers added so far, with the spec last applied to each. */
  private readonly applied = new Map<string, LayerSpecification>();
  private readonly addedEntries = new Set<string>();
  private readonly map: SyncTarget;
  private readonly anchor: string;
  /**
   * Goes up whenever what the map draws changes in a way that can change which features are in view
   * (a layer added, shown or hidden, or its filter changed). Colour-only changes leave it alone.
   */
  structure = 0;

  /** `anchor` is the lowest overlay layer: every data layer stays below it. */
  constructor(map: SyncTarget, anchor: string) {
    this.map = map;
    this.anchor = anchor;
  }

  /** Whether an entry (a catalogue layer id, for catalogue layers) has been added to the map. */
  has(entryId: string): boolean {
    return this.addedEntries.has(entryId);
  }

  /** `entries` is top of the list first. Hidden entries are added only once first shown. */
  sync(entries: SyncEntry[]): void {
    const map = this.map;
    const bottomUp: string[] = [];
    for (const entry of [...entries].reverse()) {
      if (!this.addedEntries.has(entry.id) && !entry.shown) continue;
      if (entry.source && !map.getSource(entry.source.id)) map.addSource(entry.source.id, entry.source.spec);
      // Counted as added only once its source is in (a failed add is simply tried again next time).
      this.addedEntries.add(entry.id);
      // A fill's outline comes right after its fill, so it sits above the fill and below the next layer up.
      for (const spec of entry.specs) {
        const previous = this.applied.get(spec.id);
        if (previous) this.applyDiff(previous, spec);
        else {
          map.addLayer(spec, this.anchor);
          this.structure++;
        }
        this.applied.set(spec.id, spec);
        bottomUp.push(spec.id);
      }
    }
    const current = map.getLayersOrder().filter((id) => this.applied.has(id));
    if (!same(current, bottomUp)) bottomUp.forEach((id) => map.moveLayer(id, this.anchor));
  }

  /** An entry removed for good (a local file taken off the map): its layers and source are already gone. */
  forget(entryId: string, layerIds: readonly string[]): void {
    this.addedEntries.delete(entryId);
    for (const id of layerIds) this.applied.delete(id);
  }

  private applyDiff(previous: LayerSpecification, next: LayerSpecification): void {
    for (const key of ['paint', 'layout'] as const) {
      const a = part(previous, key);
      const b = part(next, key);
      for (const prop of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (same(a[prop], b[prop])) continue;
        if (key === 'paint') this.map.setPaintProperty(next.id, prop, b[prop]);
        else {
          this.map.setLayoutProperty(next.id, prop, b[prop]);
          if (prop === 'visibility') this.structure++;
        }
      }
    }
    if (!same(filterOf(previous), filterOf(next))) {
      this.map.setFilter(next.id, filterOf(next) ?? null);
      this.structure++;
    }
  }
}
