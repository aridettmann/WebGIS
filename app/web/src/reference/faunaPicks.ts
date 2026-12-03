// Birds & bats in an AOI: the species picked to stand out (owner, 22 Nov 2026: "select the species that you think are
// going to be a problem … beneficial from a presentation point of view"). At most 8, each in its own bright colour; the
// other records stay in their concern-level colour, dimmed. Saved with the AOI (settings.fauna.highlight) by themselves
// about a second after a change; Undo takes the last change back. Preliminary prospecting information only.
import { noteChange, registerUndo } from '../state/undo';
import { create } from 'zustand';
import type { LayerSpecification } from 'maplibre-gl';
import { MAX_FAUNA_PICKS, faunaPickColor, normaliseFaunaHighlight } from '@webgis/geometry/reference';
import { api, errorText } from '../api';
import { aoiActions } from '../aoi/aoiActions';
import type { SyncEntry } from '../map/layerSync';
import { sourceId } from '../map/layerSpecs';
import type { ResolvedLayer } from '../state/view';
import { withFaunaArt } from './faunaMapIcons';
import { faunaArtReady, loadedFaunaArt } from './faunaMapImages';
import { useStore, type OpenAoi } from '../state/store';

export const FAUNA_LAYER_ID = 'birds-bats-concern';
/** Opacity of the records that are not picked while something is picked. */
export const DIMMED = 0.35;

interface PicksState {
  /** `${aoiId}|${variationId}` the pending picks belong to (null: none pending, the saved ones apply). */
  key: string | null;
  pending: string[] | null;
  undo: string[][];
  saving: boolean;
  message: string | null;
  /** Common names by species key (from the Birds & bats answers seen this session). */
  names: Record<string, string>;
}
export const useFaunaPicks = create<PicksState>(() => ({ key: null, pending: null, undo: [], saving: false, message: null, names: {} }));

const keyOf = (open: OpenAoi | null): string | null => (open?.variationId ? `${open.id}|${open.variationId}` : null);

/** The picks in force for the open AOI: the unsaved ones if any, else the saved ones. */
export function picksOf(open: OpenAoi | null, s: Pick<PicksState, 'key' | 'pending'> = useFaunaPicks.getState()): string[] {
  const key = keyOf(open);
  if (key && s.key === key && s.pending) return s.pending;
  return normaliseFaunaHighlight((open?.version?.settings as { fauna?: unknown } | undefined)?.fauna);
}

/** Ticking one more (or un-ticking): the new list, or a plain message when it would be a ninth. */
export function togglePick(picks: readonly string[], key: string): { picks: string[]; message: string | null } {
  if (picks.includes(key)) return { picks: picks.filter((k) => k !== key), message: null };
  if (picks.length >= MAX_FAUNA_PICKS) return { picks: [...picks], message: `At most ${MAX_FAUNA_PICKS} species can be highlighted; untick one first.` };
  return { picks: [...picks, key], message: null };
}

let timer: ReturnType<typeof setTimeout> | undefined;

async function save(): Promise<void> {
  const s = useFaunaPicks.getState();
  const open = useStore.getState().openAoi;
  if (!s.pending || !open?.version || s.key !== keyOf(open)) return;
  useFaunaPicks.setState({ saving: true });
  try {
    await api(`/api/aois/${open.id}/variations/${open.variationId}/fauna`, { method: 'POST', body: { basedOn: open.version.version, highlight: s.pending } });
    await aoiActions.refresh(open.id);
    useFaunaPicks.setState({ pending: null, saving: false, message: null });
  } catch (error) {
    useFaunaPicks.setState({ saving: false, message: `The highlighted species could not be saved: ${errorText(error)}` });
    await aoiActions.refresh(open.id);
  }
}

