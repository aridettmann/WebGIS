// One catalogue layer in the map legend: its rows with tick boxes (one hidden-categories list with the home layer
// list), "all / none" on the layer heading and on each sub-heading, and, with an AOI open, the rows ordered by how much
// of each is on the AOI (legend/aoiOrder.ts) with the ones not on it folded. Bird and bat records list their species
// under the two concern levels (reference/FaunaSpecies.tsx). Preliminary prospecting information only.
import { PLANNING_CODE_LAYERS, PLANNING_LINKS, planningCode, type PlanningCode } from './planningCodes';
import { Fragment, useEffect, useState, type ReactElement } from 'react';
import type { MultiPolygon, Polygon } from 'geojson';
import type { CategoryValue } from '../catalog/types';
import { AboutButton } from '../glossary/GlossaryPage';
import { FaunaLegendSpecies } from '../reference/FaunaSpecies';
import { FAUNA_LAYER_ID } from '../reference/faunaPicks';
import { isPinnedHighlight } from '../reference/faunaLegend';
import { actions, useLegendHoverCleanup, useStore } from '../state/store';
import type { ResolvedLayer } from '../state/view';
import { ColourScale } from '../ui/ColourScale';
import { Swatch } from '../ui/Swatch';
import { amountKey, loadAmounts, orderedOnAoi, useAoiAmounts } from './aoiAmounts';
import { orderForAoi, othersWords, type AoiLegendSection } from './aoiOrder';
import { rowShown, setGroup, setLayer, toggleRow } from './categoryTicks';
import { isCommunityLayer } from './communities';
import type { LegendRow, LegendSection } from './legend';

/** The heading's "all / none" pair. */
function AllNone({ onAll, onNone, what }: { onAll: () => void; onNone: () => void; what: string }): ReactElement {
  return (
    <span className="legend__allnone">
      <button type="button" className="link-button" onClick={onAll} title={`Show every ${what}`}>
        all
      </button>{' '}
      /{' '}
      <button type="button" className="link-button" onClick={onNone} title={`Hide every ${what}`}>
        none
      </button>
    </span>
  );
}

