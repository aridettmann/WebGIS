// The "AOIs" tab (was "All AOIs"; owner, 7 Dec 2026): every state's AOIs in groups that start closed, one per state and
// one for the real ACCIONA projects (owner, 10 Dec 2026), the owner's name on each row, the Owner and Type filters at the
// top, and the abandoned ones with Restore.
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { useStore } from '../state/store';
import { Icon } from '../ui/icons';
import { Swatch } from '../ui/Swatch';
import { editorActions } from '../editor/editorActions';
import { aoiActions } from './aoiActions';
import { AoiRow } from './AoiRow';
import { OpenAoiFile } from '../export/ExportDialog';
import { TeamMore } from '../team/Team';
import { groupActions, isGroupOpen, useGroups, type GroupsState } from './aoiGroups';
import { STATES, currentState, stateById } from '../state/states';
import { compareAois, groupAois, type AoiSummary } from './types';
import {
  ACCIONA_GROUP,
  NO_OWNER,
  OWNER_FILTER_KEY,
  effectiveFilter,
  filterFromText,
  filterList,
  filterToText,
  groupForList,
  listForAllStates,
  listGroupOf,
  ownerNames,
  TYPE_FILTER_KEY,
  OUTLINES_KEY,
  outlinesFromText,
  outlinesToText,
  typeFilterFromText,
  type OwnerFilter,
  type TypeFilter,
} from './aoiOwners';
import { AOI_KINDS, KIND_LABEL } from '@webgis/geometry/aoiType';

const storage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};
const readKey = (key: string): string | null => {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
};
const writeKey = (key: string, value: string): void => {
  try {
    storage()?.setItem(key, value);
  } catch {
    // storage blocked: the choice lasts until the page closes
  }
};

/**
 * In a state without AOIs (owner, 3 Dec 2026: Queensland starts with the home map) its plain note shows as before, with
 * no Create AOI; the other states' AOIs are listed underneath.
 */
export function AllAois(): ReactElement {
  return <AoiList />;
}

function ComingAois(): ReactElement {
  const state = currentState();
  return (
    /* Australia (5 Dec 2026) holds national layers only and says so in its own words (catalog/states.json "aoisNote"). */
    <p className="notice">{state.aoisNote ?? `AOIs for ${state.name} are coming. For now this is the ${state.name} home map with the layers we already hold; AOIs and their sections are in Victoria.`}</p>
  );
}

function AoiList(): ReactElement {
  const aois = useStore((s) => s.aois);
  const all = useStore((s) => s.allAois);
  const error = useStore((s) => s.aoisError);
  const showAbandoned = useStore((s) => s.showAbandoned);
  const me = useStore((s) => s.me);
  const myName = useStore((s) => s.myName);
  const groups = useGroups();
  return <AoisTab aois={aois} all={all} error={error} showAbandoned={showAbandoned} me={me} myName={myName} groups={groups} />;
}

export interface AoisTabProps {
  aois: AoiSummary[] | null;
  all: (AoiSummary & { state?: string })[] | null;
  error: string | null;
  showAbandoned: boolean;
  me: string | null;
  myName: string | null;
  /** Which groups are open (aoiGroups.ts). */
  groups: GroupsState;
}

