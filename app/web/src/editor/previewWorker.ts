// Web Worker: runs the layout preview off the main thread, so a slow calculation (large AOIs, wide gap
// joining) never freezes clicking, panning or the panel. One worker per selection session.
import { boundaryIndex, placePoints } from '@webgis/geometry/dwellings';
import { createEngine, keptSide, splitSides } from './engine';
import { Preview, type LandPiece, type PreviewDerived } from './preview';
import type { DwellingPointLite, WorkerReply, WorkerRequest } from './previewProtocol';
import { takeEpsg } from '../projection';

let preview: Preview | null = null;
let gap = -1;
/** Every piece the main thread has sent, by key (geometry is sent once per key). */
const known = new Map<string, LandPiece>();
/** Dwelling points labelled internal/external after every update (spec 02 feature 12). */
let points: DwellingPointLite[] = [];
let pointsVersion = 0;

function label(derived: PreviewDerived): { placement?: Uint8Array; pointsVersion?: number; dwMs?: number } {
  if (points.length === 0) return {};
  const start = performance.now();
  const placement = placePoints(boundaryIndex(derived.boundary), points);
  return { placement, pointsVersion, dwMs: performance.now() - start };
}

const reply = (message: WorkerReply): void => (self as unknown as Worker).postMessage(message);

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  // The open AOI's MGA zone (projection.ts). Kept pieces are in the old zone's metres, so start again if it changed.
  if (takeEpsg(req)) {
    preview = null;
    gap = -1;
  }
  if (req.kind === 'split') {
    const start = performance.now();
    const answer = req.keep ? keptSide(req.property, req.line, req.keep) : splitSides(req.property, req.line);
    const ms = performance.now() - start;
    return reply({ seq: req.seq, split: { ...answer, ms }, ms });
  }
  for (const piece of req.add) known.set(piece.key, piece);
  if (req.points) {
    points = req.points;
    pointsVersion = req.pointsVersion ?? 0;
  }
  const wanted = req.keys.flatMap((k) => known.get(k) ?? []);
  const start = performance.now();
  try {
    if (req.kind === 'once') {
      const engine = createEngine(req.gapJoinM);
      if (!engine) throw new Error('The gap-joining setting cannot be used.');
      const derived = new Preview(engine).update(wanted);
      return reply({ seq: req.seq, derived, ms: performance.now() - start, op: 'once' });
    }
    if (!preview || gap !== req.gapJoinM) {
      const engine = createEngine(req.gapJoinM);
      if (!engine) throw new Error('The gap-joining setting cannot be used.');
      preview = new Preview(engine);
      gap = req.gapJoinM;
    }
    const derived = preview.update(wanted);
    const last = preview.timings.at(-1);
    const labels = label(derived);
    reply({ seq: req.seq, derived, ms: performance.now() - start, op: last?.op ?? 'set', ...labels });
  } catch (error) {
    reply({ seq: req.seq, error: error instanceof Error ? error.message : String(error), ms: performance.now() - start });
  }
};
