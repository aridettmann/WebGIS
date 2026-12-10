// Turbines that already stand near an AOI (owner, 30 Nov 2026: "put the ellipses on turbines that already exist ...
// like on operational wind farms"; "the turbine ellipses should affect the available land constraint"): the RenewMap
// wind turbine points (catalogue layer `wind-turbines`) within 10 km of the AOI boundary, operating or being built,
// and the spacing ellipse each is given. Pure, so the browser (map, worker) and the server (exports) agree. The
// "Existing turbines' spacing" land rule (land.ts) leaves the ellipses out of the free land; the problem check and
// the layout generator (turbines.ts) keep new turbines out of them. Preliminary prospecting information only.
import type { MultiPolygon, Polygon } from './land.ts';
import { distancesToAoi, type RefFeature } from './reference.ts';
import { EXISTING_SIZE_DEFAULTS, type ExistingSize } from './rules.ts';
import { ellipseAngleDeg, spacingOf, type ExistingSpacing, type TurbineModel, type WindSetting } from './turbines.ts';

export const EXISTING_TURBINES_LAYER = 'wind-turbines';
/** How far from the AOI boundary existing turbines are looked for. */
export const EXISTING_SEARCH_M = 10_000;

/** Operating (RenewMap "Operating"), or being built ("Construction", "Commissioning"). */
export type ExistingStage = 'operating' | 'building';

export interface ExistingTurbine {
  id: string;
  lon: number;
  lat: number;
  project: string;
  stage: ExistingStage;
  /** The turbine's own rotor diameter from the data (null when the data has none). */
  rotorM: number | null;
  /** RenewMap's project id, when the data has it. */
  projectId?: string;
}

/** The stage a RenewMap `project_status` counts as; null for development, abandoned and anything else. */
export function stageOf(status: unknown): ExistingStage | null {
  const s = typeof status === 'string' ? status.trim().toLowerCase() : '';
  if (s === 'operating' || s === 'operational' || s === 'commissioned') return 'operating';
  if (s === 'construction' || s === 'under construction' || s === 'commissioning') return 'building';
  return null;
}

/** A plausible rotor diameter in metres (the source stores text such as "162"), else null. */
export function rotorOf(raw: unknown): number | null {
  const v = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  return Number.isFinite(v) && v >= 20 && v <= 300 ? Math.round(v * 10) / 10 : null;
}

/** The operating and being-built turbine points within `m` of the AOI boundary (inside included). */
export function existingNear(boundary: Polygon | MultiPolygon, features: readonly RefFeature[], m = EXISTING_SEARCH_M): ExistingTurbine[] {
  const points = features.filter((f) => f.g?.type === 'Point' && stageOf(f.a?.project_status) !== null);
  const d = distancesToAoi(boundary, points);
  const out: ExistingTurbine[] = [];
  points.forEach((f, i) => {
    if (!(d[i]! <= m)) return;
    const [lon, lat] = f.g.coordinates as number[];
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
    const project = typeof f.a?.project_name === 'string' && f.a.project_name.trim() ? f.a.project_name.trim() : 'Unnamed wind farm';
    out.push({ id: f.id, lon: lon!, lat: lat!, project, stage: stageOf(f.a?.project_status)!, rotorM: rotorOf(f.a?.rotor_diam), ...(typeof f.a?.project_id === 'string' && f.a.project_id ? { projectId: f.a.project_id } : {}) });
  });
  return out;
}

/** The existing turbines that are not this project's own (an AOI showing a real project's layout; accionaProjects.ts). */
export const otherProjects = <T extends Pick<ExistingTurbine, 'projectId'>>(list: readonly T[], projectId: string): T[] => list.filter((t) => t.projectId !== projectId);

/**
 * The machine an existing turbine's ellipse is worked out for: its own rotor when the data has one, else the AOI's
 * rotor; `size.alongD` diameters along the wind and `size.acrossD` across (8 and 3 unless changed in "Existing
 * turbines' spacing"), at least the AOI's minimum distance (spacingOf).
 */
export function existingModel(t: Pick<ExistingTurbine, 'rotorM'>, aoiModel: TurbineModel, size: Pick<ExistingSize, 'alongD' | 'acrossD'> = EXISTING_SIZE_DEFAULTS): TurbineModel {
  const rotorM = t.rotorM ?? aoiModel.rotorM;
  return { ...aoiModel, rotorM, spacing: { alongM: size.alongD * rotorM, acrossM: size.acrossD * rotorM } };
}

/** The existing turbines that count: operating ones, and those being built unless `size.building` is false. */
export const countedExisting = <T extends Pick<ExistingTurbine, 'stage'>>(list: readonly T[], size: Pick<ExistingSize, 'building'> = EXISTING_SIZE_DEFAULTS): T[] =>
  size.building ? [...list] : list.filter((t) => t.stage === 'operating');

/**
 * Each existing turbine that counts (countedExisting) with its spacing ellipse (as drawn): sized by existingModel,
 * turned to the AOI's wind.
 */
export function existingSpacings(list: readonly ExistingTurbine[], aoiModel: TurbineModel, wind: WindSetting, size: ExistingSize = EXISTING_SIZE_DEFAULTS): ExistingSpacing[] {
  const angleDeg = ellipseAngleDeg(wind.fromDeg);
  return countedExisting(list, size).map((t) => {
    const s = spacingOf(existingModel(t, aoiModel, size));
    return { id: t.id, lon: t.lon, lat: t.lat, project: t.project, stage: t.stage, rotorM: t.rotorM, alongM: s.alongM, acrossM: s.acrossM, angleDeg };
  });
}

/** The most common rotor among the existing turbines (the larger on a tie), else null. */
export function typicalRotor(list: readonly Pick<ExistingTurbine, 'rotorM'>[]): number | null {
  const count = new Map<number, number>();
  for (const t of list) if (t.rotorM !== null) count.set(t.rotorM, (count.get(t.rotorM) ?? 0) + 1);
  let best: number | null = null;
  for (const [r, c] of count) if (best === null || c > count.get(best)! || (c === count.get(best)! && r > best)) best = r;
  return best;
}
