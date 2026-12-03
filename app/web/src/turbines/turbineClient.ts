// The main-thread side of the turbine worker. Land updates are "latest wins": one runs at a time, newer wishes
// replace each other while it runs, and a result is delivered only when nothing newer has been asked for (late
// answers never replace newer state). Problems follow the same rule. Generation reports progress and can be
// cancelled; only one runs at a time.
import type { ExclusionReason, LandInput } from '@webgis/geometry/land';
import { GenerationCancelled, type GenerateResult, type TurbineProblem } from '@webgis/geometry/turbines';
import type { LandSummary, ProblemsInput, TurbineReply, TurbineRequest } from './turbineProtocol';

/** The part of a Worker the client needs (a fake stands in for it in tests). */
export interface TurbineWorkerLike {
  postMessage(message: TurbineRequest): void;
  onmessage: ((event: MessageEvent<TurbineReply>) => void) | null;
  terminate(): void;
}

export interface GenerateProgressView {
  fraction: number;
  message: string;
}

export class TurbineEngineClient {
  private readonly worker: TurbineWorkerLike;
  private seq = 0;
  private landBusy: number | null = null;
  private landWaiting: LandInput | null = null;
  private lastProblems = 0;
  private readonly whys = new Map<number, (r: ExclusionReason[]) => void>();
  private generation: { seq: number; resolve: (r: { result: GenerateResult; problems: TurbineProblem[]; ms: number }) => void; reject: (e: Error) => void; onProgress?: (p: GenerateProgressView) => void } | null = null;
  /** A land result (with the problems of the last turbines sent, when there are any). */
  onLand: (land: LandSummary, problems: TurbineProblem[] | null) => void = () => undefined;
  onProblems: (problems: TurbineProblem[]) => void = () => undefined;
  onError: (message: string) => void = () => undefined;

  constructor(worker: TurbineWorkerLike) {
    this.worker = worker;
    worker.onmessage = (event) => this.receive(event.data);
  }

  /** Whether a land update is running or waiting. */
  get landPending(): boolean {
    return this.landBusy !== null || this.landWaiting !== null;
  }

  get generating(): boolean {
    return this.generation !== null;
  }

  updateLand(input: LandInput): void {
    if (this.landBusy !== null) {
      this.landWaiting = input;
      return;
    }
    this.landBusy = ++this.seq;
    this.worker.postMessage({ kind: 'land', seq: this.landBusy, input });
  }

  /** The turbines (or model / wind) changed: problems are worked out again against the current land. */
  setTurbines(input: ProblemsInput): void {
    this.lastProblems = ++this.seq;
    this.worker.postMessage({ kind: 'problems', seq: this.lastProblems, ...input });
  }

  /** Which rules cover a point (after the land requests sent so far). */
  why(lon: number, lat: number): Promise<ExclusionReason[]> {
    return new Promise((resolve) => {
      const seq = ++this.seq;
      this.whys.set(seq, resolve);
      this.worker.postMessage({ kind: 'why', seq, lon, lat });
    });
  }

  /** Fills the free land (kept turbines stay). Rejects with GenerationCancelled after `cancel()`. */
  generate(input: ProblemsInput, onProgress?: (p: GenerateProgressView) => void): Promise<{ result: GenerateResult; problems: TurbineProblem[]; ms: number }> {
    if (this.generation) this.cancel();
    return new Promise((resolve, reject) => {
      const seq = ++this.seq;
      this.generation = { seq, resolve, reject, ...(onProgress ? { onProgress } : {}) };
      this.worker.postMessage({ kind: 'generate', seq, ...input });
    });
  }

  cancel(): void {
    const g = this.generation;
    if (!g) return;
    this.worker.postMessage({ kind: 'cancel', seq: g.seq });
  }

  terminate(): void {
    this.worker.terminate();
    if (this.generation) this.generation.reject(new GenerationCancelled());
    this.generation = null;
  }

  private receive(msg: TurbineReply): void {
    switch (msg.kind) {
      case 'land': {
        if (msg.seq !== this.landBusy) return;
        this.landBusy = null;
        const next = this.landWaiting;
        this.landWaiting = null;
        if (next) {
          this.updateLand(next); // a newer wish arrived meanwhile: this result is already out of date
          return;
        }
        // Problems in this answer are for the turbines sent before it; newer ones get their own answer.
        this.onLand(msg.land, this.lastProblems < msg.seq ? msg.problems : null);
        return;
      }
      case 'problems':
        if (msg.seq === this.lastProblems) this.onProblems(msg.problems);
        return;
      case 'why':
        this.whys.get(msg.seq)?.(msg.reasons);
        this.whys.delete(msg.seq);
        return;
      case 'progress':
        if (this.generation?.seq === msg.seq) this.generation.onProgress?.({ fraction: msg.fraction, message: msg.message });
        return;
      case 'generated':
        if (this.generation?.seq === msg.seq) {
          this.generation.resolve({ result: msg.result, problems: msg.problems, ms: msg.ms });
          this.generation = null;
        }
        return;
      case 'error':
        if (this.generation?.seq === msg.seq) {
          this.generation.reject(msg.cancelled ? new GenerationCancelled() : new Error(msg.error));
          this.generation = null;
          return;
        }
        if (msg.seq === this.landBusy) {
          this.landBusy = null;
          const next = this.landWaiting;
          this.landWaiting = null;
          if (next) this.updateLand(next);
          else this.onError(msg.error);
          return;
        }
        this.onError(msg.error);
        return;
    }
  }
}
