// The Bureau of Meteorology 150 m wind rose, automatic (owner, 21 Nov 2026): when this computer has the local roses
// file and the open AOI variation has NO rose, its rose is fetched from our own server and saved, without a button,
// as soon as Wind or Turbines is in front; a Bureau rose
// that is not for the layout's centre is taken again (owner, 10 Dec 2026), unless the AOI has turbines (a button then). Tried once per variation per session. A rose from another source (Global
// Wind Atlas, an imported file) is kept; "Use the Bureau of Meteorology rose instead" (Wind > More) switches.
// No outside request: the server reads a local file. Preliminary prospecting information only.
import type { WindSetting } from '@webgis/geometry/turbines';
import type { AoiSection } from '../dwellings/dwellingState';

export interface AutoState {
  /** /api/capabilities.windRoses (null: not known yet). */
  capability: boolean | null;
  aoiId: string | null;
  variationId: string | null;
  /** The wind in force for this variation (null while the Turbines working copy is not this AOI's). */
  wind: WindSetting | null;
  sections: readonly AoiSection[];
  editing: boolean;
  /** An abandoned AOI or a variation in the bin: nothing is saved by itself. */
  readOnly?: boolean;
  /** The layout's centre when the Bureau rose held is for another point (the layout changed, or an older rose); else null. */
  moved?: [number, number] | null;
  /** The variation has turbines: its rose, and so its spacing direction, is not changed by itself. */
  hasTurbines?: boolean;
}

/** Whether the rose should be fetched now. */
export function wantsBomRose(s: AutoState): boolean {
  return s.capability === true && !!s.aoiId && !!s.variationId && !!s.wind && (!s.wind.rose || (s.wind.rose.source === 'bom' && !!s.moved && !s.hasTurbines)) && !s.editing && !s.readOnly && (s.sections.includes('wind') || s.sections.includes('turbines'));
}

export interface BomDeps {
  post(aoiId: string, variationId: string, replace: boolean): Promise<{ kept: boolean; dominant: number | null }>;
  /** Unsaved turbine changes first, so the new version builds on them. */
  flush(): Promise<void>;
  refresh(aoiId: string): Promise<void>;
  /** A plain message for the Wind section (null clears it). */
  report(message: string | null): void;
}

export function createBomAuto(deps: BomDeps): { check(s: AutoState): Promise<void>; switchTo(aoiId: string, variationId: string): Promise<void>; busy(): boolean } {
  const tried = new Set<string>();
  let running = false;
  const run = async (aoiId: string, variationId: string, replace: boolean): Promise<void> => {
    running = true;
    try {
      await deps.flush();
      const r = await deps.post(aoiId, variationId, replace);
      deps.report(r.kept ? 'The Bureau of Meteorology rose is saved; your own direction stays (use the rose’s direction below if you want it).' : null);
      await deps.refresh(aoiId);
    } catch (error) {
      const code = (error as { code?: string }).code;
      // Another source's rose appeared meanwhile: it is kept, nothing to say.
      if (code !== 'has-rose') deps.report(`No Bureau of Meteorology wind rose was saved: ${(error as Error).message}`);
    } finally {
      running = false;
    }
  };
  return {
    async check(s) {
      if (running || !wantsBomRose(s)) return;
      const key = `${s.aoiId}/${s.variationId}${s.wind?.rose ? `@${s.moved}` : ''}`;
      if (tried.has(key)) return;
      tried.add(key);
      await run(s.aoiId!, s.variationId!, false);
    },
    async switchTo(aoiId, variationId) {
      if (running) return;
      tried.add(`${aoiId}/${variationId}`);
      await run(aoiId, variationId, true);
    },
    busy: () => running,
  };
}
