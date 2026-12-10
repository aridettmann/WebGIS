// The Wind section (docs/spec/05-section-rethink.md "Wind"): one sentence, the wind rose (a FREQUENCY rose, or a
// plain direction compass when only a direction is known, never an invented distribution), one control "Change
// direction" (drag the arrow on the rose or type degrees; "Back to the atlas value" when a rose exists), the
// average mean speed over the AOI, and under More: import a rose from a file, and "Use the Bureau of Meteorology rose
// instead" for an AOI holding another source's rose. The Bureau rose arrives by itself (bomRose.ts); the Global Wind
// Atlas button is gone (its terms forbid automatic access; the server route stays, switched off). Changes apply and save by themselves (label "Wind direction"). Preliminary prospecting information.
import { useEffect, useRef, useState, type PointerEvent, type ReactElement } from 'react';
import { compassPoint, windSentence, type RoseSector, type WindRose } from '@webgis/geometry/wind';
import type { WindSetting } from '@webgis/geometry/turbines';
import { useStore } from '../state/store';
import { valueText } from '../map/rasterValues';
import { currentWind, useWindUi, windActions } from './windActions';
import { loadCapabilities, useCapabilities } from '../state/capabilities';
import { HowToEdit, MoreFold, Stats } from '../ui/SectionParts';
import { angleOf, movedCentre, polar, rings, roseCaption, roseDirection, sampleNote, sampleWords, sectorWidth, wedge } from './windState';

const SIZE = 220;
const C = SIZE / 2;
const R = 86;

export function WindSection(): ReactElement {
  const wind = useStore((s) => currentWind(s));
  const saving = useStore((s) => s.turbines?.saving ?? false);
  const dirty = useStore((s) => s.turbines?.dirty ?? false);
  const boundary = useStore((s) => s.openAoi?.version?.derived?.boundary ?? null);
  const message = useWindUi((u) => u.message);
  const bomBusy = useWindUi((u) => u.bomBusy);
  const [preview, setPreview] = useState<number | null>(null);
  if (!wind) return <p className="aoi-section__note">The wind loads once the layout is open.</p>;
  const rose = wind.rose ?? null;
  const shownDeg = preview ?? wind.fromDeg;
  const note = sampleNote(rose, boundary);
  const hasTurbines = useStore((s) => (s.turbines?.turbines.length ?? 0) > 0);
  const offCentre = hasTurbines && movedCentre(rose, boundary) !== null;
  return (
    <div className="dwellings wind">
      <p className="section-headline">{windSentence(shownDeg, preview !== null ? 'manual' : wind.source, rose)}</p>
      {message && (
        <p className="notice notice--warning" role="alert">
          {message}{' '}
          <button className="button button--small button--quiet" onClick={windActions.dismissMessage}>
            OK
          </button>
        </p>
      )}
      {note && <p className="notice wind__note">{note}</p>}
      {offCentre && (
        <p className="notice wind__note">
          This rose is not for the centre of the layout. Changing it can change the wind direction your turbines are spaced for.{' '}
          <button className="button button--small" disabled={bomBusy} onClick={() => void windActions.useBomRose()}>
            Use the layout’s centre
          </button>
        </p>
      )}
      <WindStats wind={wind} deg={shownDeg} />
      <ChangeDirection wind={wind} />
      {(saving || dirty) && <p className="dwellings__muted">{saving ? 'Saving…' : 'Saving in a moment'}</p>}
      <Rose wind={wind} preview={preview} onPreview={setPreview} />
      {bomBusy && <p className="dwellings__muted">Getting the 150 m wind rose (Bureau of Meteorology)…</p>}
      <More />
    </div>
  );
}

/** Wind from, the average mean speed over the AOI, and where the rose comes from. */
function WindStats({ wind, deg }: { wind: WindSetting; deg: number }): ReactElement {
  const avg = useWindUi((u) => u.average);
  const speed = !avg ? null : avg.status === 'loading' ? '…' : avg.status === 'ready' && avg.mean !== null ? valueText(avg.mean) : null;
  const src = wind.rose?.source;
  return (
    <Stats
      items={[
        { value: `${compassPoint(deg)} ${Math.round(deg)}°`, label: 'wind from' },
        ...(speed !== null ? [{ value: speed, label: `mean speed at 150 m${avg?.units && avg.units.length <= 8 ? `, ${avg.units}` : ''}` }] : []),
        { value: src === 'bom' ? 'Bureau' : src === 'gwa' ? 'Atlas' : src === 'csv' ? 'File' : 'Typed', label: wind.rose ? 'rose from' : 'direction only' },
      ]}
    />
  );
}

