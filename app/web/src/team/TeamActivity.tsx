// "Team activity" (owner, 7 Dec 2026): who has installed Web GIS, how long they used it, and what kind of use it was.
// Only on the owner's computer (server activity.ts: the config setting, the owner's login and the private key);
// opened from the initials menu (ProfileButton.tsx). Plain words for a non-technical reader.
import { useEffect, useState, type ReactElement } from 'react';
import { create } from 'zustand';
import { api, errorText } from '../api';
import { useStore } from '../state/store';
import { THINGS, ago, dayName, duration, statusTone, thingsLine, when, type PersonRow, type TeamActivityAnswer } from './activityView';

export const useTeamActivity = create<{ open: boolean }>(() => ({ open: false }));
export const openTeamActivity = (): void => useTeamActivity.setState({ open: true });

export function TeamActivity(): ReactElement | null {
  const allowed = useStore((s) => s.teamActivity);
  const open = useTeamActivity((s) => s.open);
  const [data, setData] = useState<TeamActivityAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  const load = async (): Promise<void> => {
    setError(null);
    try {
      setData(await api<TeamActivityAnswer>('/api/team-activity'));
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => {
    if (open && allowed) void load();
  }, [open, allowed]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') useTeamActivity.setState({ open: false });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open || !allowed) return null;
  const close = (): void => useTeamActivity.setState({ open: false });
  const person = data?.people.find((p) => p.login === picked) ?? null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="card team-activity" role="dialog" aria-labelledby="team-activity-title">
        <div className="team-activity__head">
          <h2 id="team-activity-title" className="dialog__title">
            {person ? (
              <>
                <button className="link-button" onClick={() => setPicked(null)}>
                  Team activity
                </button>{' '}
                › {person.name}
              </>
            ) : (
              'Team activity'
            )}
          </h2>
          <span className="team-activity__actions">
            <button className="button" onClick={() => void load()}>
              Refresh
            </button>
            <button className="button" onClick={close}>
              Close
            </button>
          </span>
        </div>
        <p className="field__hint">Only you can see this. It shows when people used Web GIS and how many things they saved (counts only). It updates every few minutes while people use it.</p>
        {error && <p className="notice notice--warning">{error}</p>}
        {!data && !error && <p className="field__hint">Loading…</p>}
        {data && !person && <PeopleTable data={data} onPick={setPicked} />}
        {person && <PersonDetail person={person} />}
      </div>
    </div>
  );
}

function PeopleTable({ data, onPick }: { data: TeamActivityAnswer; onPick: (login: string) => void }): ReactElement {
  if (data.people.length === 0) return <p className="field__hint">Nobody yet. People show here once they start installing or open Web GIS.</p>;
  return (
    <>
      <div className="team-activity__scroll">
        <table className="team-activity__table">
          <thead>
            <tr>
              <th>Person</th>
              <th>Status</th>
              <th>Last active</th>
              <th>Last time they</th>
              <th title="AOIs this person made in the last 30 days (all time in brackets)">New AOIs</th>
              <th>Active, last 7 days</th>
              <th>Active, last 30 days</th>
              <th>Saved in the last 30 days</th>
              <th>Computer</th>
              <th>Version</th>
              <th>Installed</th>
            </tr>
          </thead>
          <tbody>
            {data.people.map((p) => (
              <tr key={p.login} onClick={() => onPick(p.login)} className="team-activity__row" title="Click to see each day">
                <td>
                  <button className="link-button" onClick={() => onPick(p.login)}>
                    {p.name}
                  </button>
                  <div className="field__hint">{p.login}</div>
                </td>
                <td>
                  <span className={`team-activity__status team-activity__status--${statusTone(p.status)}`}>{p.status}</span>
                </td>
                <td>{ago(p.lastSeenAt)}</td>
                <td>{p.lastLabel ?? '—'}</td>
                <td className="team-activity__num">
                  <strong>{p.newAois30}</strong>
                  {p.newAoisTotal !== p.newAois30 && <span className="field__hint"> ({p.newAoisTotal})</span>}
                </td>
                <td className="team-activity__num">{duration(p.active7)}</td>
                <td className="team-activity__num">{duration(p.active30)}</td>
                <td>{thingsLine(p.last30)}</td>
                <td>{p.computer ?? '—'}</td>
                <td>{p.appVersion ?? '—'}</td>
                <td>{p.installFinishedAt ? when(p.installFinishedAt) : p.installStartedAt ? `Started ${when(p.installStartedAt)}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.unreadable > 0 && (
        <p className="field__hint">
          {data.unreadable} file{data.unreadable === 1 ? '' : 's'} in the Activity folder could not be opened (still syncing, or made with another key).
        </p>
      )}
    </>
  );
}

function PersonDetail({ person }: { person: PersonRow }): ReactElement {
  const days = person.days.filter((d) => d.label);
  return (
    <div className="team-activity__person">
      <p>
        <span className={`team-activity__status team-activity__status--${statusTone(person.status)}`}>{person.status}</span>{' '}
        <span className="field__hint">
          {person.login} · {person.computer ?? 'computer not known'} · version {person.appVersion ?? 'not known'}
        </span>
      </p>
      <ul className="team-activity__facts">
        <li>Install started: {when(person.installStartedAt)}</li>
        <li>Install finished: {when(person.installFinishedAt)}</li>
        <li>First opened: {when(person.firstOpenedAt)}</li>
        <li>Last active: {when(person.lastSeenAt)}</li>
      </ul>

      <h3 className="local-files__heading">AOIs they made ({person.aois.length})</h3>
      {person.aois.length === 0 ? (
        <p className="field__hint">None yet.</p>
      ) : (
        <ul className="team-activity__aois">
          {person.aois.map((a) => (
            <li key={a.id}>
              <a href={`#aoi=${encodeURIComponent(a.id)}`} onClick={() => useTeamActivity.setState({ open: false })}>{a.name}</a> <span className="field__hint">{when(a.createdAt)}{a.abandoned ? ' · abandoned' : ''}{a.state !== 'vic' ? ` · ${a.state.toUpperCase()}` : ''}</span>
            </li>
          ))}
        </ul>
      )}

      <h3 className="local-files__heading">Each day (last 90 days)</h3>
      {days.length === 0 ? (
        <p className="field__hint">No days with any use yet.</p>
      ) : (
        <div className="team-activity__scroll">
          <table className="team-activity__table">
            <thead>
              <tr>
                <th>Day</th>
                <th>What kind of use</th>
                <th>Active</th>
                <th>New AOIs</th>
                {THINGS.map((t) => (
                  <th key={t.key}>{t.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.date}>
                  <td>{dayName(d.date)}</td>
                  <td>{d.label}</td>
                  <td className="team-activity__num">{duration(d.activeSeconds)}</td>
                  <td className="team-activity__num">{Math.max(d.newAois, d.aoisCreated) || ''}</td>
                  {THINGS.map((t) => (
                    <td key={t.key} className="team-activity__num">
                      {d[t.key] || ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
