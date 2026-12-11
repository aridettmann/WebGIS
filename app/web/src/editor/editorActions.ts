// Create AOI and Edit layout: one selection mode. Clicks change the draft at once; property shapes come
// from the land index; the outline and numbers come from @webgis/geometry in the browser; the draft is
// saved locally as the person works; Finish sends the chosen pieces to the server, which computes the result.
// Drawing an area and splitting a property also happen here (the heavy cut runs in the preview worker).
import { RESERVE_REFUSED, isReserveFlag, mayAdd } from './reserves';
import type { AoiType } from '@webgis/geometry/aoiType';
import { sendsEpsg } from '../projection';
import type { MultiPolygon, Polygon } from 'geojson';
import { approxAreaM2, checkDrawnArea, checkSplitLine, drawnPolygon } from '@webgis/geometry/drawing';
import { dwellingPoints, effectiveDwellings, normaliseDwellings, type DwellingPoint, type DwellingRecord, type Setbacks } from '@webgis/geometry/dwellings';
import { api, ApiFailure, errorText } from '../api';
import { aoiActions } from '../aoi/aoiActions';
import { bbox } from '../aoi/aoiMap';
import { candidateCache } from '../dwellings/dwellingActions';
import { grow, type Bbox } from '../dwellings/candidates';
import { readSetbacks } from '../dwellings/dwellingState';
import type { AoiDetail, LandCollection, Piece, VersionFile } from '../aoi/types';
import { actions, useStore, type OpenAoi } from '../state/store';
import { currentState, isVictoria } from '../state/states';
import {
  addPiece,
  dropAdded,
  cutPartIn,
  isSplit,
  isWholeSelected,
  layoutKeys,
  neededPfis,
  newDraft,
  newDrawnId,
  applyParcels,
  isParcels,
  type ParcelsPiece,
  parseDraft,
  pieceKey,
  removePiece,
  selectedPfis,
  pieceOfProperty,
  splitPropertyIn,
  toggleProperty,
  toggleParcel,
  undo as undoDraft,
  type Draft,
  type Position,
} from './draft';
import { DraftSync } from './draftSync';
import { NO_POINTS, gapChanged, hasChanges, initialEditorState, isSketching, startGap, type EditBase, type EditorState, type EditorTool, type ParcelView } from './editorState';
import { landPieces } from './preview';
import { PreviewClient, type PreviewResult } from './previewProtocol';
import { fetchBomRose } from '../wind/windActions';
import { groupOutline } from '@webgis/geometry/land';

const set = useStore.setState;
const get = useStore.getState;

/** Property shapes from the land index, by PFI, kept for the whole browser session. */
const shapes = new Map<string, Polygon | MultiPolygon>();
/** PFIs the land index does not have. */
const unknown = new Set<string>();
const inFlight = new Map<string, Promise<void>>();

/** The preview runs in a Web Worker (one per session), so a slow calculation never freezes the page. */
let client: PreviewClient | null = null;
/** Increases each time a session starts or ends; answers for an older session are dropped (rule 17). */
let session = 0;

const draftSync = new DraftSync({
  put: async (draft) => void (await api('/api/draft', { method: 'PUT', body: draft })),
  remove: async () => void (await api('/api/draft', { method: 'DELETE' })),
});
draftSync.onError = (error) => patch({ message: `Your work could not be saved as a draft: ${errorText(error)}` });

function patch(p: Partial<EditorState>): void {
  set((s) => (s.editor ? { editor: { ...s.editor, ...p } } : {}));
}

/** Loads property shapes not yet known; resolves once every one has an answer. */
async function loadShapes(pfis: string[]): Promise<void> {
  const wanted = [...new Set(pfis)].filter((p) => !shapes.has(p) && !unknown.has(p) && !inFlight.has(p));
  if (wanted.length) {
    const request = (async () => {
      const land = await api<LandCollection>(`/api/land/properties?ids=${wanted.map(encodeURIComponent).join(',')}`);
      for (const f of land.features) {
        const pfi = String(f.id ?? f.properties?.pfi);
        if (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon') shapes.set(pfi, f.geometry);
      }
      for (const pfi of land.missing ?? []) unknown.add(pfi);
      // Anything the answer did not mention is treated as missing too.
      for (const pfi of wanted) if (!shapes.has(pfi)) unknown.add(pfi);
    })();
    const settled = request.finally(() => wanted.forEach((p) => inFlight.delete(p)));
    wanted.forEach((p) => inFlight.set(p, settled));
  }
  await Promise.all([...new Set(pfis)].map((p) => inFlight.get(p)).filter(Boolean));
}

const PREVIEW_FAILED =
  'The outline and area could not be worked out for this selection (a geometry problem in the shared calculation). Your selection is kept.';

function newClient(gapJoinM: number): PreviewClient | null {
  try {
    const worker = sendsEpsg(new Worker(new URL('./previewWorker.ts', import.meta.url), { type: 'module' }));
    return new PreviewClient(worker, gapJoinM);
  } catch {
    return null;
  }
}

/** Asks the worker for the current draft's outline and numbers (only what changed is recalculated). */
function recompute(): void {
  const editor = get().editor;
  if (!editor || !client) return;
  client.update(landPieces(editor.draft.pieces, shapes, editor.splitShapes));
  if (!editor.computing) patch({ computing: true });
}

// ---------------------------------------------------------------------------------------------
// Dwellings in the preview (spec 02 features 4 and 12): labelled internal/external in the worker after every
// outline update, so labels and circles follow each click without waiting for the server.
// ---------------------------------------------------------------------------------------------
let dwPoints: DwellingPoint[] = [];
let dwVersion = 0;
let dwRecords: DwellingRecord[] = [];
let dwSetbacks: Setbacks = readSetbacks(undefined);
/** The box candidates were last loaded for; a draft inside it needs nothing new. */
let dwBox: Bbox | null = null;

const inside = (a: Bbox, b: Bbox): boolean => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];

