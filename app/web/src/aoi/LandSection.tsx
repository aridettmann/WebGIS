// "Available land" for Solar and Battery AOIs (owner, 7 Dec 2026): the free land and what limits it, as in the
// Turbines section, without turbines. It still uses today's (wind) land rules; solar's own rules come later
// (@webgis/geometry/aoiType, SECTIONS_BY_KIND: 'solar-land-rules').
import type { ReactElement } from 'react';
import { SOLAR_RULES_NOTE } from '@webgis/geometry/aoiType';
import { useStore } from '../state/store';
import { FreeLand, LandLimits, StateRulesNote } from '../turbines/TurbinesSection';

export function LandSection(): ReactElement {
  const tv = useStore((s) => s.turbines);
  return (
    <div className="turbines">
      <p className="notice">{SOLAR_RULES_NOTE}</p>
      {!tv ? (
        <p className="aoi-section__note">The available land loads once the layout is open.</p>
      ) : (
        <>
          {tv.land.message && <p className="notice notice--warning">{tv.land.message}</p>}
          <FreeLand tv={tv} showLimits={() => document.getElementById('land-limits')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })} />
          <div id="land-limits">
            <LandLimits tv={tv} />
            <StateRulesNote />
          </div>
        </>
      )}
    </div>
  );
}
