// Hill shading over the wind maps (26 Nov 2026): one shading layer just above each wind map, shown with it.
import { describe, expect, it } from 'vitest';
import type { SyncEntry } from '../map/layerSync';
import { SHADE_DEM, withHillShade } from '../map/hillShade';

const raster = (id: string, shown: boolean): SyncEntry => ({
  id,
  shown,
  source: { id: `src-${id}`, spec: { type: 'raster', url: 'pmtiles://x', tileSize: 256 } },
  specs: [{ id, type: 'raster', source: `src-${id}`, layout: { visibility: shown ? 'visible' : 'none' } }],
});

describe('hill shading', () => {
  const entries = [raster('roads', true), raster('wind-speed-blended-150m', true), raster('wind-shear-alpha', false)];
  const isWind = (id: string): boolean => id.startsWith('wind-');

  it('adds a shading layer right above each wind map, shown only with it, and the height source last', () => {
    const out = withHillShade(entries, isWind, 'http://x', true);
    expect(out.map((e) => e.specs.map((s) => s.id))).toEqual([['roads'], ['wind-speed-blended-150m', 'wind-speed-blended-150m::shade'], ['wind-shear-alpha', 'wind-shear-alpha::shade'], []]);
    const vis = (e: SyncEntry, i: number): unknown => (e.specs[i]!.layout as { visibility: string }).visibility;
    expect(vis(out[1]!, 1)).toBe('visible');
    expect(vis(out[2]!, 1)).toBe('none');
    expect(out[3]).toMatchObject({ id: SHADE_DEM, shown: true, source: { spec: { type: 'raster-dem', tiles: ['http://x/api/terrain/dem/{z}/{x}/{y}'] } } });
  });

  it('switched off: the shading layers stay but are hidden', () => {
    const out = withHillShade(entries, isWind, 'http://x', false);
    expect((out[1]!.specs[1]!.layout as { visibility: string }).visibility).toBe('none');
    expect(out[3]!.shown).toBe(false);
  });
});