/** The box around the saved outline and every piece of land in the draft that has a shape. */
function draftBox(editor: EditorState): Bbox | null {
  const geometries: (Polygon | MultiPolygon | null | undefined)[] = [editor.base?.boundary];
  for (const pfi of selectedPfis(editor.draft.pieces)) geometries.push(shapes.get(pfi));
  for (const p of editor.draft.pieces) if (p.kind === 'shape') geometries.push(p.geometry as Polygon | MultiPolygon);
  const box: Bbox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const g of geometries) {
    const b = bbox(g ?? null);
    if (!b) continue;
    box[0] = Math.min(box[0], b[0]);
    box[1] = Math.min(box[1], b[1]);
    box[2] = Math.max(box[2], b[2]);
    box[3] = Math.max(box[3], b[3]);
  }
  return Number.isFinite(box[0]) ? box : null;
}

/** Loads candidates for land not covered yet and sends the dwelling points to the worker. */
async function refreshDwellings(id: number): Promise<void> {
  const editor = get().editor;
  if (!editor || !client) return;
  const box = draftBox(editor);
  if (!box) return;
  const wanted = grow(box);
  if (dwBox && inside(wanted, dwBox)) return;
  try {
    const candidates = await candidateCache.get(wanted);
    if (id !== session || !client) return;
    dwBox = wanted;
    dwPoints = dwellingPoints(candidates, dwRecords);
    if (dwPoints.length === 0) return patch({ dwellings: [] });
    dwVersion = client.setPoints(dwPoints.map((p) => ({ key: p.key, lon: p.lon, lat: p.lat })));
  } catch (error) {
    if (id !== session) return;
    const unavailable = error instanceof ApiFailure && (error.status === 503 || error.status === 404);
    patch({
      dwellingMessage: unavailable
        ? 'Dwelling candidates are not available on this computer yet, so internal and external dwellings are not shown.'
        : `Dwelling candidates could not be loaded: ${errorText(error)}`,
    });
  }
}

function onResult(id: number, result: PreviewResult): void {
  if (id !== session) return;
  const editor = get().editor;
  if (!editor) return;
  if (result.error) console.error('Layout preview failed:', result.error);
  const p: Partial<EditorState> = {
    derived: result.derived,
    previewError: result.error ? PREVIEW_FAILED : null,
    computing: client?.pending ?? false,
  };
  // Labels for the current dwelling points only (an answer for an older list is ignored).
  if (result.placement && result.pointsVersion === dwVersion) p.dwellings = effectiveDwellings(dwPoints, result.placement, dwSetbacks);
  // The first result for the unchanged starting layout is its recalculated area.
  if (editor.base && !editor.startDerived && !gapChanged(editor) && result.derived && [...result.keys].sort().join() === editor.startKeys.join()) {
    p.startDerived = result.derived;
  }
  patch(p);
}

/** What Split property cuts: the whole property, or just the part of it that is in the layout. */
function landToSplit(editor: EditorState, pfi: string): Polygon | MultiPolygon | null {
  const found = pieceOfProperty(editor.draft, pfi);
  if (!found) return null;
  if (found.piece.kind === 'property') return shapes.get(pfi) ?? null;
  if (isSplit(found.piece)) return editor.splitShapes[found.key] ?? null;
  return (found.piece as { geometry?: Polygon | MultiPolygon }).geometry ?? null;
}

/** Split pieces whose kept side is being worked out, by piece key. */
const splitsInFlight = new Map<string, Promise<void>>();

/**
 * Works out the kept side of every split piece in `pieces` that is not known yet (in the worker, with the
 * same @webgis/geometry code the server saves with). Resolves true when anything new arrived.
 */
