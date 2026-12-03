// The map's centre and zoom right now, for "Request a change" (the saved camera is only set after the first move).
import type { Camera } from '../state/view';

let reader: (() => Camera | null) | null = null;

export const registerCameraReader = (fn: (() => Camera | null) | null): void => {
  reader = fn;
};

export const cameraNow = (): Camera | null => reader?.() ?? null;
