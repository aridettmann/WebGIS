// Map legend (bottom right, collapsed on open): only what is switched on and in view.
import { ACCIONA_TURBINES_LABEL } from '@webgis/geometry/accionaProjects';
import { accionaShown, shownView } from '../turbines/shownLayout';
import { FaunaLegend } from '../reference/FaunaSpecies';
import { Fragment, useEffect, useMemo, useRef, type ReactElement } from 'react';
import { actions, useLegendHoverCleanup, useResolvedLayers, useStore } from '../state/store';
import { Icon } from '../ui/icons';
import { Swatch } from '../ui/Swatch';
import { ColourScale } from '../ui/ColourScale';
import { computeLegend } from './legend';
import { dwellingData, dwellingDisplay } from '../dwellings/display';
import { dwellingLegend } from '../dwellings/dwellingMap';
import { dwellingActions } from '../dwellings/dwellingActions';
import { focusOf, sectionsOf } from '../state/store';
import { turbineLegend } from '../turbines/turbineMap';
import { hasRunwayLines, runwayLegendRows } from '../airports/runwayMap';
import { shownPlan, tracksOn, useTracks } from '../tracks/trackActions';
import { trackLegendRows } from '../tracks/trackMap';
import { turbineScreens } from '../turbines/turbineScreens';
import { landLimits, problemTurbines } from '../turbines/turbineState';
import { useTurbineUi } from '../turbines/turbineUi';
import { wetlandActions } from '../wetlands/wetlandActions';
import { setbackShape, wetlandDisplay } from '../wetlands/wetlandInteraction';
import { wetlandLegend } from '../wetlands/wetlandMap';
import { countWetlands } from '../wetlands/wetlandState';
import { useWindUi, windActions, windOn } from '../wind/windActions';
import { windRows } from '../wind/windState';
import { SECTION_LAYERS, isLayerOn, specLabel, toggleSectionLayer, useSectionLayerUi } from '../sections/sectionLayers';
import { AIRPORT_BUFFER_LAYER, airportBufferLabel } from '../reference/airportBuffer';
import { RULE_INFO } from '@webgis/geometry/rules';
import { AboutButton } from '../glossary/GlossaryPage';
import { LandownerLegend } from '../landowners/LandownerLegend';
import { aoiRowHighlightOf, hoveredAoiRow } from './aoiHighlight';
import { LegendLayerSection } from './LegendLayerSection';
import { faunaLegendActions } from '../reference/faunaLegend';
import './aoiTicks';