async function ensureSplits(pieces: Piece[]): Promise<boolean> {
  const id = session;
  const c = client;
  if (!get().editor || !c) return false;
  const jobs: Promise<void>[] = [];
  let fresh = false;
  pieces.forEach((piece, i) => {
    if (!isSplit(piece)) return;
    const key = pieceKey(piece, i);
    const known = get().editor;
    if (!known || known.splitShapes[key] || known.splitProblems[key]) return;
    const running = splitsInFlight.get(key);
    if (running) {
      jobs.push(running.then(() => void (fresh = true)));
      return;
    }
    const shape = shapes.get(piece.pfi);
    if (!shape) return;
    const job = c
      .split(shape, piece.line, piece.keep)
      .then((answer) => {
        const e = get().editor;
        if (id !== session || !e) return;
        fresh = true;
        if (answer.kept) patch({ splitShapes: { ...e.splitShapes, [key]: answer.kept } });
        else patch({ splitProblems: { ...e.splitProblems, [key]: answer.error ?? 'The cut could not be made.' } });
      })
      .finally(() => splitsInFlight.delete(key));
    splitsInFlight.set(key, job);
    jobs.push(job);
  });
  await Promise.all(jobs);
  return fresh;
}

/**
 * After the draft changes: fetch shapes it still needs, then recalculate. A property added in this
 * session whose shape the land index does not have is taken back out, with a plain message.
 */
async function settleShapes(): Promise<void> {
  const id = session;
  const editor = get().editor;
  if (!editor) return;
  const needed = neededPfis(editor.draft.pieces).filter((p) => !shapes.has(p));
  try {
    await loadShapes(needed);
  } catch (error) {
    if (id !== session) return;
    for (const pfi of needed) if (!shapes.has(pfi)) dropUnusable(pfi);
    patch({ message: `The property's shape could not be loaded (${errorText(error)}), so it was not added.` });
    return recompute();
  }
  if (id !== session) return;
  const fresh = get().editor!;
  const startPfis = new Set(fresh.startKeys);
  for (const pfi of selectedPfis(fresh.draft.pieces)) {
    if (unknown.has(pfi) && !startPfis.has(pfi)) {
      dropUnusable(pfi);
      patch({ message: 'That property is not in the property map used for AOIs yet, so it was not added.' });
    }
  }
  recompute();
  void refreshDwellings(id);
  if ((await ensureSplits(get().editor?.draft.pieces ?? [])) && id === session) recompute();
}

function dropUnusable(pfi: string): void {
  const editor = get().editor;
  if (editor) setDraft(dropAdded(editor.draft, pfi), false);
}

function setDraft(draft: Draft, settle = true): void {
  patch({ draft });
  draftSync.save(draft);
  if (settle) void settleShapes();
}

/** Opens selection mode for a draft; `base` is the saved version an edit started from. */
async function begin(draft: Draft, base: EditBase | null, extra: { resumed?: boolean; tool?: EditorTool } = {}): Promise<void> {
  const id = ++session;
  client?.stop();
  client = newClient(draft.settings.gapJoinM);
  if (client) client.onResult = (result) => onResult(id, result);
  splitsInFlight.clear();
  dwPoints = [];
  dwVersion = 0;
  dwBox = null;
  dwRecords = normaliseDwellings(base?.version.dwellings); // older files read in the current form
  dwSetbacks = readSetbacks(base?.version.settings?.setbacks);
  const startKeys = base ? layoutKeys(base.version.pieces) : [];
  set({
    editor: { ...initialEditorState(draft, base, startKeys), noEngine: !client, tool: extra.tool ?? 'select' },
    createOpen: false,
    tool: 'none',
    identify: null,
  });
  if (!extra.resumed) draftSync.save(draft);

  const startPfis = neededPfis(base?.version.pieces ?? []);
  try {
    await loadShapes([...startPfis, ...neededPfis(draft.pieces)]);
  } catch (error) {
    if (id !== session) return;
    patch({ message: `Property shapes could not be loaded: ${errorText(error)}` });
  }
  if (id !== session) return;
  patch({ ready: true, unknownPfis: startPfis.filter((p) => unknown.has(p)) });
  if (base && client && (layoutKeys(draft.pieces).join() !== startKeys.join() || draft.settings.gapJoinM !== startGap(base))) {
    // Resumed with changes: the starting layout's own recalculated area, as a separate calculation.
    void ensureSplits(base.version.pieces).then(() => {
      const e = get().editor;
      if (id !== session || !e || !client) return;
      void client.calculate(landPieces(base.version.pieces, shapes, e.splitShapes), startGap(base)).then((r) => {
        if (id === session && r.derived) patch({ startDerived: r.derived });
      });
    });
  }
  void settleShapes();
}

