// Dwellings in the browser (pure parts, section rethink): answers, exceptions, the check queue, counts, display
// rules, candidate cells, legend rows and keys.
import { describe, expect, it } from 'vitest';
import type { Candidate, DwellingRecord, EffectiveDwelling } from '@webgis/geometry/dwellings';
import { CandidateCache, cellsFor, requestBoxes, type Bbox } from '../dwellings/candidates';
import { circleCollection, dwellingLegend, pointCollection } from '../dwellings/dwellingMap';
import {
  addByHand,
  answer,
  computeEffective,
  countDwellings,
  describeDwelling,
  exceptionDistance,
  moveTo,
  readSetbacks,
  removeByHand,
  sameRecords,
  setException,
  setOwnDistance,
  setbackBasis,
  setNote,
  viewDisplay,
} from '../dwellings/dwellingState';
import { checkKey, isTyping } from '../dwellings/verifyInteraction';

// A 0.02° square boundary near Hamilton; candidates inside, nearby, and far away.
const square = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [142.0, -37.8],
      [142.02, -37.8],
      [142.02, -37.78],
      [142.0, -37.78],
      [142.0, -37.8],
    ],
  ],
};
const candidates: Candidate[] = [
  { id: 'C1', lon: 142.01, lat: -37.79, dwelling: 1 },
  { id: 'C2', lon: 142.03, lat: -37.79, dwelling: 0 }, // about 880 m east of the boundary
  { id: 'C3', lon: 142.2, lat: -37.79, dwelling: 1 }, // far away: not shown
];
const S = readSetbacks(undefined);
let n = 0;
const ids = (): string => `dw-test${++n}`;

function view(records: DwellingRecord[] = [], setbacks = S): { effective: EffectiveDwelling[]; byKey: Map<string, EffectiveDwelling> } {
  const effective = computeEffective(square, candidates, records, setbacks);
  return { effective, byKey: new Map(effective.map((d) => [d.key, d])) };
}

describe('effective dwellings in the AOI view', () => {
  it('labels inside and nearby, drops far candidates and says what can affect the site', () => {
    const { effective } = view();
    expect(effective.map((d) => [d.key, d.internal, d.radiusM, d.canAffect])).toEqual([
      ['C1', true, 1000, true],
      ['C2', false, 1500, true],
    ]);
    // with a 500 m nearby setback, C2 (880 m away) cannot affect the site
    expect(view([], { internalM: 1000, externalM: 500 }).effective[1]!.canAffect).toBe(false);
    expect(countDwellings(view([], { internalM: 1000, externalM: 500 }).effective)).toMatchObject({ inside: 1, nearby: 1, nearbyAffect: 0, notChecked: 2 });
  });
});

