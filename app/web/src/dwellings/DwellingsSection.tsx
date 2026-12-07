// The Dwellings section (section rethink, docs/spec/05-section-rethink.md; docs/decisions.md 20 Nov 2026): one
// headline, one setbacks line that becomes two boxes on "change", the exceptions list, Undo. Editing is always on while the section is in front: click a point for its card
// (What is it? House / Shed / Nothing there / Other, and the setback right on the card), drag to move, double-click
// to add, Shift+drag to select. No Save buttons: everything saves itself.
import { HowToEdit, MoreFold, Stats } from '../ui/SectionParts';
import { useEffect, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { MAX_SETBACK_M, type DwellingException, type EffectiveDwelling } from '@webgis/geometry/dwellings';
import { useStore } from '../state/store';
import { currentState, isVictoria } from '../state/states';
import { Icon } from '../ui/icons';
import { cardHost } from './cardHost';
import { dwellingActions } from './dwellingActions';
import { DWELLING_TYPES, REASON_WORDS, countDwellings, describeDwelling, exceptionDistance, setbackBasis, type DwellingView } from './dwellingState';
import { openExport } from '../export/ExportDialog';

const n = (v: number): string => v.toLocaleString('en-AU');

export function DwellingsSection(): ReactElement {
  const dv = useStore((s) => s.dwellings);
  if (!dv) return <p className="aoi-section__note">Dwellings load once the layout is open.</p>;
  return (
    <div className="dwellings">
      {dv.loadMessage && <p className="notice notice--warning">{dv.loadMessage}</p>}
      {dv.message && (
        <p className="notice notice--warning" role="alert">
          {dv.message}{' '}
          <button className="button button--small button--quiet" onClick={dwellingActions.dismissMessage}>
            OK
          </button>
        </p>
      )}
      {dv.flash && (
        <p className="notice dwellings__flash">
          {dv.flash} <span className="dwellings__muted">(Ctrl+Z takes it back)</span>
        </p>
      )}
      <Overview dv={dv} />
    </div>
  );
}

function Headline({ dv }: { dv: DwellingView }): ReactElement {
  const c = countDwellings(dv.effective);
  const cannot = c.nearby - c.nearbyAffect;
  return (
    <p className="section-headline">
      {c.notChecked > 0 ? `${n(c.notChecked)} ${c.notChecked === 1 ? 'building' : 'buildings'} still to check` : 'Every building near the AOI has an answer'}
      {cannot > 0 && <span className="dwellings__muted"> · {n(c.nearbyAffect)} of {n(c.nearby)} nearby can affect the site</span>}
      {dv.status === 'loading' && <span className="dwellings__muted"> · loading…</span>}
    </p>
  );
}

function Overview({ dv }: { dv: DwellingView }): ReactElement {
  const c = countDwellings(dv.effective);
  return (
    <>
      <Headline dv={dv} />
      <Stats
        items={[
          { value: n(c.inside), label: 'inside' },
          { value: n(c.nearby), label: 'nearby' },
          { value: n(c.notChecked), label: 'not checked' },
        ]}
      />
      {c.possibleOther > 0 && (
        <p className="field__hint dwellings__possible-other">
          {n(c.possibleOther)} {c.possibleOther === 1 ? 'building group has' : 'building groups have'} no address near {c.possibleOther === 1 ? 'it' : 'them'} or on {c.possibleOther === 1 ? 'its' : 'their'} lot, so {c.possibleOther === 1 ? 'it shows' : 'they show'} grey as a
          possible shed or other, with no setback. Click one and say “House” if it is a home.
        </p>
      )}
      {/* In view, not under More (owner, 26 Nov 2026): the setbacks are the section's main setting. */}
      <SetbacksLine dv={dv} />
      {c.exceptions > 0 && <Exceptions dv={dv} />}
      <SaveState dv={dv} />
      <MoreFold>
        <HowToEdit>
          Click a point to say what it is and set its setback; drag a point to move it; double-click the map to add a house; hold Shift and drag a
          box to answer several at once. Keys: A house, S shed, D nothing there, F other; Enter closes the card; Delete removes a point you added; Ctrl+Z undoes.
        </HowToEdit>
        <button className="button" onClick={() => openExport(['boundary', 'dwelling_points', 'dwelling_setbacks'])}>
          Export dwellings…
        </button>
      </MoreFold>
    </>
  );
}

function SaveState({ dv }: { dv: DwellingView }): ReactElement | null {
  if (dv.saving) return <span className="dwellings__muted">Saving…</span>;
  if (dv.dirty) return <span className="dwellings__muted">Saving in a moment</span>;
  return null;
}

/** "Setbacks: [1,000] m inside · [1,500] m nearby": two boxes that apply by themselves, always in view. */
function SetbacksLine({ dv }: { dv: DwellingView }): ReactElement {
  return (
    <p className="dwellings__setbacks">
      Setbacks: <Metres label="Inside" value={dv.setbacks.internalM} onCommit={(internalM) => dwellingActions.setSetbacks({ internalM })} /> m inside ·{' '}
      <Metres label="Nearby" value={dv.setbacks.externalM} onCommit={(externalM) => dwellingActions.setSetbacks({ externalM })} /> m nearby
      {!isVictoria() && (
        <span className="field__hint dwellings__provisional">
          {' '}
          Victorian setbacks used for {currentState().name} for now ({currentState().victorianValuesOk ? `owner OK, ${currentState().victorianValuesOk}` : 'owner to confirm'}).
        </span>
      )}
    </p>
  );
}

/** A metres box: applies on Enter, on leaving the box, and after a short pause in typing. 0 to 20,000 m. */
export function Metres(props: { label: string; value: number; autoFocus?: boolean; onCommit: (metres: number) => void }): ReactElement {
  const [text, setText] = useState(String(props.value));
  useEffect(() => setText(String(props.value)), [props.value]);
  const value = Number(text);
  const valid = text.trim() !== '' && Number.isFinite(value) && value >= 0 && value <= MAX_SETBACK_M;
  const { onCommit, value: current } = props;
  useEffect(() => {
    if (!valid || Math.round(value) === current) return;
    const t = setTimeout(() => onCommit(Math.round(value)), 700);
    return () => clearTimeout(t);
  }, [valid, value, current, onCommit]);
  const commit = (): void => {
    if (valid && Math.round(value) !== current) onCommit(Math.round(value));
    else if (!valid) setText(String(current));
  };
  return (
    <input
      className={`input dwellings__metres${valid ? '' : ' is-invalid'}`}
      inputMode="numeric"
      value={text}
      autoFocus={props.autoFocus}
      aria-label={`${props.label} setback, metres`}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setText(String(current));
      }}
    />
  );
}

