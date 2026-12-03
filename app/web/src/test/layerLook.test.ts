// Clicking a layer changes its colour and transparency (owner, 24 Nov 2026): the saved look, category by category.
import { describe, expect, it } from 'vitest';
import { lookKind } from '../layers/AppearanceDialog';
import { layerSpecs } from '../map/layerSpecs';
import { emptyView, homeTicksOf, resetLook, resolveLayer, setCategoryColor, setColor, setOpacity, withHomeTicks } from '../state/view';
import { actions, useStore } from '../state/store';
import { layer } from './fixtures';

const zones = layer({ id: 'zones', style: { color: '#888888', categories: { field: 'z', values: [{ value: 'A', label: 'A', color: '#111111', outline: '#000000' }, { value: 2, label: 'Two', color: '#222222' }] } } });
const fillColor = (r: ReturnType<typeof resolveLayer>): unknown => (layerSpecs(r, null).find((s) => s.type === 'fill')!.paint as Record<string, unknown>)['fill-color'];

describe('a layer look', () => {
  it('colours one category, then all, and the map, swatches and legend read the same style', () => {
    let v = setCategoryColor(emptyView(), zones, 2, '#ff0000');
    let r = resolveLayer(zones, v);
    expect(r.layer.style!.categories!.values.map((c) => c.color)).toEqual(['#111111', '#ff0000']);
    expect(fillColor(r)).toEqual(['match', ['get', 'z'], 'A', '#111111', 2, '#ff0000', '#888888']);
    // Stable while the choice is the same, and the catalogue's own layer is untouched.
    expect(resolveLayer(zones, v).layer).toBe(r.layer);
    expect(zones.style!.categories!.values[1]!.color).toBe('#222222');
    v = setCategoryColor(v, zones, null, '#00ff00');
    r = resolveLayer(zones, v);
    expect(r.layer.style!.categories!.values.map((c) => c.color)).toEqual(['#00ff00', '#00ff00']);
    expect(r.layer.style!.categories!.values[0]!.outline).toBeUndefined();
  });

  it('goes back to the original look and keeps the tick and hidden categories', () => {
    let v = { ...emptyView(), layers: { zones: { visible: true, hiddenCategories: ['A'] } } };
    v = resetLook(setOpacity(setColor(setCategoryColor(v, zones, 'A', '#ff0000'), 'zones', '#123456'), 'zones', 0.2), 'zones') as typeof v;
    expect(v.layers.zones).toEqual({ visible: true, hiddenCategories: ['A'] });
    expect(resolveLayer(zones, v).layer).toBe(zones);
  });

  it('a colour changed inside an AOI is kept on the home map; its ticks are not', () => {
    const home = { ...emptyView(), layers: { zones: { visible: true, opacity: 0.5 } } };
    const inAoi = { ...setColor(setOpacity(home, 'zones', 0.2), 'other', '#123456'), groupsOff: ['g'] };
    inAoi.layers.zones = { ...inAoi.layers.zones!, visible: false };
    const back = withHomeTicks(inAoi, homeTicksOf(home));
    expect(back.layers).toEqual({ zones: { visible: true, opacity: 0.2 }, other: { color: '#123456' } });
    expect(back.groupsOff).toEqual([]);
  });

  it('knows what can be recoloured', () => {
    expect(lookKind(zones)).toBe('categories');
    expect(lookKind(layer({ id: 'plain', style: { color: '#b04fd6' } }))).toBe('single');
    expect(lookKind(layer({ id: 'birds-bats-concern', style: zones.style! }))).toHaveProperty('fixed');
    expect(lookKind(layer({ id: 'wind', kind: 'raster' }))).toHaveProperty('fixed');
  });

  it('opens on a click, closes on the next, and never from a tick', () => {
    actions.setLayerTicked('zones', true);
    expect(useStore.getState().appearanceLayerId).toBeNull();
    actions.clickLayer('zones');
    expect([useStore.getState().appearanceLayerId, useStore.getState().selectedLayerId]).toEqual(['zones', 'zones']);
    actions.clickLayer('zones');
    expect([useStore.getState().appearanceLayerId, useStore.getState().selectedLayerId]).toEqual([null, null]);
  });
});
