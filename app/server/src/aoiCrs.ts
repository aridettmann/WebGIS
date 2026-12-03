// Each AOI's own metre-based projection on the server (crs.ts in @webgis/geometry): every request under
// /api/aois/:id runs with that AOI's stored `crs` (missing = EPSG:7855, every Victorian AOI) as the working
// projection, so buffers, spacing, distances and areas worked out while answering it use the AOI's MGA zone.
// AsyncLocalStorage keeps requests for AOIs in different zones apart while they wait on files.
// Preliminary prospecting information only.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { FastifyInstance } from 'fastify';
import { aoiEpsg, readEpsg, setWorkingEpsgSource, type MgaEpsg } from '@webgis/geometry/crs';
import type { AoiStore } from './aoiStore.ts';

const context = new AsyncLocalStorage<MgaEpsg>();
setWorkingEpsgSource(() => context.getStore());

/** Runs `fn` (and everything it waits on) with `epsg` as the working projection. */
export const runInEpsg = <T>(epsg: MgaEpsg, fn: () => T): T => context.run(epsg, fn);

/**
 * Before the handler of every /api/aois/:id… route, reads the AOI's projection (kept per id: it is fixed when the
 * AOI is made) and runs the handler in it. An AOI that cannot be read is left to the handler (7855 meanwhile).
 * Other routes that work in metres for the open AOI (terrain grid, runways) take `?crs=EPSG:785x` from the browser;
 * without it they work in EPSG:7855 as before.
 */
export function registerAoiCrs(app: FastifyInstance, store: AoiStore): void {
  const known = new Map<string, MgaEpsg>();
  app.addHook('preHandler', (req, _reply, done) => {
    const id = (req.params as { id?: unknown } | undefined)?.id;
    if (typeof id !== 'string' || !(req.routeOptions.url ?? '').startsWith('/api/aois/:id')) {
      const asked = (req.query as { crs?: unknown } | undefined)?.crs;
      return asked === undefined ? done() : context.run(readEpsg(asked), done);
    }
    const hit = known.get(id);
    if (hit) return context.run(hit, done);
    store.readAoi(id).then(
      (aoi) => {
        const epsg = aoiEpsg(aoi);
        known.set(id, epsg);
        context.run(epsg, done);
      },
      () => done(),
    );
  });
}
