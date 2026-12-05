// The "All AOIs" tab: every AOI with its area and property count, and the abandoned ones with Restore.
import type { ReactElement } from 'react';
import { useStore } from '../state/store';
import { Icon } from '../ui/icons';
import { Swatch } from '../ui/Swatch';
import { editorActions } from '../editor/editorActions';
import { aoiActions } from './aoiActions';
import { AoiRow } from './AoiRow';
import { OpenAoiFile } from '../export/ExportDialog';
import { TeamMore } from '../team/Team';
import { currentState } from '../state/states';
import { groupAois } from './types';


export function AllAois(): ReactElement {
  // A state without AOIs yet (owner, 3 Dec 2026: Queensland starts with the home map): a plain note, no Create AOI.
  if (!currentState().aois) return <ComingAois />;
  return <AoiList />;
}

function ComingAois(): ReactElement {
  const state = currentState();
  return (
    <div className="aoi-list">
      {/* Australia (5 Dec 2026) holds national layers only and says so in its own words (catalog/states.json "aoisNote"). */}
      <p className="notice">{state.aoisNote ?? `AOIs for ${state.name} are coming. For now this is the ${state.name} home map with the layers we already hold; AOIs and their sections are in Victoria.`}</p>
    </div>
  );
}

function AoiList(): ReactElement {
  const aois = useStore((s) => s.aois);
  const error = useStore((s) => s.aoisError);
  const showAbandoned = useStore((s) => s.showAbandoned);

  if (error) return <p className="notice">{error}</p>;
  if (!aois) return <p className="notice">Loading AOIs…</p>;
  const live = aois.filter((a) => !a.abandoned);
  const abandoned = aois.filter((a) => a.abandoned);

  if (showAbandoned) {
    return (
      <div className="aoi-list">
        <button className="back-button" onClick={() => aoiActions.showAbandoned(false)}>
          <Icon name="arrowLeft" /> All AOIs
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

  return (
    <div className="aoi-list">
      <div className="aoi-list__actions">
        <button className="button button--primary" onClick={editorActions.openCreate}>
          Create AOI
        </button>
      </div>
      {live.length === 0 && <p className="notice">No AOIs yet.</p>}
      {groupAois(live).map(({ group, aois: list }) =>
        group === null ? (
          list.map((aoi) => <AoiRow key={aoi.id} aoi={aoi} details />)
        ) : (
          // Headed lists (the Automated Siting Study's sets, 5 Dec 2026): each AOI's `group`.
          <section key={group} className="aoi-list__group" aria-label={group}>
            <h3 className="aoi-list__group-title">
              {group} <span className="aoi-list__group-count">({list.length})</span>
            </h3>
            {list.map((aoi) => (
              <AoiRow key={aoi.id} aoi={aoi} details />
            ))}
          </section>
        ),
      )}
      <div className="layer-tree__footer">
        <button className="link-button" onClick={() => aoiActions.showAbandoned(true)}>
          Abandoned AOIs ({abandoned.length})
        </button>
      </div>
      <OpenAoiFile />
      <TeamMore />
    </div>
  );
}