export const faunaPickActions = {
  /** The common name a species is shown by (the legend knows names the section may not have loaded). */
  remember(species: string, name: string): void {
    if (useFaunaPicks.getState().names[species] !== name) useFaunaPicks.setState((p) => ({ names: { ...p.names, [species]: name } }));
  },
  toggle(species: string): void {
    const open = useStore.getState().openAoi;
    const key = keyOf(open);
    if (!key) return;
    const now = picksOf(open);
    const next = togglePick(now, species);
    if (next.message) return useFaunaPicks.setState({ message: next.message });
    useFaunaPicks.setState((s) => ({ key, pending: next.picks, undo: [...(s.key === key ? s.undo : []), now].slice(-20), message: null }));
    noteChange('fauna', `Birds & bats: ${now.includes(species) ? 'untick' : 'tick'} ${useFaunaPicks.getState().names[species] ?? species}`);
    clearTimeout(timer);
    timer = setTimeout(() => void save(), 900);
  },
  undo(): void {
    const s = useFaunaPicks.getState();
    const open = useStore.getState().openAoi;
    if (!s.undo.length || s.key !== keyOf(open)) return;
    useFaunaPicks.setState({ pending: s.undo.at(-1)!, undo: s.undo.slice(0, -1), message: null });
    clearTimeout(timer);
    timer = setTimeout(() => void save(), 900);
  },
};

/**
 * Map entries for the bird and bat records while species are picked: the picked species on top in their own colours
 * (bigger, white ring), then the layer itself dimmed. Without picks, just the layer as usual.
 */
export function faunaEntries(r: ResolvedLayer, picks: readonly string[], base: (r: ResolvedLayer) => SyncEntry): SyncEntry[] {
  if (r.layer.id !== FAUNA_LAYER_ID) return [base(r)];
  // From zoom 11 each record is its species' drawing once the drawings are ready (reference/faunaMapIcons.ts).
  const art = (e: SyncEntry, picked: boolean): SyncEntry =>
    faunaArtReady() ? withFaunaArt(e, { slugs: loadedFaunaArt(), picked, ring: r.layer.style?.ring }) : e;
  if (!picks.length) return [art(base(r), false)];
  const colors = picks.flatMap((k, i) => [k, faunaPickColor(i)]);
  const spec = {
    id: `${FAUNA_LAYER_ID}::picked`,
    type: 'circle',
    source: sourceId(FAUNA_LAYER_ID),
    'source-layer': r.layer.source.sourceLayer,
    // A species hidden with its legend tick box stays hidden, picked or not.
    filter: ['in', ['get', 'species'], ['literal', picks.filter((k) => !r.hiddenCategories.includes(`sp:${k}`))]],
    layout: { visibility: r.shown ? 'visible' : 'none' },
    paint: { 'circle-color': ['match', ['get', 'species'], ...colors, '#ffffff'], 'circle-radius': 8, 'circle-stroke-color': '#1b1f24', 'circle-stroke-width': 2 },
  } as unknown as LayerSpecification;
  // The picked entry has no source of its own: it sits above the layer's entry, which brings the source.
  return [art({ id: `${FAUNA_LAYER_ID}::picked`, shown: r.shown, specs: [spec] }, true), art(base({ ...r, opacity: r.opacity * DIMMED }), false)];
}

/** Names and colours of the picked species, in pick order (legend, slide pictures, headline). */
export function pickedRows(picks: readonly string[], names: Readonly<Record<string, string>>): { key: string; name: string; color: string }[] {
  return picks.map((k, i) => ({ key: k, name: names[k] ?? k, color: faunaPickColor(i) }));
}

// Leaving the AOI drops unsaved picks' undo history.
useStore.subscribe((s, prev) => {
  if (keyOf(s.openAoi) !== keyOf(prev.openAoi) && useFaunaPicks.getState().key && useFaunaPicks.getState().key !== keyOf(s.openAoi)) {
    clearTimeout(timer);
    useFaunaPicks.setState({ key: null, pending: null, undo: [], message: null });
  }
});

registerUndo('fauna', {
  count: () => useFaunaPicks.getState().undo.length,
  undo: () => faunaPickActions.undo(),
  capture: () => {
    const open = useStore.getState().openAoi;
    return { key: keyOf(open), picks: picksOf(open) };
  },
  restore: (snap) => {
    const r = snap as { key: string | null; picks: string[] };
    const open = useStore.getState().openAoi;
    const key = keyOf(open);
    if (!key || r.key !== key) return;
    const now = picksOf(open);
    useFaunaPicks.setState((s) => ({ key, pending: r.picks, undo: [...(s.key === key ? s.undo : []), now].slice(-20), message: null }));
    noteChange('fauna', 'Birds & bats: redo');
    clearTimeout(timer);
    timer = setTimeout(() => void save(), 900);
  },
});
