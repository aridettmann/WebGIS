import { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles/tokens.css';
import './styles/app.css';
import { StatePicker } from './states/StatePicker';
import { hashFor, registerStates, rememberState, rememberedState, setCurrentState, startState, type StateId } from './state/states';

// The first page is the choice of state (owner, 3 Dec 2026), unless the address bar or this browser's last choice
// already says which (state/states.ts). The app itself is loaded only once the state is known.
declare global {
  interface Window {
    /** index.html: shows "Web GIS could not open" with Try again, if the page is empty. */
    webGisStartFailed?: () => void;
  }
}

const root = createRoot(document.getElementById('root')!);

async function open(id: StateId, into: Root): Promise<void> {
  try {
    await openState(id, into);
  } catch (error) {
    // The app's code did not come (an update was brought in behind this page, or the app was stopped): say so, instead
    // of a choice that does nothing. index.html shows the message once the page is empty.
    console.error('Web GIS could not open', error);
    into.unmount();
    window.webGisStartFailed?.();
  }
}

async function openState(id: StateId, into: Root): Promise<void> {
  // The app reopens in the state last looked at (chosen here, from the menu, or reached by a link).
  rememberState(id);
  setCurrentState(id);
  const hash = hashFor(window.location.hash, id);
  if (hash !== null) history.replaceState(null, '', window.location.pathname + window.location.search + hash);
  const { startApp } = await import('./startApp');
  startApp(into);
}

/**
 * A private state (the server's privateStates.ts: only on the computer that holds its file) joins the list before the
 * start is decided, so its card shows and a reload stays in it. Without one (every coworker install), or if the server
 * is slow or unreachable, the app starts exactly as before.
 */
async function loadPrivateStates(): Promise<void> {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 2500);
    const res = await fetch('/api/states', { signal: ctl.signal });
    clearTimeout(timer);
    if (!res.ok) return;
    const body = (await res.json()) as { states?: { private?: boolean; installed?: boolean; info?: unknown }[] };
    registerStates((body.states ?? []).filter((s) => s.private === true && s.installed !== false && s.info).map((s) => s.info));
  } catch {
    // no private states: nothing to add
  }
}

function boot(): void {
  const start = startState(window.location.hash, rememberedState());
  if (start) {
    void open(start, root);
  } else {
    // A link pasted into the address bar while the start page shows (#state=qld, #aoi=…) opens that state.
    const onHash = (): void => {
      const id = startState(window.location.hash, null);
      if (!id) return;
      window.removeEventListener('hashchange', onHash);
      void open(id, root);
    };
    window.addEventListener('hashchange', onHash);
    root.render(
      <StrictMode>
        <StatePicker
          current={rememberedState()}
          onChoose={(id) => void open(id, root)}
        />
      </StrictMode>,
    );
  }
}

// The start waits for the private states (at most 2.5 s; none on a coworker's computer).
void loadPrivateStates().then(boot);
