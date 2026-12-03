// One layer in the list: tick box, swatch, name and status; click it (not its box) to change its colour and transparency.
import type { KeyboardEvent, ReactElement } from 'react';
import { actions, useStore } from '../state/store';
import type { ResolvedLayer } from '../state/view';
import { Icon } from '../ui/icons';
import { LayerSwatch } from '../ui/Swatch';
import { CategoryList } from './CategoryList';
import { INDENT, type RowMoves } from './LayersPanel';
import { BASEMAP_LAYER_ID } from '../catalog/tree';
import { AboutButton } from '../glossary/GlossaryPage';

interface Props {
  r: ResolvedLayer;
  /** Tree level: 0 for a layer at the root. */
  depth: number;
  moves: RowMoves;
  onContextMenu: (x: number, y: number) => void;
}

export function LayerRow({ r, depth, moves, onContextMenu }: Props): ReactElement {
  const { layer } = r;
  const { dropMark, move, ...drag } = moves;
  // Room for the group chevron column, then one indent per level.
  const indent = 36 + depth * INDENT;
  const selected = useStore((s) => s.selectedLayerId === layer.id);
  const loading = useStore((s) => r.shown && s.loadingLayers.includes(layer.id));
  const trouble = useStore((s) => r.shown && s.layerTrouble.includes(layer.id));
  const categoriesOpen = useStore((s) => s.expandedCategories.includes(layer.id));
  const hasCategories = !!layer.style?.categories?.values.length;
  // The "Satellite imagery" row switches the background imagery, not a tile layer.
  const isBasemap = layer.id === BASEMAP_LAYER_ID;
  const basemapOn = useStore((s) => !s.view.basemapOff);
  const available = layer.built || isBasemap;
  const ticked = isBasemap ? basemapOn : r.ticked;
  const click = (): void => (layer.built && !isBasemap ? actions.clickLayer(layer.id) : actions.selectLayer(selected ? null : layer.id));

  const classes = [
    'layer-row',
    selected && 'is-selected',
    !available && 'is-unavailable',
    r.ticked && !r.shown && 'is-group-hidden',
    dropMark && `drop-${dropMark}`,
  ]
    .filter(Boolean)
    .join(' ');

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      move(e.key === 'ArrowUp' ? -1 : 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      click();
    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const box = e.currentTarget.getBoundingClientRect();
      onContextMenu(box.left + 24, box.bottom);
    }
  };

  return (
    <>
      <div
        className={classes}
        style={{ paddingLeft: indent }}
        tabIndex={0}
        title={
          isBasemap
            ? 'Background imagery. Choose which imagery at the bottom of the map.'
            : layer.built
              ? `Click to change colour and transparency. ${layer.notes ?? ''}`.trim()
              : 'The map tiles for this layer have not been built yet.'
        }
        aria-selected={selected}
        onClick={click}
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenu(e.clientX, e.clientY);
        }}
        onKeyDown={onKeyDown}
        {...drag}
      >
        <input
          type="checkbox"
          className="checkbox"
          aria-label={`Show ${layer.name}`}
          checked={ticked}
          disabled={!available}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) =>
            isBasemap ? actions.setBasemapOn(e.target.checked) : actions.setLayerTicked(layer.id, e.target.checked)
          }
        />
        <LayerSwatch r={r} />
        <span className="layer-row__name">{layer.name}</span>
        <AboutButton layerId={layer.id} label={layer.name} />
        {!available && <span className="layer-row__status">Not built yet</span>}
        {loading && <span className="layer-row__status is-loading">Loading</span>}
        {trouble && !loading && (
          <span className="layer-row__status is-trouble" title="Some parts of this layer could not be loaded. Reloading the page may help.">
            Partly loaded
          </span>
        )}
        {hasCategories && layer.built && (
          <button
            className="icon-button layer-row__more"
            aria-expanded={categoriesOpen}
            aria-label={categoriesOpen ? 'Hide categories' : 'Show categories'}
            title="Categories"
            onClick={(e) => {
              e.stopPropagation();
              actions.toggleCategoriesExpanded(layer.id);
            }}
          >
            <Icon name={categoriesOpen ? 'chevronUp' : 'chevronDown'} size={14} />
          </button>
        )}
      </div>
      {categoriesOpen && hasCategories && <CategoryList r={r} indent={indent + 24} />}
    </>
  );
}
