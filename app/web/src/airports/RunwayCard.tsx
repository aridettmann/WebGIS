// The runway card (click a runway with Airports in front) and the Airports section's runway lines. One choice per
// runway: a size, or "Not an airport / not relevant"; the suggestion from the map's airport class is marked but not
// applied until clicked (an AOI keeps its old result until someone chooses). The numbers can be edited under More
// (the runway then becomes "Custom size"). A clicked spot says how tall a turbine could be there before it reaches a
// surface. Never "permitted" or "safe": preliminary; needs an aviation assessment.
import { shownView } from '../turbines/shownLayout';
import { createPortal } from 'react-dom';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { DIM_KEYS, DIM_LABELS, OPTION_NAMES, RUNWAY_PRESETS, dimsOf, maxTipWords, prepareRunway, preparedRunways, spotAnswer, tipHeight, zoneReach, type RunwayDims, type RunwayOption } from '@webgis/geometry/runways';
import { MoreFold, Stats } from '../ui/SectionParts';
import { useStore } from '../state/store';
import { currentTerrain } from '../turbines/turbineActions';
import { runwayLegendRows } from './runwayMap';
import { SURFACE_COLORS, SURFACE_WORDS } from './airspace3d';
import { useEyeMode } from '../topography/view3d';
import { aoiTurbines } from '../topography/topoActions';
import { Swatch } from '../ui/Swatch';
import { airportGroups, airportRunways, choicesOf, runwayActions, runwayInfo, useRunways } from './runwayActions';

let host: HTMLDivElement | null = null;
export function runwayCardHost(): HTMLDivElement {
  if (!host) {
    host = document.createElement('div');
    host.className = 'runway-card__host';
  }
  return host;
}

