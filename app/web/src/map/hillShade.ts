// Hill shading over the wind maps (owner, 26 Nov 2026: the Wind Pioneers map reads clearer with the ridges and valleys
// shaded into it). MapLibre lights the ground heights from the north-west (GET /api/terrain/dem/{z}/{x}/{y}, this
// computer's elevation file; no outside service) and draws the light and shadow just above each wind map that is on.
// From zoom 8 (the height tiles are flat further out). On by default; the switch is kept in this browser only.
// Ground only. Preliminary prospecting information only.
import type { LayerSpecification } from 'maplibre-gl';
import { create } from 'zustand';
import type { SyncEntry } from './layerSync';

export const SHADE_DEM = 'ground-shade-dem';
const SHADE_MIN_ZOOM = 8;
const KEY = 'webgis.hillShade';

const remembered = (): boolean => {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
};

export const useHillShade = create<{ on: boolean }>(() => ({ on: remembered() }));

export function setHillShade(on: boolean): void {
  useHillShade.setState({ on });
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // not kept: still switched for this visit
  }
}

/** The light and shadow layer drawn just above one wind map's layer. */
export function shadeSpec(underId: string, shown: boolean): LayerSpecification {
  return {
    id: `${underId}::shade`,
    type: 'hillshade',
    source: SHADE_DEM,
    minzoom: SHADE_MIN_ZOOM,
    layout: { visibility: shown ? 'visible' : 'none' },
    paint: {
      'hillshade-exaggeration': 0.6,
      'hillshade-illumination-direction': 315,
      'hillshade-shadow-color': 'rgba(0, 0, 0, 0.55)',
      'hillshade-highlight-color': 'rgba(255, 255, 255, 0.35)',
      'hillshade-accent-color': 'rgba(0, 0, 0, 0.25)',
    },
  };
}

/**
 * The entries with a shading layer after each wind map layer (`isWind` picks them by layer id), and the ground height
 * source as the last (lowest) entry so it is on the map before any shading needs it.
 */
export function withHillShade(entries: SyncEntry[], isWind: (layerId: string) => boolean, origin: string, on: boolean): SyncEntry[] {
  let any = false;
  const out = entries.map((e) => {
    const wind = e.specs.filter((s) => s.type === 'raster' && isWind(s.id));
    if (!wind.length) return e;
    const specs: LayerSpecification[] = [];
    for (const s of e.specs) {
      specs.push(s);
      if (!wind.includes(s)) continue;
      const shown = on && e.shown && (s.layout as { visibility?: string } | undefined)?.visibility !== 'none';
      any ||= shown;
      specs.push(shadeSpec(s.id, shown));
    }
    return { ...e, specs };
  });
  out.push({
    id: SHADE_DEM,
    shown: any,
    source: {
      id: SHADE_DEM,
      spec: { type: 'raster-dem', tiles: [`${origin}/api/terrain/dem/{z}/{x}/{y}`], tileSize: 256, minzoom: SHADE_MIN_ZOOM, maxzoom: 12, encoding: 'mapbox', attribution: 'Ground: Geoscience Australia DEM-H (1 second)' },
    },
    specs: [],
  });
  return out;
}
