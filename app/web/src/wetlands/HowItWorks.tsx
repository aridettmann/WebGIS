// "How the buffers were worked out" (Brolga & wetlands section, owner 24 Nov 2026): a quiet button in the section and
// a panel beside the map with the decision diagram (this AOI's live count at each ending; pointing at an ending
// lights its wetlands), "Show on the map" step by step, "Why this buffer?" for one wetland (click it on the map, or
// the button on its card), and short honest notes. Close or Escape puts the map back as it was. Everything is read
// from the wetlands the buffers use (wetlandSteps.ts); nothing here changes a setback. Preliminary information only.
import { useEffect, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { ENDINGS, countEndings, endingOf, type Ending, type Why } from '@webgis/geometry/wetlandSteps';
import { FAMILY_WORDS, type EffectiveWetland } from '@webgis/geometry/wetlands';
import { BROLGA_REACH_M, withinWords } from '@webgis/geometry/rules';

const WITHIN = withinWords(BROLGA_REACH_M);
import { useStore } from '../state/store';
import { explainInputOf, whyOf } from './explainData';
import { ENDING_COLORS, NO_EXPLAIN, QUESTIONS, STEPS, STEP_TITLES, endingWords, stepSentence, type WetlandExplain } from './explainMap';
import { currentRules, wetlandActions } from './wetlandActions';
import { WETLAND_COLORS } from './wetlandMap';

const n = (v: number): string => v.toLocaleString('en-AU');
const km = (m: number): string => `${(m / 1000).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km`;
const set = (p: Partial<WetlandExplain>): void => {
  const ex = useStore.getState().wetlands?.explain;
  if (ex) wetlandActions.setExplain({ ...ex, ...p });
};

/** The quiet button in the section. */
export function HowItWorksButton(): ReactElement {
  const open = useStore((s) => !!s.wetlands?.explain);
  return (
    <button className="button button--small button--quiet" aria-pressed={open} onClick={() => wetlandActions.setExplain(open ? null : NO_EXPLAIN)}>
      How the buffers were worked out
    </button>
  );
}

/** The panel (beside the map, while the section is open). Closes itself when the section goes. */
export function HowItWorksPanel(): ReactElement | null {
  const ex = useStore((s) => s.wetlands?.explain ?? null);
  useEffect(() => () => wetlandActions.setExplain(null), []);
  if (!ex) return null;
  return createPortal(<Panel ex={ex} />, document.body);
}

function Panel({ ex }: { ex: WetlandExplain }): ReactElement {
  const effective = useStore((s) => s.wetlands!.effective);
  const picked = effective.find((w) => w.key === ex.pick) ?? null;
  return (
    <aside className="explain" role="dialog" aria-label="How the buffers were worked out">
      <div className="explain__head">
        <h2 className="explain__title">How the buffers were worked out</h2>
        <button className="button button--small" onClick={() => wetlandActions.setExplain(null)} title="Close (Esc)">
          Close
        </button>
      </div>
      {picked ? <WhyView w={picked} /> : ex.step !== null ? <StepView step={ex.step} /> : null}
      <Diagram ex={ex} path={picked ? endingOf(picked) : null} />
      {!picked && ex.step === null && (
        <p className="explain__actions">
          <button className="button button--small" onClick={() => set({ step: 0, lit: null, hover: null })}>
            Show on the map
          </button>
          <span className="field__hint">Point at an ending to light its wetlands; click a wetland on the map for its reasons.</span>
        </p>
      )}
      <Notes />
    </aside>
  );
}

/** The questions top to bottom, yes to the right (the ending and this AOI's count), no down. */
function Diagram({ ex, path }: { ex: WetlandExplain; path: Ending | null }): ReactElement {
  const effective = useStore((s) => s.wetlands!.effective);
  const plainM = currentRules().wetlands.m ?? 50;
  const counts = countEndings(effective);
  const at = path ? ENDINGS.indexOf(path) : -1;
  const lit = ex.hover ?? ex.lit;
  const end = (e: Ending): ReactElement => {
    const c = counts[e];
    return (
      <button
        className={`explain__end${lit === e ? ' is-lit' : ''}${path === e ? ' is-path' : ''}${path && path !== e ? ' is-off' : ''}`}
        style={{ ['--end' as string]: ENDING_COLORS[e] }}
        onMouseEnter={() => set({ hover: e })}
        onMouseLeave={() => set({ hover: null })}
        onFocus={() => set({ hover: e })}
        onBlur={() => set({ hover: null })}
        onClick={() => set({ ...NO_EXPLAIN, lit: ex.lit === e && !ex.pick && ex.step === null ? null : e })}
        title="Light these wetlands on the map"
      >
        <span className="explain__m">{endingWords(e, plainM)}</span>
        <span className="explain__n">
          {n(c.n)} wetland{c.n === 1 ? '' : 's'}
          {c.unanswered > 0 && c.unanswered < c.n ? ` (${n(c.unanswered)} by default)` : c.unanswered > 0 ? ' (all by default)' : ''}
        </span>
      </button>
    );
  };
  return (
    <div className="explain__diagram">
      {effective.length === 0 && <p className="explain__empty">No mapped wetlands {WITHIN} of this AOI, so no wetland buffers.</p>}
      {QUESTIONS.map((q, i) => (
        <div key={q.ending}>
          <div className="explain__row">
            <div className={`explain__q${at === i ? ' is-path' : ''}${at >= 0 && i > at ? ' is-off' : ''}`}>{q.text}</div>
            <span className={`explain__yes${at === i ? ' is-path' : ''}`} aria-hidden>
              yes →
            </span>
            {end(q.ending)}
          </div>
          <div className={`explain__no${at > i ? ' is-path' : ''}`} aria-hidden>
            no ↓
          </div>
        </div>
      ))}
      <div className="explain__row">
        <div className={`explain__q${at === 4 ? ' is-path' : ''}`}>Anything else</div>
        <span className={`explain__yes${at === 4 ? ' is-path' : ''}`} aria-hidden>
          →
        </span>
        {end('plain')}
      </div>
      <p className="explain__plus">
        <span className="explain__swatch" style={{ background: WETLAND_COLORS.corridor }} /> Plus movement corridors between a breeding wetland and the wetlands in its 2 km ring;{' '}
        <span className="explain__swatch" style={{ background: WETLAND_COLORS.flocking }} /> flocking areas always exclude. Sightings change no buffer.
      </p>
    </div>
  );
}

function StepView({ step }: { step: number }): ReactElement {
  const input = useStore(explainInputOf);
  const id = STEPS[step]!;
  return (
    <div className="explain__step" aria-live="polite">
      <p className="explain__steptitle">
        Step {step + 1} of {STEPS.length}: {STEP_TITLES[id]}
      </p>
      <p>{input ? stepSentence(id, input) : ''}</p>
      <p className="explain__nav">
        <button className="button button--small" disabled={step === 0} onClick={() => set({ step: step - 1 })}>
          Back
        </button>
        <button className="button button--small button--primary" disabled={step === STEPS.length - 1} onClick={() => set({ step: step + 1 })}>
          Next
        </button>
        <button className="link-button" onClick={() => set({ step: null })}>
          Done
        </button>
      </p>
    </div>
  );
}

const Swatch = ({ color, dashed = false }: { color: string; dashed?: boolean }): ReactElement => (
  <span className={`explain__swatch${dashed ? ' is-dashed' : ''}`} style={{ ['--sw' as string]: color, ...(dashed ? {} : { background: color }) }} />
);

/** One wetland's own path, the breeding wetland and record behind it, the gap, and the answer without that record. */
function WhyView({ w }: { w: EffectiveWetland }): ReactElement {
  const why: Why | null = useStore((s) => whyOf(s, w.key));
  const plainM = currentRules().wetlands.m ?? 50;
  const b = why?.breeding ?? null;
  const r = b?.record ?? null;
  const ending = endingOf(w);
  return (
    <div className="explain__why">
      <p className="explain__steptitle">
        Why this buffer? {FAMILY_WORDS[w.family]} {w.key}, {n(Math.round(w.areaHa * 100) / 100)} ha
      </p>
      <p>
        <strong>{w.basis}</strong>
      </p>
      {why?.isDefault && <p className="explain__default">Nobody has answered this wetland: this is the default.</p>}
      {b && ending === 'breeding' && <p>{b.answered ? 'Answered as a Brolga breeding wetland.' : 'A Brolga breeding record points to it; nobody has confirmed it.'}</p>}
      {b && ending !== 'breeding' && why?.gap && (
        <p>
          Nearest breeding wetland: {b.key} ({b.answered ? 'answered so' : 'from a record, not confirmed'}), <strong>{km(why.gap.m)}</strong> edge to edge,{' '}
          {why.gap.m <= 2000 ? 'inside' : 'outside'} its 2 km ring.
        </p>
      )}
      {!b && ending !== 'none' && <p>No breeding wetland {WITHIN} of the AOI.</p>}
      {r && (
        <p>
          Record {r.year ?? 'with no year'}
          {r.date ? ` (${r.date})` : ''}, stated accuracy {r.accM !== null ? `${n(r.accM)} m` : 'not given'}, so a {n(r.circleM)} m circle;{' '}
          {r.edgeM === 0 ? 'inside the breeding wetland' : `${n(Math.round(r.edgeM))} m from its edge`}. Victorian Biodiversity Atlas, record {r.id}; how it was
          observed is not in the data on this computer.
        </p>
      )}
      {why?.withoutRecord && (
        <p>
          If that record were discounted: <strong>{why.withoutRecord.setbackM === w.setbackM ? `still ${n(w.setbackM)} m` : endingWords(why.withoutRecord.ending, plainM)}</strong>
          {why.withoutRecord.stillBy
            ? `, because another record (${why.withoutRecord.stillBy.year ?? 'no year'}, ${why.withoutRecord.stillBy.recordId}) also points to ${b?.key}.`
            : '.'}
        </p>
      )}
      <p className="explain__key">
        <Swatch color={WETLAND_COLORS.current} /> this wetland {b && b.key !== w.key && <><Swatch color={ENDING_COLORS.breeding} /> breeding wetland <Swatch color={ENDING_COLORS.near} dashed /> its 2 km ring </>}
        {r && <><Swatch color={WETLAND_COLORS.breeding} /> record and its circle </>}
        {why?.gap && why.gap.m > 0 && <><Swatch color="#ffd400" /> measuring line</>}
      </p>
      <p>
        <button className="link-button" onClick={() => set({ pick: null })}>
          Back to the diagram
        </button>
      </p>
    </div>
  );
}

function Notes(): ReactElement {
  const c = useStore((s) => {
    const e = s.wetlands?.effective ?? [];
    return `${e.filter((w) => !w.checked).length}/${e.length}`;
  });
  const [unanswered, total] = c.split('/').map(Number);
  return (
    <details className="explain__notes">
      <summary>Notes and sources</summary>
      <ul>
        <li>Preliminary prospecting only: an ecologist and DEECA must confirm every wetland and buffer.</li>
        <li>
          Unanswered wetlands use defaults ({n(unanswered!)} of {n(total!)} here).
        </li>
        <li>The 300 m wetlands are assumed to hold water 120 days in a breeding season and to have nesting vegetation; the app cannot check that.</li>
        <li>The app does not check that a breeding record has been verified.</li>
        <li>
          Stricter than the handbook, by choice (24 Nov 2026): any wetland of 0.10 ha or more within 2 km of a breeding wetland gets 900 m; the handbook
          says only breeding or potential breeding wetlands.
        </li>
        <li>The plain wetland setback is the app&apos;s own distance, not the handbook&apos;s. Corridors are our reading of the handbook (straight-sided hulls).</li>
        <li>
          Sources: Victorian renewable energy handbook, Brolga appendix (DEECA); breeding records, Victorian Biodiversity Atlas, copy of 21 Oct 2026; modelled
          breeding wetlands, DEECA model, file of 19 Aug 2026; wetland inventories, Vicmap, 21 Oct 2026; flocking areas, old QGIS project, 20 Oct 2026.
        </li>
      </ul>
    </details>
  );
}
