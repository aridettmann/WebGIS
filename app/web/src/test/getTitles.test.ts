// Get titles as a map picker (owner, 26 Nov 2026): what each property shows, the totals line, the quick choices and
// the Terrain instructions. Dummy properties only.
import { describe, expect, it } from 'vitest';
import { PICK_COLOURS, geometryBox, neededParcels, pickList, pickStatus, pickTotals, quickPick, type PickRow } from '../landowners/getTitlesPick';
import { terrainSteps } from '../landowners/TerrainSteps';

const row = (pfi: string, areaHa: number, spis: string[], titleStatus: PickRow['owners']['titleStatus'] = 'none', titled: string[] = []): PickRow => ({
  pfi,
  areaHa,
  parcels: spis.map((spi) => ({ spi })),
  owners: { titleStatus, titledParcels: titled },
});

const rows: PickRow[] = [
  row('A', 10, ['1\\PS100001']),
  row('B', 300, ['1\\LP200001', '2\\LP200001', '3\\LP200001']),
  row('C', 50, ['1\\TP300001', '2\\TP300001'], 'partial', ['1\\TP300001']),
  row('D', 900, ['5\\PS400001'], 'full', ['5\\PS400001']),
];

describe('Get titles picker', () => {
  it('offers properties without a full set of titles, biggest first', () => {
    expect(pickList(rows).map((p) => p.pfi)).toEqual(['B', 'C', 'A']);
  });

  it('counts only the parcels still without a title', () => {
    expect(rows.map(neededParcels)).toEqual([1, 3, 1, 0]);
  });

  it('shows ticked, not ticked and titles held apart', () => {
    const ticked = new Set(['A', 'D']);
    expect(rows.map((p) => pickStatus(p, ticked))).toEqual(['ticked', 'unticked', 'unticked', 'held']);
    expect(PICK_COLOURS.unticked.color).not.toBe(PICK_COLOURS.ticked.color);
    expect(PICK_COLOURS.held.color).not.toBe(PICK_COLOURS.ticked.color);
  });

  it('says "x of y properties, z parcels chosen"', () => {
    expect(pickTotals(rows, new Set(['B', 'C']))).toEqual({ chosen: 2, offered: 3, parcels: 4 });
    expect(pickTotals(rows, new Set())).toEqual({ chosen: 0, offered: 3, parcels: 0 });
  });

  it('quick choices: all, none, one-parcel only, biggest 10', () => {
    expect(quickPick(rows, 'all')).toEqual(['B', 'C', 'A']);
    expect(quickPick(rows, 'none')).toEqual([]);
    expect(quickPick(rows, 'single')).toEqual(['C', 'A']);
    const many = Array.from({ length: 14 }, (_, i) => row(`P${i}`, i, ['1\\PS1']));
    expect(quickPick(many, 'biggest10')).toEqual(['P13', 'P12', 'P11', 'P10', 'P9', 'P8', 'P7', 'P6', 'P5', 'P4']);
  });

  it('frames a property by its box', () => {
    expect(geometryBox({ type: 'MultiPolygon', coordinates: [[[[144, -38], [144.2, -38], [144.2, -37.9], [144, -38]]]] })).toEqual([144, -38, 144.2, -37.9]);
    expect(geometryBox(null)).toBeNull();
  });
});

describe('Terrain instructions', () => {
  const steps = terrainSteps(52);
  it('are numbered plain steps from download to Step 2, with the unconfirmed names marked', () => {
    expect(steps.length).toBeGreaterThanOrEqual(8);
    expect(steps[0]).toContain('Download the order list for Terrain');
    expect(steps.some((s) => s.includes('sign in yourself'))).toBe(true);
    expect(steps.some((s) => s.includes('the 52 rows made here'))).toBe(true);
    expect(steps.some((s) => s.includes('Step 2'))).toBe(true);
    expect(steps.some((s) => s.includes('References not included.csv'))).toBe(true);
    expect(steps.some((s) => s.includes('plan list'))).toBe(true);
    expect(steps.filter((s) => s.includes('(check the exact name in Terrain)')).length).toBeGreaterThan(0);
  });
  it('show no prices (none are recorded in the app)', () => {
    expect(steps.join(' ')).not.toMatch(/\$\s?\d/);
  });
});
