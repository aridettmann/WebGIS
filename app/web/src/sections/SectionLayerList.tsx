// A section's layers in its panel: one row per layer with its switch, and for a layer with categories the same
// category controls as the home Layers list (show/hide per category, Only, All, Hide all, Undo), with a search box
// for long lists and hover highlighting both ways (the map's legend hover). Reused by Grid and the reference
// sections.
import { useEffect, useState, type ReactElement } from 'react';
import type { AoiSection } from '../dwellings/dwellingState';
import { CategoryList } from '../layers/CategoryList';
import { actions, useResolvedLayers, useStore } from '../state/store';
import { LayerSwatch } from '../ui/Swatch';
import { AboutButton } from '../glossary/GlossaryPage';
import { DEFAULT_STATE, currentState } from '../state/states';
import { SECTION_LAYERS, categoriesToOpen, isLayerOn, noteCategoriesToggled, specLabel, toggleSectionLayer, useSectionLayerUi, zoomInHint } from './sectionLayers';
import { AIRPORT_BUFFER_LAYER, airportBufferLabel } from '../reference/airportBuffer';
import { RULE_INFO } from '@webgis/geometry/rules';
import { isCommunityLayer } from '../legend/communities';

export function SectionLayerList({ section }: { section: AoiSection }): ReactElement | null {
  const specs = SECTION_LAYERS[section] ?? [];
  const switched = useSectionLayerUi((u) => u.switched);
  const resolved = useResolvedLayers();
  // Open category lists are the store's (so the map works out what is in view for them, as for the Layers list).
  const expanded = useStore((s) => s.expandedCategories);
  const [search, setSearch] = useState('');
  // In quarter zoom steps, so the list does not redraw on every small zoom.
  const zoom = useStore((s) => (s.view.camera ? Math.floor(s.view.camera.zoom * 4) / 4 : undefined));
  // Start-open category lists (native vegetation's communities) open when the section shows, unless the user closed them.
  useEffect(() => {
    const ids = categoriesToOpen(SECTION_LAYERS[section] ?? [], useStore.getState().expandedCategories, useSectionLayerUi.getState().closedCategories);
    for (const id of ids) actions.toggleCategoriesExpanded(id);
  }, [section]);
  const airportM = useStore((s) => (s.turbines && s.openAoi && s.turbines.aoiId === s.openAoi.id ? (s.turbines.settings.rules.airports.m ?? RULE_INFO.airports.defaultM) : null));
  if (!specs.length) return null;
  const byId = new Map(resolved.map((r) => [r.layer.id, r]));
  return (
    <div className="section-layers">
      {specs.map((spec) => {
        const r = byId.get(spec.layerId);
        const on = isLayerOn(section, spec, switched);
        // A layer another state's catalogue does not have at all is not listed there (Queensland: runway lines).
        if (!r && currentState().id !== DEFAULT_STATE) return null;
        const built = !!r?.layer.built;
        const cats = r?.layer.style?.categories?.values.length ?? 0;
        const label = spec.layerId === AIRPORT_BUFFER_LAYER && airportM !== null ? airportBufferLabel(airportM) : (specLabel(spec) ?? r?.layer.name ?? spec.layerId);
        return (
          <div key={spec.layerId} className={`section-layers__row${on ? '' : ' is-off'}`}>
            <span className="editor__check" title={built ? undefined : 'Not built on this computer yet'}>
              <input type="checkbox" className="checkbox" aria-label={`Show ${label}`} checked={on && built} disabled={!built} onChange={() => toggleSectionLayer(section, spec)} />
              {/* The airport buffer is drawn from the AOI's own distance, so it has no look of its own to change. */}
              {r && built && spec.layerId !== AIRPORT_BUFFER_LAYER ? (
                <button type="button" className="layer-look-button" title="Change colour and transparency" onClick={() => actions.clickLayer(spec.layerId)}>
                  <LayerSwatch r={r} /> {label}
                </button>
              ) : (
                <>
                  {r && <LayerSwatch r={r} />} {label}
                </>
              )}
              {!built && <span className="dwellings__muted"> — not available yet</span>}
            </span>
            {r && on && built && zoomInHint(label, r.layer, zoom) && <p className="categories__note">{zoomInHint(label, r.layer, zoom)}</p>}
            <AboutButton layerId={spec.layerId} label={label} />
            {r && on && built && cats > 0 && (
              <button
                className="link-button"
                onClick={() => {
                  noteCategoriesToggled(spec, expanded.includes(spec.layerId));
                  actions.toggleCategoriesExpanded(spec.layerId);
                }}
              >
                {expanded.includes(spec.layerId) ? 'Hide categories' : isCommunityLayer(r.layer) ? 'Communities' : `Categories (${cats})`}
              </button>
            )}
            {r && on && built && expanded.includes(spec.layerId) && (
              <div className="section-layers__cats">
                {cats > 12 && !isCommunityLayer(r.layer) && (
                  <input className="input section-layers__search" placeholder="Search categories" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search categories" />
                )}
                <CategoryList r={r} indent={0} search={search} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