async function loadBase(aoiId: string, variationId: string, version: number | 'latest'): Promise<EditBase> {
  const [detail, file] = await Promise.all([
    api<AoiDetail>(`/api/aois/${aoiId}`),
    api<VersionFile>(`/api/aois/${aoiId}/variations/${variationId}/versions/${version}`),
  ]);
  const variationName = detail.variations.find((v) => v.id === variationId)?.name ?? detail.name;
  return { version: file, variationName, boundary: file.derived?.boundary ?? null };
}

function close(): void {
  session++;
  client?.stop();
  client = null;
  set({ editor: null });
}

/** Settings for a save: the base version's settings kept whole, with the editor's gap joining. */
const settingsFor = (editor: EditorState): Record<string, unknown> => ({
  ...(editor.base?.version.settings ?? {}),
  gapJoinM: editor.draft.settings.gapJoinM,
});

async function save(run: (editor: EditorState) => Promise<string | null>): Promise<void> {
  const editor = get().editor;
  if (!editor || editor.saving) return;
  patch({ saving: true, saveError: null });
  let openId: string | null;
  try {
    openId = await run(editor);
  } catch (error) {
    patch({ saving: false, saveError: saveErrorText(error) });
    return;
  }
  await draftSync.discard();
  close();
  if (openId) {
    if (get().openAoi?.id === openId) await aoiActions.refresh(openId);
    else {
      await aoiActions.loadAois();
      await aoiActions.open(openId, true);
    }
  }
}

function saveErrorText(error: unknown): string {
  // 409 abandoned / binned: the server's own sentence says what happened.
  if (error instanceof ApiFailure && error.status === 409 && error.code !== 'stale') return `${error.message} Your draft is kept.`;
  if (error instanceof ApiFailure && error.status === 409) {
    const latest = (error.body?.latest as { version?: number; savedBy?: string } | undefined) ?? {};
    const who = latest.savedBy ? ` by ${latest.savedBy}` : '';
    const which = latest.version ? ` (version ${latest.version}${who})` : who;
    return `Someone saved this variation${which} after you started editing, so “Replace current” would overwrite their change. Your draft is kept: save it as a new variation instead, or cancel and reopen the AOI to see their version.`;
  }
  if (error instanceof ApiFailure && error.status === 404 && !error.code) {
    return 'This server cannot save layouts yet (it needs restarting with the latest version). Your draft is kept.';
  }
  if (error instanceof ApiFailure && (error.code === 'unknown-property' || error.code === 'bad-split')) {
    return `${error.message} Your draft is kept.`;
  }
  if (error instanceof ApiFailure && error.status === 400 && /split|drawn|kind/i.test(error.message)) {
    return `This server could not read the drawn or split land (${error.message}). It may need restarting with the latest version. Your draft is kept.`;
  }
  return `${errorText(error)} Your draft is kept.`;
}

const idOf = (body: unknown, ...keys: string[]): string | null => {
  let value: unknown = body;
  for (const key of keys) value = value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
  return typeof value === 'string' ? value : null;
};

/** Parcels of a property, read once a session (Parcel mode). */
const parcelCache = new Map<string, ParcelView[]>();

