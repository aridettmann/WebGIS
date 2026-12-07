// A small round "profile picture" with the person's initials in the top-right corner (owner, 7 Dec 2026): click it to
// see who this computer is signed in as and change the name. Uses the same name form as the first-time box.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useStore } from '../state/store';
import { ACTIVITY_NOTICE, NameForm } from './NamePrompt';
import { openTeamActivity } from './TeamActivity';

/** Up to two initials from a name ("Ari Dettmann" -> "AD") or a login ("jane.citizen_abc" -> "JC"); "?" when none. */
export function initials(name: string | null, login: string | null): string {
  const source = (name && name.trim()) || (login ?? '').replace(/_[^_]*$/, '').replace(/[._-]+/g, ' ');
  const words = source.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = words[0] ?? '';
  const last = words[words.length - 1] ?? '';
  const letters = words.length === 1 ? first.slice(0, 2) : (first[0] ?? '') + (last[0] ?? '');
  return letters.toUpperCase() || '?';
}

export function ProfileButton(): ReactElement | null {
  const me = useStore((s) => s.me);
  const myName = useStore((s) => s.myName);
  const teamActivity = useStore((s) => s.teamActivity);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!me) return null;
  const label = myName ? `${myName} — change your name` : 'Add your name';
  return (
    <div className="profile" ref={box}>
      <button className="profile__avatar" type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen((o) => !o)}>
        {initials(myName, me)}
      </button>
      {open && (
        <div className="card profile__card" role="dialog" aria-label="Your profile">
          <p className="profile__name">{myName ?? 'No name yet'}</p>
          <p className="field__hint">Signed in on this computer as {me}</p>
          <NameForm key={myName ?? ''} saveLabel="Save" initial={myName ?? ''} autoFocus onDone={() => setOpen(false)} />
          <p className="field__hint profile__notice">{ACTIVITY_NOTICE}</p>
          {/* The owner's computer only (server activity.ts). */}
          {teamActivity && (
            <button
              className="button profile__activity"
              type="button"
              onClick={() => {
                setOpen(false);
                openTeamActivity();
              }}
            >
              Team activity
            </button>
          )}
        </div>
      )}
    </div>
  );
}