describe('answers', () => {
  it('H on an untouched building creates a house record at the building; S then changes the same record', () => {
    const { byKey } = view();
    const records = answer([], byKey, ['C1'], 'house', ids);
    expect(records).toEqual([{ id: 'dw-test1', candidateId: 'C1', lon: 142.01, lat: -37.79, class: 'house' }]);
    const again = answer(records, view(records).byKey, ['C1'], 'shed', ids);
    expect(again).toHaveLength(1);
    expect(again[0]!.class).toBe('shed');
  });

  it('nothing there has no circle and drops an exception; a shed keeps its own distance', () => {
    let records = setException([], view().byKey, 'C2', { use: 'own', m: 600, reason: 'agreement', note: '' }, ids);
    records = answer(records, view(records).byKey, ['C2'], 'shed', ids);
    expect(view(records).effective.find((x) => x.key === 'C2')!.radiusM).toBe(600);
    records = answer(records, view(records).byKey, ['C2'], 'nothing', ids);
    expect(records[0]!.exception).toBeUndefined();
    records = setNote(records, view(records).byKey, 'C2', '  Old slab ', ids);
    expect(records[0]!.note).toBe('Old slab');
    const d = view(records).effective.find((x) => x.key === 'C2')!;
    expect(d.radiusM).toBe(0);
    expect(describeDwelling(d, 'ari')).toBe('Nothing there, checked by ari');
    expect(countDwellings(view(records).effective)).toMatchObject({ notHouse: 1, nearby: 0 });
  });

  it('the setback box on the card: a number is the own distance at once, empty goes back to the default', () => {
    let records = setOwnDistance([], view().byKey, 'C2', 900, null, ids);
    expect(records[0]).toMatchObject({ class: 'house', exception: { use: 'own', m: 900, reason: 'other', note: '' } });
    let d = view(records).effective.find((x) => x.key === 'C2')!;
    expect(d.radiusM).toBe(900);
    expect(setbackBasis(d)).toBe('own distance');
    // a reason chosen earlier is kept when the number changes
    records = setException(records, view(records).byKey, 'C2', { ...records[0]!.exception!, reason: 'agreement' }, ids);
    records = setOwnDistance(records, view(records).byKey, 'C2', 750.4, records[0]!.exception!, ids);
    expect(records[0]!.exception).toEqual({ use: 'own', m: 750, reason: 'agreement', note: '' });
    records = setOwnDistance(records, view(records).byKey, 'C2', null, records[0]!.exception!, ids);
    d = view(records).effective.find((x) => x.key === 'C2')!;
    expect(records[0]!.exception).toBeUndefined();
    expect([d.radiusM, setbackBasis(d)]).toEqual([1500, 'nearby default']);
    // a shed: none by default, its own distance when typed
    records = answer(records, view(records).byKey, ['C2'], 'shed', ids);
    d = view(records).effective.find((x) => x.key === 'C2')!;
    expect([d.radiusM, setbackBasis(d)]).toEqual([0, 'none by default']);
    records = setOwnDistance(records, view(records).byKey, 'C2', 200, null, ids);
    expect(view(records).effective.find((x) => x.key === 'C2')).toMatchObject({ class: 'shed', radiusM: 200 });
  });

  it('an exception makes a checked house with the inside, nearby or own distance; null goes back to the default', () => {
    let records = setException([], view().byKey, 'C2', { use: 'inside', reason: 'involved', note: '' }, ids);
    expect(records[0]).toMatchObject({ class: 'house', exception: { use: 'inside' } });
    expect(view(records).effective.find((d) => d.key === 'C2')!.radiusM).toBe(1000);
    records = setException(records, view(records).byKey, 'C2', { use: 'own', m: 650, reason: 'agreement', note: 'Signed' }, ids);
    expect(view(records).effective.find((d) => d.key === 'C2')!.radiusM).toBe(650);
    expect(exceptionDistance(records[0]!.exception!, S)).toBe('650 m (own distance)');
    records = setException(records, view(records).byKey, 'C2', null, ids);
    expect(records[0]).toEqual({ id: records[0]!.id, candidateId: 'C2', lon: 142.03, lat: -37.79, class: 'house' });
    expect(view(records).effective.find((d) => d.key === 'C2')!.radiusM).toBe(1500);
  });

  it('dragging moves the record (answer kept) and can change inside to nearby', () => {
    let records = answer([], view().byKey, ['C1'], 'house', ids);
    records = moveTo(records, view(records).byKey, 'C1', 142.025, -37.79, ids);
    expect(view(records).effective.find((x) => x.key === 'C1')).toMatchObject({ class: 'house', internal: false, radiusM: 1500 });
  });

  it('moving one not checked yet makes it a checked house; a shed stays a shed', () => {
    const moved = moveTo([], view().byKey, 'C1', 142.0051, -37.7849, ids);
    expect(moved[0]).toMatchObject({ candidateId: 'C1', class: 'house', lon: 142.0051 });
    const shed = answer([], view().byKey, ['C1'], 'shed', ids);
    expect(moveTo(shed, view(shed).byKey, 'C1', 142.0051, -37.7849, ids)[0]).toMatchObject({ class: 'shed', lon: 142.0051 });
  });

  it('double-click adds a checked house; a hand-added point can be removed', () => {
    const { records, key } = addByHand([], 142.005, -37.785, 'dw-hand1');
    expect(view(records).effective.find((x) => x.key === key)).toMatchObject({ class: 'house', internal: true, candidate: null });
    expect(removeByHand(records, key)).toEqual([]);
    const fromCandidate = answer([], view().byKey, ['C1'], 'house', ids);
    expect(removeByHand(fromCandidate, 'C1')).toHaveLength(1); // a building from the index is answered, not removed
  });

  it('sameRecords ignores who/when, order and key order of the exception', () => {
    const a = setException(answer([], view().byKey, ['C1'], 'house', ids), view().byKey, 'C2', { use: 'own', m: 5, reason: 'other', note: '' }, ids);
    const b = [...a].reverse().map((r) => ({ ...r, by: 'x', at: 'y', ...(r.exception ? { exception: { note: '', reason: 'other' as const, m: 5, use: 'own' as const } } : {}) }));
    expect(sameRecords(a, b)).toBe(true);
    expect(sameRecords(a, [{ ...a[0]!, class: 'shed' }, a[1]!])).toBe(false);
  });
});



