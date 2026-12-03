// Street photos (Mapillary; owner, 26 Nov 2026): the owner's free token (kept on this computer by the server), the map
// layer of where Mapillary has photos (shown only while ticked in Topography: nothing is asked of Mapillary before),
// and the photo open in the viewer. The page asks Mapillary directly: its map tiles for the spots, its Graph API for a
// photo's position and direction, and the photo itself. Photos: Mapillary contributors, CC BY-SA 4.0.
import type { LayerSpecification } from 'maplibre-gl';
import { create } from 'zustand';
import { api, errorText } from '../api';
import type { SyncEntry } from '../map/layerSync';

export const SP_SOURCE = 'street-photos';
export const SP_IMAGES = `${SP_SOURCE}::image`;
export const SP_COLOR = '#05cb63';
/** Mapillary's spots of single photos appear from this zoom (its tiles stop at 14; the map enlarges them). */
export const SP_IMAGE_ZOOM = 14;

export interface StreetPhotoState {
  /** undefined: not asked yet; null: none on this computer. */
  token: string | null | undefined;
  photoId: string | null;
  message: string | null;
}

export const useStreetPhotos = create<StreetPhotoState>(() => ({ token: undefined, photoId: null, message: null }));
const set = useStreetPhotos.setState;

export const streetPhotoActions = {
  async load(): Promise<void> {
    if (useStreetPhotos.getState().token !== undefined) return;
    try {
      set({ token: (await api<{ token: string | null }>('/api/street-photos/token')).token });
    } catch {
      set({ token: null });
    }
  },
  async save(token: string): Promise<boolean> {
    try {
      set({ token: (await api<{ token: string }>('/api/street-photos/token', { method: 'PUT', body: { token } })).token, message: null });
      return true;
    } catch (error) {
      set({ message: errorText(error) });
      return false;
    }
  },
  async remove(): Promise<void> {
    await api('/api/street-photos/token', { method: 'DELETE' });
    set({ token: null, photoId: null });
  },
  open(id: string): void {
    set({ photoId: id });
  },
  close(): void {
    set({ photoId: null });
  },
};

/** Where Mapillary has photos: its lines of photos (from zoom 6) and, close in, each photo (360° ones larger). */
export function streetPhotoEntries(on: boolean, token: string | null | undefined): SyncEntry[] {
  if (!token) return [];
  const vis = on ? ('visible' as const) : ('none' as const);
  const specs: LayerSpecification[] = [
    { id: `${SP_SOURCE}::sequence`, type: 'line', source: SP_SOURCE, 'source-layer': 'sequence', minzoom: 6, layout: { visibility: vis, 'line-cap': 'round' }, paint: { 'line-color': SP_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1, 14, 3], 'line-opacity': 0.8 } },
    {
      id: SP_IMAGES,
      type: 'circle',
      source: SP_SOURCE,
      'source-layer': 'image',
      minzoom: SP_IMAGE_ZOOM,
      layout: { visibility: vis },
      paint: { 'circle-radius': ['case', ['get', 'is_pano'], 6, 4], 'circle-color': SP_COLOR, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5, 'circle-pitch-scale': 'viewport' },
    },
  ];
  return [
    {
      id: SP_SOURCE,
      shown: on,
      source: { id: SP_SOURCE, spec: { type: 'vector', tiles: [`https://tiles.mapillary.com/maps/vtp/mly1_public/2/{z}/{x}/{y}?access_token=${encodeURIComponent(token)}`], minzoom: 0, maxzoom: 14, attribution: 'Street photos © Mapillary (CC BY-SA)' } },
      specs,
    },
  ];
}

/** What the viewer needs to know about one photo (Mapillary's Graph API). */
export interface PhotoInfo {
  id: string;
  lon: number;
  lat: number;
  headingDeg: number;
  kind: 'spherical' | 'perspective';
  focal: number | null;
  url: string;
  capturedAt: number | null;
}

export async function fetchPhoto(id: string, token: string): Promise<PhotoInfo> {
  const fields = 'id,captured_at,compass_angle,computed_compass_angle,computed_geometry,geometry,camera_type,camera_parameters,thumb_2048_url';
  const r = await fetch(`https://graph.mapillary.com/${encodeURIComponent(id)}?fields=${fields}&access_token=${encodeURIComponent(token)}`);
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'Mapillary did not accept the token.' : `Mapillary answered ${r.status}.`);
  const j = (await r.json()) as {
    id: string;
    captured_at?: number;
    compass_angle?: number;
    computed_compass_angle?: number;
    computed_geometry?: { coordinates: [number, number] };
    geometry?: { coordinates: [number, number] };
    camera_type?: string;
    camera_parameters?: number[];
    thumb_2048_url?: string;
  };
  const at = j.computed_geometry?.coordinates ?? j.geometry?.coordinates;
  if (!at || !j.thumb_2048_url) throw new Error('Mapillary gave no position or picture for this photo.');
  const kind = j.camera_type === 'spherical' || j.camera_type === 'equirectangular' ? 'spherical' : 'perspective';
  return {
    id: j.id,
    lon: at[0],
    lat: at[1],
    headingDeg: j.computed_compass_angle ?? j.compass_angle ?? 0,
    kind,
    focal: kind === 'perspective' && j.camera_parameters?.length ? j.camera_parameters[0]! : null,
    url: j.thumb_2048_url,
    capturedAt: j.captured_at ?? null,
  };
}

export { errorText };
