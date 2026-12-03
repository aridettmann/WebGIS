// Browser side of the stall watchdog (safety/watchdog.ts). Costs nothing in normal use:
// long tasks are reported by the browser itself, and frame times are only sampled while the map
// moves with heavy layers shown. It only ever shows a message; turning a layer off is the person's choice.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { actions, useStore } from '../state/store';
import { StallDetector, layerToBlame } from './watchdog';

/** Recent long tasks and background work, for `__webgisPerf()` in the browser console. */
const perfLog: { at: number; what: string; ms: number }[] = [];
export function logPerf(what: string, ms: number): void {
  perfLog.push({ at: Math.round(performance.now()), what, ms: Math.round(ms) });
  if (perfLog.length > 100) perfLog.shift();
}
(window as unknown as Record<string, unknown>).__webgisPerf = () => perfLog.slice();

export class StallMonitor {
  private readonly detector = new StallDetector();
  private readonly warned = new Set<string>();
  private observer: PerformanceObserver | null = null;
  private frame = 0;
  private readonly map: MapLibreMap;
  /** Shown heavy layer ids, heaviest first. */
  private readonly heavy: () => string[];

  constructor(map: MapLibreMap, heavy: () => string[]) {
    this.map = map;
    this.heavy = heavy;
    try {
      this.observer = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          logPerf('long task', e.duration);
          if (this.detector.addLongTask(e.startTime, e.duration)) this.stalled();
        }
      });
      this.observer.observe({ type: 'longtask' });
    } catch {
      // Long tasks are not reported by this browser: only the frame check remains.
      this.observer = null;
    }
    map.on('movestart', this.onMoveStart);
    map.on('moveend', this.onMoveEnd);
    document.addEventListener('visibilitychange', this.onMoveEnd);
  }

  destroy(): void {
    this.observer?.disconnect();
    this.onMoveEnd();
    this.map.off('movestart', this.onMoveStart);
    this.map.off('moveend', this.onMoveEnd);
    document.removeEventListener('visibilitychange', this.onMoveEnd);
  }

  private readonly onMoveStart = (): void => {
    if (this.frame || document.hidden || this.heavy().length === 0) return;
    const tick = (time: number): void => {
      if (this.detector.addFrame(time)) this.stalled();
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  };

  private readonly onMoveEnd = (): void => {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.detector.endFrames();
  };

  /** Names the heaviest shown layer not mentioned yet; nothing when there is none or a message is up. */
  private stalled(): void {
    this.detector.reset();
    if (useStore.getState().stallLayerId) return;
    const id = layerToBlame(this.heavy(), this.warned);
    if (!id) return;
    this.warned.add(id);
    actions.warnStall(id);
  }
}