describe('what the AOI map shows (sections and legend switches)', () => {
  it('Layout shows points only; Dwellings shows points and circles; hidden rows pass through', () => {
    expect(viewDisplay(['layout'], [])).toEqual({ points: true, circles: false, hidden: [] });
    expect(viewDisplay(['dwellings'], ['nearby'])).toEqual({ points: true, circles: true, hidden: ['nearby'] });
    expect(viewDisplay([], [])).toEqual({ points: false, circles: false, hidden: [] });
  });
});

describe('map data and legend', () => {
  it('points carry their legend row, selection and current ring; circles only above 0 m', () => {
    const records = answer([], view().byKey, ['C1'], 'other', ids);
    const { effective } = view(records);
    expect(pointCollection(effective, ['C2'], 'C1').features.map((f) => f.properties)).toEqual([
      { key: 'C1', row: 'other-buildings', sel: false, cur: true },
      { key: 'C2', row: 'nearby', sel: true, cur: false },
    ]);
    const circles = circleCollection(effective);
    expect(circles.features.map((f) => f.properties!.key)).toEqual(['C2']);
    expect((circles.features[0]!.geometry as { coordinates: number[][][] }).coordinates[0]!.length).toBeGreaterThan(64);
  });

  it('checked rows appear only once something is checked; each row but the boundary has a switch', () => {
    const before = dwellingLegend(view().effective, { points: true, circles: true, hidden: [] }, '#123456');
    expect(before.map((r) => r.key)).toEqual(['boundary', 'inside', 'nearby', 'circles-inside', 'circles-nearby']);
    expect(before.map((r) => r.switchable)).toEqual([false, true, true, true, true]);
    expect(before[0]!.swatch).toBe('square');
    const records = answer([], view().byKey, ['C2'], 'house', ids);
    const after = dwellingLegend(view(records).effective, { points: true, circles: true, hidden: ['nearby-checked'] }, null);
    expect(after.map((r) => [r.key, r.hidden])).toEqual([
      ['inside', false],
      ['nearby-checked', true],
      ['circles-inside', false],
      ['circles-nearby', false],
    ]);
  });
});

describe('candidate cells', () => {
  it('splits a box into 0.1° cells and requests at most 1° at a time', () => {
    expect(cellsFor([142.01, -37.81, 142.12, -37.79])).toHaveLength(4);
    const boxes = requestBoxes(cellsFor([141.05, -38.05, 142.55, -37.0]));
    for (const b of boxes) {
      expect(b[2] - b[0]).toBeLessThanOrEqual(1);
      expect(b[3] - b[1]).toBeLessThanOrEqual(1);
    }
  });

  it('fetches each cell once and returns what was loaded', async () => {
    const asked: Bbox[] = [];
    const cache = new CandidateCache(async (box) => {
      asked.push(box);
      return { version: 'v1', candidates: candidates.filter((c) => c.lon >= box[0] && c.lon <= box[2] && c.lat >= box[1] && c.lat <= box[3]) };
    });
    const first = await cache.get([142.0, -37.8, 142.03, -37.78]);
    expect(first.map((c) => c.id).sort()).toEqual(['C1', 'C2']);
    const calls = asked.length;
    await cache.get([142.0, -37.8, 142.03, -37.78]);
    expect(asked.length).toBe(calls);
    expect(cache.version).toBe('v1');
  });
});

describe('check mode keys', () => {
  it('maps the left-hand row A S D F, Delete, Escape and Ctrl+Z', () => {
    expect(['a', 'S', 'D', 'f', 'Delete', 'Escape', 'Enter', 'h', 'n', 'o', ' '].map((key) => checkKey({ key }))).toEqual(['house', 'shed', 'nothing', 'other', 'remove', 'leave', 'leave', null, null, null, null]);
    expect(checkKey({ key: 'z', ctrlKey: true })).toBe('undo');
    // Ctrl / Alt / Meta with a letter stay the browser's (Ctrl+A, Ctrl+S, Ctrl+D, Ctrl+F).
    expect(['a', 's', 'd', 'f'].map((key) => checkKey({ key, ctrlKey: true }))).toEqual([null, null, null, null]);
    expect(checkKey({ key: 'a', altKey: true })).toBe(null);
    expect(checkKey({ key: 'a', metaKey: true })).toBe(null);
  });
  it('never fires while typing in a text box', () => {
    expect(isTyping({ tagName: 'INPUT', isContentEditable: false } as unknown as EventTarget)).toBe(true);
    expect(isTyping({ tagName: 'TEXTAREA', isContentEditable: false } as unknown as EventTarget)).toBe(true);
    expect(isTyping({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isTyping({ tagName: 'CANVAS', isContentEditable: false } as unknown as EventTarget)).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});
