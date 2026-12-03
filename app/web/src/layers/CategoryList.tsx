// Per-category show/hide under a categorised layer, with Only, All, Hide all and Undo.
import type { ReactElement } from 'react';
import { categoriesToList, swatchOf } from '../legend/legend';
import { actions, useLegendHoverCleanup, useStore } from '../state/store';
import type { ResolvedLayer } from '../state/view';
import { Icon } from '../ui/icons';
import { Swatch } from '../ui/Swatch';
import { isCommunityLayer } from '../legend/communities';
import { CommunityList } from './CommunityList';
import { isPinnedHighlight } from '../reference/faunaLegend';

/** `search`: only categories whose words contain it (long lists in the AOI sections); hovering a row lights its features. */
export function CategoryList({ r, indent, search = '' }: { r: ResolvedLayer; indent: number; search?: string }): ReactElement {
  if (isCommunityLayer(r.layer)) return <CommunityList r={r} indent={indent} search={search} />;
  return <PlainCategoryList r={r} indent={indent} search={search} />;
}

function PlainCategoryList({ r, indent, search = '' }: { r: ResolvedLayer; indent: number; search?: string }): ReactElement {
  const { layer, hiddenCategories: hidden } = r;
  const present = useStore((s) => (r.shown ? s.presence[layer.id] : undefined));
  const canUndo = useStore((s) => (s.categoryUndo[layer.id]?.length ?? 0) > 0);
  const all = layer.style?.categories?.values ?? [];
  const q = search.trim().toLowerCase();
  const listed = categoriesToList(r, present).filter((c) => !q || c.label.toLowerCase().includes(q) || String(c.value).toLowerCase().includes(q));
  const swatch = swatchOf(layer);
  const set = (next: typeof hidden): void => actions.setHiddenCategories(layer.id, next);
  useLegendHoverCleanup((h) => h.layerId === layer.id && !isPinnedHighlight(h));

  return (
    <div className="categories" style={{ marginLeft: indent }}>
      <div className="categories__actions">
        <button className="chip" onClick={() => set([])} disabled={hidden.length === 0}>
          All
        </button>
        <button className="chip" onClick={() => set(all.map((c) => c.value))} disabled={hidden.length === all.length}>
          Hide all
        </button>
        <button className="chip" onClick={() => actions.undoCategories(layer.id)} disabled={!canUndo}>
          <Icon name="undo" size={12} /> Undo
        </button>
      </div>
      {listed.length === 0 && <p className="categories__note">None of these categories are in view.</p>}
      {listed.map((c, i) => {
        const visible = !hidden.includes(c.value);
        const group = all.find((x) => x.value === c.value)?.group;
        const heading = group && group !== all.find((x) => x.value === listed[i - 1]?.value)?.group ? group : null;
        return (
          <div key={String(c.value)}>
            {heading && <p className="categories__group">{heading}</p>}
            <div
            className="category-row"
            onMouseEnter={() => actions.setLegendHover({ layerId: layer.id, value: c.value })}
            onMouseLeave={() => actions.setLegendHover(null)}
          >
            <label className="category-row__label" title={c.label}>
              <input
                type="checkbox"
                className="checkbox"
                checked={visible}
                onChange={() => set(visible ? [...hidden, c.value] : hidden.filter((v) => v !== c.value))}
              />
              <Swatch kind={swatch} color={c.color} />
              <span>{c.label}</span>
            </label>
            <button
              className="link-button category-row__only"
              onClick={() => set(all.filter((x) => x.value !== c.value).map((x) => x.value))}
            >
              Only
            </button>
            </div>
          </div>
        );
      })}
      {Array.isArray(present) && listed.length < all.length && (
        <p className="categories__note">Showing categories in the current view.</p>
      )}
    </div>
  );
}
