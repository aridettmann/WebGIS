// Files added from this computer (spec 01): drawn on the map for this session only. Nothing is uploaded or saved on
// the server; closing or reloading the page removes them (add the file again to see it).
import type { FeatureCollection } from 'geojson';
import { create } from 'zustand';
import { errorText } from '../api';
import type { SyncEntry } from '../map/layerSync';
import { readLocalFile } from './readers';

export interface LocalLayer {
  id: string;
  name: string;
  format: string;
  count: number;
  color: string;
  visible: boolean;
  notes: string[];
  fc: FeatureCollection;
  box: [number, number, number, number] | null;
}

interface LocalState {
  files: LocalLayer[];
  busy: string | null;
  error: string | null;
  frame: { box: [number, number, number, number]; seq: number } | null;
}

export const useLocalFiles = create<LocalState>(() => ({ files: [], busy: null, error: null, frame: null }));

const COLOURS = ['#e8590c', '#7048e8', '#0c8599', '#c2255c', '#2b8a3e', '#1971c2', '#e67700', '#5c940d'];
let nextId = 1;

function boxOf(fc: FeatureCollection): [number, number, number, number] | null {
  let b: [number, number, number, number] | null = null;
  const visit = (x: unknown): void => {
    if (Array.isArray(x) && typeof x[0] === 'number') {
      const [lon, lat] = x as number[];
      b = b ? [Math.min(b[0], lon!), Math.min(b[1], lat!), Math.max(b[2], lon!), Math.max(b[3], lat!)] : [lon!, lat!, lon!, lat!];
    } else if (Array.isArray(x)) x.forEach(visit);
  };
  for (const f of fc.features) if (f.geometry && 'coordinates' in f.geometry) visit(f.geometry.coordinates);
  return b;
}

const frame = (box: [number, number, number, number]): void => useLocalFiles.setState((s) => ({ frame: { box, seq: (s.frame?.seq ?? 0) + 1 } }));

export const localFileActions = {
  async add(file: File): Promise<void> {
    useLocalFiles.setState({ busy: file.name, error: null });
    try {
      const r = await readLocalFile(file);
      const box = boxOf(r.fc);
      const layer: LocalLayer = {
        id: `local-${nextId++}`,
        name: file.name.slice(0, 120),
        format: r.format,
        count: r.fc.features.length,
        color: COLOURS[(nextId - 2) % COLOURS.length]!,
        visible: true,
        notes: r.notes,
        fc: r.fc,
        box,
      };
      useLocalFiles.setState((s) => ({ files: [layer, ...s.files], busy: null }));
      if (box) frame(box);
    } catch (error) {
      // The readers' own messages are written for the reader ("Choose a GeoJSON, KML …").
      useLocalFiles.setState({ busy: null, error: `${file.name}: ${error instanceof Error && error.message ? error.message : errorText(error)}` });
    }
  },
  remove: (id: string): void => useLocalFiles.setState((s) => ({ files: s.files.filter((f) => f.id !== id) })),
  toggle: (id: string): void => useLocalFiles.setState((s) => ({ files: s.files.map((f) => (f.id === id ? { ...f, visible: !f.visible } : f)) })),
  zoomTo(id: string): void {
    const f = useLocalFiles.getState().files.find((x) => x.id === id);
    if (f?.box) frame(f.box);
  },
  clearError: (): void => useLocalFiles.setState({ error: null }),
};

/** Map layers ids of a local file (for clicks). */
export const localLayerIds = (id: string): string[] => [`${id}::fill`, `${id}::line`, `${id}::point`];

export function localEntries(files: readonly LocalLayer[]): SyncEntry[] {
  return files.map((f) => {
    const vis = f.visible ? 'visible' : 'none';
    return {
      id: f.id,
      shown: f.visible,
      source: { id: f.id, spec: { type: 'geojson', data: f.fc } },
      specs: [
        { id: `${f.id}::fill`, type: 'fill', source: f.id, filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]], layout: { visibility: vis }, paint: { 'fill-color': f.color, 'fill-opacity': 0.25 } },
        { id: `${f.id}::line`, type: 'line', source: f.id, filter: ['!', ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]]], layout: { visibility: vis }, paint: { 'line-color': f.color, 'line-width': 2 } },
        { id: `${f.id}::point`, type: 'circle', source: f.id, filter: ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]], layout: { visibility: vis }, paint: { 'circle-radius': 5, 'circle-color': f.color, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 } },
      ],
    };
  });
}
