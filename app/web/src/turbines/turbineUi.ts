// What the Turbines screens add on top of the engine (turbineActions): edit mode, selection, the open card, the
// problem walk-through, keep-out drawing and the legend switches. Kept in its own small store so the engine's
// working copy stays as it is. Pure helpers are exported for tests. Preliminary prospecting information only.
import { create } from 'zustand';
import type { ExclusionReason } from '@webgis/geometry/land';
import type { LandRuleKey } from '@webgis/geometry/rules';
import type { TurbineProblem } from '@webgis/geometry/turbines';
import { problemTurbines } from './turbineState';

/** Legend rows of the Turbines section that can be switched off. */
export type TurbineRow = 'turbines' | 'free' | 'excluded' | 'keepOuts' | 'ellipses' | 'limits';

/** Free land on; excluded land, spacing ellipses and "Show available land constraints" off. */
/** Every row, for a section that shows the turbines alone. */
export const TURBINE_ROWS: readonly TurbineRow[] = ['turbines', 'free', 'excluded', 'keepOuts', 'ellipses', 'limits'];
export const DEFAULT_HIDDEN: readonly TurbineRow[] = ['excluded', 'ellipses', 'limits'];

export type TurbineCard =
  | { kind: 'turbine'; id: string }
  | { kind: 'why'; lon: number; lat: number; reasons: ExclusionReason[] | null }
  | { kind: 'keepOut'; id: string; lon: number; lat: number };

export interface TurbineUi {
  /** The AOI this belongs to (reset when another AOI opens). */
  aoiId: string | null;
  hidden: readonly TurbineRow[];
  /** Constraints unticked in the list under "Show available land constraints". */
  limitsHidden: readonly LandRuleKey[];
  edit: boolean;
  selection: string[];
  card: TurbineCard | null;
  /** Walking through problem turbines: the index in `problemList`. */
  problemAt: number | null;
  /** Drawing a keep-out area: the corners so far (null when not drawing). */
  drawing: number[][] | null;
  /** Where the map should go; `seq` changes for each request. */
  camera: { center: [number, number]; zoom: number | null; seq: number } | null;
  /** The last drag's cost per frame (ms), for measuring. */
  dragFrameMs: number[];
  /** The 3D view (turbines at true size, draggable; owner, 27 Nov 2026), and its eye-level / back-up requests. */
  view3d: boolean;
  eye: number;
  rise: number;
}

export const initialUi = (aoiId: string | null = null, hidden: readonly TurbineRow[] = DEFAULT_HIDDEN): TurbineUi => ({
  aoiId,
  hidden,
  limitsHidden: [],
  edit: false,
  selection: [],
  card: null,
  problemAt: null,
  drawing: null,
  camera: null,
  dragFrameMs: [],
  view3d: false,
  eye: 0,
  rise: 0,
});

export const useTurbineUi = create<TurbineUi>()(() => initialUi());

/** Problem turbines in turbine order, each with its problems in words. */
export function problemList(problems: readonly TurbineProblem[]): { id: string; messages: string[] }[] {
  return [...problemTurbines(problems)].map(([id, list]) => ({ id, messages: [...new Set(list.map((p) => p.message))] }));
}

/** "3 problems" / "1 problem" / "" (no words when there are none). */
export const problemsText = (n: number): string => (n === 0 ? '' : `${n.toLocaleString('en-AU')} ${n === 1 ? 'problem' : 'problems'}`);

/** "49 turbines · 333 MW · 2 problems" ("no problems" left out). */
export function headlineText(turbines: number, mw: number, problems: number): string {
  // Whole megawatts once the total is large ("1,156 MW"); one decimal for small totals ("13.6 MW").
  const mwText = `${mw.toLocaleString('en-AU', { maximumFractionDigits: mw >= 100 ? 0 : 1 })} MW`;
  const parts = [`${turbines.toLocaleString('en-AU')} ${turbines === 1 ? 'turbine' : 'turbines'}`, mwText];
  if (problems > 0) parts.push(problemsText(problems));
  return parts.join(' · ');
}

/** "Free land: 4,917 of 15,577 ha". */
export const freeLandText = (availableHa: number, boundaryHa: number): string =>
  `Free land: ${Math.round(availableHa).toLocaleString('en-AU')} of ${Math.round(boundaryHa).toLocaleString('en-AU')} ha`;

/** "houses, transmission lines": the rules that take the most land (on, and taking some), largest first. */
export function biggestLimits(rows: readonly { name: string; on: boolean; excludedHa: number | null }[], k = 2): string[] {
  return rows
    .filter((r) => r.on && (r.excludedHa ?? 0) > 0.5)
    .sort((a, b) => (b.excludedHa ?? 0) - (a.excludedHa ?? 0))
    .slice(0, k)
    .map((r) => r.name.charAt(0).toLowerCase() + r.name.slice(1));
}

/** The why-card's words: nothing for free land, the rules otherwise ("Outside the AOI" is left to the caller). */
export function whyWords(reasons: readonly ExclusionReason[]): string[] {
  return [...new Set(reasons.map((r) => r.label))];
}
