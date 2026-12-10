// "Files from this computer" under the Layers list: add a GeoJSON, KML / KMZ, zipped shapefile or CSV of points; each
// file is a row with its tick, colour, count, Zoom to and Remove. Read in the browser only; gone when the page closes.
import type { ReactElement } from 'react';
import { Icon } from '../ui/icons';
import { localFileActions, useLocalFiles } from './localFiles';

export function LocalFilesBlock(): ReactElement {
  const { files, busy, error } = useLocalFiles();
  return (
    <section className="local-files" aria-label="Files from this computer">
      {/* Folded by default (owner, 22 Nov 2026): the heading is the drop-down. */}
      <details className="fold-block">
      <summary className="local-files__heading">Files from this computer{files.length > 0 ? ` (${files.length})` : ''}</summary>
      <label className="button button--small file-button">
        Add a local file…
        <input
          type="file"
          className="visually-hidden"
          accept=".geojson,.json,.kml,.kmz,.zip,.csv,.txt"
          multiple
          onChange={(e) => {
            const list = [...(e.target.files ?? [])];
            e.target.value = '';
            void (async () => {
              for (const f of list) await localFileActions.add(f);
            })();
          }}
        />
      </label>
      <p className="field__hint">GeoJSON, KML / KMZ, a zipped shapefile or a CSV with latitude and longitude. Read in this browser only: not uploaded or saved, and gone when the page is closed.</p>
      {busy && <p className="field__hint">Reading {busy}…</p>}
      {error && (
        <p className="notice notice--warning">
          {error}{' '}
          <button className="link-button" onClick={localFileActions.clearError}>
            OK
          </button>
        </p>
      )}
      {files.map((f) => (
        <div key={f.id} className="local-files__row">
          <label className="editor__check" title={f.notes.join(' ') || undefined}>
            <input type="checkbox" className="checkbox" checked={f.visible} onChange={() => localFileActions.toggle(f.id)} />
            <span className="local-files__swatch" style={{ background: f.color }} aria-hidden="true" />
            <span className="local-files__name">{f.name}</span>
          </label>
          <span className="dwellings__muted">
            {f.count.toLocaleString('en-AU')} {f.count === 1 ? 'feature' : 'features'} · {f.format}
          </span>
          <button className="link-button" onClick={() => localFileActions.zoomTo(f.id)} disabled={!f.box}>
            Zoom to
          </button>
          <button className="icon-button" aria-label={`Remove ${f.name}`} title="Remove from the map" onClick={() => localFileActions.remove(f.id)}>
            <Icon name="bin" size={14} />
          </button>
          {f.notes.length > 0 && <p className="field__hint local-files__notes">{f.notes.join(' ')}</p>}
        </div>
      ))}
      </details>
    </section>
  );
}
