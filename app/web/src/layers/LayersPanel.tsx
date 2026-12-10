// The "Layers" tab: the nested layer tree. List order is draw order (top of the list draws on top).
import { MenuButton } from '../ui/MenuButton';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type ReactElement } from 'react';
import { AoiGroupRows, useAoiGroup } from '../aoi/AoiGroup';
import { aoiActions } from '../aoi/aoiActions';
import { AOI_GROUP_ID, BASEMAP_LAYER_ID, ROOT, groupKey, idOf, isGroupKey, layerKey, type NodeKey, type TreeOrder } from '../catalog/tree';
import type { CatalogGroup } from '../catalog/types';
import { actions, useResolvedLayers, useStore } from '../state/store';
import { groupCheck, type GroupCheck, type ResolvedLayer } from '../state/view';
import { Icon } from '../ui/icons';
import { LayerRow } from './LayerRow';
import { glossaryActions } from '../glossary/glossary';
import { LocalFilesBlock } from '../localFiles/LocalFilesBlock';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { SavedViews } from './SavedViews';

/** Indent per tree level, in pixels. */
export const INDENT = 16;

export type DropMark = { key: NodeKey; after: boolean } | null;

/** Drag and keyboard handlers for one row (layer or group header) among its siblings. */
export interface RowMoves {
  dropMark: 'before' | 'after' | null;
  draggable: true;
  onDragStart: (e: DragEvent<HTMLElement>) => void;
  onDragOver: (e: DragEvent<HTMLElement>) => void;
  onDrop: (e: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  /** Keyboard reorder: -1 = up one place, +1 = down one place. */
  move: (delta: number) => void;
}

interface Tree {
  order: TreeOrder;
  groups: Map<string, CatalogGroup>;
  layers: Map<string, ResolvedLayer>;
  /** Every layer inside each group, at any depth. */
  descendants: Map<string, ResolvedLayer[]>;
  moves: (key: NodeKey, parent: string) => RowMoves;
  /** Dropping a layer from another group onto a group's header: it goes to the top of that group. */
  into: (groupId: string) => { accepts: () => boolean; onDragOver: (e: DragEvent<HTMLElement>) => void; onDrop: (e: DragEvent<HTMLElement>) => void };
  openMenu: (layerId: string, x: number, y: number) => void;
}

const TreeContext = createContext<Tree | null>(null);
const useTree = (): Tree => useContext(TreeContext)!;

const isAfter = (e: DragEvent<HTMLElement>): boolean => {
  const box = e.currentTarget.getBoundingClientRect();
  return e.clientY > box.top + box.height / 2;
};

function collectDescendants(order: TreeOrder, layers: Map<string, ResolvedLayer>): Map<string, ResolvedLayer[]> {
  const result = new Map<string, ResolvedLayer[]>();
  const visit = (parent: string): ResolvedLayer[] => {
    if (result.has(parent)) return result.get(parent)!;
    result.set(parent, []);
    const found = (order.children[parent] ?? []).flatMap((key) =>
      isGroupKey(key) ? visit(idOf(key)) : (layers.get(idOf(key)) ?? []),
    );
    result.set(parent, found);
    return found;
  };
  visit(ROOT);
  return result;
}

export function LayersPanel(): ReactElement {
  const catalog = useStore((s) => s.catalog);
  const catalogError = useStore((s) => s.catalogError);
  const order = useStore((s) => s.view.order);
  const resolved = useResolvedLayers();
  const [menu, setMenu] = useState<{ layerId: string; x: number; y: number } | null>(null);
  const [drop, setDrop] = useState<DropMark>(null);
  const drag = useRef<{ key: NodeKey; parent: string } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (): void => setMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
    };
  }, [menu]);

  const tree = useMemo((): Tree | null => {
    if (!catalog || !order) return null;
    const layers = new Map(resolved.map((r) => [r.layer.id, r]));
    const endDrag = (): void => {
      drag.current = null;
      setDrop(null);
    };
    return {
      order,
      groups: new Map(catalog.groups.map((g) => [g.id, g])),
      layers,
      descendants: collectDescendants(order, layers),
      openMenu: (layerId, x, y) => setMenu({ layerId, x, y }),
      into: (groupId) => {
        const accepts = (): boolean => !!drag.current && !isGroupKey(drag.current.key) && drag.current.parent !== groupId && groupId !== AOI_GROUP_ID;
        return {
          accepts,
          onDragOver: (e) => {
            e.preventDefault();
            e.stopPropagation();
            setDrop({ key: groupKey(groupId), after: true });
          },
          onDrop: (e) => {
            e.stopPropagation();
            const { key: dragged, parent: from } = drag.current!;
            actions.moveNodeTo(from, groupId, dragged, 0);
            endDrag();
          },
        };
      },
      moves: (key, parent) => {
        const siblings = order.children[parent] ?? [];
        // A row accepts a sibling (reorder) or, for layers, a layer from another group (moves it into this group).
        // The AOI group's rows are its own and the AOI group takes no layers.
        const accepts = (): boolean =>
          !!drag.current && drag.current.key !== key && parent !== AOI_GROUP_ID && (drag.current.parent === parent || !isGroupKey(drag.current.key));
        return {
          dropMark: drop?.key === key ? (drop.after ? 'after' : 'before') : null,
          draggable: true,
          onDragStart: (e) => {
            e.stopPropagation();
            e.dataTransfer.effectAllowed = 'move';
            drag.current = { key, parent };
          },
          onDragOver: (e) => {
            if (!accepts()) return;
            e.preventDefault();
            e.stopPropagation();
            setDrop({ key, after: isAfter(e) });
          },
          onDrop: (e) => {
            if (accepts()) {
              e.stopPropagation();
              const { key: dragged, parent: from } = drag.current!;
              const rest = siblings.filter((k) => k !== dragged);
              actions.moveNodeTo(from, parent, dragged, rest.indexOf(key) + (isAfter(e) ? 1 : 0));
            }
            endDrag();
          },
          onDragEnd: endDrag,
          move: (delta) => actions.moveNode(parent, key, siblings.indexOf(key) + delta),
        };
      },
    };
  }, [catalog, order, resolved, drop]);

  if (catalogError) {
    return (
      <div className="notice">
        <p>{catalogError}</p>
        <button className="button" onClick={() => void actions.loadCatalog()}>
          Try again
        </button>
      </div>
    );
  }
  if (!tree) return <p className="notice">Loading layers…</p>;

  return (
    <TreeContext.Provider value={tree}>
      <div className="layer-tree" role="tree">
        <TreeChildren parent={ROOT} depth={0} />
        <div className="layer-tree__footer">
          <MenuButton
            label="More"
            items={[
              { label: 'Reset to defaults', title: 'Every layer, tick, transparency, colour and the list order back as first installed', onSelect: actions.resetView },
              { label: 'Reset order', title: 'The list order as first installed; ticks, transparency and colours are kept', onSelect: actions.resetOrder },
              { label: 'About the layers', title: 'Where each layer came from, how current it is and whether it updates', onSelect: () => glossaryActions.open() },
            ]}
          />
        </div>
        <GroupNotice />
        <SavedViews />
        <ErrorBoundary what="Files from this computer">
          <LocalFilesBlock />
        </ErrorBoundary>
        {menu && (
          <div className="context-menu" style={{ left: menu.x, top: menu.y }} role="menu" onPointerDown={(e) => e.stopPropagation()}>
            <button
              role="menuitem"
              className="context-menu__item"
              onClick={() => {
                actions.selectLayer(menu.layerId);
                actions.openAppearance(menu.layerId);
                setMenu(null);
              }}
            >
              Edit appearance…
            </button>
          </div>
        )}
      </div>
    </TreeContext.Provider>
  );
}

