// Saved views (spec 01): name and save the layer choices on the map now (ticks, transparency, colours, hidden
// categories, list order, background, and the map position if asked); anyone on the team can show one again.
// Shared through the team folder (server: /api/views). Showing a view replaces the current layer choices.
import { useEffect, useState, type ReactElement } from 'react';
import { create } from 'zustand';
import { api, errorText } from '../api';
import { currentState, isVictoria, withState } from '../state/states';
import { actions, useStore } from '../state/store';
import type { ViewState } from '../state/view';
import { Icon } from '../ui/icons';

interface ViewRow {
  id: string;
  name: string;
  savedBy: string;
  savedAt: string;
  hasCamera: boolean;
}

const useSavedViews = create<{ rows: ViewRow[] | null; error: string | null; note: string | null }>(() => ({ rows: null, error: null, note: null }));

async function load(): Promise<void> {
  try {
    useSavedViews.setState({ rows: (await api<{ views: ViewRow[] }>(withState('/api/views'))).views, error: null });
  } catch (error) {
    useSavedViews.setState({ error: errorText(error) });
  }
}

export function SavedViews(): ReactElement {
  const { rows, error, note } = useSavedViews();
  const [name, setName] = useState('');
  const [withCamera, setWithCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void load();
  }, []);

  const save = async (): Promise<void> => {
    const { view } = useStore.getState();
    const body: ViewState = { ...view };
    if (!withCamera) delete body.camera;
    setBusy(true);
    try {
      const saved = await api<ViewRow>('/api/views', { method: 'POST', body: { name, view: body, ...(isVictoria() ? {} : { state: currentState().id }) } });
      setName('');
      useSavedViews.setState({ note: `Saved "${saved.name}".` });
      await load();
    } catch (e) {
      useSavedViews.setState({ error: errorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const show = async (row: ViewRow): Promise<void> => {
    try {
      const saved = await api<{ name: string; view: ViewState }>(`/api/views/${row.id}`);
      actions.applySavedView(saved.view);
      useSavedViews.setState({ note: `Showing "${saved.name}".`, error: null });
    } catch (e) {
      useSavedViews.setState({ error: errorText(e) });
    }
  };

  const remove = async (row: ViewRow): Promise<void> => {
    if (!window.confirm(`Delete the saved view "${row.name}" for everyone? (A copy is kept in the team folder's views/deleted.)`)) return;
    try {
      await api(`/api/views/${row.id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      useSavedViews.setState({ error: errorText(e) });
    }
  };

  return (
    <section className="saved-views" aria-label="Saved views">
      {/* Folded by default (owner, 22 Nov 2026): the heading is the drop-down. */}
      <details className="fold-block">
      <summary className="local-files__heading">Saved views{rows && rows.length > 0 ? ` (${rows.length})` : ''}</summary>
      {rows && rows.length === 0 && <p className="field__hint">No saved views yet.</p>}
      {rows?.map((r) => (
        <div key={r.id} className="saved-views__row">
          <button className="link-button" onClick={() => void show(r)} title={`Saved by ${r.savedBy}, ${new Date(r.savedAt).toLocaleDateString('en-AU')}${r.hasCamera ? '; moves the map too' : ''}`}>
            {r.name}
          </button>
          {r.hasCamera && <span className="dwellings__muted"> · with map position</span>}
          <button className="icon-button" aria-label={`Delete ${r.name}`} title="Delete this saved view" onClick={() => void remove(r)}>
            <Icon name="bin" size={14} />
          </button>
        </div>
      ))}
      <form
        className="saved-views__save"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void save();
        }}
      >
        <input className="input" placeholder="Name this view…" aria-label="Name for the view" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <button className="button button--small" type="submit" disabled={!name.trim() || busy}>
          Save view
        </button>
        <label className="editor__check">
          <input type="checkbox" className="checkbox" checked={withCamera} onChange={(e) => setWithCamera(e.target.checked)} /> Include the map position
        </label>
      </form>
      {note && <p className="field__hint">{note}</p>}
      {error && <p className="notice notice--warning">{error}</p>}
      </details>
    </section>
  );
}