export const editorActions = {
  openCreate: () => set({ createOpen: true }),
  closeCreate: () => set({ createOpen: false }),

  /** Create AOI: an empty draft with the given name; the map enters selection mode where it is
   * (drawing straight away for "Draw an area"). */
  startCreate(name: string, method: 'properties' | 'draw' = 'properties', aoiType?: AoiType): void {
    void begin(newDraft('create', name.trim(), aoiType ? { aoiType } : {}), null, { tool: method === 'draw' ? 'draw' : 'select' });
  },

  /** Edit layout: selection mode starting from the open AOI's current pieces. */
  startEdit(open: OpenAoi): void {
    const version = open.version;
    const variationId = open.variationId;
    if (!version || !variationId || !open.detail) return;
    for (const f of open.land?.features ?? []) {
      const pfi = String(f.id ?? f.properties?.pfi);
      if (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon') shapes.set(pfi, f.geometry);
    }
    const variationName = open.detail.variations.find((v) => v.id === variationId)?.name ?? open.detail.name;
    const draft = newDraft('edit', open.detail.name, {
      aoiId: open.id,
      variationId,
      basedOn: version.version,
      gapJoinM: version.settings?.gapJoinM,
      pieces: version.pieces,
    });
    void begin(draft, { version, variationName, boundary: version.derived?.boundary ?? null });
  },

  /** On app start: an unfinished draft opens straight back into selection mode. */
  async resume(): Promise<void> {
    let draft: Draft | null;
    try {
      draft = parseDraft((await api<{ draft: unknown }>('/api/draft')).draft);
    } catch {
      return;
    }
    if (!draft || get().editor) return;
    if (draft.mode === 'create') {
      set({ tab: 'aois' });
      return begin(draft, null, { resumed: true });
    }
    try {
      const base = await loadBase(draft.aoiId!, draft.variationId!, draft.basedOn ?? 'latest');
      void aoiActions.open(draft.aoiId!, true);
      await begin(draft, base, { resumed: true });
      // Say why the editor is open (a reload or a crash in the middle of an edit); nothing was saved yet.
      if (get().editor) patch({ message: 'Your unfinished layout edit was reopened as you left it. Nothing is saved until you Finish; Cancel throws it away.' });
    } catch (error) {
      actions.setNotice(`Your unfinished layout edit could not be reopened: ${errorText(error)}`);
    }
  },

  /** `flag`: the lot's flag in the property tiles (Queensland); a reserve is not added (reserves.ts). */
  clickProperty(pfi: string, flag?: unknown): void {
    const editor = get().editor;
    if (!editor || editor.dialog || editor.saving || editor.tool !== 'select') return;
    if (!mayAdd(flag, !!pieceOfProperty(editor.draft, pfi))) return patch({ message: RESERVE_REFUSED });
    setDraft(toggleProperty(editor.draft, pfi).draft);
    if (editor.message) patch({ message: null });
  },

  /** Fetches a property's shape while the mouse rests on it, so the click that follows is instant. */
  prefetch(pfi: string): void {
    if (get().editor && !shapes.has(pfi) && !unknown.has(pfi)) void loadShapes([pfi]).catch(() => undefined);
  },

  /** Ctrl+Z / Undo: while drawing it takes back the last point; during a split it cancels the split;
   * otherwise it steps back one change of the layout. */
  undo(): void {
    const editor = get().editor;
    if (!editor || editor.dialog) return;
    if (editor.sketch.length) return editorActions.removeLastPoint();
    if (editor.tool !== 'select') return editorActions.cancelTool();
    if (editor.draft.undo.length === 0) return;
    setDraft(undoDraft(editor.draft));
    patch({ message: null });
  },

  // ---- Drawing and splitting -------------------------------------------------------------------

  /** Draw extra land: clicks on the map now place the corners of a new area. */
  startDraw(): void {
    const editor = get().editor;
    if (!editor || editor.dialog || editor.saving) return;
    patch({ tool: 'draw', sketch: NO_POINTS, split: null, toolMessage: null, message: null });
  },

  /** Split property: first click a property in the layout, then draw the cut line, then choose a side. */
  startSplit(): void {
    const editor = get().editor;
    if (!editor || editor.dialog || editor.saving) return;
    patch({ tool: 'split', sketch: NO_POINTS, split: { stage: 'pick' }, toolMessage: null, message: null });
  },

  /** Escape / Cancel: stops drawing or splitting; the layout is left exactly as it was. */
  cancelTool(): void {
    const editor = get().editor;
    if (!editor || editor.tool === 'select') return;
    patch({ tool: 'select', sketch: NO_POINTS, split: null, parcels: null, toolMessage: null });
  },

  // ---- Use part of a property (parcels) ----------------------------------------------------------

  /** "Use part of a property": click a property, then tick the parcels to keep. Replaces the old Parcels mode. */
  startParcels(): void {
    const editor = get().editor;
    if (!editor || editor.dialog || editor.saving) return;
    patch({ tool: 'parcels', sketch: NO_POINTS, split: null, parcels: { stage: 'pick' }, toolMessage: null, message: null });
  },

  /** First step: the property whose parcels are listed (it need not be in the layout yet). */
  async pickParcelsProperty(pfi: string | null, flag?: unknown): Promise<void> {
    const editor = get().editor;
    if (!editor || editor.parcels?.stage !== 'pick') return;
    if (!pfi) return patch({ toolMessage: 'Click a property on the map.' });
    if (isReserveFlag(flag)) return patch({ toolMessage: RESERVE_REFUSED });
    patch({ parcels: { stage: 'loading', pfi }, toolMessage: null });
    try {
      const r = await api<{ parcels: ParcelView[] }>(`/api/land/parcels/${encodeURIComponent(pfi)}`);
      const e = get().editor;
      if (!e || e.parcels?.stage !== 'loading' || e.parcels.pfi !== pfi) return;
      if (r.parcels.length === 0) return patch({ parcels: { stage: 'pick' }, toolMessage: 'No parcels were found for this property in the parcel map. Choose another property, or split it with a line instead.' });
      if (r.parcels.length === 1) return patch({ parcels: { stage: 'pick' }, toolMessage: 'This property is a single parcel, so it cannot be divided by parcel. Split it with a line instead.' });
      // Already in the layout as some parcels: those start ticked; otherwise every parcel does.
      const current = e.draft.pieces.find((p) => isParcels(p) && p.pfi === pfi) as { parcelPfis?: string[] } | undefined;
      const chosen = current?.parcelPfis?.filter((id) => r.parcels.some((x) => x.parcelPfi === id)) ?? r.parcels.map((x) => x.parcelPfi);
      patch({ parcels: { stage: 'choose', pfi, parcels: r.parcels, chosen } });
    } catch (error) {
      patch({ parcels: { stage: 'pick' }, toolMessage: errorText(error) });
    }
  },

  toggleParcel(parcelPfi: string): void {
    const step = get().editor?.parcels;
    if (step?.stage !== 'choose') return;
    const chosen = step.chosen.includes(parcelPfi) ? step.chosen.filter((x) => x !== parcelPfi) : [...step.chosen, parcelPfi];
    patch({ parcels: { ...step, chosen }, toolMessage: null });
  },

  setAllParcels(on: boolean): void {
    const step = get().editor?.parcels;
    if (step?.stage === 'choose') patch({ parcels: { ...step, chosen: on ? step.parcels.map((p) => p.parcelPfi) : [] } });
  },

  /** Puts the ticked parcels in the layout in place of the property's land (all ticked = the whole property). */
  useChosenParcels(): void {
    const editor = get().editor;
    const step = editor?.parcels;
    if (!editor || step?.stage !== 'choose') return;
    if (!step.chosen.length) return patch({ toolMessage: 'Tick at least one parcel, or Cancel.' });
    const all = step.chosen.length === step.parcels.length;
    const shapesOf = step.parcels.filter((p) => step.chosen.includes(p.parcelPfi)).map((p) => p.geometry);
    const joined = all ? null : groupOutline(shapesOf, 0).outline;
    if (!all && !joined) return patch({ toolMessage: 'The ticked parcels could not be joined into one shape.' });
    void loadShapes([step.pfi]).catch(() => undefined);
    patch({ tool: 'select', parcels: null, toolMessage: null, message: null });
    setDraft(applyParcels(editor.draft, step.pfi, step.chosen, (joined ?? { type: 'MultiPolygon', coordinates: [] }) as ParcelsPiece['geometry'], all));
  },

  /**
   * A click while drawing. `nearLast`: on the point just placed (the two clicks of a double-click);
   * `nearFirst`: on the first corner, which closes an area.
   */
  sketchClick(point: Position, nearFirst: boolean, nearLast: boolean): void {
    const editor = get().editor;
    if (!editor || !isSketching(editor) || editor.dialog) return;
    if (nearLast && editor.sketch.length) return;
    if (editor.tool === 'draw' && nearFirst && editor.sketch.length >= 3) return editorActions.finishSketch();
    patch({ sketch: [...editor.sketch, [point[0]!, point[1]!]], toolMessage: null });
  },

  /** Backspace: takes back the last point placed. */
  removeLastPoint(): void {
    const editor = get().editor;
    if (!editor || !editor.sketch.length) return;
    patch({ sketch: editor.sketch.length === 1 ? NO_POINTS : editor.sketch.slice(0, -1), toolMessage: null });
  },

  /** Double-click or Enter: finishes the area or the cut line. */
  finishSketch(): void {
    const editor = get().editor;
    if (!editor || !isSketching(editor)) return;
    const points = editor.sketch;
    if (editor.tool === 'draw') {
      const check = checkDrawnArea(points);
      if (!check.ok) {
        patch({ toolMessage: `${check.message} Press Backspace to take back the last corner, or Escape to stop drawing.` });
        return;
      }
      const piece: Piece = { kind: 'shape', id: newDrawnId(), origin: 'drawn', geometry: drawnPolygon(points) };
      patch({ tool: 'select', sketch: NO_POINTS, toolMessage: null, message: null });
      setDraft(addPiece(editor.draft, piece));
      return;
    }
    if (editor.split?.stage !== 'line') return;
    const problem = checkSplitLine(points);
    if (problem) {
      patch({ toolMessage: problem });
      return;
    }
    const pfi = editor.split.pfi;
    const shape = landToSplit(editor, pfi);
    if (!shape || !client) {
      patch({ toolMessage: 'This property’s shape is not available, so it cannot be split here.' });
      return;
    }
    const line = points;
    const id = session;
    patch({ split: { stage: 'working', pfi, line }, sketch: NO_POINTS, toolMessage: null });
    void client.split(shape, line).then((answer) => {
      const e = get().editor;
      if (id !== session || !e || e.split?.stage !== 'working' || e.split.line !== line) return;
      if (!answer.left || !answer.right) {
        patch({ split: { stage: 'line', pfi }, toolMessage: `${answer.error ?? 'The cut could not be made.'} Draw the line again.` });
        return;
      }
      patch({ split: { stage: 'choose', pfi, line, left: answer.left, right: answer.right, ms: answer.ms } });
    });
  },

  /** Split property, first step: the property clicked must be in the layout, whole or in part. */
  pickSplitProperty(pfi: string | null): void {
    const editor = get().editor;
    if (!editor || editor.split?.stage !== 'pick') return;
    if (!pfi || !pieceOfProperty(editor.draft, pfi)) {
      patch({ toolMessage: 'Click a property, or part of one, that is in the layout (shaded).' });
      return;
    }
    if (!landToSplit(editor, pfi)) {
      patch({ toolMessage: 'This property’s shape has not loaded yet. Please click it again in a moment.' });
      return;
    }
    patch({ split: { stage: 'line', pfi }, sketch: NO_POINTS, toolMessage: null });
  },

  /** Split property, last step: keeps the chosen side (one undo step brings the whole property back). */
  chooseSplitSide(side: 'left' | 'right'): void {
    const editor = get().editor;
    const step = editor?.split;
    if (!editor || step?.stage !== 'choose') return;
    const chosen = step[side];
    if (!isWholeSelected(editor.draft, step.pfi)) {
      // A part of a property (some parcels, an earlier split or cut, an old copy): the side kept is stored as it is.
      patch({ tool: 'select', split: null, sketch: NO_POINTS, toolMessage: null });
      setDraft(cutPartIn(editor.draft, step.pfi, chosen.geometry));
      return;
    }
    const draft = splitPropertyIn(editor.draft, step.pfi, step.line, chosen.point);
    const key = pieceKey({ kind: 'split', pfi: step.pfi, line: step.line, keep: chosen.point });
    // The kept side is already known: it is exactly what the worker works out again from `keep`.
    patch({ splitShapes: { ...editor.splitShapes, [key]: chosen.geometry }, tool: 'select', split: null, sketch: NO_POINTS, toolMessage: null });
    setDraft(draft);
  },

  /** Removes an "other land" area (old unexplained land or a drawn area); Undo brings it back. */
  removePiece(key: string): void {
    const editor = get().editor;
    if (!editor || editor.dialog || editor.saving) return;
    setDraft(removePiece(editor.draft, key));
    if (editor.hoverKey === key || editor.message) patch({ hoverKey: editor.hoverKey === key ? null : editor.hoverKey, message: null });
  },

  /** The "other land" row under the mouse, highlighted on the map. */
  hoverPiece(key: string | null): void {
    const editor = get().editor;
    if (editor && editor.hoverKey !== key) patch({ hoverKey: key });
  },

  /** The land of this property in the layout (for drawing what is being split). */
  shapeOf: (pfi: string): Polygon | MultiPolygon | null => {
    const editor = get().editor;
    return (editor && landToSplit(editor, pfi)) ?? shapes.get(pfi) ?? null;
  },

  /** Approximate area of the shape being drawn, with an extra corner at the mouse (m²). */
  sketchAreaM2: (points: Position[], cursor: Position | null): number => approxAreaM2(cursor ? [...points, cursor] : points),

  setShowProperties: (showProperties: boolean) => patch({ showProperties }),
  /** "Select by: Property | Parcel". */
  setSelectBy: (selectBy: EditorState['selectBy']) => patch({ selectBy, showParcels: selectBy === 'parcel' ? true : get().editor?.showParcels ?? false, toolMessage: null }),
  setShowParcels: (showParcels: boolean) => patch({ showParcels }),
  setColourBySize: (colourBySize: boolean) => patch({ colourBySize }),

  /** Parcel mode: a click on a parcel of property `pfi` adds it to the layout or takes it out. */
  async clickParcel(pfi: string | null, parcelPfi: string | null, flag?: unknown): Promise<void> {
    const editor = get().editor;
    if (!editor || editor.dialog) return;
    if (!pfi || !parcelPfi) return patch({ toolMessage: 'Click inside a parcel (zoom in until the parcel outlines show).' });
    if (!mayAdd(flag, !!pieceOfProperty(editor.draft, pfi))) return patch({ toolMessage: RESERVE_REFUSED });
    let list = parcelCache.get(pfi);
    try {
      if (!list) {
        list = (await api<{ parcels: ParcelView[] }>(`/api/land/parcels/${encodeURIComponent(pfi)}`)).parcels;
        parcelCache.set(pfi, list);
      }
    } catch (error) {
      return patch({ toolMessage: errorText(error) });
    }
    const e = get().editor;
    if (!e) return;
    if (!list.some((p) => p.parcelPfi === parcelPfi)) return patch({ toolMessage: 'That parcel is not part of a property in the property map, so it cannot be added on its own.' });
    const next = toggleParcel(e.draft, pfi, list.map((p) => p.parcelPfi), parcelPfi, (chosen) => {
      const shapes = list!.filter((p) => chosen.includes(p.parcelPfi)).map((p) => p.geometry);
      return (groupOutline(shapes, 0).outline as ParcelsPiece['geometry'] | null) ?? null;
    });
    if (!next) return patch({ toolMessage: 'The chosen parcels could not be joined into one shape.' });
    void loadShapes([pfi]).catch(() => undefined);
    patch({ toolMessage: null, message: null });
    setDraft(next);
  },
  setShowBuffers: (showBuffers: boolean) => patch({ showBuffers }),
  setShowDwellings: (p: Partial<Pick<EditorState, 'showDwellings' | 'showInternal' | 'showExternal'>>) => patch(p),
  dismissMessage: () => patch({ message: null }),

  /** Finish with no changes just closes; otherwise the Finish dialog opens. */
  finish(): void {
    if (get().editor?.tool !== 'select') editorActions.cancelTool();
    const editor = get().editor;
    if (!editor) return;
    if (!hasChanges(editor)) {
      void draftSync.discard();
      close();
      return;
    }
    patch({ dialog: 'finish', saveError: null });
  },

  /** Cancel asks once when there are changes. */
  cancel(): void {
    if (get().editor?.tool !== 'select') editorActions.cancelTool();
    const editor = get().editor;
    if (!editor) return;
    if (hasChanges(editor)) patch({ dialog: 'cancel' });
    else editorActions.discard();
  },

  closeDialog: () => patch({ dialog: null, saveError: null }),

  /** Throws the draft away; the map and panel go back to how they were. */
  discard(): void {
    void draftSync.discard();
    close();
  },

  setName(name: string): void {
    const editor = get().editor;
    if (editor) setDraft({ ...editor.draft, name }, false);
  },

  /** Gaps up to this many metres between the chosen land are joined; the outline and area follow at once. */
  setGapJoin(gapJoinM: number): void {
    const editor = get().editor;
    if (!editor || editor.draft.settings.gapJoinM === gapJoinM) return;
    setDraft({ ...editor.draft, settings: { ...editor.draft.settings, gapJoinM } }, false);
    client?.setGap(gapJoinM);
    recompute();
  },

  /** Create: version 1 of the new AOI's first variation; then the new AOI opens (the map stays put). */
  saveCreate: (name: string): Promise<void> =>
    save(async (e) => {
      const body = await api<unknown>('/api/aois', {
        method: 'POST',
        // Outside Victoria the AOI carries its state (Queensland, 7 Dec 2026); a Victorian AOI is sent exactly as before.
        body: { name: name.trim(), pieces: e.draft.pieces, settings: settingsFor(e), ...(e.draft.aoiType ? { type: e.draft.aoiType } : {}), ...(isVictoria() ? {} : { state: currentState().id }) },
      });
      const id = idOf(body, 'id');
      // A new AOI gets its Bureau of Meteorology rose once, in the background, when this computer has the roses file.
      if (id) void bomForNewAoi(id, body);
      return id;
    }),

  /** A new variation of the AOI (the server makes it the active one). */
  saveVariation: (name: string): Promise<void> =>
    save(async (e) => {
      const { aoiId, variationId, basedOn } = e.draft;
      await api(`/api/aois/${aoiId}/variations`, {
        method: 'POST',
        body: { name: name.trim(), pieces: e.draft.pieces, settings: settingsFor(e), basedOn: { variationId, version: basedOn } },
      });
      return aoiId;
    }),

  /** Replace current: a new version of the same variation (earlier versions stay in the history). */
  saveReplace: (): Promise<void> =>
    save(async (e) => {
      const { aoiId, variationId, basedOn } = e.draft;
      await api(`/api/aois/${aoiId}/variations/${variationId}/versions`, {
        method: 'POST',
        body: { basedOn, label: 'Layout edit', pieces: e.draft.pieces, settings: settingsFor(e) },
      });
      return aoiId;
    }),

  /** How long each preview calculation took in the worker (ms), for measuring. */
  timings: () => client?.timings ?? [],
};

// For measuring in the browser console: __webgisEditTimings()
(globalThis as Record<string, unknown>).__webgisEditTimings = editorActions.timings;

/** The new AOI's first variation gets its 150 m wind rose once (local Bureau of Meteorology file; no outside request). */
async function bomForNewAoi(id: string, body: unknown): Promise<void> {
  try {
    const caps = await api<{ windRoses?: boolean }>('/api/capabilities');
    if (!caps.windRoses) return;
    const vid = (body as { activeVariationId?: string; variationId?: string }).activeVariationId ?? (body as { variationId?: string }).variationId;
    const variationId = vid ?? ((await api<{ activeVariationId?: string }>(`/api/aois/${id}`)).activeVariationId ?? null);
    if (!variationId) return;
    await fetchBomRose(id, variationId);
    if (get().openAoi?.id === id) await aoiActions.refresh(id);
  } catch {
    // Wind and Turbines then offer the rose with a button; nothing else depends on it.
  }
}
