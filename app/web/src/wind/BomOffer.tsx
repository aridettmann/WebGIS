// The question Wind and Turbines ask before the Bureau of Meteorology rose is saved (owner, 11 Dec 2026): the rose sets
// the wind direction, which the turbines are spaced for, so nothing changes until the button is pressed.
import { useEffect, type ReactElement } from 'react';
import { compassPoint } from '@webgis/geometry/wind';
import { loadCapabilities, useCapabilities } from '../state/capabilities';
import { useStore } from '../state/store';
import { bomOfferNow, currentWind, useWindUi, windActions } from './windActions';

export function BomOffer(): ReactElement | null {
  useCapabilities((c) => c.caps); // drawn again once it is known whether the roses file is here
  const offer = useStore((s) => bomOfferNow(s));
  const wind = useStore((s) => currentWind(s));
  const turbines = useStore((s) => s.turbines?.turbines.length ?? 0);
  const key = useStore((s) => `${s.openAoi?.id}/${s.openAoi?.variationId}`);
  const later = useWindUi((u) => u.bomLater.includes(key));
  const busy = useWindUi((u) => u.bomBusy);
  useEffect(() => void loadCapabilities(), []);
  if (!offer || !wind || later) return null;
  const now = `${compassPoint(wind.fromDeg)} (${Math.round(wind.fromDeg)}°)`;
  return (
    <div className="notice wind__note wind__offer" role="group" aria-label="Bureau of Meteorology wind rose">
      <p>
        {offer === 'new' ? 'This AOI has no wind rose. ' : 'This rose is not for the centre of the layout. '}
        {wind.source === 'manual'
          ? `The Bureau of Meteorology rose can be ${offer === 'new' ? 'added' : 'taken again there'}; the direction you set, ${now}, stays.`
          : `Using the Bureau of Meteorology rose ${offer === 'new' ? '' : 'there '}can change the wind direction, now ${now}${turbines > 0 ? ', which your turbines are spaced for' : ''}. Undo takes it back.`}
      </p>
      <p className="wind__offer-buttons">
        <button className="button button--small" disabled={busy} onClick={() => void windActions.useBomRose()}>
          {busy ? 'Saving…' : offer === 'new' ? 'Use the Bureau rose' : 'Use the layout’s centre'}
        </button>
        <button className="button button--small button--quiet" disabled={busy} onClick={windActions.bomNotNow}>
          Not now
        </button>
      </p>
    </div>
  );
}
