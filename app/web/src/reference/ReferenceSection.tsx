// One shared section for Airports, Birds & bats, Native vegetation, Telecom, Cultural heritage, Planning and Regional context
// (docs/spec/05-section-rethink.md): the answer in words first, then the section's layers with their category
// controls (the home legend's, reused), then one line "Keeps turbines out: off - turn on" with a distance where the
// topic can keep turbines out. Regional context lists nearby projects instead (look only). No Save buttons: rules
// save in the background with the turbine settings. Preliminary prospecting information only.
import { HowToEdit, MoreFold, Stats } from '../ui/SectionParts';
import { useEffect, useState, type ReactElement } from 'react';
import { AIRPORT_DEFAULT_M, CATEGORY_RULE_LAYERS, RULE_INFO, distanceWords, isCategoryRule, metres, type LandRuleKey } from '@webgis/geometry/rules';
import { Metres } from '../dwellings/DwellingsSection';
import { SectionLayerList } from '../sections/SectionLayerList';
import { SECTION_LAYERS, isLayerOn, useSectionLayerUi } from '../sections/sectionLayers';
import { useResolvedLayers, useStore } from '../state/store';
import { turbineActions } from '../turbines/turbineActions';
import { FaunaSpecies, useHighlightSentence } from './FaunaSpecies';
import { RunwaysMore, RunwaysPart } from '../airports/RunwayCard';
import { hasRunwayLines } from '../airports/runwayMap';
import { REGIONAL_KM, airportHeadline, answerKey, ensureAnswer, referenceActions, useReference, type RefSection } from './referenceActions';

/** The land rule each section sets (spec 05 rule 7: a rule lives in the section it is about). */
const SECTION_RULE: Partial<Record<RefSection, LandRuleKey>> = {
  airports: 'airports',
  planning: 'planning',
  vegetation: 'vegetation',
  telecom: 'telecom',
  heritage: 'heritage',
};

const n = (v: number): string => v.toLocaleString('en-AU');

export function ReferenceSection({ section }: { section: RefSection }): ReactElement {
  const open = useStore((s) => s.openAoi);
  const km = useReference((r) => r.regionalKm);
  const key = answerKey(open, section, km);
  const answer = useReference((r) => (key ? r.answers[key] : undefined));
  useEffect(() => {
    void ensureAnswer();
  }, [key]);
  const rule = SECTION_RULE[section];
  const highlight = useHighlightSentence();
  const airportRule = useStore((s) => (section === 'airports' && s.turbines && s.openAoi && s.turbines.aoiId === s.openAoi.id ? s.turbines.settings.rules.airports : null));
  const airportM = airportRule ? (airportRule.m ?? RULE_INFO.airports.defaultM) : null;
  const runways = useStore((s) => hasRunwayLines(s.catalog));
  const headline = answer && airportM !== null ? airportHeadline(answer, airportM) : null;
  return (
    <div className="dwellings reference">
      {!open?.version?.derived?.boundary ? (
        <p className="aoi-section__note">The answer is worked out once the layout is open.</p>
      ) : (
        <>
          {(answer?.lines ?? ['Working it out…']).map((line, i) => (
            <p key={i} className={i === 0 ? 'section-headline' : 'section-subline'}>
              {answer?.status === 'ready' || i > 0 ? (i === 0 && headline) || line : <span className="dwellings__muted">{line}</span>}
            </p>
          ))}
          {section === 'airports' && runways && <RunwaysPart />}
          {answer?.stats && <Stats items={answer.stats} />}
          {answer?.status === 'error' && (
            <button className="button button--small" onClick={() => referenceActions.retry(section)}>
              Try again
            </button>
          )}
          {section === 'birds' && highlight && <p className="dwellings__headline">{highlight}</p>}
          {section === 'birds' && answer?.species && <FaunaSpecies species={answer.species} />}
        </>
      )}
      {section === 'regional' && <Regional />}
      <SectionLayerList section={section} />
      <MoreFold>
        {airportRule && airportM !== null && <AirportDistance on={airportRule.on} m={airportM} />}
        {section === 'airports' && runways && <RunwaysMore />}
        {rule && rule !== 'airports' && <RuleLine section={section} ruleKey={rule} />}
        {answer?.note && <p className="field__hint">Where the numbers come from: {answer.note}</p>}
        <HowToEdit>Click a feature on the map for its details.</HowToEdit>
      </MoreFold>
    </div>
  );
}

