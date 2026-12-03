// The only place the view state is read from or written to storage.
// Today: this browser's localStorage. Later: the shared folder via the server.
import { emptyView, type ViewState } from './view';
import { stateKey } from './states';

// Victoria keeps the key it always had; another state's view is kept apart (state/states.ts).
const KEY = stateKey('webgis.view.v1');

export function loadView(): ViewState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyView();
    const saved = JSON.parse(raw) as Partial<ViewState>;
    return { ...emptyView(), ...saved };
  } catch {
    return emptyView();
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;

/** Saves shortly after the last change, so dragging a slider does not write on every step. */
export function saveView(view: ViewState): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(view));
    } catch {
      // Storage full or blocked: the app keeps working, the view just is not remembered.
    }
  }, 300);
}

export function clearView(): void {
  clearTimeout(timer);
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
