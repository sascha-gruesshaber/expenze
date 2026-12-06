import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { useClickOutside } from '../../lib/useClickOutside';
import { Button } from './Button';

/**
 * Knopf mit Rückfrage: Der erste Klick öffnet daneben eine kleine Rückfrage, erst „Löschen“ darin führt die
 * Aktion aus. Esc oder ein Klick daneben bricht ab. Das einzige Bestätigungsmuster der App.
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
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useClickOutside(ref, () => setOpen(false), open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const confirm = async () => {
    setBusy(true);
    try { await onConfirm(); setOpen(false); } catch { /* Fehler meldet die Mutation */ } finally { setBusy(false); }
  };

  return (
    <span ref={ref} className="relative inline-flex">
      <button type="button" title={title} aria-label={title} aria-expanded={open} disabled={disabled} onClick={() => setOpen(o => !o)} className={className}>
        {children}
      </button>
      {open && (
        <div
          role="alertdialog"
          className={`absolute top-[calc(100%+6px)] ${align === 'right' ? 'right-0' : 'left-0'} z-40 w-72 max-w-[calc(100vw-2rem)] p-3 rounded-xl bg-surface border border-border shadow-card-hover animate-dropdown text-left`}
        >
          <div className="text-[12px] text-text-2 leading-snug whitespace-normal">{message}</div>
          <div className="flex justify-end gap-2 mt-3">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Abbrechen</Button>
            <Button size="sm" variant="danger" busy={busy} onClick={confirm} autoFocus>{confirmLabel}</Button>
          </div>
        </div>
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
