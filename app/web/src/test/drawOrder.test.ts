// Draw order around the open AOI (owner, 22 Nov 2026: the layout always at the back, under everything).
import { describe, expect, it } from 'vitest';
import { landEntries } from '../aoi/aoiMap';
import type { SyncEntry } from '../map/layerSync';
import { frontLayerIds, stackAoi } from '../map/drawOrder';

const e = (id: string): SyncEntry => ({ id, shown: true, specs: [] });

describe('draw order with an AOI open', () => {
  it('takes the layers the section in front shows (its switches included)', () => {
    expect([...frontLayerIds('planning', {})]).toEqual(['planning-overlays']);
    expect([...frontLayerIds('planning', { 'planning:planning-zones': true })].sort()).toEqual(['planning-overlays', 'planning-zones']);
    expect([...frontLayerIds('airports', {})].sort()).toEqual(['airport-buffers-5km', 'airport-runways', 'airports']);
    expect(frontLayerIds('layout', {}).size).toBe(0);
    expect(frontLayerIds(null, {}).size).toBe(0);
  });

  it('puts the open AOI (outline, edges, owner and layout fills) at the very back, under every layer', () => {
    const order = stackAoi({ top: [e('dwellings'), e('turbines')], front: [e('planning-overlays')], middle: [e('wind-map')], homeList: [e('birds-bats-concern'), e('roads')], layout: [e('aoi-outline'), e('owner-fill'), e('layout-fill')] }).map((x) => x.id);
    expect(order).toEqual(['dwellings', 'turbines', 'planning-overlays', 'wind-map', 'birds-bats-concern', 'roads', 'aoi-outline', 'owner-fill', 'layout-fill']);
  });

  it('splits the AOI land into its fill (with the source) and its lines (property edges and the AOI outline)', () => {
    const { fill, lines } = landEntries({ type: 'FeatureCollection', features: [] }, '#123456', true, true);
    expect(fill.source).toBeDefined();
    expect(fill.specs.map((s) => s.type)).toEqual(['fill']);
    expect(lines.source).toBeUndefined();
    expect(lines.specs.map((s) => s.type)).toEqual(['line', 'line']);
    expect(lines.specs.every((s) => 'source' in s && s.source === fill.source!.id)).toBe(true);
  });
});
