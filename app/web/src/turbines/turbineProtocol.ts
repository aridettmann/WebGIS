// Messages between the main thread and the turbine worker (available land, problems, "why can't I put one here",
// generation with progress and cancel), and the worker's side as a plain object so it can be tested without a
// Worker. All maths comes from @webgis/geometry (land, turbines).
import { LandSession, type ExclusionReason, type LandInput, type MultiPolygon, type RuleState } from '@webgis/geometry/land';
import { LAND_RULE_KEYS, type LandRuleKey } from '@webgis/geometry/rules';
import { siteScorer, terrainMeasures } from '@webgis/geometry/terrain';
import {
  GenerationCancelled,
  findProblems,
  generateLayout,
  type ExistingSpacing,
  type GenerateResult,
  type StoredTurbine,
  type TurbineModel,
  type TurbineProblem,
  type WindSetting,
} from '@webgis/geometry/turbines';

export interface ProblemsInput {
  turbines: StoredTurbine[];
  model: TurbineModel;
  wind: WindSetting;
}

export type TurbineRequest =
  | { kind: 'land'; seq: number; input: LandInput }
  | ({ kind: 'problems'; seq: number } & ProblemsInput)
  | { kind: 'why'; seq: number; lon: number; lat: number }
  | ({ kind: 'generate'; seq: number } & ProblemsInput)
  | { kind: 'cancel'; seq: number };

/** What the main thread keeps of a land result (plain data; the worker keeps the indexes). */
export interface LandSummary {
  boundaryHa: number;
  availableHa: number;
  available: MultiPolygon | null;
  rules: RuleState[];
  /** Rules that are on but whose shapes have not arrived: the land is not final yet. */
  waitingFor: LandRuleKey[];
  /** Exclusion shape (within the AOI) of each rule that is on. */
  exclusions: Partial<Record<LandRuleKey, MultiPolygon | null>>;
  /** Brolga movement corridors outside every wetland buffer (drawn apart in Brolga & wetlands). */
  corridors?: MultiPolygon | null;
  ms: number;
  recomputed: string[];
}

export type TurbineReply =
  | { kind: 'land'; seq: number; land: LandSummary; problems: TurbineProblem[] | null }
  | { kind: 'problems'; seq: number; problems: TurbineProblem[] }
  | { kind: 'why'; seq: number; reasons: ExclusionReason[] }
  | { kind: 'progress'; seq: number; fraction: number; message: string }
  | { kind: 'generated'; seq: number; result: GenerateResult; problems: TurbineProblem[]; ms: number }
  | { kind: 'error'; seq: number; error: string; cancelled?: boolean };

/** The worker's side: one land session, the last turbines (problems follow the land), one generation at a time. */
export function createTurbineEngine(reply: (message: TurbineReply) => void): { handle(req: TurbineRequest): void } {
  const session = new LandSession();
  let land: ReturnType<LandSession['update']> | null = null;
  let last: ProblemsInput | null = null;
  /** Terrain screening's site score (tie-break in generation), for the last grid while the rule is on. */
  let scorer: { id: string; score: (x: number, y: number) => number } | null = null;
  let terrainOn: { id: string; grid: NonNullable<LandInput['terrain']> } | null = null;
  const siteScore = (): ((x: number, y: number) => number) | undefined => {
    if (!terrainOn) return undefined;
    if (scorer?.id !== terrainOn.id) scorer = { id: terrainOn.id, score: siteScorer(terrainOn.grid, terrainMeasures(terrainOn.grid)) };
    return scorer.score;
  };
  const running = new Map<number, { aborted: boolean }>();
  /**
   * The existing wind farms' turbines in force: those of the last land input while "Existing turbines' spacing" is on
   * (none while it is off). The problem check and the generator treat them as fixed neighbours.
   */
  let existing: readonly ExistingSpacing[] = [];
  const problemsNow = (): TurbineProblem[] | null => (last ? findProblems(last.turbines, last.model, last.wind, land && land.waitingFor.length === 0 ? land : null, existing) : null);

  return {
    handle(req: TurbineRequest): void {
      try {
        switch (req.kind) {
          case 'land': {
            land = session.update(req.input);
            existing = req.input.rules.existingTurbines?.on ? (req.input.existingTurbines ?? []) : [];
            terrainOn = req.input.rules.terrain?.on && req.input.terrain ? { id: req.input.terrain.id, grid: req.input.terrain } : null;
            const exclusions: LandSummary['exclusions'] = {};
            for (const key of LAND_RULE_KEYS) if (land.rules.find((r) => r.key === key)?.on) exclusions[key] = land.exclusion(key);
            reply({
              kind: 'land',
              seq: req.seq,
              land: { boundaryHa: land.boundaryHa, availableHa: land.availableHa, available: land.available, rules: land.rules, waitingFor: land.waitingFor, exclusions, corridors: land.corridors(), ms: land.timing.ms, recomputed: land.timing.recomputed },
              problems: problemsNow(),
            });
            return;
          }
          case 'problems':
            last = { turbines: req.turbines, model: req.model, wind: req.wind };
            reply({ kind: 'problems', seq: req.seq, problems: problemsNow()! });
            return;
          case 'why':
            reply({ kind: 'why', seq: req.seq, reasons: land ? land.whyExcluded(req.lon, req.lat) : [] });
            return;
          case 'cancel': {
            const r = running.get(req.seq);
            if (r) r.aborted = true;
            return;
          }
          case 'generate': {
            if (!land) {
              reply({ kind: 'error', seq: req.seq, error: 'The available land is not ready yet.' });
              return;
            }
            const signal = { aborted: false };
            running.set(req.seq, signal);
            const start = Date.now();
            const lookup = land;
            const score = siteScore();
            const fixed = existing;
            // Progress to the main thread at most about 12 times a second (and whenever the wording changes).
            let posted = { at: 0, message: '' };
            const progress = (p: { fraction: number; message: string }): void => {
              const now = Date.now();
              const words = p.message.replace(/\d[\d,]*/g, '');
              if (p.fraction < 1 && words === posted.message && now - posted.at < 80) return;
              posted = { at: now, message: words };
              reply({ kind: 'progress', seq: req.seq, fraction: p.fraction, message: p.message });
            };
            void generateLayout(
              { land: lookup.fillableLand(), model: req.model, wind: req.wind, turbines: req.turbines, ...(score ? { siteScore: score } : {}), ...(fixed.length ? { existing: fixed } : {}) },
              { signal, onProgress: progress },
            )
              .then((result) => {
                last = { turbines: result.turbines, model: req.model, wind: req.wind };
                reply({ kind: 'generated', seq: req.seq, result, problems: findProblems(result.turbines, req.model, req.wind, lookup, fixed), ms: Date.now() - start });
              })
              .catch((error: unknown) =>
                reply({ kind: 'error', seq: req.seq, error: error instanceof Error ? error.message : String(error), cancelled: error instanceof GenerationCancelled }),
              )
              .finally(() => running.delete(req.seq));
            return;
          }
        }
      } catch (error) {
        reply({ kind: 'error', seq: req.seq, error: error instanceof Error ? error.message : String(error) });
      }
    },
  };
}
