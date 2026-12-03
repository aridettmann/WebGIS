// Stall detection (pure): decides from long tasks and frame times whether the page is struggling.
// The browser side (safety/stallMonitor.ts) feeds it; it never turns anything off by itself.

export interface StallLimits {
  /** One task that blocks the page at least this long is a stall. */
  blockMs: number;
  /** Long tasks adding up to this much within `busyWindowMs` are a stall. */
  busyMs: number;
  busyWindowMs: number;
  /** While the map moves: this long a stretch of frames at no more than `slowFps` is a stall. */
  slowWindowMs: number;
  slowFps: number;
}

export const DEFAULT_LIMITS: StallLimits = {
  blockMs: 2000,
  busyMs: 3500,
  busyWindowMs: 6000,
  slowWindowMs: 4000,
  slowFps: 4,
};

export class StallDetector {
  private tasks: { end: number; duration: number }[] = [];
  /** Frame times of the current stretch of movement. */
  private frames: number[] = [];
  private readonly limits: StallLimits;

  constructor(limits: StallLimits = DEFAULT_LIMITS) {
    this.limits = limits;
  }

  /** A long task (from PerformanceObserver). Returns true if the page counts as stalled. */
  addLongTask(start: number, duration: number): boolean {
    const end = start + duration;
    const { blockMs, busyMs, busyWindowMs } = this.limits;
    this.tasks = this.tasks.filter((t) => t.end > end - busyWindowMs);
    this.tasks.push({ end, duration });
    if (duration >= blockMs) return true;
    // Only the part of each task inside the window counts.
    const busy = this.tasks.reduce((sum, t) => sum + Math.min(t.duration, t.end - (end - busyWindowMs)), 0);
    return busy >= busyMs;
  }

  /** A frame drawn at `time` during one stretch of movement. Returns true if frames stayed very slow. */
  addFrame(time: number): boolean {
    const { slowWindowMs, slowFps } = this.limits;
    this.frames.push(time);
    const first = this.frames[0]!;
    if (time - first < slowWindowMs) return false;
    // Only the last `slowWindowMs` counts: no more than `slowFps` frames per second over all of it.
    this.frames = this.frames.filter((t) => t >= time - slowWindowMs);
    return this.frames.length - 1 <= (slowFps * slowWindowMs) / 1000;
  }

  /** Movement stopped (or a new stretch starts): frame times are not continued across stretches. */
  endFrames(): void {
    this.frames = [];
  }

  /** After a warning, start counting afresh. */
  reset(): void {
    this.tasks = [];
    this.frames = [];
  }
}

/** The layer to name in a warning: the heaviest shown one not warned about yet in this session. */
export function layerToBlame(heaviestFirst: readonly string[], warned: ReadonlySet<string>): string | null {
  return heaviestFirst.find((id) => !warned.has(id)) ?? null;
}
