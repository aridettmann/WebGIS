// Next steps: the stored checklist and the "Still open in this AOI" lines.
import { describe, expect, it } from 'vitest';
import { normaliseNextSteps, normaliseNotes, openItems } from '../src/nextsteps.ts';

describe('next steps', () => {
  it('keeps valid steps only, in order', () => {
    expect(normaliseNextSteps([{ id: 'ns-aaaa', text: '  Visit  ', done: true }, { id: 'ns-aaaa', text: 'dup' }, { id: 'bad', text: 'x' }, { id: 'ns-bbbb', text: '' }, null])).toEqual([{ id: 'ns-aaaa', text: 'Visit', detail: '', done: true }]);
    expect(normaliseNotes(3)).toBe('');
  });
  it('lists only what is still open, in plain words', () => {
    expect(openItems({ housesUnchecked: 113, wetlandsUnchecked: 0, turbineProblems: 1, titlesToGet: 9, ownerUnknown: 1, windDefault: true, noTurbinesButLand: false }).map((i) => [i.text, i.section])).toEqual([
      ['113 houses not checked yet', 'dwellings'],
      ['Wind direction is still the default', 'wind'],
      ['1 turbine problem', 'turbines'],
      ['9 titles to get', 'landowners'],
      ['1 property with the owner unknown', 'landowners'],
    ]);
    expect(openItems({})).toEqual([]);
  });
});
