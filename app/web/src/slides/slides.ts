// Slides for an AOI variation (spec 04 feature 16), one presentation per person ("My slides"; owner, 21 Nov 2026);
// other people's presentations for the variation are listed read only, with Present and "Copy to mine": "Add this view" captures the map (picture, position, layer
// choices and the AOI sections on); slides have a title and a caption, can be reordered, left out or removed;
// Present shows them full screen on the live map with next / previous; Export makes one self-contained HTML file.
// Saved in the shared folder as edited (server: teamRoutes.ts), with a revision so two people do not overwrite.
import { ACCIONA_TURBINES_LABEL } from '@webgis/geometry/accionaProjects';
import { openBadge } from '../aoi/accionaProjects';
import { accionaShown, shownView } from '../turbines/shownLayout';
import { nextUndo, noteChange, registerUndo, undoLast } from '../state/undo';
import { create } from 'zustand';
import { api, ApiFailure, errorText } from '../api';
import type { AoiSection } from '../dwellings/dwellingState';
import { actions, focusOf, resolveAll, sectionsOf, useStore } from '../state/store';
import type { Camera, ViewState } from '../state/view';
import { sectionShown, useSectionLayerUi } from '../sections/sectionLayers';
import { editorLayersOn } from '../state/view';
import { baseColor } from '../map/layerSpecs';
import { DWELLING_COLORS } from '../dwellings/dwellingMap';
import { LIMIT_COLORS, TURBINE_COLORS } from '../turbines/turbineMap';
import { landLimits } from '../turbines/turbineState';
import { useTurbineUi } from '../turbines/turbineUi';
import { shownPlan, tracksOn } from '../tracks/trackActions';
import { TRACK_COLORS } from '../tracks/trackMap';
import { pickedRows, picksOf, useFaunaPicks } from '../reference/faunaPicks';
import type { CaptureInfo, LegendRow } from './capture';
import type { CategoryValue } from '../catalog/types';
import { faunaLegendLevels, faunaSlideLevels } from '@webgis/geometry/reference';
import { SPECIES, rowShown } from '../legend/categoryTicks';
import { FAUNA_LAYER_ID } from '../reference/faunaPicks';
import { answerKey, useReference } from '../reference/referenceActions';

export interface Slide {
  id: string;
  /** Who added it (the signed-in name). */
  by?: string;
  title: string;
  caption: string;
  /** Left out of Present and Export when false. */
  on: boolean;
  camera: Camera | null;
  view: Partial<ViewState>;
  sections: AoiSection[];
  focus: AoiSection | null;
  /** The map as captured (JPEG data URL), or null when the background imagery could not be captured. */
  image: string | null;
  createdAt: string;
}

interface Deck {
  revision: number;
  title: string;
  slides: Slide[];
}

interface SlidesState {
  key: string | null;
  aoiId: string | null;
  variationId: string | null;
  deck: Deck | null;
  status: 'idle' | 'loading' | 'saving' | 'saved' | 'error';
  message: string | null;
  presenting: number | null;
  /** The slides being presented when they are someone else's (null: my own). */
  presentList: Slide[] | null;
  capturing: boolean;
  others: OtherDeck[] | null;
  /** The Slides panel is open in the AOI view (kept here so presenting, which hides the side panel, keeps it). */
  panelOpen: boolean;
  /** The title of the slide just removed (offers Undo). */
  removed: string | null;
}

export interface OtherDeck {
  person: string;
  title: string;
  savedAt: string;
  slides: Slide[];
}

export const useSlides = create<SlidesState>(() => ({ key: null, aoiId: null, variationId: null, deck: null, status: 'idle', message: null, presenting: null, presentList: null, capturing: false, others: null, panelOpen: false, removed: null }));
/** The deck before each change (the AOI's one undo); typing in one box counts as one step. */
interface DeckStep {
  key: string;
  title: string;
  slides: Slide[];
}
let undo: DeckStep[] = [];
let lastTyped: { what: string; at: number } | null = null;

/** The slides Present steps through: someone else's being presented, else my own that are in. */
export const presentedSlides = (s: Pick<SlidesState, 'presentList' | 'deck'>): Slide[] => (s.presentList ?? s.deck?.slides ?? []).filter((x) => x.on);
const set = useSlides.setState;
const get = useSlides.getState;

/** The map's picture (registered by MapController; capture.ts). */
let captureMap: ((info: CaptureInfo) => Promise<string | null>) | null = null;
export const registerMapCapture = (fn: (info: CaptureInfo) => Promise<string | null>): void => {
  captureMap = fn;
};

