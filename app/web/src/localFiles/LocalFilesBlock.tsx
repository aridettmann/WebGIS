// "Files from this computer" under the Layers list: add a GeoPackage, GeoJSON, KML / KMZ, zipped shapefile or CSV of
// points; each file is a row with its tick, colour, count, Zoom to and Remove. A GeoPackage with several layers asks
// which to add, and each is a row. Read in the browser only; gone when the page closes.
import { useState, type ReactElement } from 'react';
import { Icon } from '../ui/icons';
import { localFileActions, useLocalFiles, type LayerChoice } from './localFiles';
import { MAX_FEATURES } from './readers';

const features = (n: number): string => `${n.toLocaleString('en-AU')} ${n === 1 ? 'feature' : 'features'}`;

/** Files with more layers than this start with none ticked, so one click does not fill the list. */
const TICKED_AT_FIRST = 8;

function ChooseLayers({ choice }: { choice: LayerChoice }): ReactElement {
  const { layers, notes } = choice.pkg;
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(layers.length > TICKED_AT_FIRST ? [] : layers.filter((l) => l.count !== 0 && (l.count ?? 0) <= MAX_FEATURES).map((l) => l.name)));
  const toggle = (name: string): void =>
    setPicked((s) => {
      const next = new Set(s);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  return (
    <div className="notice local-files__choose" role="group" aria-label={`Layers in ${choice.fileName}`}>
      <p>
        <strong>{choice.fileName}</strong> holds {layers.length} layers. Which do you want on the map?{' '}
        <button className="link-button" onClick={() => setPicked(new Set(picked.size === layers.length ? [] : layers.map((l) => l.name)))}>
          {picked.size === layers.length ? 'None' : 'All'}
        </button>
      </p>
      <div className="local-files__layers">
        {layers.map((l) => (
          <label key={l.name} className="editor__check">
            <input type="checkbox" className="checkbox" checked={picked.has(l.name)} onChange={() => toggle(l.name)} />
            <span>{l.name}</span>
            {l.count !== null && <span className="dwellings__muted">{features(l.count)}</span>}
          </label>
        ))}
      </div>
      {notes.length > 0 && <p className="field__hint">{notes.join(' ')}</p>}
      <button className="button button--small button--primary" disabled={!picked.size} onClick={() => void localFileActions.addLayers(choice.id, layers.filter((l) => picked.has(l.name)))}>
        Add {picked.size} {picked.size === 1 ? 'layer' : 'layers'}
      </button>{' '}
      <button className="button button--small" onClick={() => localFileActions.cancelChoice(choice.id)}>
        Cancel
      </button>
    </div>
  );
}

export function LocalFilesBlock(): ReactElement {
  const { files, choices, busy, error } = useLocalFiles();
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
          accept=".gpkg,.geojson,.json,.kml,.kmz,.zip,.csv,.txt"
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
      <p className="field__hint">GeoPackage, GeoJSON, KML / KMZ, a zipped shapefile or a CSV with latitude and longitude. Read in this browser only: not uploaded or saved, and gone when the page is closed.</p>
      {busy && <p className="field__hint">Reading {busy}…</p>}
      {error && (
        <p className="notice notice--warning">
          {error}{' '}
          <button className="link-button" onClick={localFileActions.clearError}>
            OK
          </button>
        </p>
      )}
      {choices.map((c) => (
        <ChooseLayers key={c.id} choice={c} />
      ))}
      {files.map((f) => (
        <div key={f.id} className="local-files__row">
          <label className="editor__check" title={f.notes.join(' ') || undefined}>
            <input type="checkbox" className="checkbox" checked={f.visible} onChange={() => localFileActions.toggle(f.id)} />
            <span className="local-files__swatch" style={{ background: f.color }} aria-hidden="true" />
            <span className="local-files__name" title={f.name}>
              {f.name}
            </span>
          </label>
          <span className="dwellings__muted">
            {features(f.count)} · {f.format}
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