/** The rose (or compass) with the FROM arrow, which can be dragged to change the direction. */
function Rose({ wind, preview, onPreview }: { wind: WindSetting; preview: number | null; onPreview: (d: number | null) => void }): ReactElement {
  const ref = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  const rose = wind.rose ?? null;
  const deg = preview ?? wind.fromDeg;
  const top = roseDirection(rose);
  const angleAt = (e: PointerEvent): number => {
    const box = ref.current!.getBoundingClientRect();
    return Math.round(angleOf(C, C, ((e.clientX - box.left) / box.width) * SIZE, ((e.clientY - box.top) / box.height) * SIZE));
  };
  const tip = polar(C, C, R + 14, deg);
  const tail = polar(C, C, R * 0.35, deg);
  const rowA = polar(C, C, R + 4, deg);
  const rowB = polar(C, C, R + 4, deg + 180);
  return (
    <svg
      ref={ref}
      className="wind__rose"
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      width={SIZE}
      height={SIZE}
      role="img"
      aria-label={`${rose ? 'Wind frequency rose' : 'Wind direction compass'}; wind from ${compassPoint(deg)} (${Math.round(deg)}°). Drag the arrow to change it.`}
      onPointerDown={(e) => {
        dragging.current = true;
        (e.target as Element).setPointerCapture?.(e.pointerId);
        onPreview(angleAt(e));
      }}
      onPointerMove={(e) => dragging.current && onPreview(angleAt(e))}
      onPointerUp={(e) => {
        if (!dragging.current) return;
        dragging.current = false;
        const d = angleAt(e);
        onPreview(null);
        windActions.setDirection(d);
      }}
      onPointerCancel={() => {
        dragging.current = false;
        onPreview(null);
      }}
    >
      <circle cx={C} cy={C} r={R} className="wind__ring-outer" />
      {rose && <RoseSectors sectors={rose.sectors} />}
      {(['N', 'E', 'S', 'W'] as const).map((p, i) => {
        const [x, y] = polar(C, C, R + 9, i * 90);
        return (
          <text key={p} x={x} y={y + 4} className="wind__label" textAnchor="middle">
            {p}
          </text>
        );
      })}
      {/* The turbine rows' long axis: along the wind (both ways). */}
      <line x1={rowA[0]} y1={rowA[1]} x2={rowB[0]} y2={rowB[1]} className="wind__rows" />
      {top !== null && wind.source !== (rose?.source ?? '') && (
        <circle cx={polar(C, C, R, top)[0]} cy={polar(C, C, R, top)[1]} r={4} className="wind__atlas-dot">
          <title>{`${rose?.source === 'gwa' ? 'Atlas value' : 'The rose’s top direction'}: ${compassPoint(top)} (${top}°)`}</title>
        </circle>
      )}
      {/* The FROM arrow: from outside towards the centre. */}
      <line x1={tip[0]} y1={tip[1]} x2={tail[0]} y2={tail[1]} className="wind__arrow" markerEnd="url(#wind-head)" />
      <circle cx={tip[0]} cy={tip[1]} r={7} className="wind__handle" />
      <defs>
        <marker id="wind-head" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className="wind__head" />
        </marker>
      </defs>
    </svg>
  );
}

function RoseSectors({ sectors }: { sectors: readonly RoseSector[] }): ReactElement {
  const max = Math.max(...sectors.map((s) => s.pct));
  const w = sectorWidth(sectors);
  const scale = (pct: number): number => (pct / max) * R * 0.95;
  return (
    <g>
      {rings(max).map((v) => (
        <g key={v}>
          <circle cx={C} cy={C} r={scale(v)} className="wind__ring" />
          <text x={C + 2} y={C - scale(v) - 1} className="wind__ring-label">
            {v}%
          </text>
        </g>
      ))}
      {sectors.map((s) => (
        <path key={s.deg} d={wedge(C, C, scale(s.pct), s.deg - w / 2 + 1, s.deg + w / 2 - 1)} className="wind__sector">
          <title>{`From ${compassPoint(s.deg)} (${s.deg}°): ${s.pct.toLocaleString('en-AU', { maximumFractionDigits: 1 })}% of the time`}</title>
        </path>
      ))}
    </g>
  );
}

function ChangeDirection({ wind }: { wind: WindSetting }): ReactElement {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(String(Math.round(wind.fromDeg)));
  const top = roseDirection(wind.rose);
  const n = Number(text);
  const valid = text.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 360;
  const commit = (): void => {
    if (valid) windActions.setDirection(n);
    else setText(String(Math.round(wind.fromDeg)));
  };
  return (
    <div className="dwellings__actions wind__change">
      {open ? (
        <span>
          Wind from{' '}
          <input
            className={`input dwellings__metres${valid ? '' : ' is-invalid'}`}
            inputMode="numeric"
            value={text}
            autoFocus
            aria-label="Wind from, degrees"
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setOpen(false);
            }}
          />
          °{' '}
          <button className="link-button" onClick={() => setOpen(false)}>
            close
          </button>
        </span>
      ) : (
        <button
          className="button"
          onClick={() => {
            setText(String(Math.round(wind.fromDeg)));
            setOpen(true);
          }}
        >
          Change direction
        </button>
      )}
      {wind.rose && top !== null && (wind.source === 'manual' || Math.abs(top - wind.fromDeg) > 0.5) && (
        <button className="link-button" onClick={windActions.backToRose}>
          {wind.rose.source === 'gwa' && wind.source === 'manual' ? `Atlas says ${compassPoint(top)} (${top}°) — use it` : `Back to the ${wind.rose.source === 'gwa' ? 'atlas value' : 'rose’s direction'} (${compassPoint(top)}, ${top}°)`}
        </button>
      )}
    </div>
  );
}

