// Finish: create the AOI, or save the edited layout as a new variation or as a new version of the
// current one. Any save error (a 409 conflict included) is shown here and the draft is kept.
import { useEffect, useState, type ReactElement } from 'react';
import { formatHa, propertyText } from '../aoi/AoiRow';
import { useStore } from '../state/store';
import { suggestVariationName } from './draft';
import { editorActions } from './editorActions';
import type { EditorState } from './editorState';

type Choice = 'variation' | 'replace';

export function FinishDialog({ editor }: { editor: EditorState }): ReactElement {
  const detail = useStore((s) => s.openAoi?.detail ?? null);
  const creating = editor.draft.mode === 'create';
  const base = editor.base;
  const [choice, setChoice] = useState<Choice>('variation');
  const [name, setName] = useState(() =>
    creating
      ? editor.draft.name
      : suggestVariationName(base?.variationName ?? editor.draft.name, detail?.variations.map((v) => v.name) ?? []),
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !editor.saving) editorActions.closeDialog();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editor.saving]);

  const d = editor.derived;
  const needsName = creating || choice === 'variation';
  const ok = !editor.saving && (!needsName || name.trim().length > 0);
  const nextVersion = (base?.version.version ?? 0) + 1;
  const before = editor.startDerived?.areaHa ?? base?.version.derived?.areaHa ?? null;

  const submit = (): void => {
    if (!ok) return;
    if (creating) void editorActions.saveCreate(name);
    else if (choice === 'variation') void editorActions.saveVariation(name);
    else void editorActions.saveReplace();
  };

  return (
    <div className="modal-backdrop" onPointerDown={() => !editor.saving && editorActions.closeDialog()}>
      <form
        className="modal card finish"
        role="dialog"
        aria-labelledby="finish-title"
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <h2 id="finish-title" className="dialog__title">
          {creating ? 'Create this AOI' : 'Save layout changes'}
        </h2>
        <p className="modal__text">
          {d ? `${propertyText(d.propertyCount, d.hasOtherLand)} · ` : ''}
          {creating ? formatHa(d?.areaHa) : `Area ${formatHa(before) || '–'} → ${formatHa(d?.areaHa) || '–'}`}
          <br />
          Preliminary layout. The saved area is recalculated when it is saved.
        </p>

        {creating ? (
          <label className="field modal__field">
            <span className="field__label">Name</span>
            <input
              className="input"
              value={name}
              autoFocus
              maxLength={120}
              onChange={(e) => {
                setName(e.target.value);
                editorActions.setName(e.target.value); // the panel shows the same name after "Keep editing"
              }}
            />
          </label>
        ) : (
          <fieldset className="methods">
            <label className="method">
              <input type="radio" name="finish" checked={choice === 'variation'} onChange={() => setChoice('variation')} />
              <span>
                <span className="method__label">Save as new variation</span>
                <span className="method__hint">“{base?.variationName}” stays as it is.</span>
              </span>
            </label>
            {choice === 'variation' && (
              <input
                className="input finish__name"
                aria-label="Name of the new variation"
                value={name}
                autoFocus
                maxLength={120}
                onChange={(e) => setName(e.target.value)}
              />
            )}
            <label className="method">
              <input type="radio" name="finish" checked={choice === 'replace'} onChange={() => setChoice('replace')} />
              <span>
                <span className="method__label">Replace current</span>
                <span className="method__hint">
                  Saves this layout as version {nextVersion} of “{base?.variationName}”. Earlier versions stay in its history.
                </span>
              </span>
            </label>
          </fieldset>
        )}

        {editor.saveError && (
          <p className="finish__error" role="alert">
            {editor.saveError}
          </p>
        )}

        <footer className="dialog__footer">
          <span className="spacer" />
          <button type="button" className="button" onClick={editorActions.closeDialog} disabled={editor.saving}>
            Keep editing
          </button>
          <button type="submit" className="button button--primary" disabled={!ok}>
            {editor.saving ? 'Saving…' : creating ? 'Create AOI' : 'Save'}
          </button>
        </footer>
      </form>
    </div>
  );
}
