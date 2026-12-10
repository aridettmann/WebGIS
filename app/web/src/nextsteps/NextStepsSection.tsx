// The Next steps section (spec 05 "Next steps (with notes)"): "Still open in this AOI" worked out live from what the
// other sections already hold (nothing heavy is loaded for it), each line a link to the section that does it; the
// owner's checklist (type and Enter to add, tick to finish, click for detail, drag to reorder, finished items folded
// under "Done (n)", remove with Undo); and the AOI's notes box. Everything saves by itself.
import { shownView } from '../turbines/shownLayout';
import { useMemo, useState, type ReactElement } from 'react';
import { openItems, type NextStep, type OpenCounts } from '@webgis/geometry/nextsteps';
import { api } from '../api';
import { dwellingActions } from '../dwellings/dwellingActions';
import { countDwellings, type AoiSection } from '../dwellings/dwellingState';
import { useLandowners } from '../landowners/landownerActions';
import { useStore } from '../state/store';
import { Icon } from '../ui/icons';
import { HowToEdit, MoreFold, Stats } from '../ui/SectionParts';
import { countWetlands } from '../wetlands/wetlandState';
import { nextStepsActions, useNextSteps } from './nextStepsActions';

/** The counts behind "Still open in this AOI", from the sections' own working copies. */
function useOpenCounts(): OpenCounts {
  const dwellings = useStore((s) => (s.dwellings && s.openAoi && s.dwellings.aoiId === s.openAoi.id && s.dwellings.status === 'ready' ? s.dwellings.effective : null));
  const wetlands = useStore((s) => (s.wetlands && s.openAoi && s.wetlands.aoiId === s.openAoi.id && s.wetlands.status === 'ready' ? s.wetlands : null));
  const turbines = useStore((s) => (s.turbines && s.openAoi && s.turbines.aoiId === s.openAoi.id ? shownView(s.turbines) : null));
  const lo = useLandowners((s) => (s.data && s.aoiId === useStore.getState().openAoi?.id ? s.data : null));
  return useMemo(() => {
    const c: OpenCounts = {};
    if (dwellings) c.housesUnchecked = countDwellings(dwellings).notChecked;
    if (wetlands) {
      const w = countWetlands(wetlands);
      c.wetlandsUnchecked = w.notChecked;
      c.breedingToConfirm = w.suggested ?? 0;
    }
    if (turbines) {
      if (turbines.land.status === 'ready' || turbines.land.status === 'updating') {
        c.turbineProblems = turbines.problems.length;
        c.noTurbinesButLand = turbines.turbines.length === 0 && (turbines.land.summary?.availableHa ?? 0) > 1;
      }
      c.windDefault = turbines.settings.wind.source === 'default';
    }
    if (lo) {
      c.titlesToGet = lo.counts.titlesToGet;
      c.ownerUnknown = lo.counts.unknownProperties;
      const groups = new Map<string, string>();
      for (const p of lo.properties) if (p.owners.owners.length) groups.set(p.researchKey, p.contactColour);
      c.ownersNoContact = [...groups.values()].filter((x) => x === 'grey').length;
    }
    return c;
  }, [dwellings, wetlands, turbines, lo]);
}

export function NextStepsSection(): ReactElement {
  const v = useNextSteps((s) => s.view);
  const counts = useOpenCounts();
  const items = openItems(counts);
  if (!v) return <p className="aoi-section__note">The next steps load once the layout is open.</p>;
  const open = v.steps.filter((s) => !s.done);
  const done = v.steps.filter((s) => s.done);
  const nOpen = open.length;
  return (
    <div className="dwellings next-steps">
      <p className="section-headline">
        {items.length + nOpen === 0
          ? 'Nothing open that the sections know of'
          : `${items.length} thing${items.length === 1 ? '' : 's'} still open in the sections · ${nOpen} of your steps to do`}
      </p>
      <Stats
        items={[
          { value: String(items.length), label: 'open in the sections' },
          { value: String(nOpen), label: nOpen === 1 ? 'step to do' : 'steps to do' },
          { value: String(done.length), label: 'done' },
        ]}
      />
      <AddStep />
      <h4 className="next-steps__heading">Still open in this AOI</h4>
      {items.length ? (
        <ul className="next-steps__open">
          {items.map((i) => (
            <li key={i.key}>
              <button className="link-button" onClick={() => dwellingActions.showSection(i.section as AoiSection)}>
                {i.text}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dwellings__muted">Nothing (sections that have not loaded yet are not counted).</p>
      )}
      {v.message && (
        <p className="notice notice--warning" role="alert">
          {v.message}{' '}
          <button className="button button--small button--quiet" onClick={nextStepsActions.dismiss}>
            OK
          </button>
        </p>
      )}
      <h4 className="next-steps__heading">Your next steps</h4>
      <ul className="next-steps__list">
        {open.map((s) => (
          <StepRow key={s.id} s={s} />
        ))}
      </ul>
      {done.length > 0 && (
        <details>
          <summary>Done ({done.length})</summary>
          <ul className="next-steps__list">
            {done.map((s) => (
              <StepRow key={s.id} s={s} />
            ))}
          </ul>
        </details>
      )}
      <h4 className="next-steps__heading">Notes</h4>
      <textarea className="input next-steps__notes" rows={6} value={v.notes} placeholder="Notes about this AOI" aria-label="Notes about this AOI" onChange={(e) => nextStepsActions.setNotes(e.target.value)} />
      <div className="dwellings__actions">
        <span className="dwellings__muted">{v.saving ? 'Saving…' : v.dirty ? 'Saving in a moment' : ''}</span>
      </div>
      <MoreFold>
        <EarlierNotes />
        <HowToEdit>
          Type a step and press Enter to add it; tick it when done; click it for detail; drag the grip to reorder; the cross removes it. Each line
          under &quot;Still open in this AOI&quot; opens the section that does it. Ctrl+Z undoes (outside a text box), Ctrl+Shift+Z (or Ctrl+Y) redoes.
        </HowToEdit>
      </MoreFold>
    </div>
  );
}

function AddStep(): ReactElement {
  const [text, setText] = useState('');
  return (
    <input
      className="input"
      placeholder="Type a next step and press Enter"
      value={text}
      aria-label="Add a next step"
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && text.trim()) {
          nextStepsActions.add(text);
          setText('');
        }
      }}
    />
  );
}