export function LegendLayerSection({ section, r, mapHoverKey, selectedKey }: { section: LegendSection; r: ResolvedLayer | undefined; mapHoverKey: string | null; selectedKey: string | null }): ReactElement {
  const boundary = useStore((s) => (s.openAoi && !s.editor ? ((s.openAoi.version?.derived?.boundary as Polygon | MultiPolygon | undefined) ?? null) : null));
  const layer = r?.layer;
  const ordered = !!boundary && !!layer && section.detailed && orderedOnAoi(layer);
  const amounts = useAoiAmounts((a) => (ordered && boundary && layer ? a.amounts[amountKey(boundary, layer.id)] : undefined));
  useEffect(() => {
    if (ordered && boundary && layer) loadAmounts(layer, boundary);
  }, [ordered, boundary, layer]);
  const [showOthers, setShowOthers] = useState(false);
  useLegendHoverCleanup((h) => !!layer && h.layerId === layer.id && !isPinnedHighlight(h));
  /** The planning overlay or zone whose note is open (one at a time). */
  const [infoOpen, setInfoOpen] = useState<string | null>(null);
  const codeKind = PLANNING_CODE_LAYERS[section.layerId];
  const hidden = r?.hiddenCategories ?? [];
  const lookable = !!layer?.built;
  const set = (next: CategoryValue[]): void => {
    if (layer) actions.setHiddenCategories(layer.id, next);
  };
  const fauna = section.layerId === FAUNA_LAYER_ID;
  const view: AoiLegendSection =
    ordered && amounts && typeof amounts === 'object' ? orderForAoi(section, amounts, !!layer && isCommunityLayer(layer), layer?.style?.categories?.values ?? []) : { ...section, others: [], emptyHeadings: [] };
  const categoryValues = (layer?.style?.categories?.values ?? []).map((c) => c.value);
  const tickable = section.detailed && categoryValues.length > 0;
  const groupRows = (g: CategoryValue | undefined): CategoryValue[] => [...view.rows, ...view.others].filter((x) => x.groupValue === g && x.value !== undefined).map((x) => x.value!);

  const row = (x: LegendRow, i: number, list: readonly LegendRow[]): ReactElement => {
    const shown = x.value === undefined || rowShown(hidden, x.value, x.groupValue);
    const groupShown = x.groupValue === undefined || !hidden.includes(x.groupValue);
    return (
      <Fragment key={x.key}>
        {x.group && x.group !== list[i - 1]?.group && (
          <p className="legend__group" onMouseEnter={() => actions.setLegendHover({ layerId: x.layerId, value: x.groupValue })}>
            {x.group}
            {tickable && x.groupValue !== undefined && (
              <AllNone what="community under this heading" onAll={() => set(setGroup(hidden, x.groupValue!, groupRows(x.groupValue), true))} onNone={() => set(setGroup(hidden, x.groupValue!, groupRows(x.groupValue), false))} />
            )}
          </p>
        )}
        <div
          className={['legend-row', section.detailed && 'is-indented', mapHoverKey === x.key && 'is-hover', selectedKey === x.key && 'is-selected', !shown && 'is-hidden'].filter(Boolean).join(' ')}
          onMouseEnter={() => actions.setLegendHover({ layerId: x.layerId, value: x.value })}
        >
          {tickable && x.value !== undefined && (
            <input
              type="checkbox"
              className="checkbox legend-row__tick"
              checked={shown}
              aria-label={`Show ${x.label}`}
              onChange={() => set(toggleRow(hidden, x.value!, groupShown ? undefined : x.groupValue, groupRows(x.groupValue)))}
            />
          )}
          <Swatch kind={section.swatch} color={x.color} />
          {!section.detailed && lookable ? (
            <button type="button" className="layer-look-button legend-row__label" title="Change colour and transparency" onClick={() => actions.clickLayer(section.layerId)}>
              {x.label}
            </button>
          ) : (
            <span className="legend-row__label" title={x.label}>{x.label}</span>
          )}
          {!section.detailed && <AboutButton layerId={section.layerId} label={section.name} />}
          {codeKind && x.value !== undefined && planningCode(String(x.value), codeKind) && (
            <button
              type="button"
              className="icon-button about-button"
              aria-label={`What is ${String(x.value)}?`}
              aria-expanded={infoOpen === x.key}
              title="What this overlay or zone is"
              onClick={(e) => {
                e.stopPropagation();
                setInfoOpen(infoOpen === x.key ? null : x.key);
              }}
            >
              i
            </button>
          )}
        </div>
        {codeKind && infoOpen === x.key && x.value !== undefined && <PlanningInfo info={planningCode(String(x.value), codeKind)!} />}
      </Fragment>
    );
  };

  return (
    <section className="legend__section">
      {section.detailed && (
        <h3 className="legend__heading">
          {lookable ? (
            <button type="button" className="layer-look-button" title="Change colour and transparency" onClick={() => actions.clickLayer(section.layerId)}>
              {section.name}
            </button>
          ) : (
            section.name
          )}{' '}
          <AboutButton layerId={section.layerId} label={section.name} />
          {tickable && <AllNone what="category" onAll={() => set(setLayer(hidden, categoryValues, true))} onNone={() => set(setLayer(hidden, categoryValues, false))} />}
        </h3>
      )}
      {fauna ? (
        <FaunaLegendSpecies />
      ) : (
        <>
          {view.emptyHeadings.map((h) => (
            <p key={h} className="legend__group legend__group--none">
              {h}
            </p>
          ))}
          {view.rows.map((x, i, list) => row(x, i, list))}
          {ordered && amounts === 'loading' && <p className="legend__group">Working out the area on this AOI…</p>}
          {view.others.length > 0 && (
            <>
              <button type="button" className="link-button legend__others" onClick={() => setShowOthers(!showOthers)} aria-expanded={showOthers}>
                {showOthers ? 'hide the ones not on this AOI' : othersWords(view.others.length)}
              </button>
              {showOthers && view.others.map((x, i, list) => row(x, i, list))}
            </>
          )}
        </>
      )}
      {section.scale && <ColourScale legend={section.scale.legend} units={section.scale.units} />}
    </section>
  );
}

/** A planning overlay's or zone's note under its legend row: name, clause, what it tends to mean, links. */
function PlanningInfo({ info }: { info: PlanningCode & { code: string } }): ReactElement {
  return (
    <div className="legend-row__info">
      <strong>{info.code === info.code.toUpperCase() && info.code.length <= 6 ? `${info.code}: ${info.name}` : info.name}</strong>
      {info.clause !== '—' && <span className="dwellings__muted"> (clause {info.clause} of the planning scheme)</span>}
      <p>{info.note}</p>
      <p className="dwellings__muted">
        A general guide: the overlay’s schedule sets the detail.{' '}
        {PLANNING_LINKS.map((l, i) => (
          <span key={l.url}>
            {i > 0 && ' · '}
            <a href={l.url} target="_blank" rel="noopener noreferrer">
              {l.title}
            </a>
          </span>
        ))}
      </p>
    </div>
  );
}
