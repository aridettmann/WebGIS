// Plain, non-blocking messages from the safeguards: safe start, a struggling map, lost graphics.
import type { ReactElement } from 'react';
import { actions, useStore } from '../state/store';
import { Icon } from '../ui/icons';

function useLayerName(id: string | null): string {
  return useStore((s) => (id ? (s.catalog?.layers.find((l) => l.id === id)?.name ?? id) : ''));
}

function SafeStartNotice(): ReactElement | null {
  const open = useStore((s) => s.safeNotice);
  const safeOff = useStore((s) => s.safeOff);
  const catalog = useStore((s) => s.catalog);
  if (!open || safeOff.length === 0) return null;
  const names = safeOff.map((id) => catalog?.layers.find((l) => l.id === id)?.name ?? id);
  const listed = names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ');
  return (
    <div className="safety-notice card" role="status">
      <p className="safety-notice__text">
        The map did not finish loading last time, so it opened without the largest layers (
        <strong title={names.join(', ')}>{listed}</strong>). Your layer choices are kept.
      </p>
      <div className="safety-notice__actions">
        <button className="button button--primary" onClick={actions.restoreSafeOff}>
          Restore my layers
        </button>
        <button className="button" onClick={actions.dismissSafeStart}>
          Keep them off
        </button>
      </div>
    </div>
  );
}

function StallNotice(): ReactElement | null {
  const id = useStore((s) => s.stallLayerId);
  const name = useLayerName(id);
  if (!id) return null;
  return (
    <div className="safety-notice card" role="status">
      <p className="safety-notice__text">
        The map is struggling to keep up. <strong>{name}</strong> is the largest layer shown; turning it off should
        help. Zooming in further also helps.
      </p>
      <div className="safety-notice__actions">
        <button className="button button--primary" onClick={() => actions.setLayerTicked(id, false)}>
          Turn off {name}
        </button>
        <button className="button" onClick={actions.dismissStall}>
          Keep it
        </button>
      </div>
    </div>
  );
}

function GraphicsNotice(): ReactElement | null {
  const lost = useStore((s) => s.graphicsLost);
  if (!lost) return null;
  return (
    <div className="safety-notice card" role="status">
      <p className="safety-notice__text">
        The map’s graphics stopped for a moment (the computer may be short of memory). It should redraw by
        itself; if it stays blank, try again. Everything else still works.
      </p>
      <div className="safety-notice__actions">
        <button className="button button--primary" onClick={actions.redrawMap}>
          Try again
        </button>
        <button className="button" onClick={() => window.location.reload()}>
          Reload
        </button>
        <button className="icon-button" aria-label="Dismiss" onClick={() => actions.setGraphicsLost(false)}>
          <Icon name="close" />
        </button>
      </div>
    </div>
  );
}

export function SafetyNotices(): ReactElement {
  return (
    <div className="safety-notices">
      <SafeStartNotice />
      <StallNotice />
      <GraphicsNotice />
    </div>
  );
}
