// What this computer has (GET /api/capabilities): the optional indexes and outside services. Loaded once.
import { create } from 'zustand';
import { api } from '../api';

export interface Capabilities {
  globalWindAtlas: boolean;
  addresses: boolean;
  fauna: boolean;
  /** Ground elevations for terrain screening (tools/build_terrain.py). */
  terrain?: boolean;
  /** Bureau of Meteorology 150 m wind roses (local file, windRosesPath). */
  windRoses?: boolean;
}

export const useCapabilities = create<{ caps: Capabilities | null }>(() => ({ caps: null }));

let loading: Promise<Capabilities | null> | null = null;
export function loadCapabilities(): Promise<Capabilities | null> {
  loading ??= api<Capabilities>('/api/capabilities')
    .then((caps) => {
      useCapabilities.setState({ caps });
      return caps;
    })
    .catch(() => {
      loading = null;
      return null;
    });
  return loading;
}
