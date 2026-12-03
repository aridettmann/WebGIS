// A street photo with the open AOI's turbines drawn in (owner, 26 Nov 2026): each at its true direction, height and
// size for the photo's spot, the part the ground hides left out (worked out from the ground heights, as "View from
// here"). Trees and buildings are what the photo shows: they are not known to the drawing, so a turbine is drawn over a
// tree that may hide it. 360° photos scroll sideways; the compass can be nudged when the photo's direction is a little
// out. Photos: Mapillary contributors, CC BY-SA 4.0. Preliminary prospecting information only.
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { photoMarks, type PhotoMark, type PhotoTurbine } from '@webgis/geometry/photoOverlay';
import { SIGHT_WORDS, countSights, sightHeadline } from '@webgis/geometry/viewshed';
import { aoiTurbines, topoActions, useTopo, EYE_HEIGHT_M } from '../topography/topoActions';
import { SIGHT_COLORS } from '../topography/topoMap';
import { errorText, fetchPhoto, streetPhotoActions, useStreetPhotos, type PhotoInfo } from './streetPhotos';

const km = (m: number): string => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);
/** Tower and blade widths (m) for drawing. */
const TOWER_M = 4.5;
const BLADE_M = 3;

function Turbine({ m, clipId }: { m: Drawn; clipId: string }): ReactElement {
  const hidden = m.sight === 'hidden' || m.sight === 'unknown';
  const colour = SIGHT_COLORS[m.sight];
  const r = m.rotorRy;
  return (
    <g>
      <title>{`${m.id} · ${km(m.distanceM)} · ${SIGHT_WORDS[m.sight]}`}</title>
      {/* What the ground lets show, drawn white with a dark edge as a turbine stands against the sky. */}
      <g clipPath={hidden ? undefined : `url(#${clipId})`} opacity={hidden ? 0.35 : 1} strokeDasharray={hidden ? '4 3' : undefined}>
        <line x1={m.x} y1={m.yBase} x2={m.x} y2={m.yHub} className="sp-turbine__edge" strokeWidth={Math.max(1.6, m.towerPx + 1.2)} />
        <line x1={m.x} y1={m.yBase} x2={m.x} y2={m.yHub} className="sp-turbine__body" strokeWidth={Math.max(0.8, m.towerPx)} />
        {[90, 210, 330].map((a) => {
          const x2 = m.x + Math.cos((a * Math.PI) / 180) * m.rotorRx;
          const y2 = m.yHub - Math.sin((a * Math.PI) / 180) * r;
          return (
            <g key={a}>
              <line x1={m.x} y1={m.yHub} x2={x2} y2={y2} className="sp-turbine__edge" strokeWidth={Math.max(1.4, m.bladePx + 1.2)} />
              <line x1={m.x} y1={m.yHub} x2={x2} y2={y2} className="sp-turbine__body" strokeWidth={Math.max(0.7, m.bladePx)} />
            </g>
          );
        })}
      </g>
      {/* The lower part the ground hides: a faint dashed line. */}
      {!hidden && m.ySeen < m.yBase - 0.5 && <line x1={m.x} y1={m.yBase} x2={m.x} y2={m.ySeen} className="sp-turbine__hid" />}
      <circle cx={m.x} cy={m.yHub - r - 8} r={4} fill={colour} stroke="#fff" strokeWidth={1.2} />
    </g>
  );
}

interface Drawn extends PhotoMark {
  towerPx: number;
  bladePx: number;
}

