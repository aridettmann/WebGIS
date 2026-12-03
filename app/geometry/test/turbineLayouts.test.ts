// Named turbine layouts (owner, 30 Nov 2026: "Saved layouts to switch"): reading old and new version files, the
// stored form, and new / switch / rename / delete.
import { describe, expect, it } from 'vitest';
import { DEFAULT_TURBINE, type StoredTurbine, type TurbineModel } from '../src/turbines.ts';
import {
  FIRST_LAYOUT,
  MAX_LAYOUTS,
  activeLayout,
  addLayout,
  deleteLayout,
  layoutLabel,
  layoutNameOk,
  nextLayoutName,
  readLayouts,
  renameLayout,
  storeLayouts,
  switchLayout,
} from '../src/turbineLayouts.ts';

const t = (id: string, lon = 142.0, kept = false): StoredTurbine => ({ id, lon, lat: -38, kept });
const BIG: TurbineModel = { model: 'Big 7 MW', ratingMw: 7, rotorM: 172, hubM: 160, spacing: null, minM: 300 };

describe('reading a version', () => {
  it('a version without layouts is one layout "Layout A" holding its turbines and model (no migration)', () => {
    const l = readLayouts({ turbines: [t('T001'), t('T002')], settings: { turbine: BIG } });
    expect(l.active).toBe(FIRST_LAYOUT.id);
    expect(l.layouts).toEqual([{ id: 'layout-1', name: 'Layout A', turbines: [t('T001'), t('T002')], turbine: BIG }]);
    expect(readLayouts(null).layouts).toEqual([{ id: 'layout-1', name: 'Layout A', turbines: [], turbine: DEFAULT_TURBINE }]);
  });

  it('the active layout comes from the version’s own turbines and model; the others from the list', () => {
    const l = readLayouts({
      turbines: [t('T009')],
      settings: { turbine: BIG },
      turbineLayouts: {
        active: 'layout-2',
        list: [
          { id: 'layout-1', name: 'Layout A', turbines: [t('T001'), t('T002')], turbine: DEFAULT_TURBINE },
          { id: 'layout-2', name: 'Tight', turbines: [t('IGNORED')], turbine: DEFAULT_TURBINE },
        ],
      },
    });
    expect(l.active).toBe('layout-2');
    expect(activeLayout(l)).toEqual({ id: 'layout-2', name: 'Tight', turbines: [t('T009')], turbine: BIG });
    expect(l.layouts[0]!.turbines.map((x) => x.id)).toEqual(['T001', 'T002']);
  });

  it('broken lists still give the version’s turbines as a layout; bad entries, repeated ids and names are tidied', () => {
    const l = readLayouts({
      turbines: [t('T001')],
      turbineLayouts: { active: 'gone', list: [{ id: 'layout-1', name: 'Layout A' }, { id: 'layout-1', name: 'Again' }, { id: 'BAD ID', name: 'x' }, 'nonsense', { id: 'layout-3', name: '  layout a ' }] },
    });
    // The version's own turbines come first under a free id and name; the rest keep their order.
    expect(l.layouts.map((x) => [x.id, x.name])).toEqual([
      ['layout-2', 'Layout B'],
      ['layout-1', 'Layout A'],
      ['layout-3', 'Layout C'],
    ]);
    expect(activeLayout(l).turbines.map((x) => x.id)).toEqual(['T001']);
  });

  it('the stored form keeps only the id and name of the active layout', () => {
    const l = { active: 'layout-2', layouts: [{ id: 'layout-1', name: 'Layout A', turbines: [t('T001')], turbine: DEFAULT_TURBINE }, { id: 'layout-2', name: 'Layout B', turbines: [t('T005')], turbine: BIG }] };
    expect(storeLayouts(l)).toEqual({ active: 'layout-2', list: [{ id: 'layout-1', name: 'Layout A', turbines: [t('T001')], turbine: DEFAULT_TURBINE }, { id: 'layout-2', name: 'Layout B' }] });
    // Read back with the active layout's turbines in the version: the same layouts.
    expect(readLayouts({ turbines: [t('T005')], settings: { turbine: BIG }, turbineLayouts: storeLayouts(l) })).toEqual(l);
  });
});

describe('changes', () => {
  const start = readLayouts({ turbines: [t('T001'), t('T002')], settings: { turbine: DEFAULT_TURBINE } });
  const now = { turbines: [t('T001'), t('T002'), t('T003')], turbine: DEFAULT_TURBINE }; // being edited

  it('new layout: a copy of the active one as it is now, named Layout B, made active', () => {
    const l = addLayout(start, now)!;
    expect(l.active).toBe('layout-2');
    expect(l.layouts.map((x) => [x.name, x.turbines.length])).toEqual([
      ['Layout A', 3],
      ['Layout B', 3],
    ]);
    expect(nextLayoutName(['Layout A', 'layout b'])).toBe('Layout C');
  });

  it('switch: the active layout’s current turbines are kept, the other becomes active', () => {
    const b = addLayout(start, now)!;
    const changed = { turbines: [t('T001')], turbine: BIG }; // Layout B trimmed and given a bigger turbine
    const back = switchLayout(b, changed, 'layout-1')!;
    expect(back.active).toBe('layout-1');
    expect(activeLayout(back).turbines).toHaveLength(3);
    expect(back.layouts[1]).toMatchObject({ name: 'Layout B', turbines: [t('T001')], turbine: BIG });
    expect(switchLayout(back, now, 'layout-1')).toBeNull(); // already active
    expect(switchLayout(back, now, 'nope')).toBeNull();
  });

  it('rename: trimmed, not empty, not another layout’s name (ignoring case)', () => {
    const b = addLayout(start, now)!;
    expect(renameLayout(b, 'layout-2', '  Tight   spacing ')!.layouts[1]!.name).toBe('Tight spacing');
    expect(renameLayout(b, 'layout-2', 'layout a')).toBeNull();
    expect(renameLayout(b, 'layout-2', '   ')).toBeNull();
    expect(renameLayout(b, 'layout-2', 'Layout B')).toBeNull(); // unchanged
    expect(layoutNameOk(b.layouts, 'layout-1', 'Layout A')).toBe(true);
  });

  it('delete: never the last one; deleting the active one shows its neighbour', () => {
    expect(deleteLayout(start, now, 'layout-1')).toBeNull();
    const b = addLayout(start, now)!;
    const gone = deleteLayout(b, { turbines: [t('T001')], turbine: BIG }, 'layout-2')!;
    expect(gone.active).toBe('layout-1');
    expect(gone.layouts.map((x) => x.name)).toEqual(['Layout A']);
    const firstGone = deleteLayout(b, now, 'layout-1')!;
    expect(firstGone.active).toBe('layout-2');
  });

  it('at most 12 layouts', () => {
    let l = start;
    for (let i = 1; i < MAX_LAYOUTS; i++) l = addLayout(l, now)!;
    expect(l.layouts).toHaveLength(MAX_LAYOUTS);
    expect(addLayout(l, now)).toBeNull();
  });

  it('picker label: name · turbines · MW', () => {
    expect(layoutLabel({ name: 'Layout A', turbines: Array.from({ length: 62 }, (_, i) => t(`T${i}`)), turbine: { ...DEFAULT_TURBINE, ratingMw: 7 } })).toBe('Layout A · 62 · 434 MW');
    expect(layoutLabel({ name: 'B', turbines: [t('T1'), t('T2')], turbine: { ...DEFAULT_TURBINE, ratingMw: 6.2 } })).toBe('B · 2 · 12.4 MW');
  });
});
