// Access tracks: one button plans the tracks of the turbine layout on screen; then the figures, the problems (each with
// "show"), the one control, points placed by hand, and the limits folded away. Preliminary prospecting information only.
import { useEffect, useState, type ReactElement } from 'react';
import { ACCESS_TRACK_RANGES } from '@webgis/geometry/accessTracks';
import { BALANCE_STEPS, BALANCE_WORDS, LIMIT_SET_WORDS, OWN_LIMIT_KEYS, REAL_TRACKS_NOTE, TRACK_GAPS, TYPICAL_LIMITS, problemWords, trackFacts, type LimitSet, type OwnLimits, type TrackChoices, type TrackPlan } from '@webgis/geometry/accessTrackPlans';
import { useStore } from '../state/store';
import { shownView } from '../turbines/shownLayout';
import { Stats } from '../ui/SectionParts';
import { outdated, sameChoices, shownChoices, shownPlan, trackActions, useTracks } from './trackActions';

const n = (v: number, digits = 0): string => v.toLocaleString('en-AU', { maximumFractionDigits: digits });

export function TracksSection(): ReactElement {
  const t = useTracks();
  const s = useStore();
  useEffect(() => void trackActions.loadLimits(), []);
  const tv = shownView(s.turbines);
  const readOnly = !!s.openAoi?.detail?.abandoned;
  const plan = shownPlan(s, t);
  const choices = shownChoices(s, t);
  if (!tv || !s.openAoi?.version) return <p className="notice">Loading…</p>;
  if (!tv.turbines.length) return <p className="field__hint">There are no turbines yet. Make a layout in Turbines first.</p>;
  const old = plan ? outdated(plan, s) : null;
  const changed = !!plan && !sameChoices(plan.choices, choices);
  return (
    <div className="tracks">
      {t.message && (
        <p className="notice notice--warning" role="alert">
          {t.message}{' '}
          <button className="link-button" onClick={trackActions.dismissMessage}>
            OK
          </button>
        </p>
      )}
      {old && !t.running && <p className="notice notice--warning">{old}</p>}
      {t.running ? (
        <div className="turbines__generating">
          <div className="turbines__progress" role="progressbar" aria-label="Planning the access tracks" aria-valuenow={Math.round(t.running.fraction * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div className="turbines__progress-bar" style={{ width: `${Math.round(t.running.fraction * 100)}%` }} />
          </div>
          <span className="dwellings__muted">{t.running.message}…</span>
          <button className="button button--small" onClick={trackActions.cancel}>
            Cancel
          </button>
        </div>
      ) : (
        <button className={`button${!plan || old || changed ? ' button--primary' : ''}`} disabled={readOnly} onClick={() => void trackActions.plan()}>
          {plan ? 'Plan again' : 'Plan access tracks'}
        </button>
      )}
      {!plan && !t.running && <p className="field__hint">Finds tracks from public roads to all {n(tv.turbines.length)} turbines shown. It takes a few seconds.</p>}
      {plan && <Result plan={plan} saving={t.saving || Object.keys(t.pending).length > 0} />}
      <Control choices={choices} changed={changed} disabled={readOnly || !!t.running} />
      <Placed choices={choices} disabled={readOnly || !!t.running} />
      <Limits choices={choices} disabled={readOnly || !!t.running} />
      {plan && !t.running && !readOnly && (
        <button className="link-button" onClick={trackActions.remove}>
          Remove the tracks
        </button>
      )}
    </div>
  );
}

function Result({ plan, saving }: { plan: TrackPlan; saving: boolean }): ReactElement {
  const company = useTracks((t) => t.company) ?? null;
  const s = plan.summary;
  const missed = plan.notReached.length;
  return (
    <>
      <Stats
        items={[
          { value: n(s.totalKm, 1), label: 'km of track' },
          { value: n(s.entrances - s.crossings), label: 'entrances' },
          { value: n(missed), label: 'turbines not reached', problem: missed > 0 },
        ]}
      />
      <Problems plan={plan} />
      <dl className="facts tracks__facts">
        {trackFacts(plan, company).map((f) => (
          <div key={f.label} className="tracks__fact">
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
      {plan.gaps.map((g) => (
        <p key={g} className={g === 'ground' || g === 'roads' ? 'notice' : 'field__hint'}>
          {TRACK_GAPS[g]}
        </p>
      ))}
      <p className="field__hint">{REAL_TRACKS_NOTE}</p>
      <p className="field__hint">
        {LIMIT_SET_WORDS[plan.choices.limits]}. {saving ? 'Saving…' : 'Saved with this turbine layout.'} Preliminary only.
      </p>
    </>
  );
}

const FIRST = 5;
function Problems({ plan }: { plan: TrackPlan }): ReactElement {
  const [all, setAll] = useState(false);
  const turbines = shownView(useStore((s) => s.turbines))?.turbines ?? [];
  // No turbine reached, all for one reason (no road data here): said once.
  const why = plan.notReached[0]?.why;
  const none = plan.summary.reached === 0 && plan.notReached.length > 1 && plan.notReached.every((t) => t.why === why);
  const rows: { key: string; text: string; show: (() => void) | null }[] = [
    ...(none ? [{ key: 'none', text: `No turbine has a track. ${why}`, show: null }] : []),
    ...(none ? [] : plan.notReached).map((t) => {
      const at = turbines.find((x) => x.id === t.id);
      return { key: `t-${t.id}`, text: `${t.id} has no track. ${t.why}`, show: at ? () => trackActions.show({ kind: 'turbine', id: t.id, at: [at.lon, at.lat] }) : null };
    }),
    ...plan.problems.map((p, index) => ({ key: `p-${index}`, text: problemWords(p), show: p.at ? () => trackActions.show({ kind: 'problem', index, at: p.at! }) : null })),
  ];
  if (!rows.length) return <p className="field__hint">No problems found{plan.gaps.includes('ground') ? ' (gradients not checked)' : ''}.</p>;
  return (
    <div>
      <h4 className="tracks__heading">
        {n(rows.length)} {rows.length === 1 ? 'problem' : 'problems'}
      </h4>
      <ul className="tracks__problems">
        {(all ? rows : rows.slice(0, FIRST)).map((r) => (
          <li key={r.key}>
            {r.text}{' '}
            {r.show && (
              <button className="link-button" aria-label={`Show: ${r.text}`} onClick={r.show}>
                show
              </button>
            )}
          </li>
        ))}
      </ul>
      {rows.length > FIRST && (
        <button className="link-button" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${n(rows.length)}`}
        </button>
      )}
    </div>
  );
}

function Control({ choices, changed, disabled }: { choices: TrackChoices; changed: boolean; disabled: boolean }): ReactElement {
  return (
    <div className="tracks__control">
      <input
        type="range"
        min={0}
        max={BALANCE_STEPS - 1}
        step={1}
        value={choices.balance}
        disabled={disabled}
        aria-label="Fewer entrances or less track"
        aria-valuetext={BALANCE_WORDS[choices.balance]}
        onChange={(e) => trackActions.setChoices({ balance: Number(e.target.value) })}
      />
      <div className="tracks__ends" aria-hidden="true">
        <span>Fewer entrances</span>
        <span>Less track</span>
      </div>
      {changed && (
        <p className="field__hint">
          Press Plan again to use your changes, or{' '}
          <button className="link-button" disabled={disabled} onClick={trackActions.dropDraft}>
            undo them
          </button>
          .
        </p>
      )}
    </div>
  );
}

/** An entrance, or a point the tracks must pass through, placed with a click on the map. */
function Placed({ choices, disabled }: { choices: TrackChoices; disabled: boolean }): ReactElement {
  const placing = useTracks((t) => t.placing);
  const some = choices.entrances.length + choices.through.length;
  const button = (what: 'entrances' | 'through', label: string): ReactElement => (
    <button className={`button button--small${placing === what ? ' is-active' : ''}`} aria-pressed={placing === what} disabled={disabled} onClick={() => trackActions.startPlacing(what)}>
      {placing === what ? 'Cancel' : label}
    </button>
  );
  return (
    <div>
      <div className="tracks__place">
        {button('entrances', '+ Entrance')}
        {button('through', '+ Pass through here')}
      </div>
      {placing && <p className="field__hint">{placing === 'entrances' ? 'Click on the map, on the road where the entrance should be.' : 'Click on the map where the tracks must pass.'}</p>}
      {some > 0 && (
        <p className="field__hint">
          You placed {n(some)} {some === 1 ? 'point' : 'points'} (pink). Click one on the map to remove it.
          {choices.entrances.length > 0 && ' Land beside an entrance you placed uses only the entrances you placed.'}
        </p>
      )}
    </div>
  );
}

const LIMIT_WORDS: Record<keyof OwnLimits, { name: string; unit: string }> = {
  trackWidthM: { name: 'Track width', unit: 'm' },
  maxGradientPct: { name: 'Steepest gradient', unit: '%' },
  minBendRadiusM: { name: 'Smallest bend radius', unit: 'm' },
  hardstandM2: { name: 'Hardstand for each turbine', unit: 'm²' },
};

function Limits({ choices, disabled }: { choices: TrackChoices; disabled: boolean }): ReactElement {
  const company = useTracks((t) => t.company);
  const own = { ...TYPICAL_LIMITS, ...(choices.limits === 'own' ? choices.own : {}) };
  const pick = (limits: LimitSet, label: string): ReactElement => (
    <label className="tracks__limit-set">
      <input type="radio" name="track-limits" checked={limits === 'typical' ? choices.limits !== 'company' : choices.limits === limits} disabled={disabled} onChange={() => trackActions.setChoices({ limits, own: undefined })} />
      {label}
    </label>
  );
  return (
    <details className="how-to-edit">
      <summary>Limits</summary>
      <div className="how-to-edit__body">
        {(company || choices.limits === 'company') && (
          <div>
            {pick('typical', 'Typical figures')}
            {pick('company', company ? 'Company limits on this computer' : 'Company limits (not on this computer)')}
          </div>
        )}
        {choices.limits === 'company' ? (
          <p className="field__hint">The figures stay on this computer. They are not saved with the AOI or exported.</p>
        ) : (
          <>
            <p className="field__hint">
              {choices.limits === 'own' ? 'Your figures. ' : 'Typical, to be confirmed. '}
              {choices.limits === 'own' && (
                <button className="link-button" disabled={disabled} onClick={() => trackActions.setChoices({ limits: 'typical', own: undefined })}>
                  Back to typical
                </button>
              )}
            </p>
            {OWN_LIMIT_KEYS.map((k) => (
              <LimitBox key={`${k}-${own[k]}`} k={k} value={own[k]} disabled={disabled} onCommit={(v) => trackActions.setChoices({ limits: 'own', own: { ...own, [k]: v } })} />
            ))}
          </>
        )}
      </div>
    </details>
  );
}

function LimitBox({ k, value, disabled, onCommit }: { k: keyof OwnLimits; value: number; disabled: boolean; onCommit: (v: number) => void }): ReactElement {
  const [text, setText] = useState(String(value));
  const [lo, hi] = ACCESS_TRACK_RANGES[k];
  const commit = (): void => {
    const v = text.trim() ? Number(text) : NaN;
    const ok = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : value;
    setText(String(ok));
    if (ok !== value) onCommit(ok);
  };
  return (
    <label className="tracks__limit">
      <span>{LIMIT_WORDS[k].name}</span>
      <input className="input" type="number" min={lo} max={hi} value={text} disabled={disabled} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
      <span>{LIMIT_WORDS[k].unit}</span>
    </label>
  );
}
