// The Brolga & wetlands section (section rethink, docs/spec/05-section-rethink.md "Brolga & wetlands"): one headline,
// one line for the plain wetland setback (with the wetland rule's switch), the published Brolga areas' switches when
// they are near, one main button (Check wetlands), Undo; under More, Draw a wetland. Check mode shows the current
// wetland with four big answer buttons that are also keys. No Save buttons: everything saves itself.
// Preliminary prospecting information only.
import { useMemo, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { FAMILY_WORDS, NOT_HABITAT_REASONS, type EffectiveWetland } from '@webgis/geometry/wetlands';
import { BROLGA_REACH_M, normaliseRules, withinWords, type RuleSettings } from '@webgis/geometry/rules';
/** Brolga & wetlands' reach in words: "within 10 km" (rules.ts BROLGA_REACH_M). */
const WITHIN = withinWords(BROLGA_REACH_M);
import { Metres } from '../dwellings/DwellingsSection';
import { useStore } from '../state/store';
import { HowToEdit, MoreFold, Stats } from '../ui/SectionParts';
import { wetlandActions } from './wetlandActions';
import { wetlandCardHost } from './wetlandCardHost';
import { HowItWorksButton, HowItWorksPanel } from './HowItWorks';
import { NO_EXPLAIN } from './explainMap';
import { ANSWER_WORDS, answerChoices, answerDistance, countWetlands, type WetlandView } from './wetlandState';

const n = (v: number): string => v.toLocaleString('en-AU');

/**
 * The AOI's land rules now (the Turbines working copy holds them for every section), else the open version's read
 * with the defaults for what it does not store (normaliseRules, as the Turbines section and the server read them).
 */
function useRules(): RuleSettings {
  const working = useStore((s) => {
    const tv = s.turbines;
    return tv && s.openAoi && tv.aoiId === s.openAoi.id && tv.variationId === s.openAoi.variationId ? tv.settings.rules : null;
  });
  const saved = useStore((s) => (s.openAoi?.version?.settings as { rules?: unknown } | undefined)?.rules);
  return useMemo(() => working ?? normaliseRules(saved), [working, saved]);
}

export function WetlandsSection(): ReactElement {
  const wv = useStore((s) => s.wetlands);
  if (!wv) return <p className="aoi-section__note">Wetlands load once the layout is open.</p>;
  return (
    <div className="dwellings wetlands">
      {wv.loadMessage && <p className="notice notice--warning">{wv.loadMessage}</p>}
      {wv.message && (
        <p className="notice notice--warning" role="alert">
          {wv.message}{' '}
          <button className="button button--small button--quiet" onClick={wetlandActions.dismissMessage}>
            OK
          </button>
        </p>
      )}
      <Overview wv={wv} />
    </div>
  );
}

/** One sentence, the key figures, and a quieter line for sightings and suggestions. */
function Headline({ wv }: { wv: WetlandView }): ReactElement {
  const c = countWetlands(wv);
  const extra = [
    c.sightings ? `${n(c.sightings)} Brolga sighting${c.sightings === 1 ? '' : 's'} ${WITHIN}` : '',
    c.suggested ? `${n(c.suggested)} suggested breeding wetland${c.suggested === 1 ? '' : 's'} to confirm` : '',
  ].filter(Boolean);
  return (
    <>
      <p className="section-headline">
        {c.near === 0 ? `No mapped wetlands ${WITHIN}` : c.notChecked ? `${n(c.notChecked)} wetland${c.notChecked === 1 ? '' : 's'} still to check` : 'Every wetland near the AOI has an answer'}
        {wv.status === 'loading' && <span className="dwellings__muted"> · loading…</span>}
      </p>
      {extra.length > 0 && <p className="section-subline">{extra.join(' · ')}</p>}
      <Stats
        items={[
          { value: n(c.near), label: `wetlands ${WITHIN}` },
          { value: n(c.notChecked), label: 'not checked' },
          { value: n(c.breedingRecords), label: c.breedingRecords === 1 ? 'Brolga breeding record' : 'Brolga breeding records' },
        ]}
      />
    </>
  );
}

function Overview({ wv }: { wv: WetlandView }): ReactElement {
  const rules = useRules();
  return (
    <>
      <Headline wv={wv} />
      <Flocking />
      {wv.drawing && (
        <p className="check__where">
          <strong>Drawing a wetland:</strong> click its corners on the map; double-click or Enter to finish, Backspace takes back a corner, Escape stops.{' '}
          <button className="link-button" onClick={wetlandActions.cancelDrawing}>
            Stop drawing
          </button>
        </p>
      )}
      {wv.selection.length > 0 && (
        <div className="wetlands__selection">
          <p className="check__where">
            <strong>{n(wv.selection.length)} selected</strong> — choose an answer for all of them, or{' '}
            <button className="link-button" onClick={() => wetlandActions.select([])}>
              clear the selection
            </button>
            .
          </p>
          <AnswerButtons current={null} plainM={rules.wetlands.m ?? 50} disabled={false} />
        </div>
      )}
      <div className="dwellings__actions">
        {wv.status === 'ready' && <HowItWorksButton />}
        <SaveState wv={wv} />
      </div>
      <HowItWorksPanel />
      <More wv={wv} rules={rules} />
    </>
  );
}

/** One plain line when a mapped Brolga flocking area reaches the AOI (an automatic restriction, no switch). */
function Flocking(): ReactElement | null {
  const ha = useStore((s) => s.turbines?.land.summary?.rules.find((r) => r.key === 'brolgaFlocking')?.excludedHa ?? 0);
  if (!ha) return null;
  return (
    <p className="notice">
      Part of this AOI ({n(Math.round(ha))} ha) is inside a Brolga flocking area: no turbines there.
    </p>
  );
}

/** "Based on the Victorian renewable energy handbook (Brolga appendix)" with a short explanation. */
function Handbook(): ReactElement {
  return (
    <details className="wetlands__handbook">
      <summary className="link-button">Based on the Victorian renewable energy handbook (Brolga appendix)</summary>
      <div className="field__hint">
        <p>
          <a href="/api/reference/handbook.pdf#page=32" target="_blank" rel="noopener noreferrer">
            Open the handbook
          </a>{' '}
          (the Brolga appendix starts on page 30).
        </p>
        <p>
          <strong>Brolga breeding wetland: 900 m.</strong> A wetland with a Brolga breeding record from the last 20 years, or answered so. A
          record suggests it when it lies in the wetland, or its accuracy circle (at least 500 m) holds only that wetland; you can confirm or
          overrule every suggestion.
        </p>
        <p>
          <strong>Home range: 900 m.</strong> Every other wetland within 2 km of a breeding wetland (not &quot;not a wetland&quot;, not under
          0.10 ha) also gets 900 m.
        </p>
        <p>
          <strong>Potential breeding wetland: 300 m.</strong> Unchecked wetlands from the modelled Brolga breeding habitat get 300 m, unless
          they are under 0.10 ha. Other wetlands keep the plain wetland setback, which is our own distance, not the handbook&apos;s.
        </p>
        <p>
          <strong>Flocking areas:</strong> no turbines inside a mapped flocking area, always.
        </p>
        <p>
          <strong>How this is worked out (movement corridors).</strong> For each breeding wetland and each wetland in its home range, the land
          between their two 900 m buffers is taken as the convex hull of the two buffers (the cautious reading); between two other wetlands of
          the same home range, the convex hull of their outlines. This is our interpretation of the handbook&apos;s &quot;straight lines from
          the widest extent of each wetland&quot;. Corridors are drawn apart from the buffers on the map.
        </p>
        <p>Preliminary prospecting information only: the handbook asks for surveys and DEECA agreement; check it before relying on any figure.</p>
      </div>
    </details>
  );
}

/** "Plain wetland setback: 50 m — change", and the wetland rule's switch. */
function PlainLine({ rules }: { rules: RuleSettings }): ReactElement {
  const [editing, setEditing] = useState(false);
  const rule = rules.wetlands;
  const m = rule.m ?? 50;
  return (
    <p className="dwellings__setbacks">
      <label className="wetlands__switch" title="Whether wetland setbacks limit the land for turbines">
        <input type="checkbox" className="checkbox" checked={rule.on} aria-label="Wetland setbacks limit the land" onChange={(e) => wetlandActions.setRule('wetlands', { on: e.target.checked })} />
      </label>{' '}
      {editing ? (
        <>
          Plain wetland setback: <Metres label="Plain wetland" value={m} autoFocus onCommit={(v) => wetlandActions.setRule('wetlands', { m: v })} /> m —{' '}
          <button className="link-button" onClick={() => setEditing(false)}>
            close
          </button>
        </>
      ) : (
        <>
          Plain wetland setback: {n(m)} m —{' '}
          <button className="link-button" onClick={() => setEditing(true)}>
            change
          </button>
        </>
      )}
      {!rule.on && <span className="dwellings__muted"> (off: wetlands do not limit the land)</span>}
    </p>
  );
}

/** One switch per published Brolga study whose areas are near the AOI. */
function Published({ wv, rules }: { wv: WetlandView; rules: RuleSettings }): ReactElement | null {
  const rows = [
    { key: 'brolgaGoldenPlains' as const, label: 'Use the published Brolga areas (Golden Plains 2023)', near: wv.reference.goldenPlains.length > 0 },
    { key: 'brolgaWillatook' as const, label: 'Use the published Brolga areas (Willatook 2026)', near: wv.reference.willatook.length > 0 },
  ].filter((r) => r.near || rules[r.key].on);
  if (!rows.length) return null;
  return (
    <div className="wetlands__published">
      {rows.map((r) => (
        <label key={r.key} className="editor__check">
          <input type="checkbox" className="checkbox" checked={rules[r.key].on} onChange={(e) => wetlandActions.setRule(r.key, { on: e.target.checked })} />
          {r.label}
        </label>
      ))}
    </div>
  );
}

/** Counts per answer, calmly. */
function Answered({ wv }: { wv: WetlandView }): ReactElement | null {
  const counts = new Map<string, number>();
  for (const w of wv.effective) if (w.checked) counts.set(w.answer, (counts.get(w.answer) ?? 0) + 1);
  if (!counts.size) return null;
  const order = ['breeding', 'possible-breeding', 'wetland', 'not-wetland'] as const;
  return (
    <p className="dwellings__muted">
      Checked:{' '}
      {order
        .filter((a) => counts.get(a))
        .map((a) => `${n(counts.get(a)!)} ${ANSWER_WORDS[a].toLowerCase()}${counts.get(a)! > 1 && a !== 'not-wetland' ? 's' : ''}`)
        .join(' · ')}
    </p>
  );
}

function SaveState({ wv }: { wv: WetlandView }): ReactElement | null {
  if (wv.saving) return <span className="dwellings__muted">Saving…</span>;
  if (wv.dirty) return <span className="dwellings__muted">Saving in a moment</span>;
  return null;
}

/** The setbacks and switches, the answers so far, the handbook rules, drawing a wetland, and how to edit. */
function More({ wv, rules }: { wv: WetlandView; rules: RuleSettings }): ReactElement {
  return (
    <MoreFold>
      <PlainLine rules={rules} />
      <Published wv={wv} rules={rules} />
      <Answered wv={wv} />
      {!wv.drawing && (
        <p>
          <button className="button button--small" onClick={wetlandActions.startDrawing}>
            Draw a wetland
          </button>
          <br />
          <span className="field__hint">For a wetland that is not on the wetland maps. It counts as a wetland until you answer otherwise.</span>
        </p>
      )}
      <Handbook />
      <HowToEdit>
        Click a wetland on the map to see it and answer (keys 1 to 4 answer too); hold Shift and drag to select several and answer them together;
        Escape closes. Ctrl+Z undoes, Ctrl+Shift+Z (or Ctrl+Y) redoes.
      </HowToEdit>
    </MoreFold>
  );
}

function AnswerButtons({ current, plainM, disabled }: { current: EffectiveWetland | null; plainM: number; disabled: boolean }): ReactElement {
  return (
    <div className="check__answers wetlands__answers">
      {answerChoices(plainM).map((c) => (
        <button key={c.answer} className={`button check__answer${current?.checked && current.answer === c.answer ? ' is-current' : ''}`} disabled={disabled} onClick={() => wetlandActions.answer(c.answer)}>
          {c.label} <span className="wetlands__m">· {answerDistance(c.m)}</span> <kbd>{c.key}</kbd>
        </button>
      ))}
    </div>
  );
}


// ---------------------------------------------------------------------------------------------
// The card beside a wetland on the map.
// ---------------------------------------------------------------------------------------------
export function WetlandCard(): ReactElement | null {
  const wv = useStore((s) => (s.editor ? null : s.wetlands));
  const rules = useRules();
  const w = wv?.card ? (wv.effective.find((x) => x.key === wv.card) ?? null) : null;
  if (!wv || !w) return null;
  return createPortal(<CardBody key={w.key} w={w} plainM={rules.wetlands.m ?? 50} />, wetlandCardHost());
}

function CardBody({ w, plainM }: { w: EffectiveWetland; plainM: number }): ReactElement {
  const [note, setNote] = useState(w.record?.note ?? '');
  const drawn = w.family === 'drawn';
  return (
    <div className="dw-card">
      <p className="dw-card__what">{FAMILY_WORDS[w.family]}</p>
      <p className="dw-card__where">
        {w.checked ? ANSWER_WORDS[w.answer] : 'Not checked yet'} · {n(Math.round(w.areaHa * 100) / 100)} ha{!w.canAffect ? ' · even 900 m would not reach the site' : ''}
      </p>
      <p className="dw-card__where">
        <strong>{w.basis}</strong>{' '}
        <button className="link-button" onClick={() => wetlandActions.setExplain({ ...NO_EXPLAIN, pick: w.key })}>
          Why this buffer?
        </button>
      </p>
      {w.suggested && (
        <p className="dw-card__where">
          A Brolga breeding record{w.suggested.year ? ` from ${w.suggested.year}` : ''} points to this wetland.{' '}
          {w.checked ? (w.answer === 'breeding' ? 'Confirmed as breeding.' : 'Your answer overrules it.') : 'Confirm with "Brolga breeding wetland" or overrule it with another answer.'}
        </p>
      )}
      <div className="dw-card__answers wetlands__card-answers">
        {answerChoices(plainM).map((c) => (
          <button key={c.answer} className={`button button--small${w.checked && w.answer === c.answer ? ' button--primary' : ''}`} onClick={() => wetlandActions.answer(c.answer)} title={`Key ${c.key}`}>
            {c.label} · {answerDistance(c.m)}
          </button>
        ))}
      </div>
      {w.checked && (w.answer === 'not-wetland' || w.answer === 'wetland') && (
        <div className="wetlands__reasons" aria-label="Why (optional)">
          <span className="field__label">Why? (optional)</span>
          {NOT_HABITAT_REASONS.map((r) => (
            <button
              key={r}
              className={`button button--small button--quiet${note === r ? ' is-current' : ''}`}
              onClick={() => {
                setNote(r);
                wetlandActions.setNote(w.key, r);
              }}
            >
              {r}
            </button>
          ))}
        </div>
      )}
      <input
        className="input dw-card__note"
        value={note}
        maxLength={1000}
        placeholder="Note (optional, a few words)"
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => wetlandActions.setNote(w.key, note)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') wetlandActions.setNote(w.key, note);
        }}
      />
      {drawn && (
        <button className="button button--small button--quiet" onClick={() => wetlandActions.removeDrawn(w.key)}>
          Remove this wetland
        </button>
      )}
    </div>
  );
}