/** The tab itself, from what the store holds (kept apart so it can be drawn in a test). */
export function AoisTab({ aois, all, error, showAbandoned, me, myName, groups: groupsState }: AoisTabProps): ReactElement {
  const hasAois = currentState().aois;
  const [filter, setFilterState] = useState<OwnerFilter>(() => filterFromText(readKey(OWNER_FILTER_KEY)));
  const root = useRef<HTMLDivElement>(null);
  const [typeFilter, setTypeFilterState] = useState<TypeFilter>(() => typeFilterFromText(readKey(TYPE_FILTER_KEY)));
  const setTypeFilter = (f: TypeFilter): void => {
    setTypeFilterState(f);
    writeKey(TYPE_FILTER_KEY, f);
    groupActions.filterChanged(f !== 'all' || shownFilter.kind !== 'everyone');
  };
  const [outlines, setOutlinesState] = useState<boolean>(() => outlinesFromText(readKey(OUTLINES_KEY)));
  const setOutlines = (on: boolean): void => {
    setOutlinesState(on);
    writeKey(OUTLINES_KEY, outlinesToText(on));
  };
  useEffect(() => {
    void aoiActions.loadAllAois();
  }, []);

  // The open state's own list when it has AOIs; a state without them lists the other states' only.
  const here = currentState().id;
  const own = hasAois ? (aois ?? []) : [];
  const live = own.filter((a) => !a.abandoned);
  const abandoned = own.filter((a) => a.abandoned);
  const rows = listForAllStates(live, all, here).filter((a) => !a.abandoned);
  const shownFilter = effectiveFilter(filter, rows);
  const filtered = shownFilter.kind !== 'everyone' || typeFilter !== 'all';
  const listed = filterList(rows, shownFilter, typeFilter, { login: me, name: myName });
  // "Show AOI outlines on map": the AOIs the list shows, in every state, drawn by the map (MapController). They stay
  // on the map after the tab closes; unticking takes them off.
  useEffect(() => {
    aoiActions.showOutlines(outlines ? listed : null);
  });

  const setFilter = (f: OwnerFilter): void => {
    setFilterState(f);
    writeKey(OWNER_FILTER_KEY, filterToText(f));
    groupActions.filterChanged(f.kind !== 'everyone' || typeFilter !== 'all');
  };

  // Back from an AOI (or a new one made): its group is open and its row in view. Two passes: open the group, then scroll;
  // and scroll again once the other states' AOIs have loaded above it.
  const scrolled = useRef<string | null>(null);
  const { lastOpened } = groupsState;
  useLayoutEffect(() => {
    if (!lastOpened || showAbandoned || (hasAois && !aois)) return;
    const aoi = rows.find((a) => a.id === lastOpened);
    if (!aoi) {
      if (all) groupActions.seen();
      return;
    }
    const pass = `${aoi.id}:${all !== null}`;
    if (scrolled.current === pass) return;
    const group = listGroupOf(aoi);
    if (!isGroupOpen(groupsState, group, filtered)) {
      groupActions.show(group);
      return;
    }
    scrolled.current = pass;
    const row = root.current?.querySelector(`[data-aoi="${CSS.escape(aoi.id)}"]`);
    row?.scrollIntoView({ block: 'center' });
    // The button that led back here is gone, so the keyboard goes on from the row.
    if (document.activeElement === document.body) row?.querySelector<HTMLElement>('.aoi-row__name')?.focus({ preventScroll: true });
    if (all) groupActions.seen();
  });

  if (error && hasAois) return <p className="notice">{error}</p>;
  if (!aois && hasAois) return <p className="notice">Loading AOIs…</p>;

  if (showAbandoned) {
    return (
      <div className="aoi-list">
        <button className="back-button" onClick={() => aoiActions.showAbandoned(false)}>
          <Icon name="arrowLeft" /> AOIs
        </button>
        <h2 className="section-title">Abandoned AOIs</h2>
        {abandoned.length === 0 && <p className="notice">No abandoned AOIs.</p>}
        {abandoned.map((aoi) => (
          <div key={aoi.id} className="layer-row aoi-row">
            <Swatch kind="area" color={aoi.color} />
            <span className="aoi-row__text">
              <span className="aoi-row__plain">{aoi.name}</span>
              <span className="aoi-row__facts">
                Abandoned {new Date(aoi.abandoned!.at).toLocaleDateString('en-AU')} by {aoi.abandoned!.by}
              </span>
            </span>
            <button className="button" onClick={() => void aoiActions.setAbandoned(aoi.id, false)}>
              Restore
            </button>
          </div>
        ))}
      </div>
    );
  }

  const groups = groupForList(
    listed,
    STATES.map((s) => ({ id: s.id, name: s.name, ...(s.private ? { private: true } : {}) })),
    compareAois,
  );

  return (
    <div className="aoi-list" ref={root}>
      {!hasAois && <ComingAois />}
      {(hasAois || rows.length > 0) && (
        <div className="aoi-list__actions">
          {hasAois && (
            <button className="button button--primary" onClick={editorActions.openCreate}>
              Create AOI
            </button>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <div className="aoi-list__filters">
          <OwnerFilterSelect filter={shownFilter} names={ownerNames(rows)} anyUnowned={rows.some((a) => !a.owner?.name)} onChange={setFilter} />
          <select className="input aoi-list__filter-select" value={typeFilter} onChange={(e) => setTypeFilter(typeFilterFromText(e.target.value))} aria-label="Show AOIs of the type">
            <option value="all">All types</option>
            {AOI_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
      )}
      {rows.length > 0 && (
        <label className="aoi-list__outlines" title="Draws the outline of every AOI in the groups below, open or closed, on the map">
          <input type="checkbox" className="checkbox" checked={outlines} onChange={(e) => setOutlines(e.target.checked)} />
          Show AOI outlines on map
        </label>
      )}
      {hasAois && rows.length === 0 && <p className="notice">No AOIs yet.</p>}
      {rows.length > 0 && groups.length === 0 && <p className="notice">No AOIs for this choice.</p>}
      {groups.map(({ id, title, aois: list }) => {
        const open = isGroupOpen(groupsState, id, filtered);
        return (
          <section key={id} className={id === ACCIONA_GROUP ? 'group aoi-list__existing' : 'group'} aria-label={title}>
            <button className="group__header is-top aoi-list__group-header" aria-expanded={open} onClick={() => groupActions.toggle(id, filtered)}>
              <span className="icon-button group__chevron">
                <Icon name={open ? 'chevronDown' : 'chevronRight'} />
              </span>
              <span className="group__name">{title}</span>
              <span className="group__count">{list.length}</span>
            </button>
            {open && (id === ACCIONA_GROUP ? <ProjectRows aois={list} here={here} /> : <StateRows aois={list} elsewhere={id !== here ? id : null} />)}
          </section>
        );
      })}
      {hasAois && (
        <div className="layer-tree__footer">
          <button className="link-button" onClick={() => aoiActions.showAbandoned(true)}>
            Abandoned AOIs ({abandoned.length})
          </button>
        </div>
      )}
      {hasAois && <OpenAoiFile />}
      {hasAois && <TeamMore />}
    </div>
  );
}

/** The real ACCIONA projects, every state's together, each with a small state tag. */
function ProjectRows({ aois, here }: { aois: (AoiSummary & { state?: string })[]; here: string }): ReactElement {
  return (
    <>
      {aois.map((aoi) => {
        const state = aoi.state || 'vic';
        return <AoiRow key={aoi.id} aoi={aoi} details owner elsewhere={state !== here ? state : null} stateTag={stateById(state)?.short ?? state.toUpperCase()} />;
      })}
    </>
  );
}

/** One state's rows; the Automated Siting Study's sets keep their own small headings (`group`). */
function StateRows({ aois, elsewhere }: { aois: AoiSummary[]; elsewhere: string | null }): ReactElement {
  return (
    <>
      {groupAois(aois).map(({ group, aois: list }) =>
        group === null ? (
          list.map((aoi) => <AoiRow key={aoi.id} aoi={aoi} details owner elsewhere={elsewhere} />)
        ) : (
          <section key={group} className="aoi-list__group" aria-label={group}>
            <h4 className="aoi-list__group-title">
              {group} <span className="aoi-list__group-count">({list.length})</span>
            </h4>
            {list.map((aoi) => (
              <AoiRow key={aoi.id} aoi={aoi} details owner elsewhere={elsewhere} />
            ))}
          </section>
        ),
      )}
    </>
  );
}

function OwnerFilterSelect({ filter, names, anyUnowned, onChange }: { filter: OwnerFilter; names: string[]; anyUnowned: boolean; onChange: (f: OwnerFilter) => void }): ReactElement {
  return (
    <select className="input aoi-list__filter-select" value={filterToText(filter)} onChange={(e) => onChange(filterFromText(e.target.value))} aria-label="Show the AOIs of">
        <option value="everyone">All owners</option>
        <option value="me">My AOIs</option>
        {names.map((n) => (
          <option key={n} value={`name:${n}`}>
            {n}
          </option>
        ))}
        {anyUnowned && <option value="none">{NO_OWNER}</option>}
    </select>
  );
}