/**
 * "Keep turbines [5600] m from airports and runways", with the rule's switch: the one airport distance, saved by
 * itself. Default 5.6 km (rules.ts AIRPORT_DEFAULT_M).
 */
function AirportDistance({ on, m }: { on: boolean; m: number }): ReactElement {
  return (
    <p className="dwellings__setbacks">
      <input
        type="checkbox"
        className="checkbox"
        checked={on}
        aria-label="Airports keep turbines out"
        title={on ? 'On: the buffer keeps turbines out' : 'Off: airports do not limit the land'}
        onChange={(e) => turbineActions.setRule('airports', { on: e.target.checked }, 'Airports: buffer on or off')}
      />{' '}
      Keep turbines <Metres label="Airport buffer distance" value={m} onCommit={(x) => turbineActions.setRule('airports', { m: x }, 'Airports: buffer distance')} /> m from airports and runways
      {!on && <span className="dwellings__muted"> (off)</span>}
      <span className="field__hint"> Default {distanceWords(AIRPORT_DEFAULT_M)}.</span>
    </p>
  );
}

/** The category keys shown now for a category rule's layers (null = every category: nothing hidden). */
function useShownCategories(section: RefSection, ruleKey: LandRuleKey): { keys: string[] | null; shown: number; total: number } {
  const resolved = useResolvedLayers();
  const switched = useSectionLayerUi((u) => u.switched);
  if (!isCategoryRule(ruleKey)) return { keys: null, shown: 0, total: 0 };
  const keys: string[] = [];
  let total = 0;
  let all = true;
  for (const l of CATEGORY_RULE_LAYERS[ruleKey]) {
    const spec = (SECTION_LAYERS[section] ?? []).find((s) => s.layerId === l.layerId);
    const on = spec ? isLayerOn(section, spec, switched) : true;
    const r = resolved.find((x) => x.layer.id === l.layerId);
    const values = l.field ? (r?.layer.style?.categories?.values ?? []).map((v) => v.value) : [null];
    total += values.length;
    for (const v of values) {
      const visible = on && (v === null || !(r?.hiddenCategories ?? []).includes(v));
      if (visible) keys.push(v === null ? l.layerId : `${l.layerId}:${String(v)}`);
      else all = false;
    }
  }
  return { keys: all ? null : keys, shown: keys.length, total };
}