const km = (m: number): string => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toLocaleString('en-AU', { maximumFractionDigits: 1 })} km`);
const CHOICES: Exclude<RunwayOption, 'custom'>[] = ['farm', 'small', 'regional', 'large', 'none'];
const PRELIMINARY = 'Preliminary; needs an aviation assessment.';

/** The guidelines the runway sizes come from (docs/research/runway-clearances.md; owner, 26 Nov 2026: "link the guidelines"). */
export const AVIATION_GUIDELINES: { title: string; what: string; url: string }[] = [
  { title: 'CASA Part 139 (Aerodromes) Manual of Standards 2019', what: 'the obstacle surfaces at certified aerodromes (chapter 7)', url: 'https://www.legislation.gov.au/F2019L01146/latest/text' },
  { title: 'NASF Guideline D: wind turbines', what: 'when to tell CASA and Airservices; turbulence behind turbines', url: 'https://www.infrastructure.gov.au/sites/default/files/documents/4.1.3_Guideline_D_Wind_Turbines.pdf' },
  { title: 'CASA AC 91-02: places to take off and land', what: 'farm strips and other uncertified landing areas', url: 'https://www.casa.gov.au/guidelines-aeroplanes-mtow-not-exceeding-5-700-kg-suitable-places-take-and-land' },
  { title: 'ICAO Annex 14 surfaces (IAA guidance, ASAM 014)', what: 'the surfaces’ sizes and slopes used here', url: 'https://www.iaa.ie/docs/default-source/publications/advisory-memoranda/aeronautical-services-advisory-memoranda-(asam)/guidance-material-on-aerodrome-icao-annex-14-surfaces.pdf' },
];

export function AviationGuidelines(): ReactElement {
  return (
    <div className="runways-part__guides">
      <p className="field__hint">Guidelines behind these sizes (open in a new tab):</p>
      <ul>
        {AVIATION_GUIDELINES.map((g) => (
          <li key={g.url}>
            <a href={g.url} target="_blank" rel="noopener noreferrer">
              {g.title}
            </a>
            <span className="dwellings__muted">: {g.what}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The Turbines section's size when open for this AOI, else the AOI's saved one (so Airports works with Turbines closed). */
function useTurbine(): { hubM: number; rotorM: number } | null {
  const size = (s: ReturnType<typeof useStore.getState>): { hubM: number; rotorM: number } | null =>
    s.turbines && s.openAoi && s.turbines.aoiId === s.openAoi.id ? shownView(s.turbines).settings.turbine : (aoiTurbines(s)?.model ?? null);
  const hubM = useStore((s) => size(s)?.hubM ?? null);
  const rotorM = useStore((s) => size(s)?.rotorM ?? null);
  return hubM !== null && rotorM !== null ? { hubM, rotorM } : null;
}

export function RunwayCard(): ReactElement | null {
  const card = useRunways((r) => r.card);
  const editing = useStore((s) => !!s.editor);
  if (!card || editing) return null;
  return createPortal(<CardBody id={card.id} spot={card.spot} />, runwayCardHost());
}

function CardBody({ id, spot }: { id: string; spot: [number, number] | null }): ReactElement | null {
  useRunways((r) => r.pending);
  useRunways((r) => r.list);
  useStore((s) => s.openAoi?.version);
  const turbine = useTurbine();
  const info = runwayInfo(id);
  if (!info) return null;
  const choice = choicesOf()[id];
  const option = choice?.option ?? null;
  const rw = choice ? prepareRunway(id, choice) : null;
  const dims = choice ? dimsOf(choice) : null;
  const direction = info.ends ? bearingWords(info.ends) : null;
  const reach = rw && turbine ? zoneReach(rw, turbine) : null;
  const answer = spot && turbine ? spotAnswer(preparedRunways(choicesOf()), spot[0], spot[1], turbine, currentTerrain()) : null;
  return (
    <div className="dw-card runway-card">
      <p className="dw-card__what">{info.airport?.name ? `${info.airport.name}: ${info.name.toLowerCase()}` : info.name}</p>
      {airportRunways(id).length > 1 && (
        <p className="dw-card__where">One airport with {airportRunways(id).length} runway lines (crossing runways or pieces of one strip): the size you choose applies to all of them.</p>
      )}
      <p className="dw-card__where">
        {info.lengthM ? `${km(info.lengthM)} long` : 'Runway'}
        {direction ? `, runs ${direction}` : ''}
        {info.elevM[0] !== null ? `, ${Math.round(((info.elevM[0] ?? 0) + (info.elevM[1] ?? info.elevM[0] ?? 0)) / 2)} m above sea level` : ''}
      </p>
      {!info.ends ? (
        <p className="dw-card__where">This runway line is bent or very short, so it has no clear direction: the round airport buffer applies.</p>
      ) : (
        <div className="runway-card__choices" role="radiogroup" aria-label="Runway size">
          {CHOICES.map((o) => (
            <label key={o} className="runway-card__choice">
              <input type="radio" name={`rw-${id}`} aria-label={OPTION_NAMES[o]} checked={option === o} onChange={() => runwayActions.choose(id, o)} />
              <span>
                {OPTION_NAMES[o]}
                {info.suggestion === o && <em className="runway-card__suggested"> suggested</em>}
                {o !== 'none' && <span className="runway-card__hint"> {RUNWAY_PRESETS[o].hint}</span>}
              </span>
            </label>
          ))}
          {option === 'custom' && (
            <label className="runway-card__choice">
              <input type="radio" name={`rw-${id}`} checked readOnly />
              <span>{OPTION_NAMES.custom}</span>
            </label>
          )}
        </div>
      )}
      {!option && info.ends && <p className="dw-card__where">Not set yet: the round airport buffer applies.{info.suggestion ? ' The suggestion comes from the map’s airport class.' : ''}</p>}
      {option === 'none' && <p className="dw-card__where">No zone for this runway; it stays on the map in grey.</p>}
      {reach && turbine && (
        <p className="runway-card__reach">
          This turbine ({Math.round(tipHeight(turbine))} m to the tip) reaches the surfaces up to <strong>{km(reach.endM)}</strong> past the ends and <strong>{km(reach.sideM)}</strong> to the sides (level ground).
          On the map, red is where it would be too tall; the dashed orange lines are the edges of the protected airspace.
        </p>
      )}
      {answer && turbine && (
        <p className={`runway-card__spot${answer.pokes ? ' is-problem' : ''}`}>
          Clicked spot{answer.groundM !== null ? ` (ground ${Math.round(answer.groundM)} m)` : ''}: {maxTipWords(answer, turbine)}.
        </p>
      )}
      {option && option !== 'none' && <p className="dw-card__where">{PRELIMINARY}</p>}
      {dims && option && option !== 'none' && (
        <MoreFold>
          <DimsTable id={id} dims={dims} />
          <AviationGuidelines />
        </MoreFold>
      )}
      {option && (
        <button className="link-button" onClick={() => runwayActions.choose(id, null)}>
          Clear the choice (round buffer again)
        </button>
      )}
    </div>
  );
}

function bearingWords(ends: [[number, number], [number, number]]): string {
  const [a, b] = ends;
  const dx = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
  const dy = b[1] - a[1];
  const deg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 180;
  const names = ['N–S', 'NNE–SSW', 'NE–SW', 'ENE–WSW', 'E–W', 'ESE–WNW', 'SE–NW', 'SSE–NNW'];
  return names[Math.round(deg / 22.5) % 8]!;
}

function DimsTable({ id, dims }: { id: string; dims: RunwayDims }): ReactElement {
  return (
    <div className="runway-card__dims">
      <p className="field__hint">Edit any number: the runway becomes “Custom size”. 0 switches a part off.</p>
      {DIM_KEYS.map((k) => (
        <label key={k} className="runway-card__dim">
          <span>{DIM_LABELS[k][0]}</span>
          <NumberBox label={DIM_LABELS[k][0]} value={dims[k]} onCommit={(v) => runwayActions.setDims(id, { ...dims, [k]: v })} />
          <span className="runway-card__unit">{DIM_LABELS[k][1]}</span>
        </label>
      ))}
    </div>
  );
}

function NumberBox({ label, value, onCommit }: { label: string; value: number; onCommit: (v: number) => void }): ReactElement {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const v = Number(text);
  const valid = text.trim() !== '' && Number.isFinite(v) && v >= 0 && v <= 30_000;
  const commit = (): void => {
    if (valid && v !== value) onCommit(v);
    else if (!valid) setText(String(value));
  };
  return (
    <input
      className={`input runway-card__number${valid ? '' : ' is-invalid'}`}
      inputMode="decimal"
      value={text}
      aria-label={label}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setText(String(value));
      }}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// In the Airports section: the runway line, the 3D button and the legend.
// ---------------------------------------------------------------------------------------------
/**
 * The Airports section's runway part, kept short (owner, 26 Nov 2026: "this whole section is too much info"): three
 * numbers, the 3D view, one hint and a compact legend (the long words on hover); the rest is under More (RunwaysMore).
 */
export function RunwaysPart(): ReactElement | null {
  const list = useRunways((r) => r.list);
  const status = useRunways((r) => r.listStatus);
  const listMessage = useRunways((r) => r.listMessage);
  const message = useRunways((r) => r.message);
  const view3d = useRunways((r) => r.view3d);
  const drawing = useRunways((r) => r.drawing);
  const atEye = useEyeMode((e) => e.at);
  useRunways((r) => r.pending);
  useEffect(() => {
    if (!drawing) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') runwayActions.cancelDraw();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [!!drawing]);
  const version = useStore((s) => s.openAoi?.version);
  const turbine = useTurbine();
  useEffect(() => runwayActions.ensure(), [version]);
  const choices = choicesOf();
  const sized = Object.values(choices).filter((c) => c.option !== 'none').length;
  // Counted per airport (its runway lines share one size).
  // Runways drawn by hand (not in the list) count as airports of their own.
  const listed = new Set((list ?? []).flatMap((r) => [r.id, ...(r.pieces ?? [])]));
  const drawn = Object.entries(choices).filter(([id]) => !listed.has(id));
  const groups = [...airportGroups(list ?? []), ...drawn.map(([id]) => [runwayInfo(id)!].filter(Boolean))];
  const sizedAirports = groups.filter((g) => g.some((r) => choices[r.id] && choices[r.id]!.option !== 'none')).length;
  // The AOI's turbines whose blade tips reach a sized runway's airspace.
  const tooTall = useMemo(() => {
    const t = aoiTurbines();
    if (!sized || !turbine || !t) return null;
    const prepared = preparedRunways(choices);
    const grid = currentTerrain();
    return t.turbines.filter((x) => spotAnswer(prepared, x.lon, x.lat, turbine, grid).pokes).length;
  }, [choices, turbine, sized, version]);
  const tip = turbine ? tipHeight(turbine) : null;
  return (
    <div className="runways-part">
      {message && (
        <p className="notice notice--warning" role="alert">
          {message}{' '}
          <button className="button button--small button--quiet" onClick={runwayActions.dismissMessage}>
            OK
          </button>
        </p>
      )}
      {status === 'loading' && !list ? (
        <p className="dwellings__muted">Looking for runways near the AOI…</p>
      ) : status === 'error' ? (
        <p className="dwellings__muted">Runways could not be listed: {listMessage ?? ''}</p>
      ) : groups.length === 0 ? (
        <p className="dwellings__muted">No runway within {RUNWAY_SEARCH_KM} km of the AOI.</p>
      ) : (
        <Stats
          items={[
            { value: String(groups.length), label: `airport${groups.length === 1 ? '' : 's'} within ${RUNWAY_SEARCH_KM} km` },
            { value: String(sizedAirports), label: 'sized' },
            ...(tooTall !== null ? [{ value: String(tooTall), label: `turbine${tooTall === 1 ? '' : 's'} too tall`, problem: tooTall > 0 }] : []),
          ]}
        />
      )}
      <div className="dwellings__actions">
        {sized > 0 && (
          <button className={`button button--small${view3d ? '' : ' button--primary'}`} onClick={() => runwayActions.set3d(!view3d)}>
            {view3d ? 'Back to the flat map' : '3D view'}
          </button>
        )}
        {!view3d && (
          <button
            className={`button button--small${drawing ? ' button--primary' : ''}`}
            onClick={() => (drawing ? runwayActions.cancelDraw() : runwayActions.startDraw())}
            title="A runway the map does not have (a farm strip, say): click one end, then the other"
          >
            {drawing ? 'Stop drawing' : 'Draw a runway'}
          </button>
        )}
        {view3d &&
          (atEye ? (
            <button className="button button--small" onClick={runwayActions.riseUp}>
              Back up in the air
            </button>
          ) : (
            <button className="button button--small" onClick={runwayActions.eyeLevel}>
              Down to eye level
            </button>
          ))}
      </div>
      <p className="field__hint">
        {drawing
          ? drawing.first
            ? 'Now click the other end of the runway (Esc stops).'
            : 'Click one end of the runway on the map (Esc stops).'
          : view3d
          ? atEye
            ? 'Drag to look round; the mouse wheel walks.'
            : 'Middle or right drag swings round the spot you press.'
          : groups.length
            ? 'Click a runway to set its airport’s size.'
            : ''}
      </p>
      <ul className="runways-part__legend" aria-label="Runway legend">
        {runwayLegendRows(tip).map((r) => (
          <li key={r.key} title={`${r.label}: ${r.detail}`}>
            <Swatch kind={r.swatch} color={r.color} {...(r.paint ? { paint: r.paint } : {})} /> {r.label}
          </li>
        ))}
        {view3d &&
          (['approach', 'take-off', 'sides', 'level', 'cone'] as const).map((k) => (
            <li key={k}>
              <Swatch kind="area" color={SURFACE_COLORS[k]} /> {SURFACE_WORDS[k]}
            </li>
          ))}
      </ul>
    </div>
  );
}

/** The Airports section's More: what the red means, how 3D works, and the guidelines. */
export function RunwaysMore(): ReactElement {
  const turbine = useTurbine();
  return (
    <>
      {turbine && (
        <p className="field__hint">
          Red: where this turbine ({Math.round(tipHeight(turbine))} m to the tip) would reach a sized runway’s protected airspace (its obstacle surfaces).
          Further out, or on lower ground, it fits under. {PRELIMINARY}
        </p>
      )}
      <p className="field__hint">
        3D view: the airspace at its true height over the real ground, with walls down to the ground; turbines in red reach it. Down to eye level puts you
        1.7 m above the ground.
      </p>
      <AviationGuidelines />
    </>
  );
}
const RUNWAY_SEARCH_KM = 16;
