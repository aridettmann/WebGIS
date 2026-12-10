// What Access tracks asks this computer for (docs/spec/access-tracks.md), besides the land rules it already has:
//   GET /api/access-tracks/roads?bbox=       public roads with who may join them (roadClasses below)
//   GET /api/access-tracks/vegetation?bbox=  native vegetation, read in smaller pieces where there is a lot of it
//   GET /api/access-tracks/limits            the company's limits, when their file is on this computer
// The company limits are confidential: they are sent to the browser of this computer and nowhere else. They are never
// logged, saved with an AOI, exported or put in the reference folder. Nothing here is written.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AccessRoad } from '@webgis/geometry/accessTracks';
import { COMPANY_LIMIT_KEYS } from '@webgis/geometry/accessTrackPlans';
import type { RuleSourceFeature } from '@webgis/geometry/land';
import { ApiError } from './errors.ts';
import { LandRulesIndex, parseRulesBbox } from './landRulesIndex.ts';
import { parseBox } from './referenceRoutes.ts';
import type { ReferenceFeature, ReferenceSources } from './referenceSources.ts';

type Access = NonNullable<AccessRoad['access']>;

/** Road numbers by class, for one version of the land rules index (catalog/road-classes-vic.json). */
export interface RoadClasses {
  version: string;
  access: Map<number, Access>;
}

/**
 * Freeways and 4WD tracks are no public access (`none`); highways are better avoided; every road not listed is an
 * ordinary public road. Null when the list is missing or cannot be read.
 */
export function readRoadClasses(path: string): RoadClasses | null {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown; freeway?: number[]; highway?: number[]; track?: number[] };
    const access = new Map<number, Access>();
    const take = (steps: number[] | undefined, value: Access): void => {
      let n = 0;
      for (const s of steps ?? []) access.set((n += s), value);
    };
    take(raw.highway, 'avoid');
    take(raw.track, 'none');
    take(raw.freeway, 'none');
    return typeof raw.version === 'string' && access.size ? { version: raw.version, access } : null;
  } catch {
    return null;
  }
}

/** The roads with their access. `classed` false: the list does not fit this index, so every road is treated alike. */
export function roadsWithAccess(features: readonly RuleSourceFeature[], version: string | null, classes: RoadClasses | null): { roads: AccessRoad[]; classed: boolean } {
  const classed = !!classes && !!version && version.split('+').includes(classes.version);
  return {
    classed,
    roads: features.map((f) => {
      // "430:<number>" (":<piece>" when cut): Vicmap's. Other states' roads carry no class.
      const n = classed ? Number(/^430:(\d+)/.exec(f.id)?.[1] ?? NaN) : NaN;
      const access = classes?.access.get(n);
      return { id: f.id, g: f.g, ...(access ? { access } : {}) };
    }),
  };
}

/** Features of a box, the box split in four wherever there are too many in it; each once. */
export function inBoxSplit(read: (box: [number, number, number, number]) => ReferenceFeature[], box: [number, number, number, number], depth = 4): ReferenceFeature[] {
  const out = new Map<string, ReferenceFeature>();
  const visit = (b: [number, number, number, number], left: number): void => {
    try {
      for (const f of read(b)) out.set(f.id, f);
    } catch (error) {
      if (!left || !(error instanceof ApiError) || !/too many/i.test(error.message)) throw error;
      const [w, s, e, n] = b;
      const x = (w + e) / 2;
      const y = (s + n) / 2;
      for (const part of [[w, s, x, y], [x, s, e, y], [w, y, x, n], [x, y, e, n]] as [number, number, number, number][]) visit(part, left - 1);
    }
  };
  visit(box, depth);
  return [...out.values()];
}

/** The company's limits by setting name, or null when this computer does not have them. */
export function readCompanyLimits(path: string): Record<string, number> | null {
  try {
    const raw = (JSON.parse(readFileSync(path, 'utf8')) as { settings?: Record<string, unknown> }).settings ?? {};
    const out: Record<string, number> = {};
    for (const key of COMPANY_LIMIT_KEYS) if (typeof raw[key] === 'number' && Number.isFinite(raw[key])) out[key] = raw[key];
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

export function registerAccessTrackRoutes(app: FastifyInstance, o: { landRules: LandRulesIndex; references: ReferenceSources; catalogPath: string; limitsPath: string }): void {
  let classes: RoadClasses | null | undefined;
  app.get<{ Querystring: { bbox?: string } }>('/api/access-tracks/roads', async (req) => {
    classes ??= readRoadClasses(join(dirname(o.catalogPath), 'road-classes-vic.json'));
    const r = JSON.parse(o.landRules.inBoxJson('roads', parseRulesBbox(req.query.bbox))) as { version: string | null; features: RuleSourceFeature[] };
    return roadsWithAccess(r.features, r.version, classes);
  });
  app.get<{ Querystring: { bbox?: string } }>('/api/access-tracks/vegetation', async (req) => ({
    features: inBoxSplit((b) => o.references.inBox('native-vegetation', b), parseBox(req.query.bbox)).map(({ id, g }) => ({ id, g })),
  }));
  app.get('/api/access-tracks/limits', async (_req, reply) => {
    const settings = readCompanyLimits(o.limitsPath);
    void reply.header('cache-control', 'no-store');
    return settings ? { available: true, settings } : { available: false };
  });
}
