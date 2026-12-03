// Map tools (top right): Identify and Open in Google Earth, plus the hint for the armed tool.
import type { ReactElement } from 'react';
import { actions, useStore, type Tool } from '../state/store';
import type { IdentifyScope } from '../state/view';
import { Icon, type IconName } from '../ui/icons';
import { measureActions, measureWords, useMeasure } from './measure';

const SCOPES: { id: IdentifyScope; label: string }[] = [
  { id: 'highlighted', label: 'Highlighted layer only' },
  { id: 'all', label: 'All visible layers' },
];

export function MapToolbar(): ReactElement {
  const tool = useStore((s) => s.tool);
  const scope = useStore((s) => s.view.identifyScope ?? 'all');

  return (
    <>
      <div className="toolbar card">
        <ToolButton tool="identify" icon="info" label="Identify" active={tool} />
        <ToolButton tool="measure" icon="ruler" label="Measure" active={tool} />
        <ToolButton tool="googleEarth" icon="globe" label="Open in Google Earth" active={tool} />
      </div>
      {tool === 'measure' && <MeasureHint />}
      {tool === 'identify' && (
        <div className="tool-hint card">
          <div className="segmented" role="radiogroup" aria-label="Identify from">
            {SCOPES.map((s) => (
              <button
                key={s.id}
                role="radio"
                aria-checked={scope === s.id}
                className={`segmented__option${scope === s.id ? ' is-active' : ''}`}
                onClick={() => actions.setIdentifyScope(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <p className="tool-hint__text">Click the map to see what is there. Esc to finish.</p>
        </div>
      )}
      {tool === 'googleEarth' && (
        <div className="tool-hint card">
          <p className="tool-hint__text">Click the map to open that spot in Google Earth. Esc to cancel.</p>
        </div>
      )}
    </>
  );
}

function MeasureHint(): ReactElement {
  const m = useMeasure();
  return (
    <div className="tool-hint card">
      <div className="segmented" role="radiogroup" aria-label="Measure">
        {(['distance', 'area'] as const).map((mode) => (
          <button key={mode} role="radio" aria-checked={m.mode === mode} className={`segmented__option${m.mode === mode ? ' is-active' : ''}`} onClick={() => measureActions.setMode(mode)}>
            {mode === 'distance' ? 'Distance' : 'Area'}
          </button>
        ))}
      </div>
      <p className="tool-hint__text measure__readout">
        <strong>{measureWords(m)}</strong>
      </p>
      <p className="tool-hint__text">
        {m.done ? 'Click the map to start again.' : 'Click to add points, double-click to finish.'} Esc to close.{' '}
        {m.points.length > 0 && !m.done && (
          <button className="link-button" onClick={measureActions.undo}>
            Undo last point
          </button>
        )}{' '}
        {m.points.length > 0 && (
          <button className="link-button" onClick={measureActions.clear}>
            Clear
          </button>
        )}
      </p>
    </div>
  );
}

function ToolButton({ tool, icon, label, active }: { tool: Tool; icon: IconName; label: string; active: Tool }): ReactElement {
  const on = active === tool;
  return (
    <button
      className={`tool-button${on ? ' is-active' : ''}`}
      aria-pressed={on}
      onClick={() => actions.setTool(on ? 'none' : tool)}
    >
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
}