export function Legend(): ReactElement | null {
  const open = useStore((s) => s.legendOpen);
  const presence = useStore((s) => s.presence);
  const communities = useStore((s) => s.communities);
  const mapHoverKey = useStore((s) => s.mapHoverKey);
  useLegendHoverCleanup((h) => h.layerId.startsWith('aoi-row:'));
  // The row of what is under the mouse on the map is brought into the legend's view.
  useEffect(() => {
    if (mapHoverKey) document.querySelector('.legend .legend-row.is-hover')?.scrollIntoView({ block: 'nearest' });
  }, [mapHoverKey]);
  const selectedKey = useStore((s) => s.legendSelectedKey);
  const resolved = useResolvedLayers();
  const sections = useMemo(() => computeLegend(resolved, presence, communities), [resolved, presence, communities]);
  // The open AOI's own rows: boundary (square) and dwellings (circles), checked shades only once some exist.
  // Each dwelling row has its own show/hide switch (the legend is the only show/hide control for them).
  const points = useStore((s) => dwellingDisplay(s).points);
  const circles = useStore((s) => dwellingDisplay(s).circles);
  const hidden = useStore((s) => dwellingDisplay(s).hidden);
  const data = useStore(dwellingData);
  const aoiColor = useStore((s) => (s.openAoi ? (s.aois?.find((a) => a.id === s.openAoi!.id)?.color ?? null) : null));
  const dwellingRows = useMemo(() => dwellingLegend(data, { points, circles, hidden }, aoiColor), [data, points, circles, hidden, aoiColor]);
  // The Turbines section's rows (turbines, free and excluded land, keep-out areas, spacing ellipses).
  const turbinesOn = useStore((s) => !s.editor && !!s.turbines && sectionsOf(s.openAoi).includes('turbines'));
  const tv = useStore((s) => shownView(s.turbines));
  // Access tracks on its own shows the turbines alone.
  const turbinesAlone = useStore((s) => !turbinesOn && !!s.turbines && tracksOn(s));
  const turbineHidden = useTurbineUi((u) => u.hidden);
  const limitsHidden = useTurbineUi((u) => u.limitsHidden);
  const turbineRows = useMemo(
    () =>
      turbinesAlone
        ? turbineLegend(true, ['ellipses'], { ...(accionaShown(tv) ? { turbinesLabel: ACCIONA_TURBINES_LABEL } : {}), turbines: tv?.turbines.length ?? 0, kept: 0, problems: 0, keepOuts: 0, land: false })
            .filter((r) => r.key === 'turbines')
            .map((r) => ({ ...r, switchable: false }))
        : turbineLegend(turbinesOn, turbineHidden, {
        ...(accionaShown(tv) ? { turbinesLabel: ACCIONA_TURBINES_LABEL } : {}),
        turbines: tv?.turbines.length ?? 0,
        kept: tv?.turbines.filter((t) => t.kept).length ?? 0,
        problems: problemTurbines(tv?.problems ?? []).size,
        keepOuts: tv?.keepOuts.length ?? 0,
        land: !!tv?.land.summary,
        limits: tv ? landLimits(tv).filter((l) => !limitsHidden.includes(l.key)).map((l) => ({ key: l.key, label: `${l.name} · ${Math.round(l.ha).toLocaleString('en-AU')} ha` })) : [],
      }),
    [turbinesOn, turbinesAlone, turbineHidden, limitsHidden, tv],
  );
  // The Brolga & wetlands section's rows (owner's order: records, modelled, by significance, setbacks, published).
  const wetlandsOn = useStore((s) => wetlandDisplay(s).on);
  const wv = useStore((s) => s.wetlands);
  const setbacks = useStore((s) => !!setbackShape(s)?.coordinates.length);
  const corridorsShown = useStore((s) => !!s.turbines?.land.summary?.corridors?.coordinates.length);
  const wetlandRows = useMemo(() => {
    if (!wv) return [];
    const c = countWetlands(wv);
    const families = [...new Set(wv.effective.map((w) => w.family))];
    const inForce = setbacks ? [...new Set(wv.effective.filter((w) => w.answer !== 'not-wetland' && w.canAffect).map((w) => w.setbackM))].sort((a, b) => a - b) : [];
    return wetlandLegend(wetlandsOn, wv.hidden, {
      breeding: c.breedingRecords,
      sightings: c.sightings,
      families,
      setbacksM: inForce,
      published: wv.reference.goldenPlains.length + wv.reference.willatook.length > 0,
      flocking: wv.reference.flocking.length > 0,
      corridors: corridorsShown,
    });
  }, [wetlandsOn, wv, setbacks, corridorsShown]);
  // The Wind section's maps: mean speed on, the other four off; one colour scale per visible scale.
  const windShown = useStore((s) => windOn(s));
  const catalogLayers = useStore((s) => s.catalog?.layers);
  const windHidden = useWindUi((u) => u.hidden);
  const windLegend = useMemo(() => (windShown ? windRows(catalogLayers ?? [], windHidden) : []), [windShown, catalogLayers, windHidden]);
  // Section layers (Grid, reference sections): a switch each; their categories show in the legend below.
  const openSections = useStore((s) => (s.editor ? '' : (s.openAoi?.sections ?? []).join(',')));
  const frontSection = useStore((s) => (s.editor ? null : focusOf(s.openAoi)));
  const switchedLayers = useSectionLayerUi((u) => u.switched);
  const airportM = useStore((s) => (s.turbines && s.openAoi && s.turbines.aoiId === s.openAoi.id ? (s.turbines.settings.rules.airports.m ?? RULE_INFO.airports.defaultM) : null));
  const sectionRows = useMemo(() => {
    const out: { key: string; label: string; color: string; swatch: 'line'; switchable: boolean; hidden: boolean; toggle: () => void; about: string }[] = [];
    for (const section of openSections.split(',').filter(Boolean) as (keyof typeof SECTION_LAYERS)[]) {
      for (const spec of SECTION_LAYERS[section] ?? []) {
        const layer = catalogLayers?.find((l) => l.id === spec.layerId);
        // A front-only layer (the airport buffer) is not drawn with its section behind, so it is not listed either.
        if (!layer?.built || (spec.frontOnly && section !== frontSection)) continue;
        const label = spec.layerId === AIRPORT_BUFFER_LAYER && airportM !== null ? airportBufferLabel(airportM) : (specLabel(spec) ?? layer.name);
        out.push({ key: `sec-${section}-${spec.layerId}`, label, color: layer.style?.color ?? '#5b6878', swatch: 'line', switchable: true, hidden: !isLayerOn(section, spec, switchedLayers), toggle: () => toggleSectionLayer(section, spec), about: spec.layerId });
      }
    }
    return out;
  }, [openSections, frontSection, switchedLayers, catalogLayers, airportM]);
  // The Airports map's own rows while Airports is in front (runways, their protected airspace, the red zone).
  const airportsInFront = useStore((s) => hasRunwayLines(s.catalog) && !s.editor && !!s.openAoi?.version && focusOf(s.openAoi) === 'airports');
  const tipM = useStore((s) => {
    const m = shownView(s.turbines)?.settings.turbine;
    return m ? m.hubM + m.rotorM / 2 : null;
  });
  const runwayRows = useMemo(
    () => (airportsInFront ? runwayLegendRows(tipM).map((r) => ({ ...r, key: `rw-${r.key}`, switchable: false, hidden: false, toggle: null })) : []),
    [airportsInFront, tipM],
  );
  // Access tracks: the tracks, entrances and problems of the turbine layout on screen.
  const trackPlans = useTracks((t) => t.pending);
  const trackPlan = useStore((s) => (tracksOn(s) && trackPlans ? shownPlan(s) : null));
  const trackRows = useMemo(() => trackLegendRows(trackPlan), [trackPlan]);
  const aoiRows = useMemo(
    () => [
      ...dwellingRows.map((r) => ({ ...r, toggle: r.key === 'boundary' ? null : () => dwellingActions.toggleRow(r.key as Exclude<typeof r.key, 'boundary'>) })),
      ...trackRows.map((r) => ({ ...r, key: `at-${r.key}`, switchable: false, hidden: false, toggle: null })),
      ...turbineRows.map((r) => ({ ...r, key: `tb-${r.key}`, toggle: r.switchable ? () => turbineScreens.toggleRow(r.key as Parameters<typeof turbineScreens.toggleRow>[0]) : null })),
      ...wetlandRows.flatMap((r) => [
        { ...r, key: `wl-${r.key}`, switchable: true, toggle: () => wetlandActions.toggleRow(r.key) },
        // One swatch per wetland type drawn (no switch of its own).
        ...(r.swatches ?? []).map((w) => ({ key: `wl-${r.key}-${w.label}`, label: w.label, color: w.color, swatch: 'area' as const, switchable: false, hidden: r.hidden, toggle: null, sub: true, family: w.family })),
      ]),
      ...windLegend.map((r) => ({
        key: `wind-${r.key}`,
        label: r.label,
        color: r.layer?.legend?.stops[Math.floor((r.layer.legend.stops.length * 2) / 3)]?.[1] ?? '#5ba8ce',
        swatch: 'image' as const,
        switchable: true,
        hidden: r.hidden,
        toggle: () => windActions.toggleMap(r.key),
        about: r.layer?.id,
        scale: r.scale,
        units: r.layer?.values?.units,
      })),
      ...sectionRows,
      ...runwayRows,
    ],
    [dwellingRows, trackRows, turbineRows, wetlandRows, windLegend, sectionRows, runwayRows],
  );
  const body = useRef<HTMLDivElement>(null);
  // The one hovered row, wherever the pointer is (this legend, or the Turbines section's list of constraints): its
  // "This AOI" row is lit in the hover yellow and brought into the legend's view.
  const hovered = useStore((s) => s.legendHover);
  const aoiHoverKey = useMemo(() => hoveredAoiRow(aoiRows, hovered), [aoiRows, hovered]);
  useEffect(() => {
    if (aoiHoverKey) body.current?.querySelector('.legend__aoi .legend-row.is-hover')?.scrollIntoView({ block: 'nearest' });
  }, [aoiHoverKey]);

  // A map click opens the legend at that feature's row.
  useEffect(() => {
    if (!selectedKey) return;
    body.current?.querySelector('.legend-row.is-selected')?.scrollIntoView({ block: 'nearest' });
  }, [selectedKey, open]);

  return (
    <div className={`legend card${open ? ' is-open' : ''}`}>
      <button className="legend__toggle" aria-expanded={open} onClick={() => actions.setLegendOpen(!open)}>
        <span>Map legend</span>
        <Icon name={open ? 'chevronDown' : 'chevronUp'} size={14} />
      </button>
      {open && (
        // Rows keep stable keys; the browser's scroll anchoring keeps the row being read in place.
        <div className="legend__body" ref={body} onMouseLeave={() => faunaLegendActions.hoverEnded()}>
          {aoiRows.length > 0 && (
            <section className="legend__section legend__aoi">
              <h3 className="legend__heading">This AOI</h3>
              {aoiRows.map((row) => (
                <Fragment key={row.key}>
                <div
                  className={`legend-row is-indented${row.hidden ? ' is-hidden' : ''}${'sub' in row && row.sub ? ' is-sub' : ''}${row.key === aoiHoverKey ? ' is-hover' : ''}`}
                  onMouseEnter={() => actions.setLegendHover(row.hidden ? null : aoiRowHighlightOf(row))}
                >
                  {row.switchable && row.toggle ? (
                    <input
                      type="checkbox"
                      className="checkbox legend-row__switch"
                      checked={!row.hidden}
                      aria-label={`Show ${row.label}`}
                      title={row.hidden ? 'Show on the map' : 'Hide on the map'}
                      onChange={row.toggle}
                    />
                  ) : (
                    <span className="legend-row__switch" aria-hidden="true" />
                  )}
                  <Swatch kind={row.swatch} color={row.color} {...('paint' in row && typeof row.paint === 'string' ? { paint: row.paint } : {})} />
                  <span className="legend-row__label" title={'detail' in row && typeof row.detail === 'string' ? `${row.label}: ${row.detail}` : undefined}>{row.label}</span>
                  {'about' in row && row.about ? <AboutButton layerId={row.about} label={row.label} /> : null}
                </div>
                {'scale' in row && row.scale ? <ColourScale legend={row.scale} units={row.units} /> : null}
                </Fragment>
              ))}
            </section>
          )}
          <LandownerLegend />
          <FaunaLegend />
          {sections.length === 0 && aoiRows.length === 0 && <p className="legend__empty">Nothing switched on is in this view.</p>}
          {sections.map((section) => (
            <LegendLayerSection key={section.layerId} section={section} r={resolved.find((x) => x.layer.id === section.layerId)} mapHoverKey={mapHoverKey} selectedKey={selectedKey} />
          ))}
        </div>
      )}
    </div>
  );
}
