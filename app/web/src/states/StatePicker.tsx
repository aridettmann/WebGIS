// The start page (owner, 3 Dec 2026: "the first page you see for the app will now be which state you want to look
// at"): one card per state with a small outline. Choosing one opens that state's home map; the choice is remembered in
// this browser and can be changed from "State: … ▾" at the top of the map.
import { useEffect, useState, type ReactElement } from 'react';
import { api } from '../api';
import { STATES, type StateId, type StateInfo } from '../state/states';

interface Installed {
  states: { id: string; installed: boolean }[];
}

export function StatePicker({ current, onChoose }: { current: StateId | null; onChoose: (id: StateId) => void }): ReactElement {
  // Which states have their layers on this computer (a coworker's install may not); unknown until the server answers.
  const [installed, setInstalled] = useState<Record<string, boolean> | null>(null);
  useEffect(() => {
    let live = true;
    api<Installed>('/api/states')
      .then((r) => live && setInstalled(Object.fromEntries(r.states.map((s) => [s.id, s.installed]))))
      .catch(() => live && setInstalled(null));
    return () => {
      live = false;
    };
  }, []);

  return (
    <main className="state-picker">
      <div className="state-picker__inner">
        <h1 className="state-picker__title">Web GIS</h1>
        <p className="state-picker__lead">Which state do you want to look at?</p>
        <div className="state-picker__cards">
          {STATES.filter((s) => !s.private).map((s) => (
            <StateCard key={s.id} state={s} last={s.id === current} missing={installed !== null && installed[s.id] === false} onChoose={onChoose} />
          ))}
        </div>
        {/* Private states (server privateStates.ts): only on the computer that holds their file, never a coworker's. */}
        {STATES.some((s) => s.private) && (
          <section className="state-picker__private" aria-label="On this PC only">
            <h2 className="state-picker__private-title">On this PC only</h2>
            <div className="state-picker__cards">
              {STATES.filter((s) => s.private).map((s) => (
                <StateCard key={s.id} state={s} last={s.id === current} missing={installed !== null && installed[s.id] === false} onChoose={onChoose} />
              ))}
            </div>
          </section>
        )}
        <p className="state-picker__note">You can switch state at any time from the top of the map. Preliminary prospecting information only.</p>
      </div>
    </main>
  );
}

function StateCard({ state, last, missing, onChoose }: { state: StateInfo; last: boolean; missing: boolean; onChoose: (id: StateId) => void }): ReactElement {
  return (
    <button className={`state-card card${last ? ' is-last' : ''}${state.private ? ' is-private' : ''}`} disabled={missing} onClick={() => onChoose(state.id)} aria-describedby={`state-${state.id}-blurb`}>
      <svg className="state-card__outline" viewBox="0 0 100 100" aria-hidden="true">
        <path d={state.outline} />
      </svg>
      <span className="state-card__name">{state.name}</span>
      <span className="state-card__blurb" id={`state-${state.id}-blurb`}>
        {missing ? 'Not installed on this computer.' : state.blurb}
      </span>
      {last && !missing && <span className="state-card__last">Last used</span>}
    </button>
  );
}