function GroupNotice(): ReactElement | null {
  const note = useStore((s) => s.groupNotice);
  if (!note) return null;
  return (
    <p className="field__hint" role="status">
      {note}{' '}
      <button className="link-button" onClick={actions.clearGroupNotice}>
        OK
      </button>
    </p>
  );
}

function TreeChildren({ parent, depth }: { parent: string; depth: number }): ReactElement {
  const tree = useTree();
  return (
    <>
      {(tree.order.children[parent] ?? []).map((key) => {
        const id = idOf(key);
        if (isGroupKey(key)) {
          const group = tree.groups.get(id);
          const inside = tree.descendants.get(id) ?? [];
          if (!group) return null;
          if (id === AOI_GROUP_ID) return <AoiGroupNode key={key} group={group} parent={parent} depth={depth} />;
          if (inside.length === 0) return null;
          // A group with nothing built in it is not shown (owner, 22 Nov 2026: declutter).
          if (!inside.some((x) => x.layer.built || x.layer.id === BASEMAP_LAYER_ID)) return null;
          return <LayerGroupNode key={key} group={group} parent={parent} depth={depth} />;
        }
        const r = tree.layers.get(id);
        if (!r) return null;
        // Layers that are not built on this computer are left out of the list; the glossary ("About the layers")
        // still lists every layer and says which are not built (owner, 22 Nov 2026: declutter).
        if (!r.layer.built && r.layer.id !== BASEMAP_LAYER_ID) return null;
        return (
          <LayerRow
            key={key}
            r={r}
            depth={depth}
            moves={tree.moves(layerKey(id), parent)}
            onContextMenu={(x, y) => tree.openMenu(id, x, y)}
          />
        );
      })}
    </>
  );
}

