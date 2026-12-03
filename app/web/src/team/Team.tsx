// "Copy link to this AOI", the "Suggest a change" box, and on the All AOIs tab under More: the review list of
// suggestions (the owner ticks them off) and "Back up now". All saved in the shared folder (server: teamRoutes.ts).
import { useEffect, useState, type ReactElement } from 'react';
import { create } from 'zustand';
import { api, errorText } from '../api';
import { aoiActions } from '../aoi/aoiActions';
import { dwellingActions } from '../dwellings/dwellingActions';
import type { AoiSection } from '../dwellings/dwellingState';
import { focusOf, useStore } from '../state/store';
import { currentState, stateHash } from '../state/states';
import { Icon } from '../ui/icons';

// ---- links ---------------------------------------------------------------------------------------
/** "#aoi=<id>&v=<variation>&s=<section>": the same AOI and section on any computer using the same shared folder. */
export function aoiLink(aoiId: string, variationId: string | null, section: string | null): string {
  const p = new URLSearchParams({ aoi: aoiId });
  if (variationId) p.set('v', variationId);
  if (section) p.set('s', section);
  return `${window.location.origin}${window.location.pathname}#${p.toString()}`;
}

/** Opens the AOI (and section) a link points to; a note when the link was for another variation. */
export const useLinkNote = create<{ note: string | null }>(() => ({ note: null }));

export async function openFromLink(hash = window.location.hash): Promise<void> {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const id = p.get('aoi');
  if (!id || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(id)) return;
  await aoiActions.open(id);
  const open = useStore.getState().openAoi;
  if (!open || open.id !== id) return;
  const s = p.get('s');
  if (s) dwellingActions.showSection(s as AoiSection);
  const v = p.get('v');
  if (v && open.variationId && v !== open.variationId) {
    const name = open.detail?.variations.find((x) => x.id === v)?.name;
    useLinkNote.setState({ note: `The link was made for the variation ${name ? `"${name}"` : 'that no longer exists'}; the AOI's active variation is shown.` });
  }
  // The link has done its work; the address bar keeps the state, so a reload stays in Victoria.
  history.replaceState(null, '', window.location.pathname + window.location.search + stateHash(currentState().id));
}

/** Copies the link to the open AOI (and its section in front); the words to show briefly, or null. */
export async function copyAoiLink(): Promise<string | null> {
  const open = useStore.getState().openAoi;
  if (!open) return null;
  const url = aoiLink(open.id, open.variationId, focusOf(open));
  try {
    await navigator.clipboard.writeText(url);
    return 'Link copied.';
  } catch {
    window.prompt('Copy this link:', url);
    return null;
  }
}

export function CopyAoiLink(): ReactElement | null {
  const open = useStore((s) => s.openAoi);
  const [done, setDone] = useState<string | null>(null);
  if (!open) return null;
  const copy = async (): Promise<void> => {
    const url = aoiLink(open.id, open.variationId, focusOf(open));
    try {
      await navigator.clipboard.writeText(url);
      setDone('Link copied.');
    } catch {
      window.prompt('Copy this link:', url);
      setDone(null);
    }
    setTimeout(() => setDone(null), 3000);
  };
  return (
    <>
      <button className="link-button" onClick={() => void copy()} title="A link that opens this AOI and section on any computer running the app with the same shared folder">
        Copy link to this AOI
      </button>
      {done && <span className="field__hint"> {done}</span>}
    </>
  );
}

// ---- suggest a change ------------------------------------------------------------------------------
export function SuggestBox(): ReactElement {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [state, setState] = useState<string | null>(null);
  const send = async (): Promise<void> => {
    const s = useStore.getState();
    const o = s.openAoi;
    try {
      await api('/api/suggestions', {
        method: 'POST',
        body: {
          text,
          aoiId: o?.id ?? null,
          aoiName: s.aois?.find((a) => a.id === o?.id)?.name ?? null,
          variationId: o?.variationId ?? null,
          section: focusOf(o) ?? null,
          camera: s.view.camera ?? null,
          link: o ? aoiLink(o.id, o.variationId, focusOf(o)) : window.location.origin,
        },
      });
      setText('');
      setState('Thank you: saved to the review list.');
      setTimeout(() => {
        setState(null);
        setOpen(false);
      }, 2500);
    } catch (error) {
      setState(errorText(error));
    }
  };
  if (!open) {
    return (
      <button className="suggest__open" onClick={() => setOpen(true)} title="Tell the team what should change in the app; it goes to a review list">
        <Icon name="pencil" size={16} />
        Suggest a change
      </button>
    );
  }
  return (
    <div className="suggest card" role="dialog" aria-label="Suggest a change">
      <textarea className="input" rows={4} autoFocus value={text} maxLength={4000} placeholder="What should change? (the AOI, section and map position are saved with it)" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      <div className="suggest__actions">
        <button className="button button--primary" disabled={!text.trim()} onClick={() => void send()}>
          Send
        </button>
        <button className="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {state && <p className="field__hint">{state}</p>}
    </div>
  );
}

