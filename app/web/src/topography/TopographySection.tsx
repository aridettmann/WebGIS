// The Topography section (owner, 24 Nov 2026): headline, lowest / highest / relief, one main action (the 3D view),
// "click the map to see which turbines can be seen from there", the legend with show / hide (height or steepness
// heat map, contours: owner, 26 Nov 2026), then More (contour
// interval, turbine size, Google Earth KMZ, where the heights come from). Nothing to save. Ground only, so the view
// is a worst case. Preliminary prospecting information only.
import { readAoiType, showsTurbineTools } from '@webgis/geometry/aoiType';
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { EYE_HEIGHT_M, SIGHT_WORDS, sightHeadline, type Sight } from '@webgis/geometry/viewshed';
import { CONTOUR_STEPS } from '@webgis/geometry/topography';
import { useStore } from '../state/store';
import { MoreFold, Stats } from '../ui/SectionParts';
import { aoiTurbines, followAoi, sightCounts, topoActions, useTopo, type TopoRow } from './topoActions';
import { CONTOUR_COLOR, CONTOUR_ON_HEAT, SIGHT_COLORS } from './topoMap';
import { useEyeMode } from './view3d';
import { SV_CAMERA_HEIGHT_M, eyeHeightM, useStreetLens } from './streetLens';
import { StreetLensControls } from './StreetLensControls';
import { Detail3dControls } from './Detail3dControls';
import { SP_COLOR, streetPhotoActions, useStreetPhotos } from '../streetPhotos/streetPhotos';
import { StreetPhotoViewer } from '../streetPhotos/StreetPhotoViewer';
import { HEIGHT_RAMP, SLOPE_RAMP, SLOPE_TOP_DEG, rampCss } from './heatImage';
import { downloadTurbinesKmz } from './kmz';
import { TURBINE_COLORS } from '../turbines/turbineMap';

const m = (v: number): string => `${Math.round(v).toLocaleString('en-AU')} m`;
const km = (v: number): string => (v < 1000 ? `${Math.round(v)} m` : `${(v / 1000).toFixed(1)} km`);

export function TopographySection({ aoiName }: { aoiName: string }): ReactElement {
  const t = useTopo();
  const atEye = useEyeMode((e) => e.at);
  const eyeM = eyeHeightM(useStreetLens((s) => s.on));
  useStore((s) => s.turbines);
  // The heights load as soon as the section shows (the map part follows the AOI too, once the map has loaded).
  const open = useStore((s) => s.openAoi);
  useEffect(() => followAoi(open), [open]);
  useEffect(() => void streetPhotoActions.load(), []);
  const photoToken = useStreetPhotos((p) => p.token);
  // Solar and Battery AOIs: the ground only, no turbine tools (owner, 7 Dec 2026; @webgis/geometry/aoiType).
  const turbineTools = showsTurbineTools(readAoiType(open?.detail?.type));
  const tb = turbineTools ? aoiTurbines() : null;
  if (t.status === 'none') return <p className="aoi-section__note">Ground heights are not on this computer yet (tools/download_dem.ts, then python tools/build_terrain.py).</p>;
  const relief = t.range ? t.range.max - t.range.min : null;
  return (
    <div className="dwellings topo">
      <p className="section-headline">
        {t.status === 'ready' && t.range ? (
          <>
            Ground from {m(t.range.min)} to {m(t.range.max)} above sea level{t.steepest !== null ? `; steepest slope ${Math.round(t.steepest)}°` : ''}.
          </>
        ) : t.status === 'error' ? (
          <span className="dwellings__muted">{t.message}</span>
        ) : (
          <span className="dwellings__muted">Reading the ground heights…</span>
        )}
      </p>
      {t.range && relief !== null && (
        <Stats
          items={[
            { value: m(t.range.min), label: 'lowest' },
            { value: m(t.range.max), label: 'highest' },
            { value: m(relief), label: 'relief' },
          ]}
        />
      )}
      <div className="dwellings__actions">
        <button className={`button${t.view3d ? '' : ' button--primary'}`} onClick={() => topoActions.set3d(!t.view3d)} title={t.view3d ? 'Back to the flat map' : 'The ground in 3D with the turbines at their true size'}>
          {t.view3d ? 'Back to the flat map' : '3D view'}
        </button>
        {!!tb?.turbines.length && (
          <button
            className="button button--small"
            onClick={topoActions.editTurbines}
            title={t.view3d ? 'Open the Turbines section to move, add or remove turbines, in its 3D view from here' : 'Open the Turbines section to move, add or remove turbines'}
          >
            Edit turbines
          </button>
        )}
        {t.view3d && (
          <>
            <button className="button button--small" onClick={() => topoActions.turn(-45)} title="Turn the view 45° to the left" aria-label="Turn the view left">
              ⟲ Turn left
            </button>
            <button className="button button--small" onClick={() => topoActions.turn(45)} title="Turn the view 45° to the right" aria-label="Turn the view right">
              Turn right ⟳
            </button>
            {atEye ? (
              <button className="button button--small" onClick={topoActions.riseUp} title="Back up in the air, looking down at where you stood">
                Back up in the air
              </button>
            ) : (
              <button className="button button--small" onClick={topoActions.eyeLevel} title={t.viewpoint ? `Stand ${eyeM} m above the ground at the spot you clicked (the dot), looking level` : `The camera straight down to ${eyeM} m above the ground where it is, looking level`}>
                Down to eye level
              </button>
            )}
            <span className="dwellings__muted">
              {atEye
                ? `At eye level (${eyeM} m): drag to look round, roll the mouse wheel to walk forward or back.`
                : 'Drag with the middle or right mouse button (or Ctrl + drag) to swing round the spot you press on: sideways to turn, up and down to tilt.'}
            </span>
          </>
        )}
      </div>
      {t.view3d && <StreetLensControls />}
      {t.view3d && <Detail3dControls />}
      {turbineTools && <ViewFromHere hasTurbines={!!tb?.turbines.length} />}
      <Legend hidden={t.hidden} interval={t.interval} hasView={!!t.viewpoint} range={t.range} steepest={t.steepest} photos={!!photoToken} turbines={!!tb?.turbines.length} />
      <More aoiName={aoiName} turbineTools={turbineTools} />
      <StreetPhotoViewer />
    </div>
  );
}

