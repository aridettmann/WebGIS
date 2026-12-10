// Messages between the editor and the preview worker, and the main-thread side that sends them.
import type { MultiPolygon, Polygon } from 'geojson';
import type { Position } from './draft';
import type { SplitSideView } from './editorState';
import type { LandPiece, PreviewDerived } from './preview';

export interface LayoutRequest {
  seq: number;
  /** `update`: the session's live preview. `once`: a separate one-off calculation. */
  kind: 'update' | 'once';
  gapJoinM: number;
  /** Pieces the worker has not been sent before. */
  add: LandPiece[];
  /** The full set of piece keys wanted. */
  keys: string[];
  /** Dwelling points to label against the new outline (sent only when they change; replaces the last list). */
  points?: DwellingPointLite[];
  pointsVersion?: number;
}

/** A dwelling point as the worker needs it: labelled internal/external and "within 2 km" after each update. */
export interface DwellingPointLite {
  key: string;
  lon: number;
  lat: number;
}

/** Cut a property: both sides (`keep` absent), or only the kept side. */
export interface SplitRequest {
  seq: number;
  kind: 'split';
  property: Polygon | MultiPolygon;
  line: Position[];
  keep?: Position;
}

export type WorkerRequest = LayoutRequest | SplitRequest;

export interface SplitAnswer {
  left?: SplitSideView;
  right?: SplitSideView;
  kept?: MultiPolygon;
  /** A plain message when the cut cannot be made. */
  error?: string;
  ms: number;
}

export type WorkerReply =
  | { seq: number; derived: PreviewDerived; ms: number; op: string; placement?: Uint8Array; pointsVersion?: number; dwMs?: number }
  | { seq: number; split: SplitAnswer; ms: number }
  | { seq: number; error: string; ms: number };

export interface PreviewResult {
  /** Keys the result was calculated for. */
  keys: string[];
  derived: PreviewDerived | null;
  error: string | null;
  ms: number;
  /** Placement of the dwelling points (bit 1 internal, bit 2 within the search distance), and for which list. */
  placement: Uint8Array | null;
  pointsVersion: number | null;
}

/** The part of a Worker the client needs (a fake stands in for it in tests). */
export interface WorkerLike {
  postMessage(message: WorkerRequest): void;
  onmessage: ((event: MessageEvent<WorkerReply>) => void) | null;
  terminate(): void;
}

/**
 * Sends the wanted pieces to the worker. Only one live update is in flight at a time; while it runs,
 * newer wishes replace each other and only the newest is sent next. A result is delivered only if
 * nothing newer has been asked for since (late answers never replace newer state, spec rule 17).
 */
export class PreviewClient {
  private readonly worker: WorkerLike;
  private gapJoinM: number;
  private readonly sent = new Set<string>();
  private seq = 0;
  private busy: { seq: number; keys: string[] } | null = null;
  private waiting: LandPiece[] | null = null;
  /** The last pieces asked for, so new dwelling points can be labelled against the same outline. */
  private lastWanted: LandPiece[] | null = null;
  private points: DwellingPointLite[] = [];
  private pointsVersion = 0;
  private pointsSent = 0;
  private readonly once = new Map<number, { keys: string[]; resolve: (r: PreviewResult) => void }>();
  private readonly splits = new Map<number, (answer: SplitAnswer) => void>();
  onResult: (result: PreviewResult) => void = () => undefined;
  readonly timings: { op: string; ms: number; pieces: number }[] = [];

  constructor(worker: WorkerLike, gapJoinM: number) {
    this.worker = worker;
    this.gapJoinM = gapJoinM;
    worker.onmessage = (event) => this.receive(event.data);
  }

  /** Whether a calculation is running or waiting. */
  get pending(): boolean {
    return this.busy !== null || this.waiting !== null;
  }

  /** A new gap-joining distance: the next update works the whole outline out again with it. */
  setGap(gapJoinM: number): void {
    this.gapJoinM = gapJoinM;
  }

