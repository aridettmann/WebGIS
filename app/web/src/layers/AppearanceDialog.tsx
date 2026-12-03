// A layer's look (owner, 24 Nov 2026: "click on a layer, change the colour and the transparency"): opened by clicking a
// layer in the list, in an AOI section or in the legend (never by its tick box). Changes show on the map at once and are
// kept; "Original look" puts the catalogue's back. A layer with categories is coloured one category at a time, or all.
import { useEffect, useState, type ReactElement } from 'react';
import type { CatalogLayer, CategoryValue } from '../catalog/types';
import { isCommunityLayer } from '../legend/communities';
import { swatchOf } from '../legend/legend';
import { setHillShade, useHillShade } from '../map/hillShade';
import { FALLBACK_COLOR } from '../map/layerSpecs';
import { hasPalette } from '../map/shading';
import { FAUNA_LAYER_ID } from '../reference/faunaPicks';
import { actions, useResolvedLayers, useStore } from '../state/store';
import { Swatch } from '../ui/Swatch';
import { ColorWheel } from './ColorWheel';

/** What can be recoloured: one colour, each category, or nothing (with the reason). */
export function lookKind(layer: CatalogLayer): 'single' | 'categories' | { fixed: string } {
  if (layer.kind === 'raster') return { fixed: "This map's colours are part of its picture, so only its transparency can change." };
  if (layer.id === FAUNA_LAYER_ID) return { fixed: 'The records keep their concern-level colours.' };
  if (isCommunityLayer(layer)) return { fixed: 'The communities keep their conservation-status colours.' };
  if (!layer.style?.categories?.values.length) return 'single';
  return hasPalette(layer) ? { fixed: 'This layer keeps its category colours.' } : 'categories';
}

export function AppearanceDialog(): ReactElement | null {
  const layerId = useStore((s) => s.appearanceLayerId);
  const prefs = useStore((s) => (layerId ? s.view.layers[layerId] : undefined));
  const r = useResolvedLayers().find((x) => x.layer.id === layerId);
  const [chosen, setChosen] = useState<{ layerId: string; value: CategoryValue } | null>(null);
  const shade = useHillShade((h) => h.on);
  const close = (): void => actions.openAppearance(null);

  useEffect(() => {
    if (!layerId) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [layerId]);

  if (!layerId || !r) return null;
  const { layer } = r;
  const transparency = Math.round((1 - r.opacity) * 100);
  const kind = lookKind(layer);
  const categories = layer.style?.categories?.values ?? [];
  // No category chosen: the wheel colours them all.
  const category = chosen?.layerId === layer.id ? (categories.find((c) => c.value === chosen.value) ?? null) : null;
  const changed = prefs?.opacity !== undefined || prefs?.color !== undefined || prefs?.categoryColors !== undefined;

  return (
    <div className="dialog dialog--look card" role="dialog" aria-labelledby="appearance-title">
      <header className="dialog__header">
        <h2 id="appearance-title" className="dialog__title">
          {layer.name}
        </h2>
        <p className="dialog__subtitle">Colour and transparency</p>
      </header>

      <label className="field">
        <span className="field__label">
          Transparency <output className="field__value">{transparency}%</output>
        </span>
        <input type="range" className="slider" min={0} max={100} value={transparency} onChange={(e) => actions.setOpacity(layer.id, 1 - Number(e.target.value) / 100)} />
        <span className="field__hint">0% is fully solid.{layer.kind === 'fill' ? ' Changes the fill only; the outline stays solid.' : ''}</span>
      </label>

      {layer.group === 'wind-maps' && layer.kind === 'raster' && (
        <label className="checkbox-row look__shade">
          <input type="checkbox" className="checkbox" checked={shade} onChange={(e) => setHillShade(e.target.checked)} />
          <span>
            Hill shading
            <span className="field__hint"> Ridges and valleys shaded in from the ground heights (all wind maps; from about 15 km across and closer).</span>
          </span>
        </label>
      )}

      {typeof kind === 'object' ? (
        <p className="field__hint">{kind.fixed}</p>
      ) : (
        <div className="field">
          <span className="field__label">Colour</span>
          {kind === 'categories' && (
            <div className="look__categories" role="listbox" aria-label="Which category to colour">
              <button type="button" role="option" aria-selected={!category} className={`look__category${category ? '' : ' is-chosen'}`} onClick={() => setChosen(null)}>
                All categories
              </button>
              {categories.map((c) => (
                <button
                  key={String(c.value)}
                  type="button"
                  role="option"
                  aria-selected={category?.value === c.value}
                  className={`look__category${category?.value === c.value ? ' is-chosen' : ''}`}
                  onClick={() => setChosen({ layerId: layer.id, value: c.value })}
                >
                  <Swatch kind={swatchOf(layer)} color={c.color} /> {c.label}
                </button>
              ))}
            </div>
          )}
          <ColorWheel
            key={`${layer.id}|${category ? String(category.value) : ''}`}
            value={(kind === 'categories' ? (category ?? categories[0])?.color : r.color) ?? FALLBACK_COLOR}
            onChange={(hex) => (kind === 'categories' ? actions.setCategoryColor(layer, category?.value ?? null, hex) : actions.setColor(layer.id, hex))}
          />
        </div>
      )}

      <footer className="dialog__footer">
        <button type="button" className="button button--quiet" onClick={() => actions.resetLook(layer.id)} disabled={!changed}>
          Original look
        </button>
        <span className="spacer" />
        <button type="button" className="button button--primary" onClick={close}>
          Done
        </button>
      </footer>
    </div>
  );
}
