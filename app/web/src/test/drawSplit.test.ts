// Draw extra land, Split property and removing "other land": the pure draft rules (one undo step each),
// the preview's land pieces and the map collections. Preliminary prospecting information only.
import type { MultiPolygon, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { splitPieceKey } from '@webgis/geometry/drawing';
import type { Piece } from '../aoi/types';
import {
  addPiece,
  cutPartIn,
  isCut,
  isOtherLand,
  isSelected,
  isSplit,
  isWholeSelected,
  layoutKeys,
  neededPfis,
  newDraft,
  newDrawnId,
  parseDraft,
  pieceKey,
  removePiece,
  sameLayout,
  selectedPfis,
  splitPropertyIn,
  toggleProperty,
  undo,
} from '../editor/draft';
import { editorEntries, hoverCollection, selectionCollection, sketchCollection, splitCollection } from '../editor/editorMap';
import { NO_POINTS, hasChanges, initialEditorState, isSketching, otherLandRows, type EditorState } from '../editor/editorState';
import { landPieces } from '../editor/preview';

const square = (x: number): Polygon => ({
  type: 'Polygon',
  coordinates: [[[x, -38], [x + 0.01, -38], [x + 0.01, -37.99], [x, -37.99], [x, -38]]],
});
const multi = (x: number): MultiPolygon => ({ type: 'MultiPolygon', coordinates: [square(x).coordinates] });

const residual: Piece = { kind: 'shape', id: 'residual-1', origin: 'legacy-residual', geometry: square(8) };
const drawnPiece: Piece = { kind: 'shape', id: 'drawn-0123456789', origin: 'drawn', geometry: square(7) };
const line = [
  [145.004, -38.001],
  [145.004, -37.989],
];
const keep = [145.002, -37.995];

const start = () =>
  newDraft('edit', 'AOI 10 V2', {
    aoiId: 'aoi-1',
    variationId: 'var-1',
    basedOn: 6,
    pieces: [{ kind: 'property', pfi: '1' }, { kind: 'property', pfi: '2' }, residual],
  });

describe('draw extra land', () => {
  it('adds a drawn area as one undo step and undo takes it out again', () => {
    const d0 = start();
    const d1 = addPiece(d0, drawnPiece);
    expect(d1.pieces.at(-1)).toBe(drawnPiece);
    expect(d1.undo.at(-1)).toEqual({ added: ['drawn-0123456789'], removed: [] });
    const back = undo(d1);
    expect(back.pieces).toEqual(d0.pieces);
    expect(back.undo).toEqual(d0.undo);
  });

  it('makes ids the server accepts', () => {
    expect(newDrawnId()).toMatch(/^drawn-[0-9a-f]{10}$/);
    expect(newDrawnId(() => 0.999)).toBe('drawn-ffffffffff');
  });

  it('a drawn area is other land: listed, counted, and not a property click target', () => {
    const d = addPiece(start(), drawnPiece);
    expect(isOtherLand(drawnPiece)).toBe(true);
    expect(selectedPfis(d.pieces)).toEqual(['1', '2']);
    expect(otherLandRows(d.pieces).map((r) => r.label)).toEqual(['Unexplained old land 1', 'Drawn area 1']);
  });
});

describe('remove other land', () => {
  it('removes a residual area as one step; undo puts it back in its place', () => {
    const d0 = addPiece(start(), drawnPiece);
    const d1 = removePiece(d0, 'residual-1');
    expect(d1.pieces.some((p) => pieceKey(p) === 'residual-1')).toBe(false);
    const back = undo(d1);
    expect(back.pieces).toEqual(d0.pieces);
  });

  it('removing a key that is not there changes nothing', () => {
    const d0 = start();
    expect(removePiece(d0, 'nope')).toBe(d0);
  });
});

describe('split property', () => {
  it('replaces the whole property in place by its split; it still counts as that property', () => {
    const d0 = start();
    const d1 = splitPropertyIn(d0, '2', line, keep);
    const piece = d1.pieces[1]!;
    expect(isSplit(piece)).toBe(true);
    expect(piece).toEqual({ kind: 'split', pfi: '2', line, keep });
    expect(pieceKey(piece)).toBe(splitPieceKey('2', line, keep));
    expect(selectedPfis(d1.pieces)).toEqual(['1']); // tile highlight: whole properties only
    expect(neededPfis(d1.pieces)).toEqual(['1', '2']); // but its shape is still needed
    expect(isSelected(d1, '2')).toBe(true);
    expect(isWholeSelected(d1, '2')).toBe(false);
    expect(hasChanges({ ...initialEditorState(d1, null, layoutKeys(d0.pieces)) })).toBe(true);
  });

  it('undo brings the whole property back exactly where it was', () => {
    const d0 = start();
    const back = undo(splitPropertyIn(d0, '2', line, keep));
    expect(back.pieces).toEqual(d0.pieces);
    expect(back.undo).toEqual(d0.undo);
  });

  it('only a whole property in the layout can be split', () => {
    const d0 = start();
    expect(splitPropertyIn(d0, '99', line, keep)).toBe(d0);
  });

  it('clicking a split property removes it like any other; undo restores the split', () => {
    const d1 = splitPropertyIn(start(), '2', line, keep);
    const { draft: d2, added } = toggleProperty(d1, '2');
    expect(added).toBe(false);
    expect(d2.pieces.some((p) => p.kind === 'split')).toBe(false);
    expect(undo(d2).pieces).toEqual(d1.pieces);
  });

  it('a different cut of the same property is a different piece', () => {
    const a = splitPropertyIn(start(), '2', line, keep);
    const b = splitPropertyIn(start(), '2', line, [145.006, -37.995]);
    expect(sameLayout(layoutKeys(a.pieces), layoutKeys(b.pieces))).toBe(false);
  });

  it('survives a reload: the stored draft reads back with the split intact', () => {
    const d1 = splitPropertyIn(addPiece(start(), drawnPiece), '2', line, keep);
    const back = parseDraft(JSON.parse(JSON.stringify(d1)))!;
    expect(back.pieces).toEqual(d1.pieces);
    expect(undo(undo(back)).pieces).toEqual(start().pieces);
  });
});

describe('preview land and map drawing', () => {
  const shapes = new Map<string, Polygon | MultiPolygon>([
    ['1', square(1)],
    ['2', square(2)],
  ]);

  it('a split joins the preview once its kept side is known, as part of its property', () => {
    const d = splitPropertyIn(start(), '2', line, keep);
    const key = splitPieceKey('2', line, keep);
    expect(landPieces(d.pieces, shapes).map((p) => p.key)).toEqual(['1', 'residual-1']);
    const withKept = landPieces(d.pieces, shapes, { [key]: multi(2) });
    expect(withKept.find((p) => p.key === key)).toMatchObject({ propertyPfi: '2', whole: false });
  });

  const editorWith = (patch: Partial<EditorState>): EditorState => ({ ...initialEditorState(start(), null, []), ...patch });

  it('draws the kept side of a split with the selection', () => {
    const d = splitPropertyIn(start(), '2', line, keep);
    const key = splitPieceKey('2', line, keep);
    const fc = selectionCollection(editorWith({ draft: d, splitShapes: { [key]: multi(2) } }));
    expect(fc.features.find((f) => f.properties?.kind === 'split')?.properties).toMatchObject({ key, pfi: '2' });
  });

  it('draws the area being drawn with a rubber band to the mouse and a closing line', () => {
    const e = editorWith({ tool: 'draw', sketch: [[145, -38], [145.01, -38]] });
    expect(isSketching(e)).toBe(true);
    const kinds = sketchCollection(e, [145.01, -37.99]).features.map((f) => f.properties?.kind);
    expect(kinds).toEqual(['fill', 'line', 'band', 'first', 'vertex']);
    const band = sketchCollection(e, [145.01, -37.99]).features.find((f) => f.properties?.kind === 'band')!;
    expect((band.geometry as { coordinates: number[][] }).coordinates).toHaveLength(3); // last → mouse → first
    expect(sketchCollection(editorWith({ tool: 'select', sketch: NO_POINTS }), [145, -38]).features).toEqual([]);
  });

  it('a cut line has no fill and no closing band', () => {
    const e = editorWith({ tool: 'split', split: { stage: 'line', pfi: '2' }, sketch: [[145, -38]] });
    expect(sketchCollection(e, [145.01, -37.99]).features.map((f) => f.properties?.kind)).toEqual(['band', 'vertex']);
  });

  it('shows both sides of a cut in two colours, and the property being cut while the line is drawn', () => {
    const side = { geometry: multi(2), areaHa: 1, point: [145.002, -37.995] };
    const choose = editorWith({ tool: 'split', split: { stage: 'choose', pfi: '2', line, left: side, right: side, ms: 3 } });
    expect(splitCollection(choose, null).features.map((f) => f.properties?.side ?? f.properties?.kind)).toEqual(['left', 'right', 'cut']);
    const drawing = editorWith({ tool: 'split', split: { stage: 'line', pfi: '2' } });
    expect(splitCollection(drawing, square(2)).features.map((f) => f.properties?.kind)).toEqual(['target']);
  });

  it('highlights the hovered other-land row', () => {
    expect(hoverCollection(editorWith({ hoverKey: 'residual-1' })).features).toHaveLength(1);
    expect(hoverCollection(editorWith({ hoverKey: null })).features).toHaveLength(0);
  });

  it('shows the drawing and split layers only while those tools are in use', () => {
    const shown = (e: EditorState) => Object.fromEntries(editorEntries(e, undefined, [], undefined, 'http://x').map((x) => [x.id, x.shown]));
    expect(shown(editorWith({}))).toMatchObject({ 'edit-sketch': false, 'edit-split': false, 'edit-hover': false });
    expect(shown(editorWith({ tool: 'draw' }))).toMatchObject({ 'edit-sketch': true, 'edit-split': false });
    expect(shown(editorWith({ tool: 'split', split: { stage: 'pick' } }))).toMatchObject({ 'edit-sketch': true, 'edit-split': true });
  });
});

describe('splitting a part of a property (the yellow areas)', () => {
  const parts: Piece[] = [
    { kind: 'shape', id: 'parcels-7-a', origin: 'parcels', pfi: '7', parcelPfis: ['p1'], geometry: square(1) } as unknown as Piece,
    { kind: 'shape', id: 'legacy-1', origin: 'legacy-property', pfi: '7', geometry: square(1) } as Piece,
    { kind: 'split', pfi: '7', line: [[0, 0], [1, 1]], keep: [0, 1] } as unknown as Piece,
  ];
  it('replaces some parcels, an old copy or an earlier split by the side kept; undo brings it back; it can be cut again', () => {
    for (const part of parts) {
      const d = newDraft('edit', 'AOI', { aoiId: 'aoi-1', variationId: 'var-1', basedOn: 1, pieces: [drawnPiece, part] });
      const once = cutPartIn(d, '7', square(2));
      expect(once.pieces[0]).toBe(drawnPiece);
      expect(once.pieces[1]).toMatchObject({ kind: 'shape', origin: 'cut', pfi: '7', geometry: square(2) });
      expect(isCut(once.pieces[1]!)).toBe(true);
      const twice = cutPartIn(once, '7', square(3));
      expect(twice.pieces).toHaveLength(2);
      expect(undo(undo(twice)).pieces).toEqual([drawnPiece, part]);
      // A click on the property takes it out like any other land of it.
      expect(toggleProperty(twice, '7').draft.pieces).toEqual([drawnPiece]);
    }
  });
});
