// Turbines that already stand near the open AOI (owner, 30 Nov 2026: "put the ellipses on turbines that already
// exist ... like on operational wind farms"): the RenewMap wind turbine points (catalogue layer `wind-turbines`, read
// from its source by GET /api/reference/wind-turbines) within 10 km of the AOI boundary, operating ones and, in a
// lighter style, ones being built. Which points count and each one's ellipse are worked out in
// @webgis/geometry/existingTurbines (shared with the worker's "Existing turbines' spacing" land rule and the server's
// exports); this file adds the words for the legend. Drawing them is turbineMap.ts; loading them is
// existingTurbineLoader.ts. Preliminary prospecting information only.
import { spacingOf, type TurbineModel, type WindSetting } from '@webgis/geometry/turbines';
import { EXISTING_SIZE_DEFAULTS, type ExistingSize } from '@webgis/geometry/rules';
import { EXISTING_SEARCH_M, existingModel, type ExistingStage, type ExistingTurbine } from '@webgis/geometry/existingTurbines';

export { EXISTING_SEARCH_M, EXISTING_TURBINES_LAYER, countedExisting, existingModel, existingNear, existingSpacings, rotorOf, stageOf, typicalRotor, type ExistingStage, type ExistingTurbine } from '@webgis/geometry/existingTurbines';

/** What the turbine working copy holds: the existing turbines for one AOI boundary search box. */
export interface ExistingTurbines {
  /** AOI id and search box the list is for. */
  key: string;
  status: 'loading' | 'ready' | 'error';
  list: ExistingTurbine[];
}

export interface ExistingSummary {
  stage: ExistingStage;
  count: number;
  /** "Toora Wind Farm", "Delburn Wind Farm and 2 others". */
  projects: string;
  /** The legend row's detail: how many, which farms, how the ellipses are sized and turned. */
  detail: string;
}

const n = (v: number): string => v.toLocaleString('en-AU');

/** One summary per stage present (operating first). */
export function existingSummaries(list: readonly ExistingTurbine[], aoiModel: TurbineModel, wind: WindSetting, size: ExistingSize = EXISTING_SIZE_DEFAULTS): ExistingSummary[] {
  const d = `${n(size.alongD)} diameters along the wind and ${n(size.acrossD)} across, at least the minimum distance`;
  const out: ExistingSummary[] = [];
  for (const stage of ['operating', 'building'] as const) {
    const mine = list.filter((t) => t.stage === stage);
    if (!mine.length) continue;
    const names = [...new Set(mine.map((t) => t.project))];
    const projects = names.length <= 2 ? names.join(' and ') : `${names[0]} and ${n(names.length - 1)} others`;
    const own = mine.filter((t) => t.rotorM !== null).length;
    const rotors = [...new Set(mine.flatMap((t) => (t.rotorM === null ? [] : [t.rotorM])))].sort((a, b) => a - b);
    const rotorWords = rotors.length === 1 ? `${n(rotors[0]!)} m` : `${n(rotors[0] ?? 0)}–${n(rotors[rotors.length - 1] ?? 0)} m`;
    const sized =
      own === mine.length
        ? `sized from each turbine's own rotor (${rotorWords}, ${d})`
        : own === 0
          ? `sized from this AOI's turbine rotor (${n(aoiModel.rotorM)} m, ${d}): the data has no rotor size`
          : `${n(own)} sized from their own rotor (${rotorWords}), ${n(mine.length - own)} from this AOI's turbine rotor (${n(aoiModel.rotorM)} m); ${d}`;
    const noun = mine.length === 1 ? 'turbine' : 'turbines';
    const what = stage === 'operating' ? `operating ${noun}` : `${noun} being built`;
    out.push({
      stage,
      count: mine.length,
      projects,
      detail: `${n(mine.length)} ${what} within ${n(EXISTING_SEARCH_M / 1000)} km (${projects}, RenewMap); ${sized}; turned to this AOI's wind (from ${n(wind.fromDeg)}°). ${
        stage === 'building' && !size.building
          ? 'Not counted: “Existing turbines’ spacing” is set to leave out turbines being built (What limits the land).'
          : 'While “Existing turbines’ spacing” is on (What limits the land), no turbine is placed inside them and the problem check flags any that are.'
      }`,
    });
  }
  return out;
}

/** The line under "Show the spacing ellipse around every turbine" about the existing turbines. */
export function existingWords(existing: Pick<ExistingTurbines, 'status' | 'list'>): string {
  const km = n(EXISTING_SEARCH_M / 1000);
  if (existing.status === 'loading') return 'Looking for existing wind farm turbines nearby…';
  if (existing.status === 'error') return 'Existing wind farm turbines nearby could not be read, so their ellipses are not shown.';
  if (!existing.list.length) return `No operating or being-built wind farm turbines within ${km} km.`;
  const operating = existing.list.filter((t) => t.stage === 'operating').length;
  const building = existing.list.length - operating;
  const parts = [operating ? `${n(operating)} operating` : '', building ? `${n(building)} being built` : ''].filter(Boolean).join(' and ');
  return `Also drawn (white) around ${parts} wind farm ${existing.list.length === 1 ? 'turbine' : 'turbines'} within ${km} km.`;
}

/**
 * The ellipse an existing turbine of `rotorM` gets at this size, in words: "≈ 1,000 m × 375 m for a 125 m rotor"
 * (how far it reaches from the turbine along the wind × across it, as drawn; at least the AOI's minimum distance).
 */
export function existingSizeWords(rotorM: number, aoiModel: TurbineModel, size: Pick<ExistingSize, 'alongD' | 'acrossD'>): string {
  const s = spacingOf(existingModel({ rotorM }, aoiModel, size));
  return `≈ ${n(Math.round(s.alongM))} m × ${n(Math.round(s.acrossM))} m for a ${n(rotorM)} m rotor`;
}
