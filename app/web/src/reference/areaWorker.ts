// The worker for reference/areas.ts: the area of each category on the AOI, off the page.
import { areasHere, type AreaJob } from './areas';

self.onmessage = (e: MessageEvent<AreaJob>) => {
  const { id, ...job } = e.data;
  try {
    (self as unknown as Worker).postMessage({ id, rows: areasHere(job) });
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
