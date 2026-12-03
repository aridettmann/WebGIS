// Native vegetation in the Layers list and the Native vegetation section: one row per community in view, under its
// conservation status (most threatened first), nearest the screen centre first; per-community show/hide and Only,
// a search for long lists, All / Undo, hover both ways. Below zoom 10 the tiles carry no names: status rows only.
import { useRef, useState, type ReactElement } from 'react';
import { categoriesToList, legendKey } from '../legend/legend';
import {
  HIDE,
  STATUS_ORDER,
  communityLabel,
  communityShown,
  onlyCommunity,
  sortCommunities,
  statusRank,
  toggleCommunity,
  type CommunityRow,
} from '../legend/communities';
import { actions, useLegendHoverCleanup, useStore } from '../state/store';
import type { ResolvedLayer } from '../state/view';
import { Icon } from '../ui/icons';
import { Swatch } from '../ui/Swatch';

export function CommunityList({ r, indent, search: outerSearch = '' }: { r: ResolvedLayer; indent: number; search?: string }): ReactElement {
  const { layer, hiddenCategories: hidden } = r;
  const rows = useStore((s) => (r.shown ? s.communities[layer.id] : undefined));
  const present = useStore((s) => (r.shown ? s.presence[layer.id] : undefined));
  const canUndo = useStore((s) => (s.categoryUndo[layer.id]?.length ?? 0) > 0);
  const mapHoverKey = useStore((s) => s.mapHoverKey);
  const [ownSearch, setOwnSearch] = useState('');
  useLegendHoverCleanup((h) => h.layerId === layer.id);
  // The order is kept while the pointer is on the list, so the row under it stays put while the map pans.
  const frozen = useRef<CommunityRow[] | null>(null);
  const [pointing, setPointing] = useState(false);
  const statuses = layer.style?.categories?.values ?? [];
  const set = (next: typeof hidden): void => actions.setHiddenCategories(layer.id, next);
  const q = (outerSearch || ownSearch).trim().toLowerCase();

  let list = sortCommunities(rows ?? []);
  if (pointing && frozen.current) {
    const byKey = new Map(list.map((c) => [c.key, c]));
    const kept = frozen.current.map((c) => byKey.get(c.key) ?? c);
    list = [...kept, ...list.filter((c) => !frozen.current!.some((k) => k.key === c.key))];
  } else frozen.current = list;
  const shownList = q ? list.filter((c) => communityLabel(c).toLowerCase().includes(q) || c.status.toLowerCase().includes(q)) : list;
  const names = (rows?.length ?? 0) > 0;

  return (
    <div className="categories" style={{ marginLeft: indent }} onMouseEnter={() => setPointing(true)} onMouseLeave={() => {
      setPointing(false);
      actions.setLegendHover(null);
    }}>
      <div className="categories__actions">
        <button className="chip" onClick={() => set([])} disabled={hidden.length === 0}>
          All
        </button>
        <button className="chip" onClick={() => actions.undoCategories(layer.id)} disabled={!canUndo}>
          <Icon name="undo" size={12} /> Undo
        </button>
      </div>
      {!outerSearch && list.length > 12 && (
        <input className="input section-layers__search" placeholder="Search communities" aria-label="Search communities" value={ownSearch} onChange={(e) => setOwnSearch(e.target.value)} />
      )}
      {!names && (
        <>
          {categoriesToList(r, present)
            .slice()
            .sort((a, b) => statusRank(String(a.value)) - statusRank(String(b.value)))
            .map((c) => {
              const visible = !hidden.includes(c.value);
              return (
                <div key={String(c.value)} className="category-row" onMouseEnter={() => actions.setLegendHover({ layerId: layer.id, value: c.value })}>
                  <label className="category-row__label">
                    <input type="checkbox" className="checkbox" checked={visible} onChange={() => set(visible ? [...hidden, c.value] : hidden.filter((v) => v !== c.value))} />
                    <Swatch kind="area" color={c.color} />
                    <span>{c.label}</span>
                  </label>
                </div>
              );
            })}
          <p className="categories__note">Zoom in for community names.</p>
        </>
      )}
      {names &&
        STATUS_ORDER.concat(['other']).map((status) => {
          const inStatus = shownList.filter((c) => (status === 'other' ? statusRank(c.status) >= STATUS_ORDER.length : c.status === status));
          if (!inStatus.length) return null;
          const statusRow = statuses.find((s) => s.value === status);
          const statusOn = !hidden.includes(status);
          return (
            <div key={status}>
              <label className="categories__group category-row__label" onMouseEnter={() => actions.setLegendHover({ layerId: layer.id, value: status })}>
                {statusRow && (
                  <input
                    type="checkbox"
                    className="checkbox"
                    checked={statusOn}
                    aria-label={`Show ${statusRow.label}`}
                    onChange={() => set(statusOn ? [...hidden, status] : hidden.filter((v) => v !== status))}
                  />
                )}
                {statusRow?.label ?? 'Other / unknown'} ({inStatus.length})
              </label>
              {inStatus.map((c) => {
                const visible = communityShown(hidden, c.key, c.status);
                const key = legendKey(layer.id, HIDE + c.key);
                return (
                  <div
                    key={c.key}
                    className={`category-row${mapHoverKey === key ? ' is-hover' : ''}`}
                    onMouseEnter={() => actions.setLegendHover({ layerId: layer.id, value: HIDE + c.key })}
                  >
                    <label className="category-row__label" title={communityLabel(c)}>
                      <input type="checkbox" className="checkbox" checked={visible} onChange={() => set(toggleCommunity(hidden, c.key, !visible))} />
                      <Swatch kind="area" color={c.color} />
                      <span>{communityLabel(c)}</span>
                    </label>
                    <button className="link-button category-row__only" onClick={() => set(onlyCommunity(hidden, c.key, c.status))}>
                      Only
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}
      {names && <p className="categories__note">Vegetation communities (EVCs) in the current view, nearest the centre first.</p>}
    </div>
  );
}
