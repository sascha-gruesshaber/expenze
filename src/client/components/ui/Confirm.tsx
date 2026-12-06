import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Trash2 } from 'lucide-react';
import { useClickOutside } from '../../lib/useClickOutside';
import { Button } from './Button';

const POPOVER_WIDTH = 288;
const MARGIN = 16;

/**
 * Knopf mit Rückfrage: Der erste Klick öffnet daneben eine kleine Rückfrage, erst „Löschen“ darin führt die
 * Aktion aus. Esc, Scrollen oder ein Klick daneben bricht ab. Das einzige Bestätigungsmuster der App.
 * Die Rückfrage hängt per Portal an <body>: Scrollende Listen schneiden sie nicht ab, und ein Modal mit
 * transform (Einblend-Animation) verschiebt sie nicht. Ist unter dem Knopf kein Platz, klappt sie nach oben.
 */
export function ConfirmButton({ message, confirmLabel = 'Löschen', onConfirm, title, className = '', align = 'right', disabled, children }: {
  message: ReactNode;
  confirmLabel?: string;
  onConfirm: () => unknown;
  title?: string;
  className?: string;
  align?: 'left' | 'right';
  disabled?: boolean;
  children: ReactNode;
}) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const open = pos !== null;
  const close = () => setPos(null);
  useClickOutside([ref, pop], close, open);

  useLayoutEffect(() => {
    if (!pos || !pop.current || !ref.current) return;
    const h = pop.current.offsetHeight;
    const r = ref.current.getBoundingClientRect();
    if (pos.top + h > window.innerHeight - MARGIN && r.top - 6 - h >= MARGIN) setPos({ ...pos, top: r.top - 6 - h });
  }, [pos]);

  useEffect(() => {
    if (!open) return;
    // Vor dem Modal abfangen, damit Esc nur die Rückfrage schließt
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const toggle = () => {
    if (open || !ref.current) return close();
    const r = ref.current.getBoundingClientRect();
    const width = Math.min(POPOVER_WIDTH, window.innerWidth - 2 * MARGIN);
    const left = align === 'right' ? r.right - width : r.left;
    setPos({ top: r.bottom + 6, left: Math.min(Math.max(MARGIN, left), window.innerWidth - MARGIN - width) });
  };

  const confirm = async () => {
    setBusy(true);
    try { await onConfirm(); close(); } catch { /* Fehler meldet die Mutation */ } finally { setBusy(false); }
  };

  return (
    <span ref={ref} className="relative inline-flex">
      <button type="button" title={title} aria-label={title} aria-expanded={open} disabled={disabled} onClick={toggle} className={className}>
        {children}
      </button>
      {open && createPortal(
        <div
          ref={pop}
          role="alertdialog"
          style={pos}
          className={`fixed z-70 w-72 max-w-[calc(100vw-2rem)] p-3 rounded-xl bg-surface border border-border shadow-card-hover animate-dropdown text-left`}
        >
          <div className="text-[12px] text-text-2 leading-snug whitespace-normal">{message}</div>
          <div className="flex justify-end gap-2 mt-3">
            <Button size="sm" variant="ghost" onClick={close}>Abbrechen</Button>
            <Button size="sm" variant="danger" busy={busy} onClick={confirm} autoFocus>{confirmLabel}</Button>
          </div>
        </div>,
        document.body,
      )}
    </span>
  );
}

/** Mülleimer-Icon mit Rückfrage. */
export function ConfirmDeleteButton({ message, onConfirm, title = 'Löschen', confirmLabel, size = 14, disabled }: {
  message: ReactNode;
  onConfirm: () => unknown;
  title?: string;
  confirmLabel?: string;
  size?: number;
  disabled?: boolean;
}) {
  return (
    <ConfirmButton
      message={message}
      onConfirm={onConfirm}
      title={title}
      confirmLabel={confirmLabel}
      disabled={disabled}
      className="p-1.5 rounded-lg text-text-3 hover:text-exp-red hover:bg-exp-red/8 transition-colors cursor-pointer disabled:opacity-40"
    >
      <Trash2 size={size} />
    </ConfirmButton>
  );
}
