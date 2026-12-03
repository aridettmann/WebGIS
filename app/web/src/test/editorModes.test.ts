// Layout editor (owner, 23 Nov 2026): Select by Property | Parcel, parcel pieces added and removed one click at a
// time (all parcels = the whole property, none = gone, one undo step each), size colouring, the forestry and parcel
// layers following their ticks, and the reference shapes starting off.
import { describe, expect, it } from 'vitest';
import type { Piece } from '../aoi/types';
import { isParcels, newDraft, toggleParcel, undo, type ParcelsPiece } from '../editor/draft';
import { editorEntries, parcelFilter, selectedParcelIds } from '../editor/editorMap';
import { initialEditorState } from '../editor/editorState';
import { EDITOR_START_LAYERS, editorLayersOf, editorLayersOn, emptyView, setEditorLayer } from '../state/view';
import { sectionShown } from '../sections/sectionLayers';
import type { SyncEntry } from '../map/layerSync';
import { layer } from './fixtures';

const square = (x: number): ParcelsPiece['geometry'] => ({ type: 'MultiPolygon', coordinates: [[[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]]] });
const join = (chosen: string[]): ParcelsPiece['geometry'] => square(chosen.length);
const draft = (pieces: Piece[] = []) => newDraft('edit', 'AOI', { aoiId: 'aoi-1', variationId: 'var-1', basedOn: 1, pieces });
const ALL = ['p1', 'p2', 'p3'];

describe('parcel mode', () => {
  it('adds a parcel of a property that is not in the layout, then another, then takes one out', () => {
    let d = toggleParcel(draft(), '100', ALL, 'p1', join)!;
    expect(d.pieces).toHaveLength(1);
    expect(isParcels(d.pieces[0]!) && d.pieces[0].parcelPfis).toEqual(['p1']);
    d = toggleParcel(d, '100', ALL, 'p2', join)!;
    expect(isParcels(d.pieces[0]!) && d.pieces[0].parcelPfis).toEqual(['p1', 'p2']);
    d = toggleParcel(d, '100', ALL, 'p1', join)!;
    expect(isParcels(d.pieces[0]!) && d.pieces[0].parcelPfis).toEqual(['p2']);
    expect(selectedParcelIds(d.pieces)).toEqual(['p2']);
    // Each click is one undo step.
    const back = undo(d).pieces[0]!;
    expect(isParcels(back) && back.parcelPfis).toEqual(['p1', 'p2']);
  });

  it('every parcel ticked is the whole property; the last one taken out removes it', () => {
    let d = toggleParcel(draft(), '100', ALL, 'p1', join)!;
    d = toggleParcel(d, '100', ALL, 'p2', join)!;
    d = toggleParcel(d, '100', ALL, 'p3', join)!;
    expect(d.pieces).toEqual([{ kind: 'property', pfi: '100' }]);
    // A parcel clicked on a whole property leaves the others.
    d = toggleParcel(d, '100', ALL, 'p3', join)!;
    expect(isParcels(d.pieces[0]!) && d.pieces[0].parcelPfis).toEqual(['p1', 'p2']);
    d = toggleParcel(toggleParcel(d, '100', ALL, 'p1', join)!, '100', ALL, 'p2', join)!;
    expect(d.pieces).toEqual([]);
  });

  it('refuses parcels that cannot be joined into one shape', () => {
    expect(toggleParcel(draft(), '100', ALL, 'p1', () => null)).toBeNull();
  });
});

