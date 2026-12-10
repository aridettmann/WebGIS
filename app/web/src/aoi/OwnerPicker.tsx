// The AOI's "Owner" (owner, 7 Dec 2026): a small dropdown in the AOI's header (10 Dec 2026). Anyone can hand the AOI to someone
// else: the people who have given their name, every owner on the AOIs, or "Someone else…" typed in. Saved at once,
// recorded with who and when, and taken back with the AOI's Undo (aoi/ownerActions.ts).
import { useState, type ReactElement } from 'react';
import { useStore } from '../state/store';
import { ownerChoices, ownerFromTyped, NO_OWNER } from './aoiOwners';
import { ownerActions } from './ownerActions';
import type { AoiOwner } from './types';

const SOMEONE_ELSE = '__someone-else__';
const NONE = '__none__';

export function OwnerPicker({ owner }: { owner: AoiOwner | undefined }): ReactElement | null {
  const people = useStore((s) => s.people);
  const aois = useStore((s) => s.aois);
  const all = useStore((s) => s.allAois);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  if (owner === undefined) return null; // an older server: no owners yet
  const choices = ownerChoices(people, [...(aois ?? []), ...(all ?? [])], owner);
  const current = owner.name ? choices.findIndex((c) => c.name.toLowerCase() === owner.name!.toLowerCase()) : -1;
  const pick = (value: string): void => {
    if (value === SOMEONE_ELSE) {
      setText('');
      setTyping(true);
      return;
    }
    const c = choices[Number(value)];
    if (c && c.name !== owner.name) void ownerActions.change(c);
  };
  return (
    <div className="aoi-owner">
      <label className="aoi-owner__label">
        <span className="field__label">Owner</span>
        {!typing && (
          <select className="input aoi-owner__select" value={current >= 0 ? String(current) : NONE} onChange={(e) => pick(e.target.value)} title="Who looks after this AOI; anyone can hand it to someone else">
            {current < 0 && (
              <option value={NONE} disabled>
                {NO_OWNER}
              </option>
            )}
            {choices.map((c, i) => (
              <option key={`${c.name}|${c.login ?? ''}`} value={String(i)}>
                {c.name}
              </option>
            ))}
            <option value={SOMEONE_ELSE}>Someone else…</option>
          </select>
        )}
      </label>
      {typing && (
        <form
          className="aoi-owner__form"
          onSubmit={(e) => {
            e.preventDefault();
            const to = ownerFromTyped(text, choices);
            if (to) void ownerActions.change(to);
            setTyping(false);
          }}
        >
          <input className="input aoi-owner__input" autoFocus value={text} maxLength={80} placeholder="Their name" aria-label="Owner's name" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => (e.stopPropagation(), e.key === 'Escape' && setTyping(false))} />
          <button className="button button--primary" type="submit" disabled={!text.trim()}>
            Save
          </button>
          <button className="button" type="button" onClick={() => setTyping(false)}>
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}
