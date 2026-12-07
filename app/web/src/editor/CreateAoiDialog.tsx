// Create AOI: a name and a start method ("Select properties" or "Draw an area"; parcels come later).
import { useEffect, useState, type ReactElement } from 'react';
import { useStore } from '../state/store';
import { editorActions } from './editorActions';
import { DEFAULT_AOI_TYPE, type AoiType } from '@webgis/geometry/aoiType';
import { AoiTypeFields } from '../aoi/AoiTypeUi';

const METHODS = [
  { id: 'properties', label: 'Select properties', hint: 'Click whole properties on the map.', ready: true },
  { id: 'parcels', label: 'Select parcels', hint: 'Coming later.', ready: false },
  { id: 'draw', label: 'Draw an area', hint: 'Click corners on the map to draw the land.', ready: true },
] as const;

type Method = 'properties' | 'draw';

/** "AOI <next number>" from the AOIs that have a number. */
function suggestedName(numbers: number[]): string {
  return `AOI ${numbers.length ? Math.max(...numbers) + 1 : 1}`;
}

export function CreateAoiDialog(): ReactElement | null {
  const open = useStore((s) => s.createOpen);
  const [name, setName] = useState('');
  const [method, setMethod] = useState<Method>('properties');
  const [aoiType, setAoiType] = useState<AoiType>(DEFAULT_AOI_TYPE);

  useEffect(() => {
    if (open) {
      setName(suggestedName((useStore.getState().aois ?? []).flatMap((a) => (a.number == null ? [] : [a.number]))));
      setMethod('properties');
      setAoiType(DEFAULT_AOI_TYPE);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') editorActions.closeCreate();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  const ok = name.trim().length > 0;
  return (
    <div className="modal-backdrop" onPointerDown={editorActions.closeCreate}>
      <form
        className="modal card"
        role="dialog"
        aria-labelledby="create-title"
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) editorActions.startCreate(name, method, aoiType);
        }}
      >
        <h2 id="create-title" className="dialog__title">
          Create AOI
        </h2>
        <label className="field modal__field">
          <span className="field__label">Name</span>
          <input className="input" value={name} autoFocus maxLength={120} onChange={(e) => setName(e.target.value)} />
        </label>
        {/* Wind, Solar or Battery (owner, 7 Dec 2026): decides which sections the AOI shows; can be changed later. */}
        <div className="field modal__field">
          <span className="field__label">Type</span>
          <AoiTypeFields value={aoiType} onChange={setAoiType} />
        </div>
        <fieldset className="methods">
          <legend className="field__label">Start by</legend>
          {METHODS.map((m) => (
            <label key={m.id} className={`method${m.ready ? '' : ' is-disabled'}`}>
              <input
                type="radio"
                name="method"
                checked={method === m.id}
                disabled={!m.ready}
                onChange={() => m.ready && setMethod(m.id as Method)}
              />
              <span>
                <span className="method__label">{m.label}</span>
                <span className="method__hint">{m.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <footer className="dialog__footer">
          <span className="spacer" />
          <button type="button" className="button" onClick={editorActions.closeCreate}>
            Cancel
          </button>
          <button type="submit" className="button button--primary" disabled={!ok}>
            {method === 'draw' ? 'Start drawing' : 'Start selecting'}
          </button>
        </footer>
      </form>
    </div>
  );
}
