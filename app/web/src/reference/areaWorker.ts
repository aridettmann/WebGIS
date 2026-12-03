// The worker for reference/areas.ts: the area of each category on the AOI, off the page.
import { takeEpsg } from '../projection';
import { areasHere, type AreaJob } from './areas';

self.onmessage = (e: MessageEvent<AreaJob>) => {
  takeEpsg(e.data); // the open AOI's MGA zone (projection.ts)
  const { id, epsg: _epsg, ...job } = e.data as AreaJob & { epsg?: unknown };
  try {
    (self as unknown as Worker).postMessage({ id, rows: areasHere(job) });
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