  private post(kind: LayoutRequest['kind'], wanted: LandPiece[], gapJoinM = this.gapJoinM): { seq: number; keys: string[] } {
    const add = wanted.filter((p) => !this.sent.has(p.key));
    add.forEach((p) => this.sent.add(p.key));
    const req: LayoutRequest = { seq: ++this.seq, kind, gapJoinM, add, keys: wanted.map((p) => p.key) };
    if (kind === 'update' && this.pointsSent !== this.pointsVersion) {
      req.points = this.points;
      req.pointsVersion = this.pointsVersion;
      this.pointsSent = this.pointsVersion;
    }
    this.worker.postMessage(req);
    return { seq: req.seq, keys: req.keys };
  }

  update(wanted: LandPiece[]): void {
    this.lastWanted = wanted;
    if (this.busy) {
      this.waiting = wanted;
      return;
    }
    this.busy = this.post('update', wanted);
  }

  /**
   * New dwelling points to label (internal/external, within 2 km) against the live outline; labelled again
   * after every update. Sends an update at once when an outline exists.
   */
  setPoints(points: DwellingPointLite[]): number {
    this.points = points;
    this.pointsVersion++;
    if (this.lastWanted) this.update(this.lastWanted);
    return this.pointsVersion;
  }

  /** A separate calculation that does not touch the live preview (the starting layout's area). */
  calculate(wanted: LandPiece[], gapJoinM?: number): Promise<PreviewResult> {
    return new Promise((resolve) => {
      const { seq, keys } = this.post('once', wanted, gapJoinM);
      this.once.set(seq, { keys, resolve });
    });
  }

  /** Cuts a property in the worker (it does not touch the live preview). */
  split(property: Polygon | MultiPolygon, line: Position[], keep?: Position): Promise<SplitAnswer> {
    return new Promise((resolve) => {
      const seq = ++this.seq;
      this.splits.set(seq, resolve);
      this.worker.postMessage({ seq, kind: 'split', property, line, ...(keep ? { keep } : {}) });
    });
  }

  private receive(reply: WorkerReply): void {
    const split = this.splits.get(reply.seq);
    if (split) {
      this.splits.delete(reply.seq);
      this.timings.push({ op: 'split', ms: reply.ms, pieces: 1 });
      if (this.timings.length > 200) this.timings.shift();
      split('split' in reply ? reply.split : { error: 'error' in reply ? reply.error : 'The cut could not be made.', ms: reply.ms });
      return;
    }
    const result = (keys: string[]): PreviewResult => ({
      keys,
      derived: 'derived' in reply ? reply.derived : null,
      error: 'error' in reply ? reply.error : null,
      ms: reply.ms,
      placement: 'derived' in reply ? (reply.placement ?? null) : null,
      pointsVersion: 'derived' in reply ? (reply.pointsVersion ?? null) : null,
    });
    const oneOff = this.once.get(reply.seq);
    if (oneOff) {
      this.once.delete(reply.seq);
      oneOff.resolve(result(oneOff.keys));
      return;
    }
    if (!this.busy || reply.seq !== this.busy.seq) return;
    const keys = this.busy.keys;
    this.busy = null;
    this.timings.push({ op: 'derived' in reply ? reply.op : 'error', ms: reply.ms, pieces: keys.length });
    if ('derived' in reply && reply.dwMs !== undefined) {
      // Labelling the dwellings is part of the worker's time above; listed on its own for measuring.
      this.timings.push({ op: 'dwellings', ms: reply.dwMs, pieces: this.points.length });
    }
    while (this.timings.length > 200) this.timings.shift();
    if (this.waiting) {
      const next = this.waiting;
      this.waiting = null;
      this.busy = this.post('update', next);
      return; // this result is already out of date
    }
    this.onResult(result(keys));
  }

  stop(): void {
    this.worker.onmessage = null;
    this.worker.terminate();
  }
}