function ViewFromHere({ hasTurbines }: { hasTurbines: boolean }): ReactElement {
  const { viewpoint, sights, sightStatus } = useTopo();
  if (!viewpoint) return <p className="topo__hint">{hasTurbines ? 'Click the map to see which turbines can be seen from there.' : 'This AOI has no turbines yet (Turbines section).'}</p>;
  if (sightStatus === 'working') return <p className="topo__hint dwellings__muted">Looking from there…</p>;
  if (sightStatus === 'error') return <p className="notice notice--warning">{useTopo.getState().message}</p>;
  const c = sightCounts(sights);
  return (
    <div className="topo__view">
      <p className="topo__view-head">
        <strong>{sightHeadline(c)}</strong> <span className="dwellings__muted">Eye {viewpoint.eyeM ?? EYE_HEIGHT_M} m above the ground{viewpoint.eyeM === SV_CAMERA_HEIGHT_M ? ' (Street View camera height)' : ''}{viewpoint.groundM !== null ? ` (${m(viewpoint.groundM)})` : ''}; trees and buildings not included, so this is a worst case.</span>
      </p>
      <div className="topo__view-actions">
        {!!sights?.length && (
          <button className="button button--small" onClick={topoActions.lookFromHere} title="The 3D view from this point at eye height">
            Look from here in 3D
          </button>
        )}
        <button className="link-button" onClick={topoActions.clearView}>
          Clear
        </button>
      </div>
      {!!sights?.length && (
        <ul className="topo__list">
          {sights.map((s) => (
            <li key={s.id}>
              <span className="topo__dot" style={{ borderColor: SIGHT_COLORS[s.sight] }} aria-hidden="true" />
              <strong>{s.id}</strong> {km(s.distanceM)} · {SIGHT_WORDS[s.sight]}
              {s.sight === 'blades' && <span className="dwellings__muted"> (top {m(s.seenM)})</span>}
              {s.sight === 'seen' && s.seenFromM >= 10 && <span className="dwellings__muted"> (lowest {m(s.seenFromM)} hidden)</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Row({ row, hidden, label, swatch, name = typeof label === 'string' ? label : row }: { row: TopoRow; hidden: TopoRow[]; label: ReactNode; swatch?: ReactElement; name?: string }): ReactElement {
  const on = !hidden.includes(row);
  return (
    <div className={`section-layers__row${on ? '' : ' is-off'}`}>
      <label className="editor__check">
        <input type="checkbox" className="checkbox" checked={on} onChange={() => topoActions.toggleRow(row)} aria-label={`Show ${name}`} /> {swatch} {label}
      </label>
    </div>
  );
}

/** A heat map's legend: name, then its colours between their two ends. */
const heatLabel = (name: string, low: string, ramp: readonly string[], high: string, stepped = false): ReactElement => (
  <span className="topo__heat">
    <span>{name}</span>
    <span className="topo__heat-scale">
      <span>{low}</span>
      <span className="topo__ramp" style={{ background: rampCss(ramp, stepped) }} aria-hidden="true" />
      <span>{high}</span>
    </span>
  </span>
);

function Legend({
  hidden,
  interval,
  hasView,
  range,
  steepest,
  photos,
  turbines,
}: {
  hidden: TopoRow[];
  interval: number;
  hasView: boolean;
  range: { min: number; max: number } | null;
  steepest: number | null;
  photos: boolean;
  turbines: boolean;
}): ReactElement {
  const dot = (s: Sight): ReactElement => <span key={s} className="topo__dot" style={{ borderColor: SIGHT_COLORS[s] }} title={SIGHT_WORDS[s]} />;
  return (
    <div className="section-layers topo__legend">
      {range && <Row row="height" hidden={hidden} name="the height heat map" label={heatLabel(`Height (lowest to highest in the AOI; bands of ${((range.max - range.min) / HEIGHT_RAMP.length).toFixed(1)} m)`, m(range.min), HEIGHT_RAMP, m(range.max), true)} />}
      {range && (
        <Row
          row="slope"
          hidden={hidden}
          name="the steepness heat map"
          label={heatLabel(`Steepness${steepest !== null ? ` (steepest ${Math.round(steepest)}°)` : ''}`, 'flat', SLOPE_RAMP, `${SLOPE_TOP_DEG}°+`)}
        />
      )}
      {photos && (
        <Row
          row="photos"
          hidden={hidden}
          name="street photos"
          label="Street photos (Mapillary): click a green spot to see the turbines in the photo"
          swatch={<span className="topo__dot" style={{ borderColor: SP_COLOR, background: SP_COLOR }} />}
        />
      )}
      <Row row="contours" hidden={hidden} label={`Contours every ${interval} m (every ${interval * 5} m labelled)`} swatch={<span className="topo__line" style={{ background: hidden.includes('height') && hidden.includes('slope') ? CONTOUR_COLOR : CONTOUR_ON_HEAT }} />} />
      {turbines && (
        <Row
          row="ellipses"
          hidden={hidden}
          name="spacing ellipses"
          label="Spacing ellipses round the proposed turbines (the Turbines section’s spacing rule)"
          swatch={<span className="topo__line" style={{ background: TURBINE_COLORS.ellipse }} />}
        />
      )}
      {hasView && (
        <Row
          row="sight"
          hidden={hidden}
          label="View from here: seen, blade tips only, hidden"
          swatch={<span className="topo__dots">{(['seen', 'blades', 'hidden'] as const).map(dot)}</span>}
        />
      )}
    </div>
  );
}

function More({ aoiName, turbineTools }: { aoiName: string; turbineTools: boolean }): ReactElement {
  const intervalSet = useTopo((t) => t.intervalSet);
  const tb = turbineTools ? aoiTurbines() : null;
  const [note, setNote] = useState<string | null>(null);
  return (
    <MoreFold>
      <p>
        Contours every{' '}
        <select className="input input--inline" value={intervalSet ?? ''} aria-label="Contour interval" onChange={(e) => topoActions.setInterval(e.target.value ? Number(e.target.value) : null)}>
          <option value="">automatic</option>
          {CONTOUR_STEPS.map((s) => (
            <option key={s} value={s}>
              {s} m
            </option>
          ))}
        </select>
      </p>
      <PhotoToken />
      {tb && (
        <p>
          Turbines: hub {m(tb.model.hubM)}, rotor {m(tb.model.rotorM)}, blade tip {(tb.model.hubM + tb.model.rotorM / 2).toLocaleString('en-AU', { maximumFractionDigits: 1 })} m
          {tb.defaultSize ? ' — the app’s default size; set the AOI’s own in Turbines > More.' : ' (this AOI’s turbine).'} Rotors face the dominant wind.
        </p>
      )}
      {turbineTools && <p>
        <button
          className="button"
          disabled={!tb?.turbines.length}
          title="A .kmz of the turbines at true size; Google Earth opens it"
          onClick={() => setNote(downloadTurbinesKmz(aoiName) ? 'Downloaded. Double-click the .kmz to open it in Google Earth Pro (or import it in Google Earth on the web).' : 'No turbines to export.')}
        >
          Open in Google Earth (KMZ)
        </button>
        {note && <span className="field__hint"> {note}</span>}
      </p>}
      <p className="dwellings__muted">
        Ground heights: Geoscience Australia’s DEM-H 1 second (radar of February 2000; cells about 30 m; heights within a few metres on open ground). The
        ground only: trees, buildings and haze are not included, so the view from a point is a worst case. The sight line allows for the curve of the earth
        and normal refraction. Preliminary prospecting information only.
      </p>
    </MoreFold>
  );
}

/** The free Mapillary token for street photos: pasted by the owner, kept on this computer only. */
function PhotoToken(): ReactElement {
  const { token, message } = useStreetPhotos();
  const [draft, setDraft] = useState('');
  if (token)
    return (
      <p>
        Street photos: Mapillary token set on this computer.{' '}
        <button className="link-button" onClick={() => void streetPhotoActions.remove()}>
          Remove it
        </button>
      </p>
    );
  return (
    <div className="topo__token">
      <p>
        <strong>Street photos (Mapillary)</strong>: see the turbines drawn into street-level photos. It needs a free Mapillary token: sign up at
        mapillary.com, open Dashboard, then Developers, register an application and copy its <em>client token</em> (it starts with MLY|). Paste it here; it
        stays on this computer. With street photos ticked, the area you look at and the photos you open are asked of Mapillary.
      </p>
      <form
        className="topo__token-row"
        onSubmit={(e) => {
          e.preventDefault();
          void streetPhotoActions.save(draft).then((ok) => ok && setDraft(''));
        }}
      >
        <input className="input" type="password" autoComplete="off" placeholder="MLY|…" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Mapillary client token" />
        <button className="button button--small" type="submit" disabled={!draft.trim()}>
          Use this token
        </button>
      </form>
      {message && <p className="field__hint">{message}</p>}
    </div>
  );
}
