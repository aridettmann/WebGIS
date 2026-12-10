// Web Worker: finds the access tracks off the main thread, so the map and the panel stay usable. One worker per run:
// Cancel ends it (trackRun.ts).
import { planAccessTracksSync, type AccessTrackInput } from '@webgis/geometry/accessTracks';
import { takeEpsg } from '../projection';
import type { TrackReply } from './trackRun';

const post = (m: TrackReply): void => (self as unknown as Worker).postMessage(m);

self.onmessage = (event: MessageEvent<{ input: AccessTrackInput }>) => {
  takeEpsg(event.data); // the open AOI's MGA zone
  let last = 0;
  try {
    const result = planAccessTracksSync(event.data.input, (p) => {
      const now = performance.now();
      if (now - last < 80) return;
      last = now;
      post({ kind: 'progress', fraction: p.fraction, message: p.message });
    });
    post({ kind: 'done', result });
  } catch (error) {
    post({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
  }
};
