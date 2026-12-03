// Per-dwelling changes and merging them (two people checking the same AOI, 3 Dec 2026).
import { describe, expect, it } from 'vitest';
import { applyDwellingDelta, dwellingDelta, emptyDelta, type DwellingRecord } from '../src/dwellings';

const r = (id: string, candidateId: string | null, cls: DwellingRecord['class'], extra: Partial<DwellingRecord> = {}): DwellingRecord => ({ id, candidateId, lon: 142, lat: -38, class: cls, ...extra });

describe('dwellingDelta', () => {
  it('lists new and changed dwellings and the ones taken away, ignoring who and when', () => {
    const before = [r('a', 'C1', 'house', { by: 'x', at: '1' }), r('b', 'C2', 'unverified'), r('h', null, 'house')];
    const after = [r('a', 'C1', 'house', { by: 'y', at: '2' }), r('b', 'C2', 'shed'), r('n', 'C3', 'nothing')];
    const d = dwellingDelta(before, after);
    expect(d.changed.map((x) => x.id)).toEqual(['b', 'n']);
    expect(d.removed.map((x) => x.id)).toEqual(['h']);
    expect(emptyDelta(dwellingDelta(before, before))).toBe(true);
  });
});

describe('applyDwellingDelta', () => {
  it('replaces the record of the same candidate (whatever its id), keeps the rest and their order', () => {
    const saved = [r('x', 'C1', 'unverified'), r('y', 'C2', 'house', { by: 'other', at: 't' })];
    const out = applyDwellingDelta(saved, { changed: [r('mine', 'C1', 'shed'), r('h', null, 'house')], removed: [] });
    expect(out.map((x) => [x.id, x.class])).toEqual([
      ['mine', 'shed'],
      ['y', 'house'],
      ['h', 'house'],
    ]);
    expect(out[1]).toBe(saved[1]);
  });

  it('removes only a dwelling nobody changed since', () => {
    const hand = r('h', null, 'house');
    expect(applyDwellingDelta([hand], { changed: [], removed: [hand] })).toEqual([]);
    const changedMeanwhile = { ...hand, note: 'Occupied' };
    expect(applyDwellingDelta([changedMeanwhile], { changed: [], removed: [hand] })).toEqual([changedMeanwhile]);
  });
});
