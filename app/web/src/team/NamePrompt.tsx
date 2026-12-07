// "What's your name?" (owner, 7 Dec 2026): a small box the first time Web GIS is opened on a computer. The name is
// kept by this computer's server (server people.ts: me.json, and the team's People folder), so saves record it and
// AOIs show it as their owner. It can be changed later under AOIs > More ("Your name").
import { useState, type ReactElement } from 'react';
import { create } from 'zustand';
import { aoiActions } from '../aoi/aoiActions';
import { useStore } from '../state/store';

/** The short notice for staff (owner, 7 Dec 2026), where people type their name. */
export const ACTIVITY_NOTICE = 'Web GIS records when it is used and how many things are saved (not what is in them), so the team owner can help.';

/** Whether to ask: the server answered, and this computer's person has not given a name yet. */
export const shouldAskName = (s: { meLoaded: boolean; me: string | null; myName: string | null }): boolean => s.meLoaded && !!s.me && !s.myName;

/** "Not now" (owner's answer, 7 Dec 2026): not asked again for 12 hours in this browser, then the next time it opens. */
export const NOT_NOW_KEY = 'webgis.namePrompt.notNow.v1';
export const NOT_NOW_MS = 12 * 60 * 60 * 1000;

type Store = Pick<Storage, 'getItem' | 'setItem'> | null;
const browserStorage = (): Store => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** Whether "Not now" was chosen less than 12 hours ago. */
export function notNowActive(now = Date.now(), store: Store = browserStorage()): boolean {
  try {
    const at = Number(store?.getItem(NOT_NOW_KEY));
    return Number.isFinite(at) && at > 0 && now - at >= 0 && now - at < NOT_NOW_MS;
  } catch {
    return false;
  }
}

export function rememberNotNow(now = Date.now(), store: Store = browserStorage()): void {
  try {
    store?.setItem(NOT_NOW_KEY, String(now));
  } catch {
    // storage blocked: closed for this page only
  }
}

/** Closed with "Not now" while this page is open (storage may be blocked). */
const useDismissed = create<{ closed: boolean }>(() => ({ closed: notNowActive() }));

export function NamePrompt(): ReactElement | null {
  const ask = useStore(shouldAskName);
  const closed = useDismissed((d) => d.closed);
  if (!ask || closed) return null;
  const notNow = (): void => {
    rememberNotNow();
    useDismissed.setState({ closed: true });
  };
  return (
    <div className="modal-backdrop name-prompt__backdrop">
      <div className="modal card name-prompt" role="dialog" aria-labelledby="name-prompt-title">
        <h2 id="name-prompt-title" className="dialog__title">
          What's your name?
        </h2>
        <p className="modal__text">So the team can see whose AOIs are whose. You only need to do this once on this computer.</p>
        <NameForm saveLabel="Save" autoFocus onCancel={notNow} cancelLabel="Not now" />
        <p className="field__hint name-prompt__notice">{ACTIVITY_NOTICE}</p>
      </div>
    </div>
  );
}

/** One text field and Save; used by the first-time box and by "Your name" under AOIs > More. */
export function NameForm({ saveLabel, autoFocus, initial = '', onDone, onCancel, cancelLabel }: { saveLabel: string; autoFocus?: boolean; initial?: string; onDone?: () => void; onCancel?: () => void; cancelLabel?: string }): ReactElement {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async (): Promise<void> => {
    setBusy(true);
    setMessage(null);
    try {
      const warning = await aoiActions.saveMyName(text);
      if (warning) setMessage({ ok: true, text: warning });
      onDone?.();
    } catch (error) {
      setMessage({ ok: false, text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="name-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <input className="input name-form__input" value={text} maxLength={80} autoFocus={autoFocus} aria-label="Your name" placeholder="First and last name" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      <button className="button button--primary" type="submit" disabled={!text.trim() || busy}>
        {busy ? 'Saving…' : saveLabel}
      </button>
      {onCancel && (
        <button className="button" type="button" onClick={onCancel}>
          {cancelLabel ?? 'Cancel'}
        </button>
      )}
      {message && <p className={message.ok ? 'field__hint' : 'notice notice--warning'} role="status">{message.text}</p>}
    </form>
  );
}
