// Queensland follow-up (owner, 7 Dec 2026): reserves cannot be chosen for AOIs (greyed in the editor, a click says
// why, an About line), the AOI summary line shows landowners only where the Landowners section exists, and the
// rules note says Victorian values are used for Queensland for now. Victoria is unchanged.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { FactsLine } from '../aoi/AoiView';
import { newDraft } from '../editor/draft';
import { editorActions } from '../editor/editorActions';
import { EDIT_RESERVES_FILL, RESERVE_FILTER, editorEntries } from '../editor/editorMap';
import { ReservesNote } from '../editor/EditorPanel';
import { initialEditorState } from '../editor/editorState';
import { RESERVE_ABOUT, RESERVE_REFUSED, isReserveFlag, mayAdd } from '../editor/reserves';
import { DEFAULT_STATE, setCurrentState, stateById } from '../state/states';
import { useStore } from '../state/store';
import { layer } from './fixtures';

afterEach(() => {
  setCurrentState(DEFAULT_STATE);
  useStore.setState({ editor: null });
});

describe('Queensland reserves are not AOI land', () => {
  it('knows a reserve by its flag; freehold, lease, state land and protected land stay selectable', () => {
    expect(isReserveFlag('reserve')).toBe(true);
    for (const flag of ['', 'lease', 'state-land', 'protected', 'other', undefined, null]) expect(isReserveFlag(flag)).toBe(false);
    expect(mayAdd('reserve', false)).toBe(false);
    expect(mayAdd('lease', false)).toBe(true);
    expect(mayAdd(undefined, false)).toBe(true); // Victoria: no flag at all
    // A reserve already in an older layout can still be clicked to take it out.
    expect(mayAdd('reserve', true)).toBe(true);
  });

  it('a click on a reserve leaves the layout as it was and says why', () => {
    const draft = newDraft('create', 'Qld test');
    useStore.setState({ editor: initialEditorState(draft, null, []) });
    editorActions.clickProperty('4R55', 'reserve');
    const editor = useStore.getState().editor!;
    expect(editor.draft.pieces).toEqual([]);
    expect(editor.message).toBe(RESERVE_REFUSED);
  });

  it('"Use part of a property" will not pick a reserve', async () => {
    const draft = newDraft('create', 'Qld test');
    useStore.setState({ editor: { ...initialEditorState(draft, null, []), tool: 'parcels', parcels: { stage: 'pick' } } });
    await editorActions.pickParcelsProperty('4R55', 'reserve');
    const editor = useStore.getState().editor!;
    expect(editor.parcels).toEqual({ stage: 'pick' });
    expect(editor.toolMessage).toBe(RESERVE_REFUSED);
  });

  it('greys reserves in the editor map from the tiles flag', () => {
    const properties = layer({ id: 'properties', minzoom: 5 });
    const draft = newDraft('create', 'Qld test');
    const specs = editorEntries(initialEditorState(draft, null, []), properties, [], undefined, 'http://x').flatMap((e) => e.specs);
    const fill = specs.find((s) => s.id === EDIT_RESERVES_FILL) as { filter?: unknown; layout?: { visibility?: string } } | undefined;
    expect(fill?.filter).toEqual(RESERVE_FILTER);
    expect(fill?.layout?.visibility).toBe('visible');
    expect(specs.find((s) => s.id === `${EDIT_RESERVES_FILL}-line`)).toBeDefined();
  });

  it('explains what a Queensland reserve is in the editor, only where reserves are not selectable', () => {
    expect(renderToStaticMarkup(createElement(ReservesNote, { state: stateById('vic')! }))).toBe('');
    const html = renderToStaticMarkup(createElement(ReservesNote, { state: stateById('qld')! }));
    expect(html).toContain('cannot be part of an AOI');
    expect(html).toContain(RESERVE_ABOUT.replace(/'/g, '&#x27;'));
    expect(RESERVE_ABOUT).toMatch(/community purpose.*trustee.*council.*recreation, stock routes, water or cemeteries/);
  });
});

describe('AOI summary line per state', () => {
  const derived = { propertyCount: 3, hasOtherLand: false, areaHa: 1234 };
  const counts = { ownersKnown: 0, unknownProperties: 3 };

  it('shows the landowner count in Victoria', () => {
    const html = renderToStaticMarkup(createElement(FactsLine, { derived, counts, state: stateById('vic')! }));
    expect(html).toContain('3 properties');
    expect(html).toContain('Landowners: 0 (+3 unknown)');
  });

  it('leaves it out in Queensland, which has no Landowners section', () => {
    const html = renderToStaticMarkup(createElement(FactsLine, { derived, counts, state: stateById('qld')! }));
    expect(html).toContain('3 properties');
    expect(html).not.toContain('Landowners');
  });
});