function Exceptions({ dv }: { dv: DwellingView }): ReactElement {
  const rows = dv.effective.filter((d) => d.exception);
  return (
    <div className="dwellings__exceptions">
      <span className="field__label">Exceptions ({rows.length})</span>
      <ul>
        {rows.map((d, i) => (
          <li key={d.key}>
            <button className="link-button dwellings__exception" onClick={() => dwellingActions.goToDwelling(d.key)} title="Show it on the map">
              House {i + 1} ({d.internal ? 'inside' : 'nearby'}): {exceptionDistance(d.exception!, dv.setbacks)} · {REASON_WORDS[d.exception!.reason]}
              {d.exception!.note ? ` · ${d.exception!.note}` : ''}
            </button>
            <button className="icon-button" aria-label="Back to the default setback" title="Back to the default setback" onClick={() => dwellingActions.setException(d.key, null)}>
              <Icon name="close" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The card beside a dwelling on the map.
// ---------------------------------------------------------------------------------------------
export function DwellingCard(): ReactElement | null {
  const dv = useStore((s) => (s.editor ? null : s.dwellings));
  const me = useStore((s) => s.me);
  const d = dv?.card ? (dv.effective.find((x) => x.key === dv.card) ?? null) : null;
  if (!dv || !d) return null;
  return createPortal(<CardBody key={d.key} d={d} dv={dv} me={me} />, cardHost());
}

function CardBody({ d, dv, me }: { d: EffectiveDwelling; dv: DwellingView; me: string | null }): ReactElement {
  const byHand = d.record?.candidateId === null;
  return (
    <div className="dw-card">
      <p className="dw-card__what">{describeDwelling(d, me)}</p>
      <p className="dw-card__where">{d.internal ? 'Inside the AOI' : 'Nearby'}{!d.internal && d.radiusM > 0 && !d.canAffect ? ' · its setback does not reach the site' : ''}</p>
      <span className="field__label">What is it?</span>
      <div className="dw-card__answers">
        {DWELLING_TYPES.map((t) => (
          <button key={t.cls} className={`button button--small${d.class === t.cls ? ' button--primary' : ''}`} onClick={() => dwellingActions.answer(t.cls)} title={`Key ${t.key}`}>
            {t.label} <kbd>{t.key}</kbd>
          </button>
        ))}
        {byHand && (
          <button className="button button--small button--quiet" onClick={() => dwellingActions.remove(d.key)} title="Delete">
            Remove point
          </button>
        )}
      </div>
      {d.class !== 'nothing' && <SetbackBox key={`${d.key}|${d.radiusM}|${d.class}`} d={d} dv={dv} />}
      <NoteBox key={`n-${d.key}`} value={d.record?.note ?? ''} placeholder="Note (optional, a few words)" onCommit={(v) => dwellingActions.setNote(d.key, v)} />
    </div>
  );
}

/**
 * "Setback: [1,500] m — nearby default": typing a number (Enter or leaving the box) makes it this building's own
 * distance at once; an empty box goes back to the default. Quick links for the other default and "Back to the
 * default"; with an exception, a reason and a note beneath (optional).
 */
export function SetbackBox({ d, dv }: { d: EffectiveDwelling; dv: DwellingView }): ReactElement {
  const shown = d.radiusM > 0 || d.exception ? String(d.radiusM) : '';
  const [text, setText] = useState(shown);
  const value = Number(text);
  const empty = text.trim() === '';
  const valid = empty || (Number.isFinite(value) && value >= 0 && value <= MAX_SETBACK_M);
  const commit = (): void => {
    if (!valid) return setText(shown);
    if (empty) {
      if (d.exception) dwellingActions.setException(d.key, null);
      return;
    }
    if (String(Math.round(value)) === shown && d.exception?.use === 'own') return;
    if (!d.exception && Math.round(value) === d.radiusM) return;
    dwellingActions.setOwnDistance(d.key, Math.round(value));
  };
  const e = d.exception;
  const house = d.class === 'house' || d.class === 'unverified';
  const other = d.internal ? { use: 'nearby' as const, words: `Use the nearby distance (${n(dv.setbacks.externalM)} m)` } : { use: 'inside' as const, words: `Use the inside distance (${n(dv.setbacks.internalM)} m)` };
  const apply = (p: Partial<DwellingException>): void => {
    if (e) dwellingActions.setException(d.key, { ...e, ...p });
  };
  return (
    <div className="dw-card__setback">
      <label className="dw-card__row">
        Setback:{' '}
        <input
          className={`input dwellings__metres${valid ? '' : ' is-invalid'}`}
          inputMode="numeric"
          value={text}
          placeholder="none"
          aria-label="Setback for this building, metres"
          onChange={(ev) => setText(ev.target.value)}
          onBlur={commit}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter') commit();
            if (ev.key === 'Escape') setText(shown);
          }}
        />{' '}
        m — <span className="dwellings__muted">{setbackBasis(d)}</span>
      </label>
      <div className="dw-card__links">
        {house && e?.use !== other.use && (
          <button className="link-button" onClick={() => dwellingActions.setException(d.key, { use: other.use, reason: e?.reason ?? 'other', note: e?.note ?? '' })}>
            {other.words}
          </button>
        )}
        {e && (
          <button className="link-button" onClick={() => dwellingActions.setException(d.key, null)}>
            Back to the default
          </button>
        )}
      </div>
      {e && (
        <div className="dw-card__reason">
          <label className="dw-card__row">
            Reason{' '}
            <select className="input" value={e.reason} onChange={(ev) => apply({ reason: ev.target.value as DwellingException['reason'] })}>
              {Object.entries(REASON_WORDS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <NoteBox key={`e-${d.key}`} value={e.note} placeholder="Why this distance? (optional)" onCommit={(note) => note.trim() !== e.note && apply({ note: note.trim().slice(0, 1000) })} />
        </div>
      )}
    </div>
  );
}

function NoteBox({ value, placeholder, onCommit }: { value: string; placeholder: string; onCommit: (v: string) => void }): ReactElement {
  const [text, setText] = useState(value);
  return (
    <input
      className="input dw-card__note"
      value={text}
      maxLength={200}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onCommit(text)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onCommit(text);
      }}
    />
  );
}

