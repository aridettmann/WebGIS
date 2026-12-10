// The Turbines section's 3D view (owner, 27 Nov 2026: "pick up a turbine and move it around in 3D ... in the turbines
// section ... with all the available land and all that"): the shared 3D view (topography/view3d.ts) with the AOI's
// turbines at true size. The section's flat layers (free land, constraints, keep-out areas, ellipses) stay on and lie
// on the raised ground. Dragging a turbine (turbineInteraction.ts) moves its 3D shape with the mouse; letting go saves
// the move as on the flat map (Ctrl+Z undoes). Preliminary prospecting information only.
import { shownView } from './shownLayout';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { turbineExtrusions } from '@webgis/geometry/turbine3d';
import { focusOf, sectionsOf, useStore } from '../state/store';
import { eyeLevel, hide3d, riseUp, set3dShapes, show3d } from '../topography/view3d';
import { useTurbineUi } from './turbineUi';
import { topoActions, useTopo } from '../topography/topoActions';

const KEY = 'turbines-section';

/** Whether the Turbines section is the one in front (its 3D view only shows then). */
const turbinesInFront = (): boolean => {
  const s = useStore.getState();
  return !s.editor && !!s.turbines && sectionsOf(s.openAoi).includes('turbines') && focusOf(s.openAoi) === 'turbines';
};

/** The turbine being dragged in 3D (its shape follows the mouse until it is let go). */
let dragged: { id: string; lon: number; lat: number } | null = null;
/** Who redraws their turbine shapes when the dragged one moves (this section's 3D view; Topography's). */
const redraws = new Set<() => void>();

/** While dragging in 3D: where the turbine is now (null: let go). */
export function dragIn3d(at: { id: string; lon: number; lat: number } | null): void {
  dragged = at;
  for (const r of redraws) r();
}

/** The turbine being dragged in 3D now, or null. */
export const draggedIn3d = (): { id: string; lon: number; lat: number } | null => dragged;

/** Calls `redraw` whenever the dragged turbine moves or is let go; returns the undo. */
export function onDragIn3d(redraw: () => void): () => void {
  redraws.add(redraw);
  return () => void redraws.delete(redraw);
}

export class Turbine3dPart {
  private readonly map: MapLibreMap;
  private on = false;
  private key = '';
  private eyeSeen = 0;
  private riseSeen = 0;
  private frame = 0;
  private readonly unsubscribe: (() => void)[] = [];

  constructor(map: MapLibreMap) {
    this.map = map;
    const later = (): void => {
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => this.sync());
    };
    this.unsubscribe.push(
      onDragIn3d(() => this.draw()),
      useTurbineUi.subscribe((u, prev) => {
        if (u.view3d !== prev.view3d || u.eye !== prev.eye || u.rise !== prev.rise) later();
      }),
      useStore.subscribe((s, prev) => {
        if (s.openAoi !== prev.openAoi || s.editor !== prev.editor || shownView(s.turbines)?.turbines !== shownView(prev.turbines)?.turbines || s.turbines?.settings !== prev.turbines?.settings) later();
      }),
    );
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    for (const u of this.unsubscribe) u();
    this.set(false);
  }

  private set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.key = '';
    if (on) {
      show3d(this.map, 'turbines');
      // It takes over from Topography's 3D view (its "Edit turbines", or Topography's left on): the camera stays where it
      // is, as the shared 3D view is still held, and "Back to the flat map" here really goes back to the flat map.
      if (useTopo.getState().view3d) topoActions.set3d(false);
    } else {
      set3dShapes(this.map, KEY, []);
      hide3d(this.map, 'turbines');
    }
  }

  private sync(): void {
    const u = useTurbineUi.getState();
    const front = turbinesInFront();
    // Leaving the section ends its 3D view (the button shows "3D view" again next time).
    if (!front && u.view3d) {
      useTurbineUi.setState({ view3d: false });
      return;
    }
    this.set(front && u.view3d);
    if (!this.on) return;
    if (u.eye !== this.eyeSeen) {
      this.eyeSeen = u.eye;
      eyeLevel(this.map, 1.7);
    }
    if (u.rise !== this.riseSeen) {
      this.riseSeen = u.rise;
      riseUp(this.map);
    }
    this.draw();
  }

  /** The turbines at true size (the dragged one where the mouse is). */
  private draw(): void {
    if (!this.on) return;
    const tv = shownView(useStore.getState().turbines);
    if (!tv) return;
    const model = tv.settings.turbine;
    const wind = tv.settings.wind.fromDeg;
    const d = dragged;
    const key = JSON.stringify([tv.turbines.map((t) => [t.id, t.lon, t.lat]), model.hubM, model.rotorM, wind, d]);
    if (key === this.key) return;
    this.key = key;
    set3dShapes(
      this.map,
      KEY,
      tv.turbines.flatMap((t) => (d && d.id === t.id ? turbineExtrusions(d.lon, d.lat, model, wind, t.id) : turbineExtrusions(t.lon, t.lat, model, wind, t.id))),
    );
  }
}