// ---- All AOIs: More ----------------------------------------------------------------------------------
interface Suggestion {
  id: string;
  text: string;
  by: string;
  at: string;
  aoiId: string | null;
  aoiName: string | null;
  section: string | null;
  link: string | null;
  reviewed: { by: string; at: string } | null;
}

export function TeamMore(): ReactElement {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Suggestion[] | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [backup, setBackup] = useState<{ busy: boolean; text: string | null }>({ busy: false, text: null });
  const load = async (): Promise<void> => {
    try {
      setList((await api<{ suggestions: Suggestion[] }>('/api/suggestions')).suggestions);
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => {
    if (open) void load();
  }, [open]);
  const tick = async (s: Suggestion, reviewed: boolean): Promise<void> => {
    try {
      await api(`/api/suggestions/${s.id}/reviewed`, { method: 'POST', body: { reviewed } });
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const backUp = async (): Promise<void> => {
    setBackup({ busy: true, text: null });
    try {
      const r = await api<{ folder: string; files: number; bytes: number; seconds: number }>('/api/backup', { method: 'POST' });
      setBackup({ busy: false, text: `Backed up ${r.files.toLocaleString('en-AU')} files (${(r.bytes / 1e6).toFixed(1)} MB) to ${r.folder}` });
    } catch (e) {
      setBackup({ busy: false, text: `The backup failed: ${errorText(e)}` });
    }
  };
  const openCount = list?.filter((s) => !s.reviewed).length ?? 0;
  const shown = (list ?? []).filter((s) => showDone || !s.reviewed);
  return (
    <section className="team-more">
      <button className="link-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Less' : 'More'}
      </button>
      {open && (
        <div className="team-more__body">
          <h3 className="local-files__heading">Suggested changes{list ? ` (${openCount} to review)` : ''}</h3>
          {error && <p className="notice notice--warning">{error}</p>}
          {list && shown.length === 0 && <p className="field__hint">{showDone ? 'No suggestions yet.' : 'Nothing to review.'}</p>}
          <ul className="team-more__list">
            {shown.map((s) => (
              <li key={s.id} className={s.reviewed ? 'is-done' : ''}>
                <label className="editor__check">
                  <input type="checkbox" className="checkbox" checked={!!s.reviewed} onChange={(e) => void tick(s, e.target.checked)} aria-label="Reviewed" />
                  <span>{s.text}</span>
                </label>
                <span className="field__hint">
                  {s.by}, {new Date(s.at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                  {s.aoiName ? ` · ${s.aoiName}` : ''}
                  {s.section ? ` · ${s.section}` : ''}
                  {s.aoiId && (
                    <>
                      {' '}
                      ·{' '}
                      <button className="link-button" onClick={() => void openFromLink(new URL(s.link ?? `#aoi=${s.aoiId}`, window.location.href).hash)}>
                        open
                      </button>
                    </>
                  )}
                  {s.reviewed ? ` · reviewed by ${s.reviewed.by}` : ''}
                </span>
              </li>
            ))}
          </ul>
          <label className="editor__check">
            <input type="checkbox" className="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show reviewed ones too
          </label>
          <h3 className="local-files__heading">Backup</h3>
          <button className="button" onClick={() => void backUp()} disabled={backup.busy} title="Copies the whole shared folder (AOIs, titles, research, slides…) to a new dated folder; nothing is overwritten">
            {backup.busy ? 'Backing up…' : 'Back up now'}
          </button>
          {backup.text && <p className="field__hint">{backup.text}</p>}
        </div>
      )}
    </section>
  );
}
