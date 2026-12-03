// The AOI's one undo: the most recent change is taken back whatever section made it; a section that dropped its
// steps (a refused save) is skipped; Ctrl+Z only (not Shift, not Alt).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearUndo, isRedoKey, isUndoKey, nextRedo, nextUndo, noteChange, redoLast, registerUndo, undoLast } from '../state/undo';
import { slideActions, useSlides, type Slide } from '../slides/slides';
import { landownerActions, useLandowners, type ResearchRecord } from '../landowners/landownerActions';

const stacks: Record<string, string[]> = { a: [], b: [] };
const done: string[] = [];
// Each test source holds a value; a change pushes the old value; undo puts it back; redo re-applies a captured value.
const value: Record<string, string> = { a: '', b: '' };
for (const name of ['a', 'b'])
  registerUndo(`t-${name}`, {
    count: () => stacks[name]!.length,
    undo: () => {
      done.push(`${name}:${value[name]}`);
      value[name] = stacks[name]!.pop()!;
    },
    capture: () => value[name],
    restore: (v) => {
      stacks[name]!.push(value[name]!);
      value[name] = v as string;
      noteChange(`t-${name}`, 'ignored: redo keeps its words');
    },
  });
const change = (name: 'a' | 'b', what: string): void => {
  stacks[name]!.push(value[name]!);
  value[name] = what;
  noteChange(`t-${name}`, `${name.toUpperCase()}: ${what}`);
};

beforeEach(() => {
  clearUndo();
  stacks.a = [];
  stacks.b = [];
  value.a = '';
  value.b = '';
  done.length = 0;
});

describe('one undo for the open AOI', () => {
  it('takes back the most recent change, across sections, in order', () => {
    change('a', '1');
    change('b', '2');
    change('a', '3');
    expect(nextUndo()).toBe('A: 3');
    expect(undoLast()).toBe(true);
    expect(nextUndo()).toBe('B: 2');
    undoLast();
    undoLast();
    expect(done).toEqual(['a:3', 'b:2', 'a:1']);
    expect(nextUndo()).toBeNull();
    expect(undoLast()).toBe(false);
  });

  it('skips a section that has dropped its steps', () => {
    change('a', '1');
    change('b', '2');
    stacks.b = []; // e.g. its save was refused and it reloaded what is saved
    expect(nextUndo()).toBe('A: 1');
  });

  it('answers Ctrl+Z / Cmd+Z only', () => {
    expect(isUndoKey({ key: 'z', ctrlKey: true })).toBe(true);
    expect(isUndoKey({ key: 'Z', metaKey: true })).toBe(true);
    expect(isUndoKey({ key: 'z', ctrlKey: true, shiftKey: true })).toBe(false);
    expect(isUndoKey({ key: 'z', ctrlKey: true, altKey: true })).toBe(false);
    expect(isUndoKey({ key: 'z' })).toBe(false);
  });

  it('redo puts back what undo took, in order, with the same words; a new change clears it', () => {
    change('a', '1');
    change('b', '2');
    undoLast();
    undoLast();
    expect(value).toEqual({ a: '', b: '' });
    expect(nextRedo()).toBe('A: 1');
    redoLast();
    expect(value.a).toBe('1');
    expect(nextUndo()).toBe('A: 1');
    expect(nextRedo()).toBe('B: 2');
    redoLast();
    expect(value.b).toBe('2');
    expect(nextRedo()).toBeNull();
    undoLast();
    expect(nextRedo()).toBe('B: 2');
    change('a', '3');
    expect(nextRedo()).toBeNull();
    expect(redoLast()).toBe(false);
  });

  it('a step the section refuses drops that section only; the others keep their order', () => {
    registerUndo('t-stuck', { count: () => 1, undo: () => undefined });
    change('a', '1');
    noteChange('t-stuck', 'Stuck');
    change('b', '2');
    undoLast();
    expect(nextUndo()).toBe('Stuck');
    undoLast(); // refused: the stuck source keeps its count
    expect(nextUndo()).toBe('A: 1');
    registerUndo('t-stuck', { count: () => 0, undo: () => undefined });
  });

  it('answers Ctrl+Shift+Z and Ctrl+Y for redo', () => {
    expect(isRedoKey({ key: 'Z', ctrlKey: true, shiftKey: true })).toBe(true);
    expect(isRedoKey({ key: 'y', ctrlKey: true })).toBe(true);
    expect(isRedoKey({ key: 'z', metaKey: true, shiftKey: true })).toBe(true);
    expect(isRedoKey({ key: 'z', ctrlKey: true })).toBe(false);
    expect(isRedoKey({ key: 'y' })).toBe(false);
  });
});

describe('widened undo: slides and landowner research', () => {
  beforeAll(() => {
    vi.useFakeTimers();
  });
  afterAll(() => {
    vi.useRealTimers();
  });
  const slide = (id: string, title: string): Slide => ({ id, title, caption: '', on: true, camera: null, view: {}, sections: [], focus: null, image: null, createdAt: '2026-11-22T00:00:00Z' });

  it('slide moves and the deck title are steps; typing in one box is one step; redo works', () => {
    useSlides.setState({ key: 'k1', aoiId: 'aoi-x', variationId: 'v1', deck: { revision: 1, title: '', slides: [slide('s1', 'One'), slide('s2', 'Two')] } });
    slideActions.move('s1', 1);
    slideActions.setTitle('D');
    slideActions.setTitle('De');
    slideActions.setTitle('Deck');
    expect(nextUndo()).toBe('Slides: the presentation title');
    undoLast();
    expect(useSlides.getState().deck!.title).toBe('');
    expect(nextUndo()).toBe('Slides: moved a slide');
    undoLast();
    expect(useSlides.getState().deck!.slides.map((x) => x.id)).toEqual(['s1', 's2']);
    redoLast();
    expect(useSlides.getState().deck!.slides.map((x) => x.id)).toEqual(['s2', 's1']);
    redoLast();
    expect(useSlides.getState().deck!.title).toBe('Deck');
  });

  it('research notes and contacts edits are steps for the open record', () => {
    const record = { key: 'owner-x', revision: 1, owners: [], pfis: [], notes: '', reportedOwner: '', status: 'new', links: [], contacts: [], files: [] } as unknown as ResearchRecord;
    useLandowners.setState({ research: { record, saving: false, dirty: false, message: null } });
    landownerActions.editResearch({ notes: 'Called' });
    landownerActions.editResearch({ notes: 'Called twice' });
    expect(nextUndo()).toBe('Landowners: notes');
    undoLast();
    expect(useLandowners.getState().research!.record.notes).toBe('');
    redoLast();
    expect(useLandowners.getState().research!.record.notes).toBe('Called twice');
    useLandowners.setState({ research: null });
  });
});
