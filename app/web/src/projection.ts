// Each AOI's own metre-based projection in the browser (@webgis/geometry/crs): the main thread works in the open
// AOI's MGA zone (aoi/aoiProjection.ts sets it), and the workers are told it with every message, so a preview,
// land or turbine answer worked out off the page uses the same zone as the page and the server. With no AOI open,
// or an AOI saved without `crs` (every Victorian AOI), it is EPSG:7855 exactly as before.
// No store or DOM imports: the workers load this file too. Preliminary prospecting information only.
import { DEFAULT_EPSG, crsText, isMgaEpsg, setWorkingEpsg, workingEpsg } from '@webgis/geometry/crs';

type Postable = { postMessage(message: never, ...rest: never[]): void };

/** Makes `worker.postMessage` add `epsg` (the working projection now) to every object it sends. Returns the worker. */
export function sendsEpsg<W extends Postable>(worker: W): W {
  const post = (worker.postMessage as (message: unknown, ...rest: unknown[]) => void).bind(worker);
  (worker as unknown as { postMessage: (message: unknown, ...rest: unknown[]) => void }).postMessage = (message, ...rest) =>
    post(message && typeof message === 'object' && !Array.isArray(message) ? { ...message, epsg: workingEpsg() } : message, ...rest);
  return worker;
}

/** In a worker: takes the projection a message carries (none = EPSG:7855). True when it differs from the last one. */
export function takeEpsg(data: unknown): boolean {
  const asked = (data as { epsg?: unknown } | null)?.epsg;
  const epsg = isMgaEpsg(asked) ? asked : DEFAULT_EPSG;
  if (epsg === workingEpsg()) return false;
  setWorkingEpsg(epsg);
  return true;
}

/** `crs=EPSG:785x` for a server request that works in metres for the open AOI; '' in EPSG:7855 (Victoria: unchanged). */
export function crsParam(): string {
  const epsg = workingEpsg();
  return epsg === DEFAULT_EPSG ? '' : `crs=${encodeURIComponent(crsText(epsg))}`;
}

/** `path` with `crs=` added when the working projection is not EPSG:7855. */
export function withCrs(path: string): string {
  const p = crsParam();
  return p ? `${path}${path.includes('?') ? '&' : '?'}${p}` : path;
}
