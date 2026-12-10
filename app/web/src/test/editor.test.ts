import type { Polygon } from 'geojson';
import { describe, expect, it, vi } from 'vitest';
import type { Piece } from '../aoi/types';
import {
  dropAdded,
  isSelected,
  layoutKeys,
  newDraft,
  parseDraft,
  sameLayout,
  selectedPfis,
  suggestVariationName,
  toggleProperty,
  undo,
} from '../editor/draft';
import { DraftSync } from '../editor/draftSync';
import { editorEntries, pfiFilter, selectionCollection } from '../editor/editorMap';
import { hasChanges, initialEditorState, legacyArea, otherLandCount } from '../editor/editorState';
import { landPieces, Preview, type LandPiece, type LayoutEngine, type PreviewDerived } from '../editor/preview';
import { PreviewClient, type LayoutRequest, type WorkerLike, type WorkerReply, type WorkerRequest } from '../editor/previewProtocol';
import { layer } from './fixtures';

const square = (x: number): Polygon => ({
  type: 'Polygon',
  coordinates: [[[x, -38], [x + 0.01, -38], [x + 0.01, -37.99], [x, -37.99], [x, -38]]],
});

const legacyShape: Piece = { kind: 'shape', id: 'legacy-1', origin: 'legacy-property', pfi: '900', geometry: square(9) };
const residual: Piece = { kind: 'shape', id: 'residual-1', origin: 'legacy-residual', geometry: square(8) };
const drawn: Piece = { kind: 'shape', id: 'drawn-1', origin: 'drawn', geometry: square(7) };

const editDraft = () =>
  newDraft('edit', 'AOI 10 V2', {
    aoiId: 'aoi-1',
    variationId: 'var-1',
    basedOn: 6,
    gapJoinM: 30,
    pieces: [{ kind: 'property', pfi: '1' }, { kind: 'property', pfi: '2' }, legacyShape, residual, drawn],
  });

