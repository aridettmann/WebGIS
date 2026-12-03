// A small yes/no question in the middle of the screen. Esc or Cancel closes it.
import { useEffect, type ReactElement } from 'react';

interface Props {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel }: Props): ReactElement {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="modal-backdrop" onPointerDown={onCancel}>
      <div className="modal card" role="alertdialog" aria-labelledby="confirm-title" onPointerDown={(e) => e.stopPropagation()}>
        <h2 id="confirm-title" className="dialog__title">
          {title}
        </h2>
        <p className="modal__text">{message}</p>
        <footer className="dialog__footer">
          <span className="spacer" />
          <button className="button" onClick={onCancel} autoFocus>
            Cancel
          </button>
          <button className="button button--danger" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </footer>
      </div>
    </div>
  );
}