describe('editor map options', () => {
  const properties = layer({ id: 'properties', minzoom: 5, style: { color: '#fc8868', categories: { field: 'area_band', values: [{ value: 0, label: '10–16 ha', color: '#fff5f0' }] } } });
  const parcels = layer({ id: 'parcels', minzoom: 11 });
  const forestry = { id: 'hvp-forestry', shown: true, specs: [{ id: 'hvp::fill', type: 'fill', source: 'x' }, { id: 'hvp::line', type: 'line', source: 'x' }] } as SyncEntry;
  type Spec = { id: string; layout: { visibility: string }; paint: Record<string, unknown>; filter?: unknown };
  const specs = (editor: ReturnType<typeof initialEditorState>, id: string): Spec[] =>
    editorEntries(editor, properties, [], '#dfb63a', 'http://x', { parcels, added: [forestry] })
      .filter((e) => e.id === id || e.id.startsWith(`${id}::`))
      .flatMap((e) => e.specs) as unknown as Spec[];

  it('starts in Property mode, colour by size and the reference shapes off', () => {
    const e = initialEditorState(draft(), null, []);
    expect([e.selectBy, e.colourBySize, e.showBuffers, e.showInternal, e.showExternal]).toEqual(['property', false, false, false, false]);
    expect(specs(e, 'edit:parcel-tiles').every((s) => s.layout.visibility === 'none')).toBe(true);
  });

  it('Parcel mode shows the parcel outlines and fills the parcels in the layout', () => {
    const e = { ...initialEditorState(draft(), null, []), selectBy: 'parcel' as const };
    const parcelSpecs = specs(e, 'edit:parcel-tiles');
    expect(parcelSpecs.filter((s) => !s.id.endsWith('::hover')).every((s) => s.layout.visibility === 'visible')).toBe(true);
    expect(parcelSpecs.find((s) => s.id === 'edit:parcel-tiles::chosen')!.filter).toEqual(parcelFilter([]));
    // The property hover is for Property mode only.
    expect(specs(e, 'edit:properties').find((s) => s.id === 'edit:properties::hover')!.layout.visibility).toBe('none');
  });

  it('draws HVP above every property colour, and the parcel and property lines above HVP', () => {
    const e = { ...initialEditorState(draft(), null, []), selectBy: 'parcel' as const, colourBySize: true };
    const all = editorEntries(e, properties, [], '#dfb63a', 'http://x', { parcels, added: [forestry] });
    // Top first; within an entry the last spec is on top.
    const order = all.flatMap((x) => [...x.specs].reverse().map((s) => s.id));
    const at = (id: string): number => {
      expect(order).toContain(id);
      return order.indexOf(id);
    };
    const hvp = [at('hvp::line'), at('hvp::fill')];
    for (const line of ['edit:parcel-tiles::hover', 'edit:parcel-tiles::line', 'edit:parcel-tiles::casing', 'edit:properties::line', 'edit:selected::line', 'edit-selection::boundary'])
      expect(at(line)).toBeLessThan(Math.min(...hvp));
    for (const colour of ['edit:properties::fill', 'edit:selected::fill', 'edit:parcel-tiles::chosen', 'edit-selection::shapes'])
      expect(at(colour)).toBeGreaterThan(Math.max(...hvp));
    // Nothing is lost or drawn twice.
    expect(new Set(order).size).toBe(order.length);
  });

  it('keeps a list of added layers per AOI: HVP only on the AOI named to start with, then as the person leaves it', () => {
    const G = 'aoi-example-hvp'; // invented id
    EDITOR_START_LAYERS[G] = { 'hvp-forestry': true };
    let v = emptyView();
    expect([editorLayersOn(v, G), editorLayersOn(v, 'aoi-other'), editorLayersOn(v, null)]).toEqual([['hvp-forestry'], [], []]);
    v = setEditorLayer(setEditorLayer(v, G, 'planning-zones', true), G, 'hvp-forestry', false);
    expect(editorLayersOf(v, G)).toEqual({ 'hvp-forestry': false, 'planning-zones': true });
    expect([...sectionShown(['planning'], true, {}, editorLayersOn(v, G)).keys()]).toEqual(['planning-zones']);
    v = setEditorLayer(v, G, 'hvp-forestry', null);
    expect([editorLayersOn(v, G), editorLayersOn(v, 'aoi-other')]).toEqual([['planning-zones'], []]);
  });

  it('colours properties by size band at 35 % only when ticked', () => {
    const e = initialEditorState(draft(), null, []);
    const fill = (x: typeof e): Spec => specs(x, 'edit:properties').find((s) => s.id === 'edit:properties::fill')!;
    expect(fill({ ...e, colourBySize: true }).paint['fill-opacity']).toBe(0.35);
    expect(fill({ ...e, colourBySize: true }).paint['fill-color']).toEqual(['match', ['get', 'area_band'], 0, '#fff5f0', '#fc8868']);
    expect(fill(e).paint['fill-opacity']).toBe(0.04);
  });
});
