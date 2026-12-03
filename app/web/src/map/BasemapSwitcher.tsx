// Basemap choice (bottom left).
import type { ReactElement } from 'react';
import { actions, useStore } from '../state/store';
import { basemapById, stateBasemaps } from './basemaps';

export function BasemapSwitcher(): ReactElement {
  const current = basemapById(useStore((s) => s.view.basemapId)).id;
  return (
    <div className="basemaps card segmented" role="radiogroup" aria-label="Basemap">
      {stateBasemaps().map((b) => (
        <button
          key={b.id}
          role="radio"
          aria-checked={current === b.id}
          className={`segmented__option${current === b.id ? ' is-active' : ''}`}
          onClick={() => actions.setBasemap(b.id)}
        >
          {b.name}
        </button>
      ))}
    </div>
  );
}
