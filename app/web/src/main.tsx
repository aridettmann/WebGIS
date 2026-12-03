import { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles/tokens.css';
import './styles/app.css';
import { StatePicker } from './states/StatePicker';
import { hashFor, rememberState, rememberedState, setCurrentState, startState, type StateId } from './state/states';

// The first page is the choice of state (owner, 3 Dec 2026), unless the address bar or this browser's last choice
// already says which (state/states.ts). The app itself is loaded only once the state is known.
const root = createRoot(document.getElementById('root')!);

async function open(id: StateId, into: Root): Promise<void> {
  // The app reopens in the state last looked at (chosen here, from the menu, or reached by a link).
  rememberState(id);
  setCurrentState(id);
  const hash = hashFor(window.location.hash, id);
  if (hash !== null) history.replaceState(null, '', window.location.pathname + window.location.search + hash);
  const { startApp } = await import('./startApp');
  startApp(into);
}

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
