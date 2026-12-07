// AOI type pieces (owner, 7 Dec 2026): the icon on list rows and in the header, the Wind / Solar / Battery choice with
// "Hybrid with…", and the small Type control in the AOI's details. Rules: @webgis/geometry/aoiType.
import { useState, type ReactElement } from 'react';
import { AOI_KINDS, KIND_LABEL, aoiTypeLabel, readAoiType, type AoiKind, type AoiType } from '@webgis/geometry/aoiType';
import { Icon, type IconName } from '../ui/icons';
import { typeActions } from './typeActions';

const KIND_ICON: Record<AoiKind, IconName> = { wind: 'turbine', solar: 'sun', battery: 'battery' };

/** The primary's icon, with a small second icon for a hybrid (the first kind it is a hybrid with). */
export function AoiTypeIcon({ type, size = 15 }: { type: AoiType | undefined; size?: number }): ReactElement {
  const t = readAoiType(type);
  const second = t.hybridWith[0];
  return (
    <span className={`aoi-type-icon aoi-type-icon--${t.primary}`} title={aoiTypeLabel(t)} aria-label={aoiTypeLabel(t)} role="img">
      <Icon name={KIND_ICON[t.primary]} size={size} />
      {second && (
        <span className={`aoi-type-icon__second aoi-type-icon--${second}`}>
          <Icon name={KIND_ICON[second]} size={Math.round(size * 0.6)} />
        </span>
      )}
    </span>
  );
}

/** Wind / Solar / Battery as three buttons, then "Hybrid with" ticks for the other two. */
export function AoiTypeFields({ value, onChange }: { value: AoiType; onChange: (t: AoiType) => void }): ReactElement {
  const others = AOI_KINDS.filter((k) => k !== value.primary);
  return (
    <div className="aoi-type-fields">
      <div className="aoi-type-fields__kinds" role="radiogroup" aria-label="Type">
        {AOI_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={value.primary === k}
            className={`chip aoi-type-fields__kind${value.primary === k ? ' is-active' : ''}`}
            onClick={() => onChange({ primary: k, hybridWith: value.hybridWith.filter((h) => h !== k) })}
          >
            <Icon name={KIND_ICON[k]} size={14} /> {KIND_LABEL[k]}
          </button>
        ))}
      </div>
      <div className="aoi-type-fields__hybrid">
        <span className="field__hint">Hybrid with</span>
        {others.map((k) => (
          <label key={k} className="checkbox-row aoi-type-fields__check">
            <input
              type="checkbox"
              className="checkbox"
              checked={value.hybridWith.includes(k)}
              onChange={(e) => onChange({ primary: value.primary, hybridWith: AOI_KINDS.filter((x) => x !== value.primary && (x === k ? e.target.checked : value.hybridWith.includes(x))) })}
            />
            {KIND_LABEL[k]}
          </label>
        ))}
      </div>
    </div>
  );
}

/** "Type: Solar + Battery — change" beside the Owner; Change opens the choice with Save and Cancel. */
export function TypeControl({ type }: { type: AoiType | undefined }): ReactElement | null {
  const [editing, setEditing] = useState<AoiType | null>(null);
  if (type === undefined) return null; // an older server: no types yet
  const t = readAoiType(type);
  if (!editing) {
    return (
      <div className="aoi-owner aoi-type">
        <span className="field__label">Type</span>
        <AoiTypeIcon type={t} />
        <span className="aoi-type__label">{aoiTypeLabel(t)}</span>
        <button className="link-button" onClick={() => setEditing(t)} title="Wind, Solar or Battery, and hybrids; the sections shown follow the type">
          change
        </button>
      </div>
    );
  }
  return (
    <form
      className="aoi-type aoi-type--editing"
      onSubmit={(e) => {
        e.preventDefault();
        void typeActions.change(editing);
        setEditing(null);
      }}
    >
      <span className="field__label">Type</span>
      <AoiTypeFields value={editing} onChange={setEditing} />
      <div className="aoi-type__buttons">
        <button className="button button--primary" type="submit">
          Save
        </button>
        <button className="button" type="button" onClick={() => setEditing(null)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