let dragging: string | null = null;

function StepRow({ s }: { s: NextStep }): ReactElement {
  const [openDetail, setOpenDetail] = useState(false);
  const [over, setOver] = useState(false);
  return (
    <li
      className={`next-steps__row${over ? ' is-over' : ''}${s.done ? ' is-done' : ''}`}
      draggable
      onDragStart={(e) => {
        dragging = s.id;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', s.id);
      }}
      onDragOver={(e) => {
        if (!dragging || dragging === s.id) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (dragging) nextStepsActions.move(dragging, s.id);
        dragging = null;
      }}
      onDragEnd={() => (dragging = null)}
    >
      <div className="next-steps__line">
        <span className="next-steps__grip" aria-hidden="true" title="Drag to reorder">
          ⋮⋮
        </span>
        <input type="checkbox" className="checkbox" checked={s.done} aria-label={s.done ? 'Not done yet' : 'Done'} onChange={(e) => nextStepsActions.edit(s.id, { done: e.target.checked })} />
        <button className="link-button next-steps__text" onClick={() => setOpenDetail(!openDetail)} title="Click for detail">
          {s.text}
          {s.detail.trim() && !openDetail ? ' …' : ''}
        </button>
        <button className="icon-button" aria-label="Remove" title="Remove (Ctrl+Z brings it back)" onClick={() => nextStepsActions.remove(s.id)}>
          <Icon name="close" size={12} />
        </button>
      </div>
      {openDetail && (
        <div className="next-steps__detail">
          <input className="input" value={s.text} aria-label="Next step" onChange={(e) => e.target.value.trim() && nextStepsActions.edit(s.id, { text: e.target.value })} />
          <textarea className="input" rows={3} value={s.detail} placeholder="Detail" aria-label="Detail" onChange={(e) => nextStepsActions.edit(s.id, { detail: e.target.value })} />
          {s.by && (
            <span className="dwellings__muted">
              {s.by}, {s.at?.slice(0, 10)}
            </span>
          )}
        </div>
      )}
    </li>
  );
}

/** Earlier text of the notes box, from the version history ("Use this text" puts it back; Undo takes that back). */
function EarlierNotes(): ReactElement | null {
  const open = useStore((s) => s.openAoi);
  const [list, setList] = useState<{ version: number; when: string; notes: string }[] | null>(null);
  const versions = open?.detail?.variations.find((x) => x.id === open.variationId)?.versions.filter((x) => x.label.startsWith('Next steps')) ?? [];
  if (!open || versions.length < 2) return null;
  const load = async (): Promise<void> => {
    const out: { version: number; when: string; notes: string }[] = [];
    for (const x of [...versions].reverse().slice(1, 21)) {
      const f = await api<{ notes?: string }>(`/api/aois/${open.id}/variations/${open.variationId}/versions/${x.version}`);
      if ((f.notes ?? '').trim()) out.push({ version: x.version, when: `${x.savedBy}, ${x.savedAt.slice(0, 16).replace('T', ' ')}`, notes: f.notes ?? '' });
    }
    setList(out);
  };
  return (
    <details onToggle={(e) => (e.target as HTMLDetailsElement).open && !list && void load()}>
      <summary>Earlier notes</summary>
      {list === null && <p className="dwellings__muted">Loading…</p>}
      {list?.length === 0 && <p className="dwellings__muted">No earlier notes.</p>}
      {list?.map((x) => (
        <div key={x.version} className="next-steps__earlier">
          <p className="dwellings__muted">
            Version {x.version} · {x.when}{' '}
            <button className="link-button" onClick={() => nextStepsActions.setNotes(x.notes)}>
              Use this text
            </button>
          </p>
          <p className="next-steps__earlier-text">{x.notes.length > 300 ? `${x.notes.slice(0, 300)}…` : x.notes}</p>
        </div>
      ))}
    </details>
  );
}
