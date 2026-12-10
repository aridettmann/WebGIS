// The main-thread side of the access track worker: one run at a time; cancelling ends the worker.
import type { AccessTrackInput, AccessTrackResult } from '@webgis/geometry/accessTracks';
import { sendsEpsg } from '../projection';

export type TrackReply = { kind: 'progress'; fraction: number; message: string } | { kind: 'done'; result: AccessTrackResult } | { kind: 'failed'; message: string };

/** The part of a Worker a run needs (a fake stands in for it in tests). */
export interface TrackWorkerLike {
  postMessage(message: { input: AccessTrackInput }): void;
  onmessage: ((event: MessageEvent<TrackReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}

let makeWorker = (): TrackWorkerLike => sendsEpsg(new Worker(new URL('./trackWorker.ts', import.meta.url), { type: 'module' })) as unknown as TrackWorkerLike;
/** Replaceable in tests (no Worker there). */
export function setTrackWorkerFactory(factory: () => TrackWorkerLike): void {
  makeWorker = factory;
}

export interface TrackRun {
  /** The tracks, or null when cancelled. */
  result: Promise<AccessTrackResult | null>;
  cancel(): void;
}

export function runTracks(input: AccessTrackInput, onProgress: (p: { fraction: number; message: string }) => void): TrackRun {
  const worker = makeWorker();
  let stop = (): void => undefined;
  const result = new Promise<AccessTrackResult | null>((resolve, reject) => {
    const end = (act: () => void): void => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      act();
    };
    stop = () => end(() => resolve(null));
    worker.onmessage = ({ data }) => {
      if (data.kind === 'progress') onProgress(data);
      else if (data.kind === 'done') end(() => resolve(data.result));
      else end(() => reject(new Error(data.message)));
    };
    worker.onerror = (e) => end(() => reject(new Error(e.message || 'The route finder stopped.')));
    worker.postMessage({ input });
  });
  return { result, cancel: () => stop() };
}