describe('draft: clicking and undo', () => {
  it('a click adds a property and a second click removes it', () => {
    const start = newDraft('create', 'AOI 19');
    const added = toggleProperty(start, '10');
    expect(added.added).toBe(true);
    expect(selectedPfis(added.draft.pieces)).toEqual(['10']);
    const removed = toggleProperty(added.draft, '10');
    expect(removed.added).toBe(false);
    expect(removed.draft.pieces).toEqual([]);
    expect(removed.draft.undo).toHaveLength(2);
  });

  it('undo steps back through every click of the session, in reverse', () => {
    let d = newDraft('create', 'AOI 19');
    for (const pfi of ['a', 'b', 'c']) d = toggleProperty(d, pfi).draft;
    d = toggleProperty(d, 'b').draft; // remove b
    expect(selectedPfis(d.pieces)).toEqual(['a', 'c']);
    d = undo(d);
    expect(selectedPfis(d.pieces)).toEqual(['a', 'b', 'c']);
    d = undo(d);
    expect(selectedPfis(d.pieces)).toEqual(['a', 'b']);
    d = undo(undo(d));
    expect(d.pieces).toEqual([]);
    expect(undo(d)).toBe(d);
  });

  it('removing then adding back the same property gives the same land as before', () => {
    const start = editDraft();
    const after = toggleProperty(toggleProperty(start, '2').draft, '2').draft;
    expect(sameLayout(layoutKeys(after.pieces), layoutKeys(start.pieces))).toBe(true);
  });

  it('clicking a property removes its old saved copy (legacy-property shape); undo puts it back in place', () => {
    const start = editDraft();
    expect(isSelected(start, '900')).toBe(true);
    const { draft, added } = toggleProperty(start, '900');
    expect(added).toBe(false);
    expect(draft.pieces.some((p) => p.kind === 'shape' && p.id === 'legacy-1')).toBe(false);
    expect(undo(draft).pieces).toEqual(start.pieces);
  });

  it('other stored land (residual, drawn) cannot be removed by clicking and is counted as other land', () => {
    const start = editDraft();
    const state = initialEditorState(start, null, layoutKeys(start.pieces));
    expect(otherLandCount(state)).toBe(2);
    const after = toggleProperty(toggleProperty(start, '1').draft, '2').draft;
    expect(after.pieces).toEqual([legacyShape, residual, drawn]);
  });

  it('a property the land index does not have is taken back out, and its click leaves the undo list', () => {
    let d = toggleProperty(newDraft('create', 'x'), 'a').draft;
    d = toggleProperty(d, 'missing').draft;
    d = dropAdded(d, 'missing');
    expect(selectedPfis(d.pieces)).toEqual(['a']);
    expect(d.undo).toHaveLength(1);
    expect(dropAdded(d, 'not-there')).toBe(d);
  });

  it('knows when the layout differs from where it started', () => {
    const start = editDraft();
    const state = initialEditorState(start, null, layoutKeys(start.pieces));
    expect(hasChanges(state)).toBe(false);
    const changed = { ...state, draft: toggleProperty(start, '1').draft };
    expect(hasChanges(changed)).toBe(true);
    const back = { ...state, draft: toggleProperty(changed.draft, '1').draft };
    expect(hasChanges(back)).toBe(false);
  });

  it('a new gap-joining distance is a change of its own, and setting it back is none', () => {
    const start = editDraft();
    const base = { version: { settings: { gapJoinM: start.settings.gapJoinM } }, variationName: 'A', boundary: null } as never;
    const state = initialEditorState(start, base, layoutKeys(start.pieces));
    const at = (gapJoinM: number) => ({ ...state, draft: { ...start, settings: { gapJoinM } } });
    expect(hasChanges(state)).toBe(false);
    expect(hasChanges(at(start.settings.gapJoinM + 25))).toBe(true);
    expect(hasChanges(at(start.settings.gapJoinM))).toBe(false);
  });

  it('shows the old saved area only for a migrated boundary', () => {
    const version = { version: 6, savedAt: '', savedBy: '', label: '', pieces: [], derived: { by: 'migrated-legacy', areaHa: 7071.2 } };
    const base = { version, variationName: 'Main', boundary: null };
    expect(legacyArea(initialEditorState(editDraft(), base, []))).toBe(7071.2);
    const computed = { ...base, version: { ...version, derived: { by: 'geometry@1', areaHa: 7000 } } };
    expect(legacyArea(initialEditorState(editDraft(), computed, []))).toBeNull();
  });

  it('reads back a stored draft, and refuses one of the wrong shape', () => {
    const d = toggleProperty(editDraft(), '5').draft;
    expect(parseDraft(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(parseDraft({ schema: 2 })).toBeNull();
    expect(parseDraft({ schema: 1, mode: 'edit', pieces: [] })).toBeNull();
    expect(parseDraft(null)).toBeNull();
  });

  it('suggests a variation name that is not taken', () => {
    expect(suggestVariationName('Main', ['Main', 'Main (2)'])).toBe('Main (3)');
    expect(suggestVariationName('Main (2)', ['Main', 'Main (2)'])).toBe('Main (3)');
  });
});

/** Records what the preview asked the geometry engine to do. */
function fakeEngine(): LayoutEngine & { calls: string[] } {
  const keys = new Set<string>();
  const result = (): PreviewDerived => ({ boundary: null, bridges: null, areaHa: keys.size, propertyCount: keys.size, hasOtherLand: false });
  const calls: string[] = [];
  return {
    calls,
    set(pieces: LandPiece[]) {
      calls.push(`set:${pieces.map((p) => p.key).join(',')}`);
      keys.clear();
      pieces.forEach((p) => keys.add(p.key));
      return result();
    },
    add(piece: LandPiece) {
      calls.push(`add:${piece.key}`);
      keys.add(piece.key);
      return result();
    },
    remove(key: string) {
      calls.push(`remove:${key}`);
      keys.delete(key);
      return result();
    },
  };
}

describe('layout preview', () => {
  const shapes = new Map([
    ['1', square(1)],
    ['2', square(2)],
  ]);

  it('turns pieces into land: properties with a known shape, stored shapes; unknown kinds left out', () => {
    const pieces: Piece[] = [{ kind: 'property', pfi: '1' }, { kind: 'property', pfi: 'nope' }, legacyShape, residual, { kind: 'parcel', parcelPfi: 'p' }];
    const land = landPieces(pieces, shapes);
    expect(land.map((p) => [p.key, p.whole, p.propertyPfi])).toEqual([
      ['1', true, '1'],
      ['legacy-1', false, '900'],
      ['residual-1', false, undefined],
    ]);
  });

  it('calculates everything once, then only the click that changed', () => {
    const engine = fakeEngine();
    const preview = new Preview(engine, () => 0);
    preview.update(landPieces([{ kind: 'property', pfi: '1' }], shapes));
    preview.update(landPieces([{ kind: 'property', pfi: '1' }, { kind: 'property', pfi: '2' }], shapes));
    preview.update(landPieces([{ kind: 'property', pfi: '2' }], shapes));
    const same = preview.update(landPieces([{ kind: 'property', pfi: '2' }], shapes));
    expect(engine.calls).toEqual(['set:1', 'add:2', 'remove:1']);
    expect(same.propertyCount).toBe(1);
    expect(preview.timings.map((t) => t.op)).toEqual(['set', 'add', 'remove']);
  });

  it('ends where the draft is, whatever order shapes arrive in (late answers cannot win)', () => {
    const engine = fakeEngine();
    const preview = new Preview(engine, () => 0);
    preview.update([]);
    // The person clicked 1 then 2 then removed 1; 2's shape arrives after 1 has gone.
    const result = preview.update(landPieces([{ kind: 'property', pfi: '2' }], shapes));
    expect(result.propertyCount).toBe(1);
    expect(engine.calls).toEqual(['set:', 'add:2']);
  });
});

describe('draft saving', () => {
  it('saves only the newest draft after a pause, and a delete is never overtaken by an older save', async () => {
    vi.useFakeTimers();
    const log: string[] = [];
    let release: () => void = () => undefined;
    const sync = new DraftSync(
      {
        put: (d) =>
          new Promise<void>((resolve) => {
            log.push(`put ${String(d)}`);
            release = () => {
              log.push(`put ${String(d)} done`);
              resolve();
            };
          }),
        remove: async () => void log.push('delete'),
      },
      100,
    );
    sync.save('a');
    sync.save('b');
    vi.advanceTimersByTime(100);
    await Promise.resolve();
    expect(log).toEqual(['put b']);
    sync.save('c'); // waiting; discarded below
    const deleted = sync.discard();
    release();
    await deleted;
    vi.advanceTimersByTime(500);
    expect(log).toEqual(['put b', 'put b done', 'delete']);
    vi.useRealTimers();
  });
});

describe('selection-mode map', () => {
  const properties = layer({ id: 'properties', minzoom: 5 });

  it('highlights selected properties from the tiles by PFI, as text', () => {
    expect(pfiFilter(['1', '2'])).toEqual(['in', ['to-string', ['get', 'prop_pfi']], ['literal', ['1', '2']]]);
  });

  it('is shown while editing and hidden again afterwards', () => {
    const d = editDraft();
    const editor = initialEditorState(d, null, []);
    const on = editorEntries(editor, properties, ['1'], '#d13adf', 'http://x');
    expect(on.every((e) => ['edit-saved', 'edit-sketch', 'edit-split', 'edit-hover', 'edit-parcels'].includes(e.id) || e.shown)).toBe(true);
    const selected = on.find((e) => e.id === 'edit:selected')!;
    expect(selected.source?.id).toBe('src:properties');
    expect('filter' in selected.specs[0]! && selected.specs[0].filter).toEqual(pfiFilter(['1']));
    const off = editorEntries(null, properties, [], undefined, 'http://x');
    expect(off.every((e) => !e.shown)).toBe(true);
    for (const e of off) for (const s of e.specs) expect((s.layout as { visibility?: string }).visibility).toBe('none');
  });

  it('unticking the property borders hides them but keeps properties clickable', () => {
    const editor = { ...initialEditorState(editDraft(), null, []), showProperties: false };
    const parts = editorEntries(editor, properties, [], undefined, 'http://x').filter((e) => ['edit:properties', 'edit:properties::fills'].includes(e.id));
    type Spec = { id: string; type: string; layout: { visibility: string }; paint: Record<string, unknown> };
    const specs = parts.flatMap((e) => e.specs) as unknown as Spec[];
    const fill = specs.find((s) => s.type === 'fill')!;
    const line = specs.find((s) => s.id === 'edit:properties::line')!;
    expect(fill.layout.visibility).toBe('visible');
    expect(fill.paint['fill-opacity']).toBe(0);
    expect(line.layout.visibility).toBe('none');
  });

  it('draws stored shapes (old property copies and other land) and the preview outline', () => {
    const editor = {
      ...initialEditorState(editDraft(), null, []),
      derived: { boundary: { type: 'MultiPolygon' as const, coordinates: [] }, bridges: null, areaHa: 1, propertyCount: 1, hasOtherLand: true },
    };
    const kinds = selectionCollection(editor).features.map((f) => [f.properties!.kind, f.properties!.pfi ?? null]);
    expect(kinds).toEqual([
      ['legacy', '900'],
      ['other', null],
      ['other', null],
      ['boundary', null],
    ]);
  });
});

describe('layout preview failures', () => {
  it('passes a geometry error on, then recalculates everything on the next call', () => {
    const engine = fakeEngine();
    let fail = true;
    const flaky: LayoutEngine = {
      set: (p) => engine.set(p),
      add: (p) => {
        if (fail) throw new Error('TopologyException');
        return engine.add(p);
      },
      remove: (k) => engine.remove(k),
    };
    const preview = new Preview(flaky, () => 0);
    const a = { key: 'a', geometry: square(1), whole: true };
    const b = { key: 'b', geometry: square(2), whole: true };
    preview.update([a]);
    expect(() => preview.update([a, b])).toThrow('TopologyException');
    fail = false;
    expect(preview.update([a, b]).propertyCount).toBe(2);
    expect(engine.calls).toEqual(['set:a', 'set:a,b']);
  });
});

describe('preview worker client', () => {
  function fakeWorker() {
    const sent: WorkerRequest[] = [];
    const worker: WorkerLike = { postMessage: (m) => void sent.push(m), onmessage: null, terminate: () => undefined };
    const answer = (seq: number, count: number) =>
      worker.onmessage!({ data: { seq, ms: 1, op: 'add', derived: { boundary: null, bridges: null, areaHa: count, propertyCount: count, hasOtherLand: false } } } as MessageEvent<WorkerReply>);
    return { worker, sent, answer };
  }
  const piece = (key: string): LandPiece => ({ key, geometry: square(1), whole: true });

  it('sends each shape once, and only the newest wish while a calculation is running', () => {
    const { worker, sent, answer } = fakeWorker();
    const client = new PreviewClient(worker, 30);
    const results: number[] = [];
    client.onResult = (r) => results.push(r.derived!.propertyCount);
    client.update([piece('a')]);
    client.update([piece('a'), piece('b')]); // waits
    client.update([piece('a'), piece('b'), piece('c')]); // replaces the waiting one
    expect(sent).toHaveLength(1);
    answer(1, 1); // out of date: not shown, the newest wish is sent instead
    expect(results).toEqual([]);
    const second = sent[1] as LayoutRequest;
    expect(second.keys).toEqual(['a', 'b', 'c']);
    expect(second.add.map((p) => p.key)).toEqual(['b', 'c']);
    answer(2, 3);
    expect(results).toEqual([3]);
    expect(client.pending).toBe(false);
  });

  it('a new gap distance goes with the next update; the starting layout keeps its own', () => {
    const { worker, sent } = fakeWorker();
    const client = new PreviewClient(worker, 30);
    client.update([piece('a')]);
    client.setGap(80);
    void client.calculate([piece('a')], 30);
    void client.calculate([piece('a')]);
    expect(sent.map((m) => (m as LayoutRequest).gapJoinM)).toEqual([30, 30, 80]);
  });

  it('ignores an answer it did not ask for (late or from an earlier request)', () => {
    const { worker, answer } = fakeWorker();
    const client = new PreviewClient(worker, 30);
    const results: number[] = [];
    client.onResult = (r) => results.push(r.derived!.propertyCount);
    client.update([piece('a')]);
    answer(7, 99);
    answer(1, 1);
    answer(1, 1);
    expect(results).toEqual([1]);
  });

  it('sends dwelling points once, re-labels against the same outline, and passes the labels on', () => {
    const { worker, sent } = fakeWorker();
    const client = new PreviewClient(worker, 30);
    const results: { placement: Uint8Array | null; version: number | null }[] = [];
    client.onResult = (r) => results.push({ placement: r.placement, version: r.pointsVersion });
    const points = [{ key: 'C1', lon: 145, lat: -38 }];
    expect(client.setPoints(points)).toBe(1); // no outline yet: nothing sent
    expect(sent).toHaveLength(0);
    client.update([piece('a')]);
    expect((sent[0] as LayoutRequest).points).toEqual(points);
    worker.onmessage!({
      data: { seq: 1, ms: 1, op: 'set', derived: { boundary: null, bridges: null, areaHa: 1, propertyCount: 1, hasOtherLand: false }, placement: Uint8Array.of(3), pointsVersion: 1, dwMs: 0.5 },
    } as MessageEvent<WorkerReply>);
    expect(results).toEqual([{ placement: Uint8Array.of(3), version: 1 }]);
    expect(client.timings.map((t) => t.op)).toEqual(['set', 'dwellings']);
    client.update([piece('a'), piece('b')]);
    expect((sent[1] as LayoutRequest).points).toBeUndefined(); // unchanged points are not sent again
    worker.onmessage!({ data: { seq: 2, ms: 1, op: 'add', derived: { boundary: null, bridges: null, areaHa: 2, propertyCount: 2, hasOtherLand: false } } } as MessageEvent<WorkerReply>);
    // new points while idle: the same pieces are asked for again so the new points get labels
    expect(client.setPoints([...points, { key: 'C2', lon: 145.1, lat: -38 }])).toBe(2);
    const third = sent[2] as LayoutRequest;
    expect(third.keys).toEqual(['a', 'b']);
    expect(third.add).toEqual([]);
    expect(third.pointsVersion).toBe(2);
  });
});

describe('use part of a property (parcels)', () => {
  it('replaces the property with its chosen parcels, one undo step, and all parcels means the whole property', async () => {
    const { applyParcels, isParcels, parcelsPieceId } = await import('../editor/draft');
    const square = { type: 'Polygon' as const, coordinates: [[[144, -37], [144.01, -37], [144.01, -37.01], [144, -37]]] };
    let d = newDraft('edit', 'X', { pieces: [{ kind: 'property', pfi: '100' }, { kind: 'property', pfi: '200' }] });
    d = applyParcels(d, '100', ['9', '7'], square, false);
    const piece = d.pieces[0]!;
    expect(isParcels(piece)).toBe(true);
    expect(piece).toMatchObject({ kind: 'shape', origin: 'parcels', pfi: '100', parcelPfis: ['7', '9'], id: parcelsPieceId('100', ['7', '9']) });
    expect(parcelsPieceId('100', ['9', '7'])).toBe(parcelsPieceId('100', ['7', '9']));
    expect(parcelsPieceId('100', ['7'])).not.toBe(parcelsPieceId('100', ['7', '9']));
    expect(isSelected(d, '100')).toBe(true);
    // Clicking the property in Properties mode removes its parcels piece.
    expect(toggleProperty(d, '100').draft.pieces.map((p) => p.pfi)).toEqual(['200']);
    // A different choice is a change; all parcels gives the whole property back.
    const other = applyParcels(d, '100', ['7'], square, false);
    expect(layoutKeys(other.pieces)).not.toEqual(layoutKeys(d.pieces));
    expect(applyParcels(d, '100', ['7', '9'], square, true).pieces[0]).toEqual({ kind: 'property', pfi: '100' });
    expect(undo(d).pieces).toEqual([{ kind: 'property', pfi: '100' }, { kind: 'property', pfi: '200' }]);
  });
});