export function StreetPhotoViewer(): ReactElement | null {
  const { photoId, token } = useStreetPhotos();
  const [info, setInfo] = useState<PhotoInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [nudge, setNudge] = useState(0);
  /** How many times the photo is enlarged (360° photos open at 3: the turbines sit near the horizon). */
  const [zoom, setZoom] = useState(1);
  const sights = useTopo((t) => t.sights);
  const viewpoint = useTopo((t) => t.viewpoint);
  const sightStatus = useTopo((t) => t.sightStatus);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setInfo(null);
    setError(null);
    setSize(null);
    setNudge(0);
    setZoom(1);
    if (!photoId || !token) return;
    let gone = false;
    fetchPhoto(photoId, token)
      .then((p) => {
        if (gone) return;
        setInfo(p);
        setZoom(p.kind === 'spherical' ? 3 : 1);
        // What the ground hides from the photo's spot (also marks the spot on the map).
        void topoActions.viewFrom(+p.lon.toFixed(6), +p.lat.toFixed(6));
      })
      .catch((e: unknown) => !gone && setError(errorText(e)));
    return () => {
      gone = true;
    };
  }, [photoId, token]);

  const t = aoiTurbines();
  const marks = useMemo((): Drawn[] => {
    if (!info || !size || !sights || !viewpoint || viewpoint.groundM === null || !t) return [];
    const turbines: PhotoTurbine[] = sights.map((s) => ({
      id: s.id,
      lon: s.lon,
      lat: s.lat,
      groundM: s.groundM,
      hubM: t.model.hubM,
      rotorM: t.model.rotorM,
      seenFromM: s.seenFromM,
      sight: s.sight,
      windFromDeg: t.windFromDeg,
    }));
    const cam = { lon: info.lon, lat: info.lat, eyeZ: viewpoint.groundM + EYE_HEIGHT_M, headingDeg: info.headingDeg, kind: info.kind, width: size.w, height: size.h, ...(info.focal ? { focal: info.focal } : {}) };
    return photoMarks(cam, turbines.filter((x) => Number.isFinite(x.groundM)), nudge).map((m) => {
      const pxPerM = m.rotorRy / (t.model.rotorM / 2);
      return { ...m, x: info.kind === 'spherical' ? ((m.x % size.w) + size.w) % size.w : m.x, towerPx: TOWER_M * pxPerM, bladePx: BLADE_M * pxPerM };
    });
  }, [info, size, sights, viewpoint, t, nudge]);

  // Open (and zoom) a 360° photo facing the turbines, the horizon in the middle.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !size || !marks.length || info?.kind !== 'spherical') return;
    const seen = marks.filter((m) => m.sight !== 'hidden');
    const xs = (seen.length ? seen : marks).map((m) => m.x);
    const mid = xs.reduce((a, b) => a + b, 0) / xs.length;
    el.scrollLeft = (mid / size.w) * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = el.scrollHeight / 2 - el.clientHeight / 2;
  }, [marks.length > 0, size, info?.kind, zoom]);

  useEffect(() => {
    if (!photoId) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') streetPhotoActions.close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [photoId]);

  if (!photoId) return null;
  const counts = countSights(marks);
  const date = info?.capturedAt ? new Date(info.capturedAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
  return createPortal(
    <div className="sp-viewer" role="dialog" aria-label="Street photo with the turbines drawn in">
      <header className="sp-viewer__head">
        <div>
          <strong>{marks.length ? sightHeadline(counts) : error ? 'The photo could not be opened' : 'Opening the photo…'}</strong>
          <span className="sp-viewer__sub">
            {date ? ` Photo of ${date}` : ''}
            {info ? (info.kind === 'spherical' ? ' · 360° (scroll sideways)' : ' · ordinary photo') : ''}
            {sightStatus === 'working' ? ' · working out what the ground hides…' : ''}
          </span>
        </div>
        <div className="sp-viewer__tools">
          <span className="sp-viewer__sub">Line up:</span>
          <button className="button button--small" onClick={() => setNudge(nudge - 1)} title="Turn the drawing 1° left (when the photo's compass is a little out)">
            ◀ 1°
          </button>
          <button className="button button--small" onClick={() => setNudge(nudge + 1)} title="Turn the drawing 1° right">
            1° ▶
          </button>
          {nudge !== 0 && <span className="sp-viewer__sub">{nudge > 0 ? `+${nudge}°` : `${nudge}°`}</span>}
          <span className="sp-viewer__sub">Zoom:</span>
          <button className="button button--small" onClick={() => setZoom(Math.max(1, zoom / 1.5))} disabled={zoom <= 1} aria-label="Zoom the photo out">
            −
          </button>
          <button className="button button--small" onClick={() => setZoom(Math.min(12, zoom * 1.5))} disabled={zoom >= 12} aria-label="Zoom the photo in">
            +
          </button>
          <button className="button button--small" onClick={streetPhotoActions.close} aria-label="Close the photo">
            Close
          </button>
        </div>
      </header>
      <div className="sp-viewer__body" ref={scroller}>
        {error && <p className="notice notice--warning">{error}</p>}
        {!t?.turbines.length && <p className="notice">This AOI has no turbines to draw in (Turbines section).</p>}
        {info && (
          <div className={`sp-viewer__frame${info.kind === 'spherical' ? ' is-pano' : ''}`} style={{ height: info.kind === 'spherical' ? `max(${zoom * 100}%, ${zoom * 47}vw)` : `${zoom * 100}%` }}>
            <img src={info.url} alt="Street photo" onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} draggable={false} />
            {size && (
              <svg viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none" aria-hidden="true">
                <defs>
                  {marks.map((m) => (
                    <clipPath key={m.id} id={`sp-clip-${m.id}`}>
                      <rect x={0} y={0} width={size.w} height={Math.max(0, m.ySeen)} />
                    </clipPath>
                  ))}
                </defs>
                {marks.map((m) => (
                  <Turbine key={m.id} m={m} clipId={`sp-clip-${m.id}`} />
                ))}
              </svg>
            )}
          </div>
        )}
      </div>
      <footer className="sp-viewer__foot">
        <span>
          <span className="topo__dot" style={{ borderColor: SIGHT_COLORS.seen }} /> seen · <span className="topo__dot" style={{ borderColor: SIGHT_COLORS.blades }} /> blade tips only ·{' '}
          <span className="topo__dot" style={{ borderColor: SIGHT_COLORS.hidden }} /> hidden by the ground (dashed)
        </span>
        <span>
          Turbines drawn from the ground heights only: trees and buildings in the photo are real and may hide more. Camera taken as level. Photo: Mapillary contributors, CC BY-SA 4.0.
          Preliminary prospecting information only.
        </span>
      </footer>
    </div>,
    document.body,
  );
}
