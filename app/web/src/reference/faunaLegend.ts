// The bird and bat species in the map legend (owner, 23 Nov 2026: "so I can scan over and see what animals are going
// to be a problem with the wind farm"). Inside an AOI: the Birds & bats section's own list (records within 5 km), so
// the two agree; on the home map: the species with records in the map view, asked again when the map stops moving.
// Hovering a row lights that species' dots; clicking ticks it as a pick in an AOI (saved, Undo) or, on the home map,
// keeps the light on until clicked again (nothing saved). Preliminary prospecting information only.
import { create } from 'zustand';
import type { FilterSpecification } from 'maplibre-gl';
import { faunaLegendLevels, type FaunaLegendLevel } from '@webgis/geometry/reference';
import { api } from '../api';
import { actions, useStore } from '../state/store';
import type { Highlight } from '../map/layerSpecs';
import { FAUNA_LAYER_ID, faunaPickActions } from './faunaPicks';
import { answerKey, ensureAnswer, useReference } from './referenceActions';

interface ViewSpecies {
  /** The view box the counts are for (w, s, e, n). */
  box: [number, number, number, number] | null;
  rows: { key: string; name: string; rank: number; records: number }[] | null;
  loading: boolean;
  /** Home map: the species kept lit by a click. */
  pinned: string | null;
}

export const useFaunaView = create<ViewSpecies>(() => ({ box: null, rows: null, loading: false, pinned: null }));

/** The legend's species: the AOI's 5 km list inside an AOI, else the view's counts; null while not known. */
export function faunaLegendFor(
  inAoi: boolean,
  aoiSpecies: readonly { key: string; name: string; rank: number; records: number }[] | undefined,
  viewRows: readonly { key: string; name: string; rank: number; records: number }[] | null,
): FaunaLegendLevel[] | null {
  const rows = inAoi ? aoiSpecies : viewRows;
  return rows ? faunaLegendLevels(rows) : null;
}

/** The hover / pin highlight for one species (the legend's yellow light on its dots). */
export const speciesHighlight = (key: string): Highlight => ({ layerId: FAUNA_LAYER_ID, filter: ['==', ['get', 'species'], key] as FilterSpecification });

/** The home map's clicked species light (it outlasts the legend being closed). */
export const isPinnedHighlight = (h: Highlight): boolean => {
  const pinned = useFaunaView.getState().pinned;
  return !!pinned && !useStore.getState().openAoi && h.layerId === FAUNA_LAYER_ID && JSON.stringify(h.filter) === JSON.stringify(speciesHighlight(pinned).filter);
};

// Opening an AOI clears the legend light (state/store.ts); back on the home map the clicked species lights again.
useStore.subscribe((s, prev) => {
  const pinned = useFaunaView.getState().pinned;
  if (pinned && !s.openAoi && prev.openAoi && !useStore.getState().legendHover) actions.setLegendHover(speciesHighlight(pinned));
});

/** Inside an AOI: the Birds & bats answer (worked out if it is not known yet). */
export function useAoiSpecies(): { key: string; name: string; rank: number; records: number }[] | undefined {
  const open = useStore((s) => s.openAoi);
  const key = answerKey(open, 'birds');
  const answer = useReference((r) => (key ? r.answers[key] : undefined));
  if (open && key && !answer) void ensureAnswer(open, 'birds');
  return answer?.species;
}

let timer: ReturnType<typeof setTimeout> | undefined;
let lastBox: [number, number, number, number] | null = null;
let seq = 0;
const same = (a: readonly number[] | null, b: readonly number[]): boolean => !!a && a.every((v, i) => Math.abs(v - b[i]!) < 1e-6);

export const faunaLegendActions = {
  /** The map stopped moving: the view's species are asked for again (once the map has been still a moment). */
  viewMoved(box: [number, number, number, number], layerShown: boolean): void {
    lastBox = box;
    clearTimeout(timer);
    if (!layerShown || same(useFaunaView.getState().box, box)) return;
    timer = setTimeout(() => void faunaLegendActions.load(box), 400);
  },
  /** The legend shows the species on the home map: the last view's counts if they are not loaded yet. */
  ensure(): void {
    const v = useFaunaView.getState();
    if (lastBox && !v.loading && !same(v.box, lastBox)) void faunaLegendActions.load(lastBox);
  },
  async load(box: [number, number, number, number]): Promise<void> {
    const mine = ++seq;
    useFaunaView.setState({ loading: true });
    try {
      const r = await api<{ species: ViewSpecies['rows'] }>(`/api/fauna/species?bbox=${box.map((v) => v.toFixed(4)).join(',')}`);
      if (mine === seq) useFaunaView.setState({ box, rows: r.species ?? [], loading: false });
    } catch {
      if (mine === seq) useFaunaView.setState({ loading: false });
    }
  },
  /** A click on a species row: a pick inside an AOI; a lasting highlight on the home map. */
  click(key: string, name: string, inAoi: boolean): void {
    if (inAoi) {
      faunaPickActions.remember(key, name);
      faunaPickActions.toggle(key);
      return;
    }
    const pinned = useFaunaView.getState().pinned === key ? null : key;
    useFaunaView.setState({ pinned });
    actions.setLegendHover(pinned ? speciesHighlight(pinned) : null);
  },
  /** The pointer left the legend: back to the pinned species (home map), or nothing. */
  hoverEnded(): void {
    const pinned = useFaunaView.getState().pinned;
    actions.setLegendHover(pinned && !useStore.getState().openAoi ? speciesHighlight(pinned) : null);
  },
};
