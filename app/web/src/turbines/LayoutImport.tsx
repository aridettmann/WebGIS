// "Import layout" in the Turbines section: a button beside "+ New layout", or a file dropped anywhere while Turbines is
// in front. The points become a layout of their own (layoutPoints.ts reads them; turbineActions.importLayout adds it),
// then behave like any other turbines: drag, add, remove, and the problem check runs by itself. A file with several
// sets of points asks which one is the turbines. Preliminary prospecting information only.
import { useEffect, type ReactElement } from 'react';
import { create } from 'zustand';
import { ruleSourceBox } from '@webgis/geometry/land';
import { MAX_LAYOUTS } from '@webgis/geometry/turbineLayouts';
import { errorText } from '../api';
import { frame } from '../localFiles/localFiles';
import { setDropTaker } from '../localFiles/strayDrop';
import { useStore } from '../state/store';
import { LAYOUT_FILE_TYPES, baseName, pointsToTurbines, readPointSets, togetherSet, type PointSet } from './layoutPoints';
import { turbineActions } from './turbineActions';
import { turbineScreens } from './turbineScreens';
import type { TurbineView } from './turbineState';
import { useTurbineUi } from './turbineUi';

/** Points further than this from the AOI cannot be its turbines. */
const NEAR_M = 50_000;

interface ImportState {
  /** The AOI and variation the rest is about: it goes when another is opened. */
  for: string | null;
  busy: string | null;
  error: string | null;
  done: string | null;
  choice: { file: string; sets: PointSet[] } | null;
}
const idle: ImportState = { for: null, busy: null, error: null, done: null, choice: null };
export const useLayoutImport = create<ImportState>(() => idle);
const set = (p: Partial<ImportState>): void => useLayoutImport.setState({ ...idle, for: here(), ...p });

const here = (tv: Pick<TurbineView, 'aoiId' | 'variationId'> | null = useStore.getState().turbines): string | null => tv && `${tv.aoiId}/${tv.variationId}`;
const said = (error: unknown): string => (error instanceof Error && error.message ? error.message : errorText(error));

/** The AOI's box and well around it (w s e n). */
const nearBox = (): [number, number, number, number] | null => ruleSourceBox(useStore.getState().openAoi?.version?.derived?.boundary ?? null, NEAR_M);

function load(name: string, points: PointSet): void {
  try {
    const { turbines, notes } = pointsToTurbines(points, nearBox());
    const layout = turbineActions.importLayout(name, turbines);
    if (!layout) return set({ error: `There is no room for another layout (at most ${MAX_LAYOUTS}). Delete one first.` });
    turbineScreens.layoutChanged();
    useTurbineUi.setState((u) => (u.hidden.includes('ellipses') ? {} : { hidden: [...u.hidden, 'ellipses'] }));
    const lons = turbines.map((t) => t.lon);
    const lats = turbines.map((t) => t.lat);
    frame([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)]);
    set({ done: [`Imported ${turbines.length.toLocaleString('en-AU')} ${turbines.length === 1 ? 'turbine' : 'turbines'} as “${layout}”.`, ...notes, 'Check the turbine size under More: MW and some checks use it.'].join(' ') });
  } catch (error) {
    set({ error: said(error) });
  }
}

export async function importLayoutFiles(files: readonly File[]): Promise<void> {
  const aoi = here();
  if (!files.length || !aoi || useLayoutImport.getState().busy || useStore.getState().turbines?.generation) return;
  const shown = files.length === 1 ? files[0]!.name : `${files.length} files`;
  set({ busy: shown });
  try {
    const box = nearBox();
    const sets = await readPointSets(files.map((f) => ({ name: f.name, blob: f })), box && [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]);
    if (here() !== aoi) return useLayoutImport.setState(idle); // another AOI was opened meanwhile
    const main = files.find((f) => /\.shp$/i.test(f.name)) ?? files[0]!;
    if (sets.length === 1) load(baseName(main.name), sets[0]!);
    else set({ choice: { file: main.name, sets } });
  } catch (error) {
    if (here() === aoi) set({ error: `${shown}: ${said(error)}` });
    else useLayoutImport.setState(idle);
  }
}

export function ImportLayoutButton({ disabled }: { disabled: boolean }): ReactElement | null {
  const readOnly = useStore((s) => !!s.openAoi?.detail?.abandoned);
  const busy = useLayoutImport((s) => !!s.busy);
  const off = disabled || busy;
  // While Turbines is in front, a file dropped anywhere in the window is a layout.
  useEffect(() => {
    if (readOnly) return;
    setDropTaker((files) => {
      if (!useTurbineUi.getState().edit) return false;
      void importLayoutFiles(files);
      return true;
    });
    return () => setDropTaker(null);
  }, [readOnly]);
  if (readOnly) return null;
  return (
    <label className="button button--small file-button turbines__layout-new" title="Turbine positions from a KMZ, KML, GeoPackage, shapefile, GeoJSON, GPX, Excel or CSV file. You can also drop the file on the map.">
      {busy ? 'Importing…' : 'Import layout…'}
      <input
        type="file"
        className="visually-hidden"
        accept={LAYOUT_FILE_TYPES}
        multiple
        disabled={off}
        onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = '';
          void importLayoutFiles(list);
        }}
      />
    </label>
  );
}

/** What the last import did, why it did not, or which points to take. */
export function ImportLayoutNotes({ tv }: { tv: TurbineView }): ReactElement | null {
  const s = useLayoutImport();
  if (s.for !== here(tv)) return null;
  const close = (
    <button className="link-button" onClick={() => useLayoutImport.setState(idle)}>
      OK
    </button>
  );
  if (s.error)
    return (
      <p className="notice notice--warning" role="alert">
        {s.error} {close}
      </p>
    );
  if (s.done)
    return (
      <p className="notice" role="status">
        {s.done} {close}
      </p>
    );
  if (!s.choice) return null;
  const { file, sets } = s.choice;
  return (
    <div className="notice turbines__import-choice" role="group" aria-label={`Points in ${file}`}>
      <p>
        <strong>{file}</strong> holds {sets.length} sets of points. Which are the turbines?
      </p>
      {sets.map((p, i) => (
        <button key={i} className="button button--small" onClick={() => load(p.name, p)}>
          {p.name} ({p.points.length.toLocaleString('en-AU')})
        </button>
      ))}
      <button className="button button--small" onClick={() => load(baseName(file), togetherSet(baseName(file), sets))}>
        All of them ({sets.reduce((n, p) => n + p.points.length, 0).toLocaleString('en-AU')})
      </button>
      <button className="link-button" onClick={() => useLayoutImport.setState(idle)}>
        Cancel
      </button>
    </div>
  );
}
