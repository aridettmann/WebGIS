// The Grid section (docs/spec/05-section-rethink.md "Grid"): the headline worked out for the AOI ("Nearest line:
// 220 kV, 4.2 km · nearest terminal station: Moorabool, 18 km"), the transmission rule's line, the existing-network
// layers with their switches, two buttons (Add a substation, Draw a connection route) and, with Grid in front, double-click to add a
// proposed substation. No Save buttons. Preliminary prospecting information only.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { Metres } from '../dwellings/DwellingsSection';
import { SectionLayerList } from '../sections/SectionLayerList';
import { useStore } from '../state/store';
import { Icon } from '../ui/icons';
import { HowToEdit, MoreFold, Stats } from '../ui/SectionParts';
import type { ProposedSubstation } from '@webgis/geometry/grid';
import { BUFFER_M, CUSTOM_MAX_M, CUSTOM_MIN_M, LAYOUT_OPTIONS, angleWords, bufferAreaHa, fenceAreaHa, optionOf, type LayoutOptionId } from '@webgis/geometry/substationLayout';
import { gridActions, useGrid, type GridView } from './gridActions';

let host: HTMLDivElement | null = null;
export function gridCardHost(): HTMLDivElement {
  if (!host) {
    host = document.createElement('div');
    host.className = 'grid-card__host';
  }
  return host;
}

const n = (v: number): string => v.toLocaleString('en-AU');

export function GridSection(): ReactElement {
  const v = useGrid((g) => g.view);
  const rule = useStore((s) => (s.turbines && s.openAoi && s.turbines.aoiId === s.openAoi.id ? s.turbines.settings.rules.transmission : null));
  if (!v) return <p className="aoi-section__note">The grid loads once the layout is open.</p>;
  return (
    <div className="dwellings grid">
      <p className="section-headline">{v.headline.status === 'ready' ? v.headline.text : <span className="dwellings__muted">{v.headline.text}</span>}</p>
      {v.message && (
        <p className="notice notice--warning" role="alert">
          {v.message}{' '}
          <button className="button button--small button--quiet" onClick={gridActions.dismissMessage}>
            OK
          </button>
        </p>
      )}
      <Stats
        items={[
          { value: n(v.substations.length), label: v.substations.length === 1 ? 'proposed substation' : 'proposed substations' },
          { value: n(v.routes.length), label: v.routes.length === 1 ? 'connection route' : 'connection routes' },
          ...(rule ? [{ value: rule.on ? `${n(rule.m ?? 300)} m` : 'off', label: 'from transmission lines' }] : []),
        ]}
      />
      <div className="dwellings__actions">
        {v.drawing ? (
          <span>
            <strong>Drawing a route:</strong> click the corners; double-click or Enter ends it, Backspace takes back a corner, Escape stops.{' '}
            <button className="link-button" onClick={gridActions.cancelRoute}>
              Stop
            </button>
          </span>
        ) : (
          <>
            {/* The first substation is the main step; after that both are plain buttons. */}
            <button
              className={`button${v.placing || v.substations.length === 0 ? ' button--primary' : ''}`}
              aria-pressed={v.placing}
              onClick={v.placing ? gridActions.stopPlacing : gridActions.startPlacing}
            >
              <Icon name="plus" /> {v.placing ? 'Stop adding' : 'Add a substation'}
            </button>
            <button className="button" onClick={gridActions.startRoute}>
              <Icon name="pencil" /> Draw a connection route
            </button>
          </>
        )}
        {v.saving ? <span className="dwellings__muted">Saving…</span> : v.dirty ? <span className="dwellings__muted">Saving in a moment</span> : null}
      </div>
      {v.placing && <p className="check__where">Click the map where the substation goes (Esc stops)</p>}
      <SectionLayerList section="grid" />
      <More v={v} rule={rule} />
    </div>
  );
}

/** "Transmission lines keep turbines 300 m away — change", with the rule's switch. */
function TransmissionLine({ on, m }: { on: boolean; m: number }): ReactElement {
  const [editing, setEditing] = useState(false);
  return (
    <p className="dwellings__setbacks">
      <input type="checkbox" className="checkbox" checked={on} aria-label="Transmission lines keep turbines away" onChange={(e) => gridActions.setTransmission({ on: e.target.checked })} />{' '}
      {editing ? (
        <>
          Transmission lines keep turbines <Metres label="Transmission line" value={m} autoFocus onCommit={(x) => gridActions.setTransmission({ m: x })} /> m away —{' '}
          <button className="link-button" onClick={() => setEditing(false)}>
            close
          </button>
        </>
      ) : (
        <>
          Transmission lines keep turbines {n(m)} m away —{' '}
          <button className="link-button" onClick={() => setEditing(true)}>
            change
          </button>
        </>
      )}
      {!on && <span className="dwellings__muted"> (off)</span>}
    </p>
  );
}

