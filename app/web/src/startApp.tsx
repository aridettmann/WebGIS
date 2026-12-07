// The app proper, started once the state is known (main.tsx). Loaded on demand, so the store, the map and everything
// else read the chosen state (state/states.ts) from their first line.
import { StrictMode } from 'react';
import type { Root } from 'react-dom/client';
import { App } from './App';
import { aoiActions } from './aoi/aoiActions';
import { followAoiProjection } from './aoi/aoiProjection';
import { followSaves } from './aoi/followSaves';
import { editorActions } from './editor/editorActions';
import { watchLoading } from './safety/startup';
import { actions } from './state/store';
import { currentState } from './state/states';

export function startApp(root: Root): void {
  // If the page did not finish loading last time, open without the heavy layers (safety/crashMarker.ts).
  if (watchLoading()) actions.startSafely();
  // Fetch the layer list and AOIs straight away, in parallel with starting the map.
  void actions.loadCatalog();
  void aoiActions.loadAois();
  void aoiActions.loadMe();
  void aoiActions.loadPeople();
  // An unfinished Create AOI / Edit layout draft opens straight back into selection mode (only where AOIs are made).
  if (currentState().aois) void editorActions.resume();
  // Areas, buffers and distances work in the open AOI's own MGA zone (EPSG:7855 for Victoria; aoi/aoiProjection.ts).
  followAoiProjection();
  // Saves made by other people to the open AOI show by themselves (aoi/followSaves.ts).
  followSaves();

  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
