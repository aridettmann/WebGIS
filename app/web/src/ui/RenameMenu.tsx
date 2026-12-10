// "I could right click the names and then click rename" (owner, 10 Dec 2026): a small menu with Rename on an AOI,
// variation or turbine layout name, with the look of the Layers list's right-click menu; and the box a name turns into.
// The browser's own menu is held back on those names only. From the keyboard: the Menu key or Shift+F10.
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react';
import { createPortal } from 'react-dom';

export const MAX_NAME = 120;

/** What a typed name means: refused when empty, nothing to do when unchanged, else the tidied name. */
export function typedName(text: string, before: string): { kind: 'empty' } | { kind: 'same' } | { kind: 'new'; name: string } {
  const name = text.trim();
  if (!name) return { kind: 'empty' };
  return name === before ? { kind: 'same' } : { kind: 'new', name };
}

/** Keeps the menu inside the window. */
export const menuPlace = (x: number, y: number, width: number, height: number): { left: number; top: number } => ({
  left: Math.max(4, Math.min(x, width - 188)),
  top: Math.max(4, Math.min(y, height - 48)),
});

export interface RenameMenu {
  /** Put these on the name itself; empty when it cannot be renamed. */
  on: { onContextMenu?: (e: MouseEvent<HTMLElement>) => void; onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void };
  /** The open menu, or null. */
  menu: ReactElement | null;
}

/** One right-click menu for one name. `rename` null: no menu (an abandoned AOI), and the browser's own one stays. */
export function useRenameMenu(rename: (() => void) | null): RenameMenu {
  const [at, setAt] = useState<{ x: number; y: number; from: HTMLElement } | null>(null);
  if (!rename) return { on: {}, menu: null };
  return {
    on: {
      onContextMenu: (e) => {
        e.preventDefault();
        setAt({ x: e.clientX, y: e.clientY, from: e.currentTarget });
      },
      onKeyDown: (e) => {
        if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
        e.preventDefault();
        const box = e.currentTarget.getBoundingClientRect();
        setAt({ x: box.left + 8, y: box.bottom, from: e.currentTarget });
      },
    },
    menu: at && (
      <Menu
        x={at.x}
        y={at.y}
        onRename={() => {
          setAt(null);
          rename();
        }}
        onClose={(refocus) => {
          setAt(null);
          if (refocus) at.from.focus();
        }}
      />
    ),
  };
}

function Menu({ x, y, onRename, onClose }: { x: number; y: number; onRename: () => void; onClose: (refocus: boolean) => void }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    box.current?.querySelector('button')?.focus();
    const away = (e: Event): void => {
      if (!(e.target instanceof Node && box.current?.contains(e.target))) close.current(false);
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('wheel', away, true);
    window.addEventListener('blur', away);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('wheel', away, true);
      window.removeEventListener('blur', away);
    };
  }, []);
  return createPortal(
    <div
      ref={box}
      className="context-menu context-menu--name"
      style={menuPlace(x, y, window.innerWidth, window.innerHeight)}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault();
          onClose(true);
        }
      }}
    >
      <button role="menuitem" className="context-menu__item" onClick={onRename}>
        Rename
      </button>
    </div>,
    document.body,
  );
}

/**
 * A name being changed in place: Enter or leaving the box saves, Escape cancels. A refused save keeps the box open
 * with what was typed. `onDone(true)` when it ended from the keyboard, so the name can take the focus back.
 */
export function NameBox({ name, label, className = '', save, onDone }: { name: string; label: string; className?: string; save: (name: string) => Promise<boolean>; onDone: (refocus: boolean) => void }): ReactElement {
  const [text, setText] = useState(name);
  // Saving or finished: leaving the box then must not save again (or save what Escape threw away).
  const settled = useRef(false);
  const typed = typedName(text, name);
  const finish = (refocus: boolean): void => {
    settled.current = true;
    onDone(refocus);
  };
  const commit = async (fromKey: boolean): Promise<void> => {
    if (settled.current) return;
    if (typed.kind === 'empty') return fromKey ? undefined : finish(false);
    if (typed.kind === 'same') return finish(fromKey);
    settled.current = true;
    if (await save(typed.name)) onDone(fromKey);
    else settled.current = false;
  };
  return (
    <input
      className={`input name-box ${className}${typed.kind === 'empty' ? ' is-invalid' : ''}`}
      value={text}
      maxLength={MAX_NAME}
      autoFocus
      aria-label={label}
      title={typed.kind === 'empty' ? 'Type a name' : 'Enter to save, Escape to cancel'}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => void commit(false)}
      onKeyDown={(e) => {
        e.stopPropagation(); // keys belong to the box here, not the list or the map
        if (e.key === 'Enter') void commit(true);
        if (e.key === 'Escape') finish(true);
      }}
    />
  );
}