/** Section names as on the section tiles. */
export const SECTION_WORDS: Record<AoiSection, string> = {
  layout: 'Layout',
  dwellings: 'Dwellings',
  wetlands: 'Brolga & wetlands',
  wind: 'Wind',
  turbines: 'Turbines',
  tracks: 'Access tracks',
  grid: 'Grid',
  regional: 'Regional context',
  airports: 'Airports',
  birds: 'Birds & bats',
  vegetation: 'Native vegetation',
  telecom: 'Telecom',
  heritage: 'Cultural heritage',
  planning: 'Planning',
  landowners: 'Landowners',
  nextsteps: 'Next steps',
  topography: 'Topography',
} as Record<AoiSection, string>;

const dateWords = (d: Date): string => d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });

/** What the picture's legend lists: the open AOI, and every catalogue layer drawn now (except the imagery). */
export function captureLegend(): LegendRow[] {
  const s = useStore.getState();
  const rows: LegendRow[] = [];
  const aoi = s.aois?.find((a) => a.id === s.openAoi?.id);
  const badge = openBadge();
  if (aoi) rows.push({ label: `AOI: ${aoi.name}${badge ? ` (${badge.text})` : ''}`, color: aoi.color, kind: 'line' });
  const sections = sectionsOf(s.openAoi);
  if (sections.includes('layout')) rows.push({ label: 'AOI land (properties and areas)', color: aoi?.color ?? '#7a5cff', kind: 'area' });
  if (sections.includes('landowners')) rows.push({ label: 'Properties coloured by owner (see Landowners)', color: '#0072b2', kind: 'area' });
  if (s.dwellings && (sections.includes('dwellings') || sections.includes('layout') || sections.includes('turbines'))) {
    rows.push({ label: 'Dwellings inside the AOI', color: DWELLING_COLORS.internal, kind: 'point' }, { label: 'Dwellings nearby', color: DWELLING_COLORS.external, kind: 'point' });
    if (sections.includes('dwellings')) rows.push({ label: 'House setback circles', color: DWELLING_COLORS.externalVerified, kind: 'line' });
  }
  const tv = shownView(s.turbines);
  if (s.turbines && tv && sections.includes('turbines') && tv.turbines.length) {
    rows.push({ label: `${accionaShown(tv) ? ACCIONA_TURBINES_LABEL : 'Turbines'} (${tv.turbines.length})`, color: TURBINE_COLORS.turbine, kind: 'point' }, { label: 'Free land', color: TURBINE_COLORS.free, kind: 'area' });
    const tu = useTurbineUi.getState();
    if (!tu.hidden.includes('limits')) for (const l of landLimits(s.turbines)) if (!tu.limitsHidden.includes(l.key)) rows.push({ label: `Limits: ${l.name} (${Math.round(l.ha).toLocaleString('en-AU')} ha)`, color: LIMIT_COLORS[l.key], kind: 'area' });
  }
  const tracks = tracksOn(s) ? shownPlan(s) : null;
  if (tracks) {
    const { totalKm, entrances, crossings } = tracks.summary;
    rows.push(
      { label: `Main access tracks (${totalKm.toLocaleString('en-AU', { maximumFractionDigits: 1 })} km in all, preliminary)`, color: TRACK_COLORS.main, kind: 'line' },
      { label: 'Tracks to one turbine', color: TRACK_COLORS.spur, kind: 'line' },
      { label: `Entrances from public roads (${entrances - crossings})`, color: TRACK_COLORS.entrance, kind: 'point' },
    );
    if (tracks.problems.some((p) => p.kind === 'steep')) rows.push({ label: 'Track too steep', color: TRACK_COLORS.steep, kind: 'line' });
  }
  const picks = pickedRows(picksOf(s.openAoi), useFaunaPicks.getState().names);
  if (picks.length) rows.push(...picks.map((p) => ({ label: `Highlighted: ${p.name}`, color: p.color, kind: 'point' as const })));
  if (sections.includes('wind')) rows.push({ label: 'Mean wind speed at 150 m (colour scale, see the Wind section)', color: '#f0aa49', kind: 'area' });
  for (const r of resolveAll(s.catalog, s.view, s.safeOff, sectionShown(sections, !!s.editor, useSectionLayerUi.getState().switched, editorLayersOn(s.view, s.editor?.draft.aoiId), focusOf(s.openAoi)))) {
    if (!r.shown || r.layer.id === 'satellite-imagery') continue;
    const cats = r.layer.style?.categories?.values;
    const color = r.layer.kind === 'raster' ? (r.layer.legend?.stops?.[Math.floor((r.layer.legend.stops.length ?? 1) / 2)]?.[1] ?? '#888888') : cats?.length && r.color === r.layer.style?.color ? cats[0]!.color : baseColor(r);
    rows.push({ label: `${r.layer.name}${cats && cats.length > 1 ? ' (coloured by category)' : ''}`, color, kind: r.layer.kind === 'fill' || r.layer.kind === 'raster' ? 'area' : r.layer.kind === 'line' ? 'line' : r.layer.style?.symbol === 'grid-station' ? 'station' : 'point' });
    if (r.layer.id === FAUNA_LAYER_ID) rows.push(...faunaSlideRows(r.hiddenCategories));
  }
  return rows;
}

