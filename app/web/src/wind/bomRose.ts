// The Bureau of Meteorology 150 m wind rose, OFFERED, never taken by itself (owner, 11 Dec 2026: the app must ask
// before it changes the wind direction; it used to save the rose as soon as Wind or Turbines was opened). When this
// computer has the local roses file and the open AOI variation has no rose, or holds a Bureau rose for another point
// than the layout's centre, Wind and Turbines show a button (BomOffer.tsx). Only a NEW AOI still gets its rose with
// its first save (editorActions.ts). A rose from another source (Global Wind Atlas, an imported file) is kept; "Use
// the Bureau of Meteorology rose instead" (Wind > More) switches.
// No outside request: the server reads a local file. Preliminary prospecting information only.
import type { WindSetting } from '@webgis/geometry/turbines';

export interface OfferState {
  /** /api/capabilities.windRoses (null: not known yet). */
  capability: boolean | null;
  aoiId: string | null;
  variationId: string | null;
  /** The wind in force for this variation (null while the Turbines working copy is not this AOI's). */
  wind: WindSetting | null;
  editing: boolean;
  /** An abandoned AOI or a variation in the bin: nothing is offered. */
  readOnly?: boolean;
  /** The layout's centre when the Bureau rose held is for another point (the layout changed, or an older rose); else null. */
  moved?: [number, number] | null;
}

/** What to ask: 'new' (the AOI has no rose), 'moved' (its Bureau rose is for another point), or nothing. */
export function bomOffer(s: OfferState): 'new' | 'moved' | null {
  if (s.capability !== true || !s.aoiId || !s.variationId || !s.wind || s.editing || s.readOnly) return null;
  if (!s.wind.rose) return 'new';
  return s.wind.rose.source === 'bom' && s.moved ? 'moved' : null;
}

export interface BomDeps {
  post(aoiId: string, variationId: string, replace: boolean): Promise<{ kept: boolean; dominant: number | null }>;
  /** Unsaved turbine changes first, so the new version builds on them. */
  flush(): Promise<void>;
  refresh(aoiId: string): Promise<void>;
  /** A plain message for the Wind section (null clears it). */
  report(message: string | null): void;
}

/** Saves the Bureau rose when a person asks for it. */
export function createBomSaver(deps: BomDeps): { save(aoiId: string, variationId: string): Promise<void>; busy(): boolean } {
  let running = false;
  return {
    async save(aoiId, variationId) {
      if (running) return;
      running = true;
      try {
        await deps.flush();
        const r = await deps.post(aoiId, variationId, true);
        deps.report(r.kept ? 'The Bureau of Meteorology rose is saved; your own direction stays (use the rose’s direction below if you want it).' : null);
        await deps.refresh(aoiId);
      } catch (error) {
        deps.report(`No Bureau of Meteorology wind rose was saved: ${(error as Error).message}`);
      } finally {
        running = false;
      }
    },
    busy: () => running,
  };
}