interface GroupProps {
  group: CatalogGroup;
  parent: string;
  depth: number;
}

function LayerGroupNode({ group, parent, depth }: GroupProps): ReactElement {
  const tree = useTree();
  const view = useStore((s) => s.view);
  const inside = tree.descendants.get(group.id) ?? [];
  return (
    <GroupNode
      group={group}
      parent={parent}
      depth={depth}
      check={groupCheck(group.id, inside, view)}
      shownCount={inside.filter((l) => l.shown).length}
      onToggle={() => actions.toggleGroup(group.id)}
    >
      <TreeChildren parent={group.id} depth={depth + 1} />
    </GroupNode>
  );
}

/** The AOI's group: one row per saved AOI instead of tile layers. */
function AoiGroupNode({ group, parent, depth }: GroupProps): ReactElement {
  const { check, shownCount, toggle } = useAoiGroup();
  return (
    <GroupNode group={group} parent={parent} depth={depth} check={check} shownCount={shownCount} onToggle={toggle}>
      <AoiGroupRows indent={36 + (depth + 1) * INDENT} />
    </GroupNode>
  );
}

function GroupNode({
  group,
  parent,
  depth,
  check,
  shownCount,
  onToggle,
  children,
}: GroupProps & { check: GroupCheck; shownCount: number; onToggle: () => void; children: ReactElement }): ReactElement {
  const tree = useTree();
  const expanded = useStore((s) => s.expandedGroups.includes(group.id));
  const { dropMark, move, ...drag } = tree.moves(groupKey(group.id), parent);
  const into = tree.into(group.id);

  return (
    <section className="group" role="treeitem" aria-expanded={expanded}>
      <div
        className={`group__header${depth === 0 ? ' is-top' : ''}${dropMark ? ` drop-${dropMark}` : ''}`}
        style={{ paddingLeft: 4 + depth * INDENT }}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault();
            move(e.key === 'ArrowUp' ? -1 : 1);
          } else if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            actions.toggleGroupExpanded(group.id);
          }
        }}
        {...drag}
        onDragOver={(e) => (into.accepts() ? into.onDragOver(e) : drag.onDragOver(e))}
        onDrop={(e) => (into.accepts() ? into.onDrop(e) : drag.onDrop(e))}
      >
        <button
          className="icon-button group__chevron"
          tabIndex={-1}
          aria-label={expanded ? `Collapse ${group.name}` : `Expand ${group.name}`}
          onClick={() => actions.toggleGroupExpanded(group.id)}
        >
          <Icon name={expanded ? 'chevronDown' : 'chevronRight'} />
        </button>
        <input
          type="checkbox"
          className="checkbox"
          aria-label={`Show ${group.name}`}
          title={
            check === 'empty'
              ? 'No layer in this group is available yet'
              : check === 'on'
                ? 'Hide this group (the ticked layers keep their ticks)'
                : 'Show the ticked layers in this group (with none ticked: tick them all)'
          }
          disabled={check === 'empty'}
          checked={check === 'on'}
          ref={(el) => {
            if (el) el.indeterminate = false;
          }}
          onChange={onToggle}
        />
        <span className="group__name" onClick={() => actions.toggleGroupExpanded(group.id)}>
          {group.name}
        </span>
        {shownCount > 0 && <span className="group__count">{shownCount} on</span>}
        {check !== 'empty' && expanded && (
          <span className="group__select">
            <button className="link-button" tabIndex={0} onClick={() => (group.id === AOI_GROUP_ID ? aoiActions.selectAll(true) : actions.selectGroupLayers(group.id, true))} title="Tick every layer in this group">
              all
            </button>
            <button className="link-button" tabIndex={0} onClick={() => (group.id === AOI_GROUP_ID ? aoiActions.selectAll(false) : actions.selectGroupLayers(group.id, false))} title="Untick every layer in this group">
              none
            </button>
          </span>
        )}
      </div>
      {expanded && children}
    </section>
  );
}