/** "Keeps turbines out: off — turn on" / "on: the 4 categories shown when it was turned on, plus 0 m — change". */
function RuleLine({ section, ruleKey }: { section: RefSection; ruleKey: LandRuleKey }): ReactElement {
  const setting = useStore((s) => (s.turbines && s.openAoi && s.turbines.aoiId === s.openAoi.id ? s.turbines.settings.rules[ruleKey] : null));
  const shown = useShownCategories(section, ruleKey);
  const [editing, setEditing] = useState(false);
  if (!setting) return <p className="aoi-section__note">The turbine land rules load once the layout is open.</p>;
  const info = RULE_INFO[ruleKey];
  const m = setting.m ?? info.defaultM;
  const distance = editing ? (
    <>
      <Metres label={info.name} value={m} autoFocus onCommit={(x) => turbineActions.setRule(ruleKey, { m: x })} /> m{' '}
      <button className="link-button" onClick={() => setEditing(false)}>
        close
      </button>
    </>
  ) : (
    <>
      {metres(m)}
    </>
  );
  const change = editing ? null : (
    <>
      {' '}
      —{' '}
      <button className="link-button" onClick={() => setEditing(true)}>
        change
      </button>
    </>
  );
  if (!isCategoryRule(ruleKey)) {
    // Airports: on by default, around each airport point and runway middle.
    return (
      <p className="dwellings__setbacks">
        <input type="checkbox" className="checkbox" checked={setting.on} aria-label={`${info.name} keep turbines out`} onChange={(e) => turbineActions.setRule(ruleKey, { on: e.target.checked })} /> Keeps turbines out:{' '}
        {setting.on ? 'on' : 'off'} — within {distance} of an airport{change}
      </p>
    );
  }
  const saved = setting.categories;
  const what = !saved ? 'every category' : `${n(saved.length)} categor${saved.length === 1 ? 'y' : 'ies'} chosen when it was turned on`;
  const same = JSON.stringify(saved ?? null) === JSON.stringify(shown.keys);
  return (
    <div className="dwellings__setbacks reference__rule">
      {setting.on ? (
        <p>
          <input type="checkbox" className="checkbox" checked aria-label={`${info.name} keeps turbines out`} onChange={() => turbineActions.setRule(ruleKey, { on: false })} /> Keeps turbines out: <strong>on</strong> — {what}, plus {distance}{change}
          {!same && (
            <>
              {' '}
              ·{' '}
              <button className="link-button" onClick={() => turbineActions.setRule(ruleKey, { categories: shown.keys })} title="Use the categories ticked in the list above">
                {shown.keys ? `use the ${n(shown.shown)} categories shown now` : 'use every category shown now'}
              </button>
            </>
          )}
        </p>
      ) : (
        <p>
          <input type="checkbox" className="checkbox" checked={false} aria-label={`${info.name} keeps turbines out`} onChange={() => turbineActions.setRule(ruleKey, { on: true, categories: shown.keys })} /> Keeps turbines out: off —{' '}
          <button className="link-button" onClick={() => turbineActions.setRule(ruleKey, { on: true, categories: shown.keys })}>
            turn on
          </button>{' '}
          <span className="dwellings__muted">
            (would keep turbines off {shown.keys ? `the ${n(shown.shown)} categories shown` : 'every category shown'}, plus {metres(m)})
          </span>
        </p>
      )}
      {ruleKey === 'vegetation' && <p className="field__hint">This rule works by conservation status (the status rows), not by individual community.</p>}
      <p className="field__hint">Only shapes within reach of the AOI are read for this rule (the full layer is never loaded).</p>
    </div>
  );
}

/** Regional context: radius choice and the distance-ordered list (click to zoom). */
function Regional(): ReactElement {
  const open = useStore((s) => s.openAoi);
  const km = useReference((r) => r.regionalKm);
  const key = answerKey(open, 'regional', km);
  const answer = useReference((r) => (key ? r.answers[key] : undefined));
  const list = answer?.projects ?? [];
  return (
    <div className="reference__regional">
      <div className="variations" role="radiogroup" aria-label="Distance">
        <span className="field__label">Within</span>
        {REGIONAL_KM.map((k) => (
          <button key={k} role="radio" aria-checked={k === km} className={`variation${k === km ? ' is-active' : ''}`} onClick={() => referenceActions.setRegionalKm(k)}>
            {k} km
          </button>
        ))}
      </div>
      {list.length > 0 && (
        <ol className="reference__list">
          {list.slice(0, 100).map((p) => (
            <li key={p.id}>
              <button className="link-button" onClick={() => useReference.setState((s) => ({ frame: { box: p.box, seq: (s.frame?.seq ?? 0) + 1 } }))} title="Zoom to it">
                {p.name}
              </button>{' '}
              <span className="dwellings__muted">
                {p.type}
                {p.mw ? `, ${n(p.mw)} MW` : ''} · {p.m <= 0.5 ? 'touches the AOI' : p.m < 1000 ? `${n(Math.round(p.m))} m` : `${(p.m / 1000).toLocaleString('en-AU', { maximumFractionDigits: p.m < 10_000 ? 1 : 0 })} km`}
                {p.status ? ` · ${p.status}` : ''}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
