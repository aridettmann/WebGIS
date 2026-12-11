// Files added from this computer (spec 01): drawn on the map for this session only. Nothing is uploaded or saved on
// the server; closing or reloading the page removes them (add the file again to see it).
import type { FeatureCollection } from 'geojson';
import { create } from 'zustand';
import { errorText } from '../api';
import type { SyncEntry } from '../map/layerSync';
import { fullRoom, GeoPackage, type GpkgLayer } from './geoPackage';
import { inPlainWords, readLocalFile, type ReadResult } from './readers';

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

/** A GeoPackage with several layers, waiting for the person to say which to add. */
export interface LayerChoice {
  id: string;
  fileName: string;
  pkg: GeoPackage;
}

interface LocalState {
  files: LocalLayer[];
  choices: LayerChoice[];
  busy: string | null;
  error: string | null;
  frame: { box: [number, number, number, number]; seq: number } | null;
}

export const useLocalFiles = create<LocalState>(() => ({ files: [], choices: [], busy: null, error: null, frame: null }));

const COLOURS = ['#e8590c', '#7048e8', '#0c8599', '#c2255c', '#2b8a3e', '#1971c2', '#e67700', '#5c940d'];
let nextId = 1;
let nextChoice = 1;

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

type Box = [number, number, number, number];
const around = (a: Box | null, b: Box | null): Box | null => (a && b ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : (a ?? b));

// The readers' own messages are written for the reader ("Choose a GeoJSON, KML …").
const reason = (error: unknown): string => (error instanceof Error && error.message ? error.message : errorText(error));

const layerOf = (name: string, r: ReadResult): LocalLayer => ({
  id: `local-${nextId++}`,
  name: name.slice(0, 120),
  format: r.format,
  count: r.fc.features.length,
  color: COLOURS[(nextId - 2) % COLOURS.length]!,
  visible: true,
  notes: r.notes,
  fc: r.fc,
  box: boxOf(r.fc),
});

/** Puts new rows at the top of the list, in the order given, and shows them on the map. */
function show(layers: LocalLayer[], error: string | null = null): void {
  useLocalFiles.setState((s) => ({ files: [...layers, ...s.files], busy: null, error }));
  const box = layers.reduce<Box | null>((b, l) => around(b, l.box), null);
  if (box) frame(box);
}

/** Moves the map to a box (also used for an imported turbine layout). */
export const frame = (box: [number, number, number, number]): void => useLocalFiles.setState((s) => ({ frame: { box, seq: (s.frame?.seq ?? 0) + 1 } }));

export const localFileActions = {
  async add(file: File): Promise<void> {
    useLocalFiles.setState({ busy: file.name, error: null });
    try {
      if (!/\.gpkg$/i.test(file.name)) return show([layerOf(file.name, await readLocalFile(file))]);
      const pkg = await inPlainWords(file.name, () => GeoPackage.open(file));
      if (pkg.layers.length > 1) {
        useLocalFiles.setState((s) => ({ choices: [...s.choices, { id: `choice-${nextChoice++}`, fileName: file.name, pkg }], busy: null }));
        return;
      }
      const r = await inPlainWords(file.name, () => pkg.read(pkg.layers[0]!));
      show([layerOf(file.name, { ...r, notes: [...r.notes, ...pkg.notes] })]);
    } catch (error) {
      useLocalFiles.setState({ busy: null, error: `${file.name}: ${reason(error)}` });
    }
  },
  /** Adds the chosen layers of a GeoPackage, each as its own row. One that cannot be read does not stop the others. */
  async addLayers(id: string, layers: readonly GpkgLayer[]): Promise<void> {
    const choice = useLocalFiles.getState().choices.find((c) => c.id === id);
    if (!choice) return;
    localFileActions.cancelChoice(id);
    useLocalFiles.setState({ busy: choice.fileName, error: null });
    const room = fullRoom();
    const added: LocalLayer[] = [];
    const failed = new Map<string, string[]>();
    for (const layer of layers) {
      try {
        added.push(layerOf(`${layer.name} (${choice.fileName})`, await inPlainWords(choice.fileName, () => choice.pkg.read(layer, room))));
      } catch (error) {
        const why = reason(error);
        failed.set(why, [...(failed.get(why) ?? []), layer.name]);
      }
    }
    show(added, failed.size ? [...failed].map(([why, names]) => `${choice.fileName}, ${names.join(', ')}: ${why}`).join(' ') : null);
  },
  cancelChoice: (id: string): void => useLocalFiles.setState((s) => ({ choices: s.choices.filter((c) => c.id !== id) })),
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
