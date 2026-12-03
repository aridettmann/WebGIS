// Birds & bats section: the species recorded within 5 km under their concern level, most records first; ticking one
// highlights its records on the map in its own colour (at most 8). Saves by itself; Undo takes the last change back.
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { FAUNA_LEVEL_COLORS, faunaLevelHeading, faunaPickColor, highlightWords, type FaunaSpeciesRow } from '@webgis/geometry/reference';
import { actions, useResolvedLayers, useStore } from '../state/store';
import type { CategoryValue } from '../catalog/types';
import { SPECIES, rowShown, setGroup, toggleRow } from '../legend/categoryTicks';
import { legendKey } from '../legend/legend';
import { faunaLegendActions, faunaLegendFor, speciesHighlight, useAoiSpecies, useFaunaView } from './faunaLegend';
import { FAUNA_LAYER_ID, faunaPickActions, pickedRows, picksOf, useFaunaPicks } from './faunaPicks';
import { faunaArtUrl } from './faunaArt';

const LEVELS = [
  { rank: 0, label: 'Probable concern' as const },
  { rank: 1, label: 'Precautionary concern' as const },
];
const km = (m: number): string => (m === 0 ? 'inside the AOI' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toLocaleString('en-AU', { maximumFractionDigits: 1 })} km`);

/** "3 species highlighted: A, B, C" for the open AOI (empty when none). */
export function useHighlightSentence(): string {
  const open = useStore((s) => s.openAoi);
  const key = useFaunaPicks((p) => p.key);
  const pending = useFaunaPicks((p) => p.pending);
  const names = useFaunaPicks((p) => p.names);
  const picks = useMemo(() => picksOf(open, { key, pending }), [open, key, pending]);
  return highlightWords(pickedRows(picks, names).map((r) => r.name));
}

/** The species' line drawing in its concern colour (nothing when it has no drawing). The SVG is used as a mask so
 *  its single-colour lines take `color`. */
function FaunaArt({ sci, name, color }: { sci: string; name: string; color: string }): ReactElement | null {
  const url = faunaArtUrl(sci, name);
  if (!url) return null;
  const mask = `url("${url}")`;
  return <span className="fauna-art" role="img" aria-label={name} title={name} style={{ backgroundColor: color, WebkitMaskImage: mask, maskImage: mask }} />;
}

export function FaunaSpecies({ species }: { species: readonly FaunaSpeciesRow[] }): ReactElement | null {
  const open = useStore((s) => s.openAoi);
  const { key, pending, saving, message } = useFaunaPicks();
  const picks = useMemo(() => picksOf(open, { key, pending }), [open, key, pending]);
  if (!species.length) return null;
  return (
    <div className="fauna-species">
      <span className="field__label">Species within 5 km — tick up to 8 to highlight them on the map</span>
      {LEVELS.map((level) => {
        const rows = species.filter((s) => s.rank === level.rank);
        if (!rows.length) return null;
        return (
          <div key={level.rank} className="fauna-species__level">
            <h4 className="fauna-species__heading">
              <span className="fauna-dot" style={{ background: FAUNA_LEVEL_COLORS[level.label] }} aria-hidden="true" /> {level.label} · {rows.length} {rows.length === 1 ? 'species' : 'species'}
            </h4>
            <ul className="fauna-species__list">
              {rows.map((s) => {
                const at = picks.indexOf(s.key);
                return (
                  <li key={s.key}>
                    <label className="fauna-species__row">
                      <input type="checkbox" className="checkbox" checked={at >= 0} onChange={() => faunaPickActions.toggle(s.key)} aria-label={`Highlight ${s.name}`} />
                      {at >= 0 && <span className="fauna-dot fauna-dot--picked" style={{ background: faunaPickColor(at) }} aria-hidden="true" />}
                      <FaunaArt sci={s.key} name={s.name} color={FAUNA_LEVEL_COLORS[level.label]} />
                      <span className="fauna-species__name">{s.name}</span>
                      <span className="dwellings__muted">
                        {s.records.toLocaleString('en-AU')} {s.records === 1 ? 'record' : 'records'} · nearest {km(s.nearestM)}
                        {s.year ? ` · latest ${s.year}` : ''}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      {message && <p className="notice notice--warning">{message}</p>}
      <p className="dwellings__muted">
        {saving ? 'Saving…' : pending ? 'Saving in a moment' : ''}
      </p>
    </div>
  );
}

/** The map legend's "Highlighted species" block (above the bird and bat layer's level rows). */
export function FaunaLegend(): ReactElement | null {
  const open = useStore((s) => s.openAoi);
  const key = useFaunaPicks((p) => p.key);
  const pending = useFaunaPicks((p) => p.pending);
  const names = useFaunaPicks((p) => p.names);
  const rows = useMemo(() => pickedRows(picksOf(open, { key, pending }), names), [open, key, pending, names]);
  if (!open || !rows.length) return null;
  return (
    <section className="legend__section">
      <h3 className="legend__heading">Highlighted species</h3>
      {rows.map((r) => (
        <div key={r.key} className="legend-row is-indented">
          <span className="fauna-dot fauna-dot--picked" style={{ background: r.color }} aria-hidden="true" />
          <span className="legend-row__label">{r.name}</span>
        </div>
      ))}
    </section>
  );
}

/** Rows shown per level before "show all N". */
export const FAUNA_LEGEND_ROWS = 12;

/**
 * Under the bird and bat layer in the map legend: "Probable concern · 7 species here" and "Precautionary concern …",
 * each with its species, most records first and the count after the name. Inside an AOI the list is the Birds & bats
 * section's (within 5 km) and a click ticks a pick; on the home map it is the species in view and a click keeps the
 * highlight on.
 */
export function FaunaLegendSpecies(): ReactElement | null {
  const open = useStore((s) => s.openAoi);
  const inAoi = !!open;
  const aoiSpecies = useAoiSpecies();
  const view = useFaunaView();
  const key = useFaunaPicks((p) => p.key);
  const pending = useFaunaPicks((p) => p.pending);
  const picks = useMemo(() => picksOf(open, { key, pending }), [open, key, pending]);
  const [all, setAll] = useState<Record<string, boolean>>({});
  const hidden = useResolvedLayers().find((r) => r.layer.id === FAUNA_LAYER_ID)?.hiddenCategories ?? [];
  // The species of the record under the mouse: its row lights up (and shows even when folded away).
  const hovered = useStore((s) => s.mapHoverKey);
  const isHovered = (key: string): boolean => hovered === legendKey(FAUNA_LAYER_ID, SPECIES + key);
  const setHidden = (next: CategoryValue[]): void => actions.setHiddenCategories(FAUNA_LAYER_ID, next);
  useEffect(() => {
    if (!inAoi) faunaLegendActions.ensure();
  }, [inAoi]);
  const levels = faunaLegendFor(inAoi, aoiSpecies, view.rows);
  if (!levels) return <p className="legend__group">{inAoi ? 'Working out the species within 5 km…' : view.loading ? 'Counting the species in view…' : 'Species in view: move the map to list them.'}</p>;
  const where = inAoi ? 'within 5 km' : 'in view';
  return (
    <div className="fauna-legend">
      {levels.map((l) => {
        const shown = all[l.label] ? l.rows : l.rows.filter((r, i) => i < FAUNA_LEGEND_ROWS || isHovered(r.key));
        return (
          <div key={l.label} className="fauna-legend__level">
            <p className="fauna-legend__heading" style={{ color: l.color }}>
              {faunaLevelHeading(l, where)}
              {l.rows.length > 0 && (
                <span className="legend__allnone">
                  <button type="button" className="link-button" onClick={() => setHidden(setGroup(hidden, l.label, l.rows.map((r) => SPECIES + r.key), true))}>
                    all
                  </button>{' '}
                  /{' '}
                  <button type="button" className="link-button" onClick={() => setHidden(setGroup(hidden, l.label, l.rows.map((r) => SPECIES + r.key), false))}>
                    none
                  </button>
                </span>
              )}
            </p>
            {shown.map((r) => {
              const at = picks.indexOf(r.key);
              const lit = inAoi ? at >= 0 : view.pinned === r.key;
              const shownOnMap = rowShown(hidden, SPECIES + r.key, l.label);
              return (
                <div key={r.key} className={`fauna-legend__line${shownOnMap ? '' : ' is-hidden'}`}>
                <input
                  type="checkbox"
                  className="checkbox legend-row__tick"
                  checked={shownOnMap}
                  aria-label={`Show ${r.name} on the map`}
                  onChange={() => setHidden(toggleRow(hidden, SPECIES + r.key, hidden.includes(l.label) ? l.label : undefined, l.rows.map((x) => SPECIES + x.key)))}
                />
                <button
                  type="button"
                  className={`legend-row is-indented fauna-legend__row${lit ? ' is-selected' : ''}${isHovered(r.key) ? ' is-hover' : ''}`}
                  aria-pressed={lit}
                  title={inAoi ? (at >= 0 ? 'Highlighted: click to stop highlighting it' : 'Click to highlight it on the map (saved with the AOI, up to 8)') : 'Click to keep it lit on the map'}
                  onMouseEnter={() => actions.setLegendHover(speciesHighlight(r.key))}
                  onClick={() => faunaLegendActions.click(r.key, r.name, inAoi)}
                >
                  <span
                    className={`fauna-dot${r.bat ? ' fauna-dot--bat' : ''}`}
                    style={{ background: at >= 0 ? faunaPickColor(at) : l.color }}
                    aria-hidden="true"
                  />
                  <span className="legend-row__label fauna-legend__name">{r.name}</span>
                  <span className="fauna-legend__count">{r.records.toLocaleString('en-AU')}</span>
                </button>
                </div>
              );
            })}
            {l.rows.length > FAUNA_LEGEND_ROWS && (
              <button type="button" className="link-button fauna-legend__more" onClick={() => setAll({ ...all, [l.label]: !all[l.label] })}>
                {all[l.label] ? 'show fewer' : `show all ${l.rows.length}`}
              </button>
            )}
          </div>
        );
      })}
      <p className="legend__group">
        <span className="fauna-dot fauna-dot--bat" style={{ background: '#ffffff' }} aria-hidden="true" /> Bats: dark ring · number of records {where}
      </p>
    </div>
  );
}