/** The transmission-line distance and its switch, the route house count distance, and how to edit. */
function More({ v, rule }: { v: GridView; rule: { on: boolean; m?: number } | null }): ReactElement {
  return (
    <MoreFold>
      {rule && <TransmissionLine on={rule.on} m={rule.m ?? 300} />}
      <p>
        Houses within <Metres label="Route" value={v.settings.routeM} onCommit={gridActions.setRouteDistance} /> m of a route are counted on its card.
      </p>
      <HowToEdit>
        With Grid in front: Add a substation (or double-click the map) to add a proposed substation; drag it (or its fence) to move it; click it to rename it, choose its
        layout, turn it or remove it. Draw a connection route by clicking its corners; double-click or Enter ends it. Ctrl+Z undoes, Ctrl+Shift+Z (or Ctrl+Y)
        redoes.
      </HowToEdit>
      <LayoutSources />
    </MoreFold>
  );
}

// ---------------------------------------------------------------------------------------------
// The card (substation, route, or an existing line / station).
// ---------------------------------------------------------------------------------------------
export function GridCard(): ReactElement | null {
  const v = useGrid((g) => g.view);
  const editing = useStore((s) => !!s.editor);
  if (!v?.card || editing) return null;
  return createPortal(<CardBody v={v} />, gridCardHost());
}

function NameBox({ value, autoFocus, onCommit }: { value: string; autoFocus?: boolean; onCommit: (v: string) => void }): ReactElement {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.select();
  }, [autoFocus]);
  return (
    <input
      ref={ref}
      className="input dw-card__note"
      value={text}
      maxLength={80}
      aria-label="Name"
      autoFocus={autoFocus}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onCommit(text)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onCommit(text);
      }}
    />
  );
}

function CardBody({ v }: { v: GridView }): ReactElement | null {
  const c = v.card!;
  if (c.kind === 'info') {
    return (
      <div className="dw-card">
        <p className="dw-card__what">{c.title}</p>
        {c.rows.map((r) => (
          <p key={r} className="dw-card__where">
            {r}
          </p>
        ))}
      </div>
    );
  }
  if (c.kind === 'substation') {
    const s = v.substations.find((x) => x.id === c.id);
    if (!s) return null;
    return (
      <div className="dw-card">
        <p className="dw-card__what">Proposed substation</p>
        <NameBox key={s.id} value={s.name} autoFocus={c.rename} onCommit={(name) => gridActions.renameSubstation(s.id, name)} />
        <LayoutBox key={`layout-${s.id}`} s={s} />
        <p className="dw-card__where">Drag it on the map to move it.</p>
        <button className="button button--small button--quiet" onClick={() => gridActions.removeSubstation(s.id)}>
          Remove
        </button>
      </div>
    );
  }
  const r = v.routes.find((x) => x.id === c.id);
  if (!r) return null;
  const st = v.stats[r.id];
  const num = (x: number | null | undefined): string => (x === null || x === undefined ? '…' : n(x));
  return (
    <div className="dw-card">
      <p className="dw-card__what">Connection route</p>
      <NameBox key={r.id} value={r.name} onCommit={(name) => gridActions.renameRoute(r.id, name)} />
      <p className="dw-card__where">
        {st ? `${st.lengthKm.toLocaleString('en-AU', { maximumFractionDigits: 1 })} km` : '…'} · crosses {num(st?.properties)} properties · {num(st?.houses)} houses within {n(v.settings.routeM)} m
      </p>
      <button className="button button--small button--quiet" onClick={() => gridActions.removeRoute(r.id)}>
        Remove
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// A substation's layout: the collector substation options, size and area, and which way it faces.
// ---------------------------------------------------------------------------------------------
const ha = (x: number): string => x.toLocaleString('en-AU', { minimumFractionDigits: 1, maximumFractionDigits: 2 });

/** A whole-number box that commits on Enter or leaving it (bad values go back). */
function NumberBox({ label, value, min, max, onCommit }: { label: string; value: number; min: number; max: number; onCommit: (v: number) => void }): ReactElement {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (): void => {
    const x = Math.round(Number(text));
    if (text.trim() !== '' && Number.isFinite(x) && x >= min && x <= max) {
      if (x !== value) onCommit(x);
    } else setText(String(value));
  };
  return (
    <input
      className="input dwellings__metres"
      inputMode="numeric"
      aria-label={label}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setText(String(value));
      }}
    />
  );
}

