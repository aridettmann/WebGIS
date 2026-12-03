// Area of each category of shapes on the AOI, worked out off the page (26 Nov 2026: the sums for Native vegetation,
// Planning and Cultural heritage froze the page for 0.6-8 s each). The same sum as before (areaByCategory); a worker
// runs it so the map stays live while it works. Where there are no workers (tests), it runs here.
import { sendsEpsg } from '../projection';
import type { MultiPolygon, Polygon } from 'geojson';
import { aroundArea } from '@webgis/geometry/land';
import { areaByCategory, type RefFeature } from '@webgis/geometry/reference';
import { communityKey } from '../legend/communities';

/** How a shape's category is read (a function cannot be sent to a worker). */
export type CategorySpec =
  | { kind: 'all' }
  /** The fields' text joined by "|" ("" counts as no category when `emptyIsNone`). */
  | { kind: 'fields'; fields: string[]; emptyIsNone: boolean }
  /** One field's value as text; a missing value is no category. */
  | { kind: 'value'; field: string }
  /** The native vegetation community key (legend/communities.ts). */
  | { kind: 'community' };

export type AreaRow = { category: string; ha: number };

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

export function categoryOf(spec: CategorySpec): (f: RefFeature) => string | null {
  switch (spec.kind) {
    case 'all':
      return () => 'all';
    case 'fields':
      return (f) => {
        const v = spec.fields.map((k) => str(f.a?.[k])).join('|');
        return spec.emptyIsNone && v === '' ? null : v;
      };
    case 'value':
      return (f) => (f.a?.[spec.field] === undefined || f.a?.[spec.field] === null ? null : String(f.a[spec.field]));
    case 'community':
      return (f) => communityKey(f.a ?? {});
  }
}

export interface AreaJob {
  id: number;
  boundary: Polygon | MultiPolygon;
  features: readonly RefFeature[];
  spec: CategorySpec;
  /** Sum over the AOI and everything within this many metres of it (Native vegetation's 5 km) instead of the AOI. */
  aroundM?: number;
}

export function areasHere(job: Omit<AreaJob, 'id'>): AreaRow[] {
  const area = job.aroundM ? aroundArea(job.boundary, job.aroundM) : job.boundary;
  return area ? areaByCategory(area, job.features, categoryOf(job.spec)) : [];
}

let worker: Worker | null | undefined;
let nextId = 1;
const waiting = new Map<number, { ok: (rows: AreaRow[]) => void; fail: (e: unknown) => void }>();

function areaWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = typeof Worker === 'undefined' ? null : sendsEpsg(new Worker(new URL('./areaWorker.ts', import.meta.url), { type: 'module' }));
  } catch {
    worker = null;
  }
  if (worker) {
    worker.onmessage = (e: MessageEvent<{ id: number; rows?: AreaRow[]; error?: string }>) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      if (e.data.rows) w.ok(e.data.rows);
      else w.fail(new Error(e.data.error ?? 'The area could not be worked out.'));
    };
    worker.onerror = () => {
      // A broken worker: everything waiting is worked out here instead, and so is what comes later.
      worker = null;
      for (const [id, w] of waiting) {
        waiting.delete(id);
        w.fail(new Error('The area worker stopped.'));
      }
    };
  }
  return worker;
}

/**
 * The area of each category on the AOI (with `aroundM`, on the AOI and within that many metres of it), worked out in
 * the worker (here when there is none).
 */
export function areasOnAoi(boundary: Polygon | MultiPolygon, features: readonly RefFeature[], spec: CategorySpec, aroundM = 0): Promise<AreaRow[]> {
  const job = { boundary, features, spec, ...(aroundM > 0 ? { aroundM } : {}) };
  const w = areaWorker();
  if (!w) return Promise.resolve(areasHere(job));
  const id = nextId++;
  return new Promise((ok, fail) => {
    waiting.set(id, { ok, fail });
    w.postMessage({ id, ...job } satisfies AreaJob);
  }).then(
    (rows) => rows as AreaRow[],
    // The worker failed (an update replaced its file, say): work it out here.
    () => areasHere(job),
  );
}
