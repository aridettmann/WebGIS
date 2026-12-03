// A small labelled button that opens a list of actions (owner, 22 Nov 2026: declutter). Keyboard reachable (Enter /
// Space opens, arrow keys move, Escape closes), closes on a choice or a click outside.
import { useEffect, useRef, useState, type ReactElement } from 'react';

export interface MenuItem {
  label: string;
  title?: string;
  disabled?: boolean;
  onSelect: () => void;
}

export function MenuButton({ label, items, className = '' }: { label: string; items: readonly MenuItem[]; className?: string }): ReactElement {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    box.current?.querySelector<HTMLButtonElement>('[role=menuitem]:not(:disabled)')?.focus();
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  const move = (delta: number): void => {
    const all = [...(box.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled)') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(at + delta + all.length) % all.length]?.focus();
  };
  return (
    <div className={`menu-button ${className}`} ref={box}>
      <button className="link-button menu-button__toggle" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label} ▾
      </button>
      {open && (
        <div
          className="menu-button__list"
          role="menu"
          aria-label={label}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              (box.current?.querySelector('.menu-button__toggle') as HTMLButtonElement | null)?.focus();
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              move(1);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              move(-1);
            }
          }}
        >
          {items.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              className="menu-button__item"
              title={item.title}
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
