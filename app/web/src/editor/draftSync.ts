// Writes the draft to the server as the person works: debounced, one request at a time, in order,
// so a late save can never bring back a draft that Finish or Cancel has already deleted.

export interface DraftTransport {
  put(draft: unknown): Promise<void>;
  remove(): Promise<void>;
}

export const DRAFT_SAVE_DELAY_MS = 400;

export class DraftSync {
  private readonly transport: DraftTransport;
  private readonly delay: number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: unknown = undefined;
  private chain: Promise<void> = Promise.resolve();
  /** Called when a save fails (the draft stays in memory and is saved again with the next change). */
  onError: (error: unknown) => void = () => undefined;

  constructor(transport: DraftTransport, delay = DRAFT_SAVE_DELAY_MS) {
    this.transport = transport;
    this.delay = delay;
  }

  private enqueue(run: () => Promise<void>): Promise<void> {
    this.chain = this.chain.then(run).catch((error: unknown) => this.onError(error));
    return this.chain;
  }

  /** Saves `draft` after a short pause; a newer draft replaces one still waiting. */
  save(draft: unknown): void {
    this.pending = draft;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delay);
  }

  /** Saves a waiting draft now. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (this.pending === undefined) return this.chain;
    const draft = this.pending;
    this.pending = undefined;
    return this.enqueue(() => this.transport.put(draft));
  }

  /** Drops any waiting save and deletes the stored draft after saves already sent. */
  discard(): Promise<void> {
    clearTimeout(this.timer);
    this.pending = undefined;
    return this.enqueue(() => this.transport.remove());
  }
}