function LayoutBox({ s }: { s: ProposedSubstation }): ReactElement {
  const [faced, setFaced] = useState<string | null>(null);
  const l = s.layout;
  const o = l ? optionOf(l) : null;
  const choose = (id: LayoutOptionId | null): void => {
    setFaced(null);
    gridActions.setLayoutOption(s.id, id);
  };
  const turn = (angle: number): void => {
    setFaced(null);
    gridActions.setAngle(s.id, angle);
  };
  const target = l ? gridActions.faceTargetOf(s.id) : null;
  const chip = (id: LayoutOptionId | null, label: string, title?: string): ReactElement => {
    const on = (l?.option ?? null) === id;
    return (
      <button key={id ?? 'none'} className={`chip${on ? ' is-active' : ''}`} aria-pressed={on} title={title} onClick={() => choose(id)}>
        {label}
      </button>
    );
  };
  return (
    <div className="dw-card__exception">
      <p className="dw-card__where">Collector substation layout</p>
      <div className="dw-card__answers" role="group" aria-label="Layout">
        {LAYOUT_OPTIONS.map((x) => chip(x.id, x.label, `${x.mw} · ${x.lengthM} × ${x.widthM} m`))}
        {chip('custom', 'Custom')}
        {chip(null, 'None', 'No layout: just a point')}
      </div>
      {o && l ? (
        <>
          <p>
            {o.id === 'custom' ? 'Custom size' : `${o.label}, ${o.mw}`} · {o.busbar} · {o.transformers}
            {o.id !== 'custom' && o.transformers.includes('–') ? ` (${o.drawn} drawn)` : ''}
          </p>
          {o.id === 'custom' ? (
            <p className="dw-card__row">
              <NumberBox label="Length along the HV side, metres" value={o.lengthM} min={CUSTOM_MIN_M} max={CUSTOM_MAX_M} onCommit={(x) => gridActions.setCustomSize(s.id, { lengthM: x })} /> ×{' '}
              <NumberBox label="Width, metres" value={o.widthM} min={CUSTOM_MIN_M} max={CUSTOM_MAX_M} onCommit={(x) => gridActions.setCustomSize(s.id, { widthM: x })} /> m{' '}
              <span className="dwellings__muted">
                ({CUSTOM_MIN_M}–{CUSTOM_MAX_M} m)
              </span>
            </p>
          ) : null}
          <p>
            <strong>
              {o.lengthM} × {o.widthM} m · {ha(fenceAreaHa(o))} ha
            </strong>{' '}
            fenced; {ha(bufferAreaHa(o))} ha with a {BUFFER_M} m buffer (estimate)
          </p>
          <div className="dw-card__row">
            <span>HV side faces</span>
            <button className="button button--small button--quiet" aria-label="Turn 15 degrees anticlockwise" onClick={() => turn(l.angle - 15)}>
              −15°
            </button>
            <NumberBox label="HV side faces, degrees from north" value={l.angle} min={-720} max={720} onCommit={turn} />°
            <button className="button button--small button--quiet" aria-label="Turn 15 degrees clockwise" onClick={() => turn(l.angle + 15)}>
              +15°
            </button>
          </div>
          <div className="dw-card__row">
            <button
              className="button button--small button--quiet"
              disabled={!target}
              title={target ? `Turn the HV side toward ${target.what}` : 'Nothing to face yet: draw a connection route or add another substation'}
              onClick={() => setFaced(gridActions.faceConnection(s.id))}
            >
              Face the connection
            </button>
            <span className="dwellings__muted">{faced ? `Faces ${faced}, ${angleWords(l.angle)}` : angleWords(l.angle)}</span>
          </div>
          <p className="dwellings__muted">Preliminary prospecting information only.</p>
        </>
      ) : (
        <p className="dwellings__muted">No layout: the substation is a point.</p>
      )}
    </div>
  );
}

/** Where the layout sizes come from (under More). */
function LayoutSources(): ReactElement {
  return (
    <details className="how-to-edit">
      <summary>Where the substation sizes come from</summary>
      <div className="how-to-edit__body">
        <p>
          The layouts are for the wind farm&apos;s own collector substation: it gathers the turbines&apos; 33 kV cables and steps up to the transmission
          voltage (usually 132 kV) for the line to the connection substation. Typical fenced footprints:
        </p>
        <ul>
          {LAYOUT_OPTIONS.map((o) => (
            <li key={o.id}>
              {o.label} ({o.mw}): {o.lengthM} × {o.widthM} m, {o.busbar}, {o.transformers}
            </li>
          ))}
        </ul>
        <p>
          From public projects: Golden Plains collector stations about 80 × 80 m (2017 EES referral); Meering West collector stations up to 4 ha (EPBC
          referral 2025/10364); Southland Wind Farm (NZ) 33/220 kV substation about 130 × 145 m (EPA NZ fast-track application, Appendix S). The {BUFFER_M} m
          buffer around the fence (bushfire break and access) is an estimate. The blocks inside are a schematic, not a design. Preliminary prospecting
          information only.
        </p>
      </div>
    </details>
  );
}
