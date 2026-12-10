// The "AOIs" tab (was "All AOIs"; owner, 7 Dec 2026): every state's AOIs under a foldable heading per state, the
// owner's name on each row, one Owner filter at the top, and the abandoned ones with Restore.
import { useEffect, useState, type ReactElement } from 'react';
import { useStore } from '../state/store';
import { Icon } from '../ui/icons';
import { Swatch } from '../ui/Swatch';
import { editorActions } from '../editor/editorActions';
import { aoiActions } from './aoiActions';
import { AoiRow } from './AoiRow';
import { OpenAoiFile } from '../export/ExportDialog';
import { TeamMore } from '../team/Team';
import { STATES, currentState } from '../state/states';
import { compareAois, groupAois, type AoiSummary } from './types';
import {
  ACCIONA_FILTER_KEY,
  FOLDED_STATES_KEY,
  NO_OWNER,
  OWNER_FILTER_KEY,
  effectiveFilter,
  filterFromText,
  filterList,
  filterToText,
  groupByState,
  listForAllStates,
  ownerNames,
  stateHeading,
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
const readFolded = (): string[] => {
  try {
    const v = JSON.parse(readKey(FOLDED_STATES_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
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
  return <AoisTab aois={aois} all={all} error={error} showAbandoned={showAbandoned} me={me} myName={myName} />;
}

export interface AoisTabProps {
  aois: AoiSummary[] | null;
  all: (AoiSummary & { state?: string })[] | null;
  error: string | null;
  showAbandoned: boolean;
  me: string | null;
  myName: string | null;
}

/** The tab itself, from what the store holds (kept apart so it can be drawn in a test). */
export function AoisTab({ aois, all, error, showAbandoned, me, myName }: AoisTabProps): ReactElement {
  const hasAois = currentState().aois;
  const [filter, setFilterState] = useState<OwnerFilter>(() => filterFromText(readKey(OWNER_FILTER_KEY)));
  const [folded, setFolded] = useState<string[]>(readFolded);
  const [typeFilter, setTypeFilterState] = useState<TypeFilter>(() => typeFilterFromText(readKey(TYPE_FILTER_KEY)));
  const setTypeFilter = (f: TypeFilter): void => {
    setTypeFilterState(f);
    writeKey(TYPE_FILTER_KEY, f);
  };
  const [accionaPicked, setAccionaState] = useState<boolean>(() => outlinesFromText(readKey(ACCIONA_FILTER_KEY)));
  const setAccionaOnly = (on: boolean): void => {
    setAccionaState(on);
    writeKey(ACCIONA_FILTER_KEY, outlinesToText(on));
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
  const anyAcciona = rows.some((a) => a.project);
  const accionaOnly = accionaPicked && anyAcciona;
  const listed = filterList(rows, shownFilter, typeFilter, { login: me, name: myName }, accionaOnly);
  // "Show AOI outlines on map": the AOIs the list shows, in every state, drawn by the map (MapController). They stay
  // on the map after the tab closes; unticking takes them off.
  useEffect(() => {
    aoiActions.showOutlines(outlines ? listed : null);
  });

  const setFilter = (f: OwnerFilter): void => {
    setFilterState(f);
    writeKey(OWNER_FILTER_KEY, filterToText(f));
  };
  const toggleFold = (id: string): void => {
    const next = folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id];
    setFolded(next);
    writeKey(FOLDED_STATES_KEY, JSON.stringify(next));
  };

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

  const groups = groupByState(
    listed,
    STATES.map((s) => ({ id: s.id, name: s.name, ...(s.private ? { private: true } : {}) })),
    compareAois,
  );

  return (
    <div className="aoi-list">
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
      {anyAcciona && (
        <label className="aoi-list__outlines" title="AOIs that are real ACCIONA wind farms, solar farms or batteries">
          <input type="checkbox" className="checkbox" checked={accionaOnly} onChange={(e) => setAccionaOnly(e.target.checked)} />
          ACCIONA projects only
        </label>
      )}
      {rows.length > 0 && (
        <label className="aoi-list__outlines" title="Draws the outline of every AOI listed below (all states, these filters) on the map">
          <input type="checkbox" className="checkbox" checked={outlines} onChange={(e) => setOutlines(e.target.checked)} />
          Show AOI outlines on map
        </label>
      )}
      {hasAois && rows.length === 0 && <p className="notice">No AOIs yet.</p>}
      {rows.length > 0 && groups.length === 0 && <p className="notice">No AOIs for this choice.</p>}
      {groups.map(({ state, aois: list }) => {
        const isFolded = folded.includes(state.id);
        return (
          <section key={state.id} className="aoi-list__state" aria-label={stateHeading(state)}>
            <button className="aoi-list__state-title" aria-expanded={!isFolded} onClick={() => toggleFold(state.id)} title={isFolded ? 'Show these AOIs' : 'Fold these AOIs'}>
              <Icon name={isFolded ? 'chevronRight' : 'chevronDown'} size={14} />
              <span>{stateHeading(state)}</span>
              <span className="aoi-list__group-count">({list.length})</span>
            </button>
            {!isFolded && <StateRows aois={list} elsewhere={state.id !== here ? state.id : null} />}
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