/** Where the rose comes from, importing a rose file, the Bureau rose instead, and how to change the direction. */
function More(): ReactElement {
  const csv = useWindUi((u) => u.csv);
  const csvError = useWindUi((u) => u.csvError);
  const wind = useStore((s) => currentWind(s));
  const rose = wind?.rose ?? null;
  const avg = useWindUi((u) => u.average);
  return (
    <MoreFold>
          {avg?.status === 'ready' && avg.mean !== null && (
            <p className="field__hint">Mean speed: the average of the 150 m mean wind speed map over this AOI ({avg.units ?? 'units not stated in the source'}).</p>
          )}
          <p className="field__hint wind__caption">
            {rose ? (
              <>
                {roseCaption(rose)}
                {sampleWords(rose) ? <><br />{sampleWords(rose)}</> : null}
              </>
            ) : (
              'No wind rose for this AOI: only the direction is known, so a plain compass is shown.'
            )}
          </p>
          <p>
            <label className="button file-button">
              Import a wind rose file
              <input
                type="file"
                accept=".csv,.txt,.tsv,.tab,.json,.lib,.gwc,text/csv,application/json"
                className="visually-hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void windActions.readCsv(f);
                  e.target.value = '';
                }}
              />
            </label>
            <br />
            <span className="field__hint">
              A wind rose you downloaded by hand, e.g. from the Global Wind Atlas website: its JSON rose, a GWC (.lib) file, or a table with a direction column
              (degrees or N, NNE …) and a frequency column. A preview shows what was read before it is used.
            </span>
          </p>
          {csvError && <p className="notice notice--warning">{csvError}</p>}
          {csv && wind && <CsvPreviewBox csv={csv} wind={wind} />}
          <BomControl />
          <HowToEdit>
            Drag the arrow on the rose, or use Change direction and type degrees (0 to 360, the direction the wind comes from). The turbine rows turn
            to face it. Ctrl+Z undoes a change, including a switch of rose; Ctrl+Shift+Z (or Ctrl+Y) redoes it.
          </HowToEdit>
    </MoreFold>
  );
}

/** An AOI holding a rose from another source keeps it; this switches to the Bureau of Meteorology rose (local file). */
function BomControl(): ReactElement | null {
  const caps = useCapabilities((c) => c.caps);
  const busy = useWindUi((u) => u.bomBusy);
  const wind = useStore((s) => currentWind(s));
  useEffect(() => void loadCapabilities(), []);
  if (!caps?.windRoses || !wind?.rose || wind.rose.source === 'bom') return null;
  return (
    <p>
      <button className="button" disabled={busy} onClick={() => void windActions.useBomRose()}>
        {busy ? 'Saving the Bureau of Meteorology rose…' : 'Use the Bureau of Meteorology rose instead'}
      </button>
      <br />
      <span className="field__hint">150 m, 2008–2017, from the grid square (about 12 km) nearest this AOI; read from a file on this computer. It replaces {wind.rose.sourceName}.</span>
    </p>
  );
}

function CsvPreviewBox({ csv, wind }: { csv: { fileName: string; sectors: RoseSector[]; notes: string[] }; wind: WindSetting }): ReactElement {
  const rose: WindRose = { kind: 'frequency', source: 'csv', sourceName: csv.fileName, heightM: null, period: null, samplePoint: null, capturedAt: null, sectors: csv.sectors };
  const top = roseDirection(rose);
  return (
    <div className="wind__preview">
      <p>
        <strong>{csv.fileName}</strong>: {csv.sectors.length} directions.{' '}
        {top === null
          ? `Two directions tie for the top share, so the rows would keep facing ${compassPoint(wind.fromDeg)} (${Math.round(wind.fromDeg)}°).`
          : `Strongest wind from ${compassPoint(top)} (${top}°); the turbine rows would turn from ${Math.round(wind.fromDeg)}° to ${top}°.`}{' '}
        {wind.rose ? `It replaces the current rose (${wind.rose.sourceName}).` : ''}
      </p>
      {csv.notes.length > 0 && (
        <ul className="field__hint">
          {csv.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <div className="dwellings__actions">
        <button className="button button--primary" onClick={windActions.useCsv}>
          Use this rose
        </button>
        <button className="button" onClick={windActions.cancelCsv}>
          Cancel
        </button>
      </div>
    </div>
  );
}