/**
 * A named deck instead of "My slides" when the page was opened with ?slidesDeck=<name> (report pictures,
 * docs/dev/report-pictures.md): saved apart, never in anyone's own slides.
 */
export const namedDeck = (search = typeof location !== 'undefined' ? location.search : ''): string | null => {
  const v = new URLSearchParams(search).get('slidesDeck');
  return v && /^[a-z0-9][a-z0-9-]{0,39}$/.test(v) ? v : null;
};
const deckQuery = (): string => (namedDeck() ? `?deck=${namedDeck()}` : '');

const VIEW_KEYS = ['layers', 'groupsOff', 'order', 'basemapId', 'basemapOff', 'aoisHidden'] as const;
const newId = (): string => `slide-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saving = false;
let again = false;

/** The pictures the server already holds (slide id -> picture): sent as "kept", so a caption edit stays a small save. */
let stored = new Map<string, string | null>();
const remember = (slides: readonly Slide[]): void => void (stored = new Map(slides.map((x) => [x.id, x.image])));

async function save(): Promise<void> {
  const s = get();
  if (!s.deck || !s.aoiId || !s.variationId) return;
  if (saving) {
    again = true;
    return;
  }
  saving = true;
  set({ status: 'saving' });
  const key = s.key;
  const sent = s.deck.slides;
  try {
    const saved = await api<Deck>(`/api/aois/${s.aoiId}/variations/${s.variationId}/slides${deckQuery()}`, {
      method: 'PUT',
      body: { basedOn: s.deck.revision, title: s.deck.title, slides: sent.map((x) => (stored.has(x.id) && stored.get(x.id) === x.image ? { ...x, image: 'kept' } : x)) },
    });
    if (get().key === key) remember(sent);
    if (get().key === key) set((x) => ({ deck: x.deck ? { ...x.deck, revision: saved.revision } : x.deck, status: 'saved', message: null }));
  } catch (error) {
    if (error instanceof ApiFailure && error.status === 409) {
      const latest = (error.body as { latest?: Deck | null } | undefined)?.latest;
      if (get().key === key) undo = [];
      if (get().key === key) remember(latest?.slides ?? []);
      if (get().key === key) set({ deck: latest ?? { revision: 0, title: '', slides: [] }, status: 'error', message: 'Someone else changed these slides in the meantime; their version is shown now (your last change was not saved).' });
    } else set({ status: 'error', message: `The slides could not be saved: ${errorText(error)}` });
  } finally {
    saving = false;
    if (again) {
      again = false;
      void save();
    }
  }
}

/**
 * A change to the deck. With `label` it is a step the AOI's undo can take back; `typing` names a box, so a run of key
 * presses in the same box within a few seconds is one step.
 */
function change(fn: (d: Deck) => Deck, label?: string, typing?: string): void {
  const deck = get().deck;
  const key = get().key;
  if (!deck || !key) return;
  const next = fn(deck);
  if (next === deck) return;
  if (label) {
    const now = Date.now();
    const sameRun = typing && lastTyped?.what === typing && now - lastTyped.at < 4000 && undo.at(-1)?.key === key;
    lastTyped = typing ? { what: typing, at: now } : null;
    if (!sameRun) {
      undo.push({ key, title: deck.title, slides: deck.slides });
      if (undo.length > 100) undo.shift();
      noteChange('slides', label);
    }
  }
  if (label && !label.startsWith('Slides: removed')) set({ removed: null });
  set({ deck: next, status: 'saving' });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void save(), 700);
}

const patchSlide = (id: string, p: Partial<Slide>): void =>
  change(
    (d) => ({ ...d, slides: d.slides.map((s) => (s.id === id ? { ...s, ...p } : s)) }),
    p.on !== undefined ? `Slides: ${p.on ? 'put a slide back in' : 'left a slide out'}` : `Slides: ${p.title !== undefined ? 'a slide title' : 'a caption'}`,
    p.on !== undefined ? undefined : `${id}:${p.title !== undefined ? 'title' : 'caption'}`,
  );

/** The view before Present started (restored on leaving). */
let before: { view: ViewState; sections: AoiSection[]; focus: AoiSection | null; panelOpen: boolean } | null = null;

function show(slide: Slide): void {
  const s = useStore.getState();
  const view = { ...s.view, ...slide.view, camera: slide.camera ?? s.view.camera } as ViewState;
  actions.applySavedView(view);
  if (s.openAoi && slide.sections.length) {
    useStore.setState({ openAoi: { ...s.openAoi, sections: slide.sections, focus: slide.focus } });
  }
}

export const slideActions = {
  async load(aoiId: string, variationId: string): Promise<void> {
    const key = `${aoiId}|${variationId}`;
    if (get().key === key && get().deck) return;
    undo = [];
    set({ key, aoiId, variationId, deck: null, others: null, status: 'loading', message: null, removed: null });
    try {
      const deck = await api<Deck>(`/api/aois/${aoiId}/variations/${variationId}/slides${deckQuery()}`);
      if (get().key === key) remember(deck.slides ?? []);
      if (get().key === key) set({ deck: { revision: deck.revision, title: deck.title, slides: deck.slides ?? [] }, status: 'idle' });
    } catch (error) {
      if (get().key === key) set({ status: 'error', message: `The slides could not be read: ${errorText(error)}` });
    }
  },

  /** "Add this view": the map as it is now becomes the next slide. */
  async addView(): Promise<void> {
    const deck = get().deck;
    if (!deck) return;
    if (deck.slides.length >= 40) return set({ message: 'A presentation can have at most 40 slides.' });
    set({ capturing: true });
    const s0 = useStore.getState();
    const name = s0.aois?.find((a) => a.id === s0.openAoi?.id)?.name ?? 'AOI';
    const badge = openBadge();
    const on = sectionsOf(s0.openAoi);
    const focus = s0.openAoi?.focus && on.includes(s0.openAoi.focus) ? s0.openAoi.focus : (on.at(-1) ?? null);
    const section = focus ? SECTION_WORDS[focus] ?? focus : null;
    let image: string | null = null;
    try {
      image = captureMap ? await captureMap({ title: `${name}${badge ? ` — ${badge.text}` : ''}${section ? ` · ${section}` : ''}`, date: dateWords(new Date()), legend: captureLegend() }) : null;
    } catch {
      image = null;
    }
    const s = useStore.getState();
    const view: Partial<ViewState> = {};
    for (const k of VIEW_KEYS) if (s.view[k] !== undefined) (view as Record<string, unknown>)[k] = s.view[k];
    const slide: Slide = {
      id: newId(),
      by: s.me ?? undefined,
      title: `${name}${section ? ` — ${section}` : ''}`,
      caption: '',
      on: true,
      camera: s.view.camera ?? null,
      view,
      sections: s.openAoi?.sections ?? [],
      focus,
      image,
      createdAt: new Date().toISOString(),
    };
    set({ capturing: false, message: image ? null : 'The map picture could not be captured (the background imagery does not allow it); the slide keeps the map position and layers.' });
    change((d) => ({ ...d, slides: [...d.slides, slide] }), 'Slides: added a slide');
  },

  setTitle: (title: string): void => change((d) => ({ ...d, title }), 'Slides: the presentation title', 'deck-title'),
  update: patchSlide,
  /** Removes a slide at once; "Undo" (in the message) puts it back where it was. */
  remove(id: string): void {
    const deck = get().deck;
    const at = deck?.slides.findIndex((s) => s.id === id) ?? -1;
    if (!deck || at < 0) return;
    change((d) => ({ ...d, slides: d.slides.filter((s) => s.id !== id) }), `Slides: removed "${deck.slides[at]!.title || `slide ${at + 1}`}"`);
    set({ message: null, removed: deck.slides[at]!.title || `Slide ${at + 1}` });
  },
  /** The "Undo" beside "Removed …": the AOI's undo, while the removal is still the last change. */
  undoRemove(): void {
    if (nextUndo()?.startsWith('Slides: removed')) undoLast();
    set({ removed: null });
  },
  /** One step back (the AOI's undo calls this). */
  undo(): void {
    const key = get().key;
    const last = undo.at(-1);
    if (!last || last.key !== key) return;
    undo.pop();
    lastTyped = null;
    set({ removed: null });
    change((d) => ({ ...d, title: last.title, slides: last.slides }));
  },
  move(id: string, delta: number): void {
    change((d) => {
      const i = d.slides.findIndex((s) => s.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= d.slides.length) return d;
      const slides = [...d.slides];
      [slides[i], slides[j]] = [slides[j]!, slides[i]!];
      return { ...d, slides };
    }, 'Slides: moved a slide');
  },
  /** Shows one slide's view on the map (without presenting). */
  show,

  /** Other people's presentations for this variation (read only). */
  async loadOthers(): Promise<void> {
    const { aoiId, variationId, key } = get();
    if (!aoiId || !variationId) return;
    try {
      const r = await api<{ decks: OtherDeck[] }>(`/api/aois/${aoiId}/variations/${variationId}/slides/others`);
      if (get().key === key) set({ others: r.decks });
    } catch (error) {
      set({ message: `Other people's slides could not be read: ${errorText(error)}` });
    }
  },

  /** Adds a copy of someone's slides to the end of mine (new ids; up to 40 in all). */
  copyToMine(other: OtherDeck): void {
    const deck = get().deck;
    if (!deck) return;
    const room = 40 - deck.slides.length;
    if (room <= 0) return set({ message: 'Your presentation already has 40 slides.' });
    const me = useStore.getState().me ?? undefined;
    const copies = other.slides.slice(0, room).map((x) => ({ ...x, id: newId(), by: me, caption: x.caption, on: x.on }));
    set({ message: copies.length < other.slides.length ? `Only ${copies.length} of ${other.slides.length} slides fitted (40 at most).` : `Copied ${copies.length} slides from ${other.person}.` });
    change((d) => ({ ...d, slides: [...d.slides, ...copies] }));
  },

  /** Presents someone else's slides (read only). */
  presentOther(other: OtherDeck): void {
    set({ presentList: other.slides });
    slideActions.present(0);
  },

  present(from = 0): void {
    const shown = presentedSlides(get());
    if (!shown.length) return set({ presentList: null });
    const s = useStore.getState();
    before = { view: s.view, sections: s.openAoi?.sections ?? [], focus: s.openAoi?.focus ?? null, panelOpen: s.panelOpen };
    if (s.panelOpen) actions.togglePanel();
    set({ presenting: Math.min(from, shown.length - 1) });
    show(shown[Math.min(from, shown.length - 1)]!);
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
  },
  step(delta: number): void {
    const shown = presentedSlides(get());
    const at = get().presenting;
    if (at === null || !shown.length) return;
    const next = Math.max(0, Math.min(shown.length - 1, at + delta));
    set({ presenting: next });
    show(shown[next]!);
  },
  exit(): void {
    if (get().presenting === null) return;
    set({ presenting: null, presentList: null });
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    if (before) {
      actions.applySavedView(before.view);
      const s = useStore.getState();
      if (s.openAoi) useStore.setState({ openAoi: { ...s.openAoi, sections: before.sections, focus: before.focus } });
      if (before.panelOpen && !useStore.getState().panelOpen) actions.togglePanel();
      before = null;
    }
  },

  /**
   * Downloads made by the server from my saved slides (the ones that are in): "pptx" a PowerPoint deck (title slide,
   * one slide per picture, captions also as speaker notes), "pictures" a zip of numbered pictures with a list of
   * titles and captions. Unsaved changes are saved first.
   */
  async download(kind: 'pptx' | 'pictures'): Promise<void> {
    const { aoiId, variationId } = get();
    if (!aoiId || !variationId) return;
    clearTimeout(saveTimer);
    if (get().status === 'saving' || saving) await save();
    while (saving) await new Promise((r) => setTimeout(r, 100));
    const a = document.createElement('a');
    a.href = `/api/aois/${aoiId}/variations/${variationId}/slides/${kind === 'pptx' ? 'pptx' : 'pictures'}${deckQuery()}`;
    a.click();
  },

  /** One self-contained HTML file: the slides that are in, with their pictures, titles and captions. */
  exportHtml(aoiName: string): void {
    const badge = openBadge();
    const deck = get().deck;
    if (!deck) return;
    const html = slidesHtml(deck.title || `${aoiName} slides`, badge ? `${aoiName} · ${badge.text}` : aoiName, deck.slides.filter((s) => s.on), new Date());
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(deck.title || `${aoiName} slides`).replace(/[\\/:*?"<>|]+/g, ' ').trim()}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },
};

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The exported presentation (pure, so it can be tested): arrow keys / buttons / clicks step through the slides. */
export function slidesHtml(title: string, aoiName: string, slides: readonly Pick<Slide, 'title' | 'caption' | 'image'>[], made: Date): string {
  const sections = slides
    .map(
      (s, i) => `<section class="slide${i === 0 ? ' on' : ''}">
  ${s.image ? `<img src="${s.image}" alt="${esc(s.title)}">` : '<div class="noimg">No picture was captured for this slide.</div>'}
  <div class="text"><h2>${esc(s.title)}</h2>${s.caption ? `<p>${esc(s.caption).replace(/\n/g, '<br>')}</p>` : ''}<span class="n">${i + 1} / ${slides.length}</span></div>
</section>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
html,body{margin:0;height:100%;background:#111;color:#f4f4f4;font:16px/1.4 system-ui,Segoe UI,Arial,sans-serif}
.slide{display:none;position:fixed;inset:0;flex-direction:column}
.slide.on{display:flex}
.slide img{flex:1;min-height:0;width:100%;object-fit:contain;background:#000}
.noimg{flex:1;display:flex;align-items:center;justify-content:center;color:#aaa}
.text{padding:12px 20px 16px;background:#1d1d1d;position:relative}
.text h2{margin:0 0 4px;font-size:1.3rem}.text p{margin:0;color:#ddd}
.n{position:absolute;right:20px;top:14px;color:#999}
nav{position:fixed;right:16px;bottom:90px;display:flex;gap:8px}
nav button{font:inherit;padding:6px 12px;border-radius:6px;border:1px solid #555;background:#2a2a2a;color:#eee;cursor:pointer}
footer{position:fixed;left:20px;bottom:90px;font-size:12px;color:#aaa;text-shadow:0 0 4px #000}
</style></head><body>
${sections || '<p style="padding:20px">No slides.</p>'}
<nav><button id="prev" aria-label="Previous slide">&larr;</button><button id="next" aria-label="Next slide">&rarr;</button></nav>
<footer>${esc(aoiName)} · made ${esc(made.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }))} · preliminary prospecting information only</footer>
<script>
(function(){var s=document.querySelectorAll('.slide'),i=0;function go(d){if(!s.length)return;s[i].classList.remove('on');i=Math.max(0,Math.min(s.length-1,i+d));s[i].classList.add('on');}
document.getElementById('next').onclick=function(){go(1)};document.getElementById('prev').onclick=function(){go(-1)};
document.addEventListener('keydown',function(e){if(e.key==='ArrowRight'||e.key==='PageDown'||e.key===' ')go(1);if(e.key==='ArrowLeft'||e.key==='PageUp')go(-1);});})();
</script></body></html>`;
}

registerUndo('slides', {
  count: () => undo.filter((u) => u.key === get().key).length,
  undo: () => slideActions.undo(),
  capture: () => {
    const s = get();
    return s.deck && s.key ? { key: s.key, title: s.deck.title, slides: s.deck.slides } : null;
  },
  restore: (snap) => {
    const r = snap as DeckStep | null;
    if (r && r.key === get().key) change((d) => ({ ...d, title: r.title, slides: r.slides }), 'Slides: redo');
  },
});

/**
 * A slide's share of the bird and bat species (the picture stays readable): under each concern level at most the top 8
 * species within 5 km by records, only those ticked in the legend, and "+ N more".
 */
export function faunaSlideRows(hidden: readonly CategoryValue[], s = useStore.getState()): LegendRow[] {
  const key = answerKey(s.openAoi, 'birds');
  const species = key ? useReference.getState().answers[key]?.species : undefined;
  if (!species) return [];
  const levels = faunaLegendLevels(species).map((l) => ({ ...l, rows: l.rows.filter((x) => rowShown(hidden, SPECIES + x.key, l.label)) }));
  const out: LegendRow[] = [];
  for (const l of faunaSlideLevels(levels)) {
    out.push({ label: `${l.label} within 5 km`, color: l.color, kind: 'point' });
    for (const x of l.rows) out.push({ label: `   ${x.name} (${x.records.toLocaleString('en-AU')})`, color: l.color, kind: 'point' });
    if (l.more) out.push({ label: `   + ${l.more} more`, color: l.color, kind: 'point' });
  }
  return out;
}
